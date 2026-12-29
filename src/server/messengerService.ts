import type {
  AiSettings,
  BusinessKnowledge,
  ChannelType,
  Conversation,
  ConversationOrderDraft,
  Customer,
  DeliveryArea,
  Language,
  Message,
  Product,
} from '../shared/types';
import { matchCatalogProductsByVisualAttributes } from '../shared/visualSearch';
import { matchProductsBySpellingOrSku } from '../shared/messengerProductSelection';
import { canAutoConfirmOrder } from '../shared/orderLogic';
export { canAutoConfirmOrder, shouldAutoConfirmOrder, isAutoConfirmEligible, autoConfirmEligible, isValidAlgerianPhone } from '../shared/orderLogic';
import { detectCustomerDialect } from '../shared/darijaEngine';
import {
  MESSENGER_MAX_AUTO_REPLIES,
  formatMessengerReplyReasonAr,
  mapSubscriptionFailureCode,
  type MessengerReplyReasonCode,
} from '../shared/messengerReplyReasons';
import { getEnvVar } from './runtimeEnv';
import { markSubrequestStep } from './subrequestBudget';
import {
  claimWebhookEvent,
  completeWebhookEvent,
  fetchFacebookSenderProfile,
  findConnectionByPageId,
  getChannelConnectionRecord,
  resetChannelStoresForTest,
  registerWebhookEventId,
  sendMessengerImageMessage,
  sendOfficialChannelMessage,
} from './channelAdapters';
import {
  buildConversationMemoryPrompt,
  describeOrderDraft,
  hasExplicitOrderConfirmation,
  orderDraftSignature,
  refreshConversationMemory,
  saveConversationMemory,
  type ConversationMemory,
} from './conversationMemory';
import {
  BUSINESS_AI_DEFAULT_MODELS,
  runAssignedBusinessAiChat,
  type BusinessAiProviderId,
} from './businessAiAssignment';
import { getBusinessProviderKeys } from './cryptoVault';
import { getAppUrl } from './metaOAuth';
import {
  flushFirestoreRequestSession,
  getServerDoc,
  getServerDocFresh,
  getServerDocWithUpdateTime,
  getServerDocs,
  listServerCollectionDocs,
  invalidateServerDocCache,
  isLiveServerFirestoreConfigured,
  resetInMemoryServerStoreForTest,
  setServerDoc,
  setServerDocWithPrecondition,
} from './firestoreRest';
import {
  analyzeCustomerImage,
  buildGroundedSystemInstruction,
  runPlatformAiChat,
} from './platformAiManager';
import {
  fetchSafeRemoteAttachment,
  invokeProviderChat,
} from './providers';
import { enforceBusinessSubscription } from './superAdminSystem';
import {
  notifyStoreAiQuota,
  notifyStoreDraftReady,
  notifyStoreHumanNeeded,
  notifyStoreLowStock,
  notifyStoreReplyFailed,
} from './storeNotifications';
import { getSupabaseAdmin } from './supabaseAdmin';
import { transcribeVoiceAudio } from './voiceService';

const STORE_CONTEXTS_COLLECTION = 'storeContexts';
const MESSENGER_INBOXES_COLLECTION = 'messengerInboxes';
const CONTEXT_CACHE_TTL_MS = 30_000;
const storeContextCache = new Map<string, { expiresAt: number; data: SyncedStoreContext }>();

export interface SyncedStoreContext {
  businessId: string;
  ownerUid: string;
  businessName: string;
  language: Language;
  products: Product[];
  knowledge: BusinessKnowledge;
  aiSettings?: AiSettings;
  deliveryAreas?: DeliveryArea[];
  updatedAt: string;
}

export interface BusinessMessengerInbox {
  businessId: string;
  customers: Customer[];
  conversations: Conversation[];
  updatedAt: string;
}

function randomHex(byteCount: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha1HexShort(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex.slice(0, 16);
}

export function resetMessengerServiceForTest(): void {
  storeContextCache.clear();
  inboxCache.clear();
  resetChannelStoresForTest();
  resetInMemoryServerStoreForTest();
}

export async function upsertStoreContext(ctx: SyncedStoreContext): Promise<void> {
  const next: SyncedStoreContext = {
    ...ctx,
    updatedAt: new Date().toISOString(),
  };
  await setServerDoc(STORE_CONTEXTS_COLLECTION, ctx.businessId, next);
  const gen = (globalThis as any).__opStoreGeneration || 0;
  storeContextCache.set(`${gen}:${ctx.businessId}`, {
    expiresAt: Date.now() + CONTEXT_CACHE_TTL_MS,
    data: next,
  });
}

export async function getStoreContext(businessId: string): Promise<SyncedStoreContext | undefined> {
  const gen = (globalThis as any).__opStoreGeneration || 0;
  const key = `${gen}:${businessId}`;
  const cached = storeContextCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }
  const doc = await getServerDoc<SyncedStoreContext>(STORE_CONTEXTS_COLLECTION, businessId);
  if (!doc || doc.businessId !== businessId) return undefined;
  storeContextCache.set(key, {
    expiresAt: Date.now() + CONTEXT_CACHE_TTL_MS,
    data: doc,
  });
  return doc;
}

const inboxCache = new Map<string, { expiresAt: number; data: BusinessMessengerInbox }>();
const INBOX_CACHE_TTL_MS = 30_000;

// ── Automatic Messenger reply protection ────────────────────────────────────
// A deferred reply task can be dropped or killed by the host. The webhook queues
// a watchdog task, every failed task schedules a bounded automatic retry, and a
// persisted lock plus the already-replied check stop duplicate replies.
const REPLY_LOCK_TTL_MS = 45_000;
const DEFAULT_WATCHDOG_DELAY_MS = 8_000;
const DEFAULT_AUTO_RETRY_DELAYS_MS = [4_000, 10_000, 20_000];
const NON_RETRYABLE_REPLY_CODES = new Set<string>([
  'ai_channel_off',
  'ai_paused',
  'subscription_pending_payment',
  'subscription_suspended',
  'subscription_expired',
  'subscription_cancelled',
  'subscription_inactive',
  'subscription_business_suspended',
]);

/** True when the failure came from the Worker subrequest budget, not from the reply itself. */
export function isMessengerSubrequestLimitError(detail?: string): boolean {
  return /too many subrequests|subrequests? limit|exceeded.*subrequest/i.test(detail || '');
}

export function getMessengerReplyWatchdogDelayMs(): number {
  const raw = Number(getEnvVar('MESSENGER_REPLY_WATCHDOG_MS'));
  if (Number.isFinite(raw) && raw >= 0) return Math.min(raw, 60_000);
  return DEFAULT_WATCHDOG_DELAY_MS;
}

function getMessengerAutoRetryDelaysMs(override?: number[]): number[] {
  if (override && override.length > 0) return override;
  const raw = getEnvVar('MESSENGER_AUTO_RETRY_DELAYS_MS');
  if (raw) {
    const parsed = raw
      .split(',')
      .map((v) => Number(v.trim()))
      .filter((v) => Number.isFinite(v) && v >= 0);
    if (parsed.length > 0) return parsed;
  }
  return DEFAULT_AUTO_RETRY_DELAYS_MS;
}

function findLastCustomerMessageIndex(conv: Conversation): number {
  for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
    if (conv.messages[i].senderType === 'customer') return i;
  }
  return -1;
}

function hasNonFailedAgentReplyAfter(conv: Conversation, index: number): boolean {
  const customerId = conv.messages[index]?.id;
  return conv.messages
    .slice(index + 1)
    .some((m) => {
      if (m.senderType !== 'ai' && m.senderType !== 'human') return false;
      if (m.deliveryStatus === 'failed') return false;
      // Replies tied to a customer message only answer that message. Legacy
      // replies without a target keep the old positional behavior.
      if (m.replyToMessageId) return m.replyToMessageId === customerId;
      return true;
    });
}

/**
 * Customer messages that still have no non-failed reply. A reply tied by
 * replyToMessageId answers only that message, so a burst of messages sent while
 * an earlier reply was generating is never considered answered by it.
 */
function findUnansweredCustomerMessageIndexes(conv: Conversation): number[] {
  const messages = conv.messages || [];
  const idToIndex = new Map(messages.map((m, idx) => [m.id, idx]));
  let pending: number[] = [];
  messages.forEach((m, idx) => {
    if (m.senderType === 'customer') {
      if (m.deliveryStatus !== 'failed' && m.text?.trim()) pending.push(idx);
      return;
    }
    if (m.senderType !== 'ai' && m.senderType !== 'human') return;
    if (m.deliveryStatus === 'failed') return;
    if (m.replyToMessageId) {
      const targetIdx = idToIndex.get(m.replyToMessageId);
      // A combined reply target answers every pending customer message up to it;
      // newer pending messages stay unanswered for the next reply.
      if (targetIdx !== undefined) pending = pending.filter((i) => i > targetIdx);
      return;
    }
    // Legacy replies without replyToMessageId answer all earlier customer messages.
    pending = [];
  });
  return pending;
}

function isReplyLockActive(conv: Conversation, nowMs = Date.now()): boolean {
  if (!conv.replyLockId || !conv.replyLockExpiresAt) return false;
  const expires = Date.parse(conv.replyLockExpiresAt);
  return Number.isFinite(expires) && expires > nowMs;
}

function setReplyLock(conv: Conversation, nowMs = Date.now()): string {
  const lockId = `lock_${randomHex(6)}`;
  conv.replyLockId = lockId;
  conv.replyLockExpiresAt = new Date(nowMs + REPLY_LOCK_TTL_MS).toISOString();
  return lockId;
}

function clearReplyLock(conv: Conversation): void {
  if (conv.replyLockId) delete conv.replyLockId;
  if (conv.replyLockExpiresAt) delete conv.replyLockExpiresAt;
}

function clearReplyAutoState(conv: Conversation, nowIso = new Date().toISOString()): void {
  if (conv.lastError) delete conv.lastError;
  if (conv.lastErrorCode) delete conv.lastErrorCode;
  if (conv.processingError) delete conv.processingError;
  if (conv.autoReplyRetries !== undefined) delete conv.autoReplyRetries;
  if (conv.autoReplyNextAttemptAt) delete conv.autoReplyNextAttemptAt;
  clearReplyLock(conv);
  conv.processingStep = 'completed';
  conv.processingUpdatedAt = nowIso;
}

/** Picks a conversation whose automatic retry task was lost, so the server can resume it. */
export function selectMessengerAutoReplyCandidate(
  conv: Conversation,
  nowMs = Date.now()
): { attempt: number } | null {
  if (conv.channel !== 'messenger' || conv.aiPaused) return null;
  const unanswered = findUnansweredCustomerMessageIndexes(conv);
  if (unanswered.length === 0) return null;
  if (isReplyLockActive(conv, nowMs)) return null;
  if (conv.lastErrorCode && NON_RETRYABLE_REPLY_CODES.has(conv.lastErrorCode)) return null;
  const attempt = Math.floor(Number(conv.autoReplyRetries) || 0);
  if (attempt < 1 || attempt > MESSENGER_MAX_AUTO_REPLIES) return null;
  const dueAt = conv.autoReplyNextAttemptAt ? Date.parse(conv.autoReplyNextAttemptAt) : NaN;
  if (!Number.isFinite(dueAt) || dueAt > nowMs) return null;
  return { attempt };
}

export type MessengerReplyTaskKind = 'reply' | 'watchdog';

export interface MessengerReplyTaskScheduleInput {
  kind: MessengerReplyTaskKind;
  attempt: number;
  delayMs: number;
}

export interface MessengerReplyTaskResult {
  ok: boolean;
  alreadyReplied?: boolean;
  skipped?: boolean;
  retryable?: boolean;
  exhausted?: boolean;
  error?: string;
  attempt: number;
  scheduled?: MessengerReplyTaskScheduleInput;
  conversation?: Conversation;
}

async function prefetchReplyDocuments(
  businessId: string,
  conversationId: string
): Promise<void> {
  try {
    const nowIso = new Date().toISOString();
    const dayKey = nowIso.slice(0, 10);
    const monthKey = nowIso.slice(0, 7);
    await getServerDocs([
      { collection: MESSENGER_INBOXES_COLLECTION, docId: businessId },
      { collection: 'channelConnections', docId: `${businessId}:messenger` },
      { collection: STORE_CONTEXTS_COLLECTION, docId: businessId },
      { collection: 'serverBusinesses', docId: businessId },
      { collection: 'serverSubscriptions', docId: businessId },
      { collection: 'businessAiAssignments', docId: businessId },
      { collection: 'platformConfig', docId: 'aiMeta' },
      { collection: 'platformConfig', docId: 'meta' },
      { collection: 'aiDailyQuotas', docId: `${businessId}:${dayKey}` },
      { collection: 'aiMonthlyQuotas', docId: `${businessId}:${monthKey}` },
      { collection: 'conversationMemories', docId: conversationId },
      { collection: `businesses/${businessId}/orders`, docId: orderIdForConversation(conversationId) },
    ]);
  } catch {
    // Prefetch is an optimisation; normal reads still run if it fails.
  }
}

export async function getBusinessMessengerInbox(
  businessId: string
): Promise<BusinessMessengerInbox> {
  const gen = (globalThis as any).__opStoreGeneration || 0;
  const cacheKey = `${gen}:${businessId}`;
  const cached = inboxCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    // Live invocations get their own copy so concurrent requests cannot mutate a
    // cached inbox object that another request is still working with. In-memory
    // tests keep the shared reference they mutate directly.
    if (isLiveServerFirestoreConfigured()) {
      try {
        return structuredClone(cached.data);
      } catch {
        return JSON.parse(JSON.stringify(cached.data)) as BusinessMessengerInbox;
      }
    }
    return cached.data;
  }
  const existing = await getServerDoc<BusinessMessengerInbox>(
    MESSENGER_INBOXES_COLLECTION,
    businessId
  );
  const data =
    existing && existing.businessId === businessId
      ? existing
      : {
          businessId,
          customers: [],
          conversations: [],
          updatedAt: new Date().toISOString(),
        };
  const gen2 = (globalThis as any).__opStoreGeneration || 0;
  inboxCache.set(`${gen2}:${businessId}`, { expiresAt: Date.now() + INBOX_CACHE_TTL_MS, data });
  return data;
}

async function saveBusinessMessengerInbox(inbox: BusinessMessengerInbox): Promise<void> {
  await setServerDoc(MESSENGER_INBOXES_COLLECTION, inbox.businessId, inbox);
  const gen = (globalThis as any).__opStoreGeneration || 0;
  inboxCache.set(`${gen}:${inbox.businessId}`, { expiresAt: Date.now() + INBOX_CACHE_TTL_MS, data: inbox });
}

function invalidateMessengerInboxCache(businessId: string): void {
  for (const key of Array.from(inboxCache.keys())) {
    if (key.endsWith(`:${businessId}`)) inboxCache.delete(key);
  }
  invalidateServerDocCache(MESSENGER_INBOXES_COLLECTION, businessId);
}

async function loadFreshMessengerInbox(businessId: string): Promise<BusinessMessengerInbox> {
  invalidateMessengerInboxCache(businessId);
  const existing = await getServerDocFresh<BusinessMessengerInbox>(
    MESSENGER_INBOXES_COLLECTION,
    businessId
  );
  if (existing && existing.businessId === businessId) return existing;
  return { businessId, customers: [], conversations: [], updatedAt: new Date().toISOString() };
}

/**
 * Merges a locally updated inbox into the latest stored inbox so a stale whole-doc
 * write can never erase a customer message or reply written by another invocation.
 * Local conversation state wins; messages from both sides are kept once each.
 */
function mergeMessengerInbox(
  local: BusinessMessengerInbox,
  fresh: BusinessMessengerInbox
): BusinessMessengerInbox {
  const conversations = new Map<string, Conversation>();
  for (const conv of fresh.conversations || []) conversations.set(conv.id, conv);
  for (const localConv of local.conversations || []) {
    const remoteConv = conversations.get(localConv.id);
    if (!remoteConv) {
      conversations.set(localConv.id, localConv);
      continue;
    }
    const messages = new Map<string, Message>();
    for (const msg of remoteConv.messages || []) messages.set(msg.id, msg);
    for (const msg of localConv.messages || []) messages.set(msg.id, msg);
    const mergedMessages = Array.from(messages.values()).sort(
      (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
    );
    const mergedConv: Conversation = {
      ...remoteConv,
      ...localConv,
      messages: mergedMessages,
    };
    // A field deleted in the local update (clearReplyAutoState uses delete) must
    // also disappear from the merged conversation instead of persisting remotely.
    for (const key of [
      'lastError',
      'lastErrorCode',
      'processingError',
      'processingStartedAt',
      'autoReplyRetries',
      'autoReplyNextAttemptAt',
      'autoReplyLastAttemptAt',
    ]) {
      if (!(key in localConv)) delete (mergedConv as unknown as Record<string, unknown>)[key];
    }
    // Never resurrect a lock that the local writer explicitly released (local has
    // no lock), but keep a lock this invocation just acquired even when the stored
    // inbox does not have it yet. If another invocation holds a newer active lock,
    // respect the remote one so two replies never run in parallel.
    const localLockId = localConv.replyLockId;
    const remoteLockId = remoteConv.replyLockId;
    if (!localLockId || !isReplyLockActive(localConv)) {
      delete mergedConv.replyLockId;
      delete mergedConv.replyLockExpiresAt;
    } else if (remoteLockId && isReplyLockActive(remoteConv) && remoteLockId !== localLockId) {
      mergedConv.replyLockId = remoteConv.replyLockId;
      mergedConv.replyLockExpiresAt = remoteConv.replyLockExpiresAt;
    } else {
      mergedConv.replyLockId = localConv.replyLockId;
      mergedConv.replyLockExpiresAt = localConv.replyLockExpiresAt;
    }
    conversations.set(localConv.id, mergedConv);
  }
  return {
    ...fresh,
    ...local,
    customers: local.customers?.length ? local.customers : fresh.customers,
    conversations: Array.from(conversations.values()).sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    ),
    updatedAt: local.updatedAt || fresh.updatedAt || new Date().toISOString(),
  };
}

export async function saveBusinessMessengerInboxMerged(inbox: BusinessMessengerInbox): Promise<void> {
  // Optimistic concurrency: read fresh + updateTime, merge, then write only if the
  // doc did not change. Retry on conflict so concurrent webhook invocations never
  // erase each other's customer messages or replies.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    let fresh: BusinessMessengerInbox = {
      businessId: inbox.businessId,
      customers: [],
      conversations: [],
      updatedAt: new Date().toISOString(),
    };
    let updateTime: string | null = null;
    try {
      const stored = await getServerDocWithUpdateTime<BusinessMessengerInbox>(
        MESSENGER_INBOXES_COLLECTION,
        inbox.businessId
      );
      if (stored?.data && stored.data.businessId === inbox.businessId) {
        fresh = stored.data;
        updateTime = stored.updateTime;
      }
    } catch {
      if (attempt < 7) {
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
        continue;
      }
      await saveBusinessMessengerInbox(inbox);
      return;
    }
    const merged = mergeMessengerInbox(inbox, fresh);
    // Update the held inbox and conversation objects in place so every caller in
    // this invocation sees the merged state, including customer messages written
    // concurrently by another webhook invocation.
    const mergedById = new Map(merged.conversations.map((c) => [c.id, c]));
    for (const localConv of inbox.conversations) {
      const mergedConv = mergedById.get(localConv.id);
      if (!mergedConv) continue;
      for (const key of Object.keys(localConv)) {
        if (!(key in mergedConv)) delete (localConv as unknown as Record<string, unknown>)[key];
      }
      Object.assign(localConv, mergedConv);
      mergedById.delete(localConv.id);
    }
    for (const extraConv of mergedById.values()) inbox.conversations.push(extraConv);
    inbox.conversations.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    inbox.customers = merged.customers;
    inbox.updatedAt = new Date().toISOString();
    let written = false;
    try {
      written = await setServerDocWithPrecondition(
        MESSENGER_INBOXES_COLLECTION,
        inbox.businessId,
        inbox,
        updateTime
      );
    } catch {
      written = false;
    }
    if (written) {
      const gen = (globalThis as any).__opStoreGeneration || 0;
      inboxCache.set(`${gen}:${inbox.businessId}`, {
        expiresAt: Date.now() + INBOX_CACHE_TTL_MS,
        data: inbox,
      });
      invalidateServerDocCache(MESSENGER_INBOXES_COLLECTION, inbox.businessId);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
  }
  // Last resort after repeated conflicts: keep a merged best-effort write.
  await saveBusinessMessengerInbox(inbox);
}

function channelKey(channel: ChannelType): string {
  if (channel === 'instagram') return 'ig';
  if (channel === 'whatsapp') return 'wa';
  return 'msg';
}

function channelName(channel: ChannelType): string {
  if (channel === 'instagram') return 'Instagram';
  if (channel === 'whatsapp') return 'WhatsApp';
  return 'Messenger';
}

function upsertMessengerCustomer(
  inbox: BusinessMessengerInbox,
  businessId: string,
  senderId: string,
  displayName?: string,
  channel: ChannelType = 'messenger',
  phone = ''
): Customer {
  const customerId = `cust_${channelKey(channel)}_${businessId}_${senderId}`;
  const now = new Date().toISOString();
  const fallbackPrefix = `${channelName(channel)} User #`;
  let customer = inbox.customers.find((c) => c.id === customerId);
  if (!customer) {
    customer = {
      id: customerId,
      businessId,
      fullName: displayName || `${fallbackPrefix}${senderId.slice(-4)}`,
      phone: channel === 'whatsapp' ? phone || `+${senderId}` : '',
      channel,
      tags: [channel],
      notes:
        channel === 'messenger'
          ? `Facebook PSID: ${senderId}`
          : `${channelName(channel)} ID: ${senderId}`,
      totalOrders: 0,
      confirmedSpending: 0,
      lastInteraction: now,
      createdAt: now,
      updatedAt: now,
    };
    inbox.customers.unshift(customer);
  } else {
    if (displayName && customer.fullName.startsWith(fallbackPrefix)) {
      customer.fullName = displayName;
    }
    if (channel === 'whatsapp' && !customer.phone) {
      customer.phone = phone || `+${senderId}`;
    }
    customer.lastInteraction = now;
    customer.updatedAt = now;
  }
  return customer;
}

function getOrCreateMessengerConversation(
  inbox: BusinessMessengerInbox,
  businessId: string,
  customer: Customer,
  senderId: string,
  channel: ChannelType = 'messenger'
): Conversation {
  const convId = `conv_${channelKey(channel)}_${businessId}_${senderId}`;
  const now = new Date().toISOString();
  let conv = inbox.conversations.find((c) => c.id === convId);
  if (!conv) {
    conv = {
      id: convId,
      businessId,
      customerId: customer.id,
      customerName: customer.fullName,
      externalParticipantId: senderId,
      channel,
      status: 'open',
      priority: 'normal',
      aiPaused: false,
      unreadCount: 0,
      lastMessage: '',
      tags: [channel],
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    inbox.conversations.unshift(conv);
  } else {
    conv.customerName = customer.fullName;
    conv.externalParticipantId = senderId;
  }
  return conv;
}

export async function setMessengerConversationAiPaused(params: {
  businessId: string;
  conversationId: string;
  aiPaused: boolean;
  status?: 'open' | 'pending_human' | 'resolved';
}): Promise<Conversation | null> {
  const inbox = await getBusinessMessengerInbox(params.businessId);
  const conv = inbox.conversations.find((c) => c.id === params.conversationId);
  if (!conv) return null;
  conv.aiPaused = params.aiPaused;
  if (params.status) {
    conv.status = params.status;
  }
  conv.updatedAt = new Date().toISOString();
  inbox.updatedAt = conv.updatedAt;
  await saveBusinessMessengerInboxMerged(inbox);
  if (params.aiPaused) {
    const lastCustomer = [...conv.messages].reverse().find((m) => m.senderType === 'customer');
    await notifyStoreHumanNeeded({
      businessId: params.businessId,
      conversationId: conv.id,
      customerName: conv.customerName,
      reason: 'ai_paused',
      messageId: lastCustomer?.id,
    }).catch(() => {});
  }
  return conv;
}

export async function markMessengerConversationRead(params: {
  businessId: string;
  conversationId: string;
}): Promise<Conversation | null> {
  const inbox = await getBusinessMessengerInbox(params.businessId);
  const conv = inbox.conversations.find((c) => c.id === params.conversationId);
  if (!conv) return null;
  conv.unreadCount = 0;
  conv.updatedAt = new Date().toISOString();
  inbox.updatedAt = conv.updatedAt;
  await saveBusinessMessengerInboxMerged(inbox);
  return conv;
}

export async function recordAndSendMessengerReply(params: {
  businessId: string;
  recipientPsid: string;
  conversationId?: string;
  text: string;
  senderType: 'human' | 'ai';
  providerUsed?: string;
  explanation?: string;
  replyToMessageId?: string;
  /** Inbox object already held by this invocation (keeps freshly attached order draft / state). */
  inbox?: BusinessMessengerInbox;
  /** Internal: the caller will persist the inbox once at the end (saves subrequests). */
  skipInboxSave?: boolean;
}): Promise<{
  ok: boolean;
  message?: Message;
  conversation?: Conversation;
  inbox?: BusinessMessengerInbox;
  error?: string;
}> {
  const sendRes = await sendOfficialChannelMessage({
    businessId: params.businessId,
    channel: 'messenger',
    recipientId: params.recipientPsid,
    text: params.text,
  });

  const inbox = params.inbox ?? (await getBusinessMessengerInbox(params.businessId));
  let conv =
    (params.conversationId
      ? inbox.conversations.find((c) => c.id === params.conversationId)
      : undefined) ||
    inbox.conversations.find(
      (c) => c.channel === 'messenger' && c.externalParticipantId === params.recipientPsid
    );

  if (!conv) {
    const cust = upsertMessengerCustomer(inbox, params.businessId, params.recipientPsid);
    conv = getOrCreateMessengerConversation(inbox, params.businessId, cust, params.recipientPsid);
  }

  const now = new Date().toISOString();
  // Only the text is sent by this function. Product photos are sent separately by
  // sendRecommendedMessengerImages and recorded there only after Meta accepts them.
  const msg: Message = {
    id: `msg_${Date.now()}_${randomHex(3)}`,
    businessId: params.businessId,
    conversationId: conv.id,
    senderType: params.senderType,
    text: params.text,
    deliveryStatus: sendRes.ok ? 'sent' : 'failed',
    deliveryError: sendRes.ok ? undefined : sendRes.error,
    idempotencyKey: sendRes.externalMessageId,
    providerUsed: params.providerUsed,
    explanation: params.explanation,
    replyToMessageId: params.replyToMessageId,
    createdAt: now,
  };

  conv.messages.push(msg);
  if (sendRes.ok) {
    conv.lastMessage = msg.text;
    conv.lastError = undefined;
    conv.lastErrorCode = undefined;
    conv.unreadCount = 0;
  } else {
    conv.lastErrorCode = 'meta_send_failed';
    conv.lastError = formatMessengerReplyReasonAr('meta_send_failed', sendRes.error);
  }
  conv.updatedAt = now;
  inbox.updatedAt = now;

  inbox.conversations.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  // Merge with the latest stored inbox so customer messages that arrived while
  // the AI was generating are never erased by this reply write.
  if (!params.skipInboxSave) await saveBusinessMessengerInboxMerged(inbox);

  return {
    ok: sendRes.ok,
    message: msg,
    conversation: conv,
    inbox,
    error: sendRes.error,
  };
}

export interface MetaMessagingAttachment {
  type?: string;
  payload?: {
    url?: string;
    is_reusable?: boolean;
  };
}

export interface MetaMessagingEvent {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    attachments?: MetaMessagingAttachment[];
  };
  postback?: {
    mid?: string;
    title?: string;
    payload?: string;
  };
}

export interface MetaWebhookPayload {
  object?: string;
  entry?: {
    id?: string;
    time?: number;
    messaging?: MetaMessagingEvent[];
  }[];
}

export interface WebhookProcessingSummary {
  processedMessages: number;
  deduplicatedEvents: number;
  ignoredEchoes: number;
  unmappedPages: string[];
  businessIds: string[];
  aiRepliesSent: number;
  aiRepliesSkipped: number;
  deferredReplies?: number;
  errors: string[];
  skipReason?: string;
}

function foldForMatch(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function compactForMatch(input: string): string {
  return foldForMatch(input).replace(/[^\p{L}\p{N}]+/gu, '');
}

function matchProductsInText(text: string | undefined, products: Product[] | undefined): Product[] {
  const folded = foldForMatch(text || '');
  const compact = compactForMatch(text || '');
  if (!folded.trim()) return [];
  const matchedIds = new Set<string>();
  for (const p of products ?? []) {
    const name = foldForMatch((p.name || '').trim());
    const compactName = compactForMatch(p.name || '');
    const sku = foldForMatch((p.sku || '').trim());
    const compactSku = compactForMatch(p.sku || '');
    if (name.length >= 3 && folded.includes(name)) matchedIds.add(p.id);
    else if (compactName.length >= 3 && compact.includes(compactName)) matchedIds.add(p.id);
    else if (sku.length >= 3 && folded.includes(sku)) matchedIds.add(p.id);
    else if (compactSku.length >= 3 && compact.includes(compactSku)) matchedIds.add(p.id);
  }
  for (const p of matchProductsBySpellingOrSku(text, products)) matchedIds.add(p.id);
  return (products ?? []).filter((p) => matchedIds.has(p.id));
}

/** Detects an AI reply that promises or claims a product photo was sent. */
function replyClaimsPhotoSent(text: string): boolean {
  return /(ها\s*هي\s*الصور|هذي\s*الصور|هذه\s*الصور|الصور[ةه]\s*(تحت|قادم|فالطريق)|راه\s*صيفط|نبعثلك\s*الصور|تفضل\s*الصور|صيفط\s*لك\s*الصور|voici\s+(la\s+|une\s+)?photo|je\s+vous\s+envoie\s+(la\s+|une\s+)?photo|photo\s+envoy[ée]e|here\s+is\s+(the\s+|a\s+)?photo|sending\s+(you\s+)?(the\s+|a\s+)?photo|photo\s+(has\s+been\s+)?sent)/i.test(
    text || ''
  );
}

/** Short honest message when no product photo exists to back an AI photo claim. */
function noProductPhotoNotice(customerMessage?: string): string {
  const dialect = detectCustomerDialect(customerMessage || '');
  if (dialect === 'french') return "Ce produit n'a pas de photo disponible pour le moment.";
  if (dialect === 'english') return 'This product does not have a photo available right now.';
  return 'هذا المنتج ما عندوش صورة متوفرة حالياً.';
}

/** Customer-facing notice when a product photo could not be sent to Messenger. */
function productPhotoFailureNotice(customerMessage?: string): string {
  const dialect = detectCustomerDialect(customerMessage || '');
  if (dialect === 'french') return "Désolé, la photo du produit n'a pas pu être envoyée. Réessayez plus tard.";
  if (dialect === 'english') return 'Sorry, the product photo could not be sent. Please try again later.';
  return 'نعتذر، تعذر إرسال صورة المنتج الآن.';
}

/** If the reply claims a photo is sent but no product has a sendable photo, replace the claim. */
function ensureHonestPhotoReply(params: {
  replyText: string;
  customerMessage?: string;
  products: Product[] | undefined;
  businessId: string;
  baseUrl?: string;
}): string {
  if (!replyClaimsPhotoSent(params.replyText)) return params.replyText;
  const selected = [
    ...matchProductsInText(params.customerMessage, params.products),
    ...matchProductsInText(params.replyText, params.products),
  ];
  const hasSendablePhoto = selected.some(
    (p) => productImagePublicUrl(params.businessId, p, params.baseUrl) !== undefined
  );
  if (hasSendablePhoto) return params.replyText;
  if (customerAskedForImage(params.customerMessage)) {
    return noProductPhotoNotice(params.customerMessage);
  }
  return params.replyText;
}

/**
 * Deterministic honesty guard: never tell the customer an order is saved or
 * confirmed unless the server really saved it (and auto-confirmed it).
 */
function ensureHonestOrderReply(params: {
  replyText: string;
  customerMessage?: string;
  autoConfirmThisOrder: boolean;
  orderDraftSaved?: boolean;
}): string {
  const text = params.replyText || '';
  if (!text) return text;
  const claimsConfirmed =
    /(?:تم\s*(?:تأكيد|تاكيد|تأكيده|تاكيده)|الطلبية?\s*(?:مؤكد|مؤكده|مؤكدة)|مؤكد\s*الطلبية?|تأكدت\s*الطلبية?|تاكدت\s*الطلبية?|order\s+(?:is\s+|has\s+been\s+)?confirmed|commande\s+(?:est\s+)?confirm[ée]e|كونفيرميت|confirmit)/i.test(
      text
    );
  const claimsSaved =
    /(?:تم\s*(?:حفظ|تسجيل)|الطلبية?\s*(?:مسجل|مسجله|محفوظ|محفوظة)|تسجل\s*الطلبية?|تسجلت\s*الطلبية?|سجلت\s*طلبك|حفظت\s*طلبك|order\s+(?:is\s+|has\s+been\s+)?(?:saved|registered)|commande\s+(?:est\s+)?(?:enregistr[ée]e|sauvegard[ée]e))/i.test(
      text
    );
  if (!claimsConfirmed && !claimsSaved) return text;
  const dialect = detectCustomerDialect(params.customerMessage || '');
  if (claimsConfirmed && !params.autoConfirmThisOrder) {
    if (dialect === 'french') {
      return params.orderDraftSaved === true
        ? "Votre commande est enregistrée comme brouillon. Le propriétaire du magasin va la confirmer."
        : "Je n'ai pas pu enregistrer la commande pour le moment. Réessayez dans un instant.";
    }
    if (dialect === 'english') {
      return params.orderDraftSaved === true
        ? 'Your order is saved as a draft. The store owner will confirm it.'
        : 'I could not save the order right now. Please try again in a moment.';
    }
    return params.orderDraftSaved === true
      ? 'تسجلت الطلبية كمسودة، وصاحب المحل هو لي يأكدها.'
      : 'ما قدرتش نسجل الطلبية درك، عاود جرب بعد شوية.';
  }
  if (claimsSaved && params.orderDraftSaved !== true) {
    if (dialect === 'french') return "Je n'ai pas pu enregistrer la commande pour le moment. Réessayez dans un instant.";
    if (dialect === 'english') return 'I could not save the order right now. Please try again in a moment.';
    return 'ما قدرتش نسجل الطلبية درك، عاود جرب بعد شوية.';
  }
  return text;
}

/** Detects when the customer explicitly asks for a product photo/image. */
export function customerAskedForImage(text: string | undefined): boolean {
  const raw = (text || '').trim().toLowerCase();
  if (!raw) return false;
  if (/[\u0600-\u06ff]/.test(raw)) {
    return /(صورة|صوره|صورلي|صورني|صورتها|صورتهم|تصويرة|تصويره|وريني|ورينى|وريه|وريهم|الصور|صور|نشوف|نشوفو|نشوفها|شوفلي|شوف|نبغي\s+نشوف|نحب\s+نشوف|ابعثلي|ابعثها)/.test(
      raw
    );
  }
  return /\b(photo|photos|image|images|picture|pictures|pic|pics|show\s+me|show\s+us|show\s+it|show\s+the\s+product|see\s+the\s+product|montre|montrez|je\s+veux\s+voir|voir\s+le\s+produit|envoie[z]?(?:-|\s)?moi\s+(?:la\s+|une\s+)?(?:photo|image)|send\s+me\s+(?:the\s+|a\s+)?(?:photo|image|picture))\b/i.test(
    raw
  );
}

/** Uses the public HTTPS request origin when present, so image links never point at localhost or HTTP. */
function resolvePublicBaseUrl(origin?: string): string {
  const clean = (origin || '').trim();
  if (/^https:\/\//i.test(clean)) return clean.replace(/\/+$/, '');
  const appUrl = getAppUrl().replace(/\/+$/, '');
  if (/^https:\/\//i.test(appUrl)) return appUrl;
  return clean ? clean.replace(/\/+$/, '') : appUrl;
}

/** Builds a public HTTPS image URL that Messenger can fetch (device images are stored as data URLs). */
function productImagePublicUrl(
  businessId: string,
  product: Product | undefined,
  baseUrl?: string,
  imageIndex = 0
): string | undefined {
  if (!product) return undefined;
  const gallery = [product.imageUrl, ...(product.images ?? [])]
    .map((u) => (u || '').trim())
    .filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);
  const raw = (gallery[imageIndex] || '').trim();
  if (!raw) return undefined;
  if (/^https:\/\//i.test(raw)) return raw;
  if (/^data:image\//i.test(raw)) {
    const base = (baseUrl || getAppUrl()).replace(/\/+$/, '');
    const suffix = imageIndex > 0 ? `?i=${imageIndex}` : '';
    return `${base}/api/media/product-image/${encodeURIComponent(
      businessId
    )}/${encodeURIComponent(product.id)}${suffix}`;
  }
  return undefined;
}

/** All sendable catalog image URLs for a product (up to maxImages), in gallery order. */
function productImagePublicUrls(
  businessId: string,
  product: Product | undefined,
  baseUrl?: string,
  maxImages = 3
): string[] {
  if (!product) return [];
  const urls: string[] = [];
  for (let i = 0; i < maxImages; i += 1) {
    const url = productImagePublicUrl(businessId, product, baseUrl, i);
    if (!url) break;
    if (!urls.includes(url)) urls.push(url);
  }
  return urls;
}

async function sendRecommendedMessengerImages(params: {
  businessId: string;
  recipientPsid: string;
  replyText: string;
  customerMessage?: string;
  products: Product[] | undefined;
  showProductImages?: boolean;
  inbox?: BusinessMessengerInbox;
  conversation?: Conversation;
  baseUrl?: string;
  /** Customer message this reply answers. */
  replyToMessageId?: string;
  /** Upper bound for product photos in this reply (retry budget protection). */
  maxImages?: number;
  /** Internal: the caller will persist the inbox once at the end (saves subrequests). */
  skipInboxSave?: boolean;
}): Promise<{ sent: number; errors: string[] }> {
  const result = { sent: 0, errors: [] as string[] };
  if (params.showProductImages === false) return result;
  const maxImages = Math.max(0, Math.min(3, Math.floor(Number(params.maxImages ?? 3) || 0)));
  if (maxImages === 0) return result;
  const askedForImage = customerAskedForImage(params.customerMessage);

  // Match products named by the customer first, then products named in the AI reply.
  const selected: Product[] = [];
  const seen = new Set<string>();
  for (const p of [
    ...matchProductsInText(params.customerMessage, params.products),
    ...matchProductsInText(params.replyText, params.products),
  ]) {
    if (!seen.has(p.id)) {
      seen.add(p.id);
      selected.push(p);
    }
  }

  // Customer asked for a photo without naming a product: use the only product if the store has one.
  if (askedForImage && selected.length === 0) {
    const withImage = (params.products ?? []).filter((p) =>
      productImagePublicUrl(params.businessId, p, params.baseUrl)
    );
    if (withImage.length === 1) selected.push(withImage[0]);
  }

  // Send the full gallery of the primary match (up to 3 photos), then extra matched products.
  const matched: string[] = [];
  const pushUrl = (url: string | undefined) => {
    if (url && !matched.includes(url) && matched.length < maxImages) matched.push(url);
  };
  if (selected.length > 0) {
    const primaryUrls = productImagePublicUrls(params.businessId, selected[0], params.baseUrl, 3);
    if (primaryUrls.length > 1) {
      primaryUrls.forEach(pushUrl);
      selected.slice(1).forEach((p) => pushUrl(productImagePublicUrl(params.businessId, p, params.baseUrl)));
    } else {
      selected.forEach((p) => {
        productImagePublicUrls(params.businessId, p, params.baseUrl, 1).forEach(pushUrl);
      });
    }
  }

  const inbox = params.inbox ?? (await getBusinessMessengerInbox(params.businessId));
  const conv =
    params.conversation ??
    inbox.conversations.find(
      (c) => c.channel === 'messenger' && c.externalParticipantId === params.recipientPsid
    );
  if (!conv) return result;

  if (matched.length === 0) {
    if (askedForImage) {
      const reason =
        'Customer asked for a product photo, but no matching product with a photo was found in the catalog.';
      result.errors.push(reason);
    }
    return result;
  }

  let changed = false;
  for (const imageUrl of matched) {
    const sent = await sendMessengerImageMessage({
      businessId: params.businessId,
      recipientId: params.recipientPsid,
      imageUrl,
    });
    const now = new Date().toISOString();
    if (!sent.ok) {
      const reason = `Product photo could not be sent to Messenger: ${sent.error || 'unknown error'}`;
      result.errors.push(reason);
      conv.lastErrorCode = 'image_send_failed';
      conv.lastError = formatMessengerReplyReasonAr('image_send_failed', sent.error);
      conv.messages.push({
        id: `msg_${Date.now()}_${randomHex(3)}`,
        businessId: params.businessId,
        conversationId: conv.id,
        senderType: 'ai',
        text: 'Product photo (failed)',
        deliveryStatus: 'failed',
        deliveryError: sent.error,
        providerUsed: 'platform_ai',
        replyToMessageId: params.replyToMessageId,
        createdAt: now,
      });
      conv.updatedAt = now;
      inbox.updatedAt = now;
      changed = true;
      continue;
    }
    // Record the image only after Meta accepted it.
    conv.messages.push({
      id: `msg_${Date.now()}_${randomHex(3)}`,
      businessId: params.businessId,
      conversationId: conv.id,
      senderType: 'ai',
      text: 'Product photo',
      imageUrl,
      deliveryStatus: 'sent',
      idempotencyKey: sent.externalMessageId,
      providerUsed: 'platform_ai',
      replyToMessageId: params.replyToMessageId,
      createdAt: now,
    });
    conv.lastMessage = 'Product photo';
    if (conv.lastErrorCode === 'image_send_failed' || conv.lastErrorCode === 'image_not_found') {
      conv.lastError = undefined;
      conv.lastErrorCode = undefined;
    }
    conv.updatedAt = now;
    inbox.updatedAt = now;
    result.sent += 1;
    changed = true;
  }
  if (result.errors.length === 0 && result.sent > 0) {
    conv.lastError = undefined;
    conv.lastErrorCode = undefined;
    changed = true;
  }
  // A failed photo must be told to the customer, not silently dropped.
  const hadPhotoSendFailure = result.errors.some((e) =>
    e.startsWith('Product photo could not be sent')
  );
  if (hadPhotoSendFailure) {
    const notice = productPhotoFailureNotice(params.customerMessage);
    const noticeRes = await sendOfficialChannelMessage({
      businessId: params.businessId,
      channel: 'messenger',
      recipientId: params.recipientPsid,
      text: notice,
    });
    const noticeAt = new Date().toISOString();
    conv.messages.push({
      id: `msg_${Date.now()}_${randomHex(3)}`,
      businessId: params.businessId,
      conversationId: conv.id,
      senderType: 'ai',
      text: notice,
      deliveryStatus: noticeRes.ok ? 'sent' : 'failed',
      deliveryError: noticeRes.ok ? undefined : noticeRes.error,
      idempotencyKey: noticeRes.externalMessageId,
      providerUsed: 'platform_ai',
      createdAt: noticeAt,
    });
    if (noticeRes.ok) conv.lastMessage = notice;
    conv.updatedAt = noticeAt;
    inbox.updatedAt = noticeAt;
    changed = true;
  }
  if (changed && !params.skipInboxSave) {
    await saveBusinessMessengerInboxMerged(inbox);
  }
  return result;
}

async function generateMessengerAiReply(params: {
  businessId: string;
  systemInstruction: string;
  userPrompt: string;
  conversationHistory: { role: 'user' | 'model'; text: string }[];
  source: string;
}): Promise<{ ok: boolean; text?: string; providerUsed: string; error?: string }> {
  const assigned = await runAssignedBusinessAiChat({
    businessId: params.businessId,
    systemInstruction: params.systemInstruction,
    userPrompt: params.userPrompt,
    conversationHistory: params.conversationHistory,
    // Webhook path: no retries, so one slow provider cannot exhaust the
    // Worker request/background budget (≈30s) or block the Meta 200 response.
    maxRetries: 0,
  }).catch(
    (): {
      configured: boolean;
      ok: false;
      text?: string;
      providerId?: BusinessAiProviderId;
      error?: string;
      errorClass?: string;
    } => ({
      configured: false,
      ok: false,
    })
  );
  if (assigned.ok && assigned.text) {
    return {
      ok: true,
      text: assigned.text,
      providerUsed: assigned.providerId || 'business_ai',
    };
  }

  // Use only the assigned provider plus at most one fallback (platform AI).
  // Do not try every provider/key one by one — that exhausts the Worker subrequest budget.
  const aiResult = await runPlatformAiChat({
    businessId: params.businessId,
    systemInstruction: params.systemInstruction,
    userPrompt: params.userPrompt,
    conversationHistory: params.conversationHistory,
    requestType: 'auto_reply',
    source: params.source,
    maxRetries: 0,
    // Only skip the assigned provider when it was rate-limited (429), so the
    // fallback uses a different provider instead of the exhausted one. For other
    // failures the platform route may still use that provider safely.
    skipProviderIds:
      assigned.configured &&
      assigned.providerId &&
      assigned.errorClass === 'RATE_LIMIT_OR_QUOTA'
        ? [assigned.providerId]
        : undefined,
  });
  if (aiResult.ok && aiResult.text) {
    return { ok: true, text: aiResult.text, providerUsed: 'platform_ai' };
  }
  return {
    ok: false,
    providerUsed: 'platform_ai',
    error:
      aiResult.error || assigned.error || 'AI service unavailable for auto-reply.',
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DRAFT_ORDER_STATUSES = ['new', 'ready_for_approval', 'awaiting_confirmation'];

export function orderIdForConversation(conversationId: string): string {
  return `ord_conv_${conversationId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
}

/** Pure mapping from a server-priced conversation draft to an orders row. */
export function buildOrderRowFromDraft(params: {
  businessId: string;
  conv: Conversation;
  draft: ConversationOrderDraft;
  orderCode: string;
  updatedAt: string;
}): Record<string, unknown> {
  const { conv, draft } = params;
  return {
    id: orderIdForConversation(conv.id),
    store_id: params.businessId,
    order_code: params.orderCode,
    customer_name: draft.customerName || conv.customerName || '',
    phone: draft.phone || conv.customerPhone || '',
    customer_address: draft.address || '',
    delivery_area: draft.wilaya || '',
    channel: conv.channel,
    items: [
      {
        productId: draft.productId,
        productName: draft.productName,
        sku: draft.sku,
        ...(draft.variant ? { variant: draft.variant } : {}),
        quantity: draft.quantity,
        unitPrice: draft.unitPrice,
      },
    ],
    subtotal: draft.subtotal,
    delivery_fee: draft.deliveryFee,
    total: draft.total,
    status:
      params.autoConfirm && draft.readyForApproval ? 'confirmed' : draft.readyForApproval ? 'ready_for_approval' : 'new',
    ai_extracted: true,
    updated_at: params.updatedAt,
  };
}

/**
 * Saves the AI-built order draft into the store's orders list (Supabase) so the
 * merchant sees it in Orders without pressing any button. One row per conversation:
 * later messages update the same draft, and merchant decisions (approved/rejected/
 * delivered...) are never overwritten.
 */
function logOrderSync(payload: Record<string, unknown>): void {
  try {
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ event: 'messenger_order_draft_sync', ...payload }));
  } catch {
    // Logging must never break replies.
  }
}

async function syncOrderDraftToOrders(params: {
  businessId: string;
  conv: Conversation;
  draft: ConversationOrderDraft | undefined;
  autoConfirm?: boolean;
}): Promise<{ ok: boolean; confirmed: boolean; status?: string; reason?: string }> {
  const draft = params.draft;
  if (!draft) {
    logOrderSync({ businessId: params.businessId, conversationId: params.conv.id, ok: true, reason: 'no_draft' });
    return { ok: true, confirmed: false, reason: 'no_draft' };
  }
  const ordersCollection = `businesses/${params.businessId}/orders`;
  const productsCollection = `businesses/${params.businessId}/products`;
  const orderId = orderIdForConversation(params.conv.id);
  const now = new Date().toISOString();
  try {
    const existing = await getServerDoc<Record<string, unknown>>(ordersCollection, orderId);
    const existingStatus = existing?.status ? String(existing.status) : '';
    if (existingStatus && !DRAFT_ORDER_STATUSES.includes(existingStatus)) {
      logOrderSync({
        businessId: params.businessId,
        conversationId: params.conv.id,
        orderId,
        ok: true,
        status: existingStatus,
        reason: 'existing_final_status_not_overwritten',
      });
      return { ok: true, confirmed: existingStatus === 'confirmed', status: existingStatus, reason: 'existing_final_status' };
    }

    let effectiveAutoConfirm =
      params.autoConfirm === true &&
      draft.readyForApproval &&
      (!existingStatus || DRAFT_ORDER_STATUSES.includes(existingStatus));

    // Auto-confirm: decrement stock in Firestore atomically (optimistic concurrency).
    let stockDecremented = false;
    let previousStock: number | null = null;
    let previousAvailable: boolean | null = null;
    let lowStockAlert: { productId: string; productName: string; stockQuantity: number } | null = null;
    if (effectiveAutoConfirm) {
      const productRef = await getServerDocWithUpdateTime<Record<string, unknown>>(
        productsCollection,
        draft.productId
      );
      const currentStock = Number(productRef?.data?.stockQuantity);
      const currentAvailable = productRef?.data?.available !== false;
      if (!productRef || !Number.isFinite(currentStock) || currentStock < draft.quantity) {
        effectiveAutoConfirm = false;
      } else {
        previousStock = currentStock;
        previousAvailable = currentAvailable;
        const nextStock = currentStock - draft.quantity;
        const ok = await setServerDocWithPrecondition(
          productsCollection,
          draft.productId,
          {
            ...(productRef.data || {}),
            stockQuantity: nextStock,
            available: nextStock > 0,
            updatedAt: now,
          },
          productRef.updateTime
        );
        if (!ok) effectiveAutoConfirm = false;
        else {
          stockDecremented = true;
          if (nextStock <= 5) {
            lowStockAlert = {
              productId: draft.productId,
              productName:
                draft.productName || (productRef.data?.name as string) || draft.productId,
              stockQuantity: nextStock,
            };
          }
        }
      }
    }

    const orderCode =
      (existing?.orderCode ? String(existing.orderCode) : '') || `OP-${Date.now().toString().slice(-6)}`;

    const status = effectiveAutoConfirm
      ? 'confirmed'
      : draft.readyForApproval
      ? 'ready_for_approval'
      : 'new';

    const orderDoc: Record<string, unknown> = {
      id: orderId,
      businessId: params.businessId,
      orderCode,
      customerName: draft.customerName || params.conv.customerName || '',
      phone: draft.phone || params.conv.customerPhone || '',
      address: draft.address || '',
      wilaya: draft.wilaya || '',
      channel: params.conv.channel,
      items: [
        {
          productId: draft.productId,
          productName: draft.productName,
          sku: draft.sku,
          ...(draft.variant ? { variant: draft.variant } : {}),
          quantity: draft.quantity,
          unitPrice: draft.unitPrice,
        },
      ],
      subtotal: draft.subtotal,
      deliveryFee: draft.deliveryFee,
      total: draft.total,
      status,
      conversationId: params.conv.id,
      aiExtracted: true,
      updatedAt: now,
      ...(existing?.createdAt ? {} : { createdAt: now }),
    };
    if (existing?.createdAt) orderDoc.createdAt = existing.createdAt;

    let finalWriteOk = false;
    try {
      await setServerDoc(ordersCollection, orderId, orderDoc);
      finalWriteOk = true;
    } catch {
      finalWriteOk = false;
    }

          if (!finalWriteOk) {
      logOrderSync({ businessId: params.businessId, conversationId: params.conv.id, orderId, ok: false, reason: 'order_write_failed' });
      // Revert stock decrement if order write failed.
      if (stockDecremented && previousStock !== null) {
        await setServerDoc(productsCollection, draft.productId, {
          ...(await getServerDoc<Record<string, unknown>>(productsCollection, draft.productId)) || {},
          stockQuantity: previousStock,
          available: previousAvailable !== false,
          updatedAt: now,
        }).catch(() => {});
      }
      return { ok: false, confirmed: false };
    }

    // Alert only after the order write succeeded. A rolled-back stock decrement
    // must never create a low-stock notification.
    if (effectiveAutoConfirm && stockDecremented && lowStockAlert) {
      await notifyStoreLowStock({
        businessId: params.businessId,
        productId: lowStockAlert.productId,
        productName: lowStockAlert.productName,
        stockQuantity: lowStockAlert.stockQuantity,
        eventKey: `auto_confirm:${now}:${lowStockAlert.stockQuantity}:${draft.quantity}`,
      }).catch(() => {});
    }

    logOrderSync({
      businessId: params.businessId,
      conversationId: params.conv.id,
      orderId,
      ok: true,
      status,
      autoConfirmCandidate: params.autoConfirm === true,
      autoConfirmed: effectiveAutoConfirm && finalWriteOk,
      stockDecremented,
      missingFields: draft.missingFields,
    });
    return { ok: true, confirmed: effectiveAutoConfirm && finalWriteOk, status };
  } catch (err) {
    logOrderSync({
      businessId: params.businessId,
      conversationId: params.conv.id,
      orderId,
      ok: false,
      reason: 'exception',
      error: err instanceof Error ? err.message : String(err),
    });
    return { ok: false, confirmed: false, reason: 'exception' };
  }
}


async function maybeNotifyOrderDraft(params: {
  businessId: string;
  conv: Conversation;
  memory: ConversationMemory;
  draftBecameReady: boolean;
  language: Language;
}): Promise<void> {
  const draft = params.memory.orderDraft;
  if (!draft || !draft.readyForApproval) return;
  const sig = orderDraftSignature(draft);
  if (params.memory.lastNotifiedDraftSignature === sig) return;
  params.memory.lastNotifiedDraftSignature = sig;
  await saveConversationMemory(params.memory).catch(() => {});
  await notifyStoreDraftReady({
    businessId: params.businessId,
    conversationId: params.conv.id,
    orderId: orderIdForConversation(params.conv.id),
    customerName: params.conv.customerName,
    phone: draft.phone,
    summary: describeOrderDraft(draft, params.language),
    signature: sig,
    language: params.language,
  }).catch(() => {});
}

function buildFallbackKnowledge(businessId: string, pageName: string): BusinessKnowledge {
  return {
    businessId,
    businessName: pageName || 'Store',
    description: '',
    contactPhone: '',
    contactEmail: '',
    workingHours: 'Not specified',
    deliveryPolicy: 'Please check with the store owner for delivery details.',
    returnsPolicy: 'Standard store return policy applies.',
    refundPolicy: 'Standard store refund policy applies.',
    customInstructions:
      'If product availability, prices, or policies are not explicitly listed, do NOT invent them — politely tell the customer you will check with the store owner.',
    supportedLanguages: ['ar', 'fr', 'en'],
    faqs: [],
    updatedAt: new Date().toISOString(),
  };
}

export interface MessengerWebhookOptions {
  origin?: string;
  /** When provided (Cloudflare Worker executionCtx.waitUntil), the AI reply runs after the 200 response. */
  waitUntil?: (task: Promise<unknown>) => void;
  /** Called after each background reply stage so webhook diagnostics can be recorded. */
  onBackgroundDone?: (summary: WebhookProcessingSummary) => void | Promise<void>;
  /**
   * Worker mode: hand the reply to a separate invocation so Meta gets a fast 200
   * response and the AI reply is not cut off by Meta's webhook timeout.
   */
  deferReply?: (task: {
    businessId: string;
    conversationId: string;
    origin: string;
    watchdogDelayMs: number;
  }) => Promise<void> | void;
}

export async function processMetaMessengerWebhookPayload(
  payload: MetaWebhookPayload,
  options?: MessengerWebhookOptions
): Promise<WebhookProcessingSummary> {
  const publicBaseUrl = resolvePublicBaseUrl(options?.origin);
  const summary: WebhookProcessingSummary = {
    processedMessages: 0,
    deduplicatedEvents: 0,
    ignoredEchoes: 0,
    unmappedPages: [],
    businessIds: [],
    aiRepliesSent: 0,
    aiRepliesSkipped: 0,
    errors: [],
  };

  if (!payload || payload.object !== 'page' || !Array.isArray(payload.entry)) {
    return summary;
  }

  for (const entry of payload.entry) {
    const pageId = String(entry?.id || '').trim();
    if (!pageId) continue;

    const connection = await findConnectionByPageId('messenger', pageId);
    if (!connection) {
      summary.unmappedPages.push(pageId);
      continue;
    }

    const businessId = connection.businessId;
    if (!summary.businessIds.includes(businessId)) summary.businessIds.push(businessId);
    const messagingList = Array.isArray(entry.messaging) ? entry.messaging : [];

    for (const evt of messagingList) {
      if (evt.message?.is_echo) {
        summary.ignoredEchoes += 1;
        continue;
      }

      const senderPsid = String(evt.sender?.id || '').trim();
      if (!senderPsid || senderPsid === pageId) {
        summary.ignoredEchoes += 1;
        continue;
      }

      const attachments = Array.isArray(evt.message?.attachments) ? evt.message.attachments : [];
      const firstAudio = attachments.find((a) => a?.type === 'audio' && a?.payload?.url);
      const firstImage = attachments.find((a) => a?.type === 'image' && a?.payload?.url);

      let rawText =
        evt.message?.text?.trim() ||
        evt.postback?.title?.trim() ||
        evt.postback?.payload?.trim() ||
        (attachments.length > 0
          ? `[Customer sent ${attachments[0]?.type || 'attachment'}]`
          : '');

      if (!rawText) continue;

      const mid = evt.message?.mid || evt.postback?.mid;
      const fallbackHash = await sha1HexShort(
        `${pageId}:${senderPsid}:${evt.timestamp || ''}:${rawText}`
      );
      const eventKey = mid ? `messenger:mid:${mid}` : `messenger:evt:${fallbackHash}`;

      // Atomic claim before any work: concurrent Worker executions and Meta retries
      // for the same event cannot both process it. Terminal events stay deduplicated.
      const claim = await claimWebhookEvent(eventKey);
      if (!claim.claimed) {
        summary.deduplicatedEvents += 1;
        continue;
      }

      let inbox = await getBusinessMessengerInbox(businessId);
      const latestConn = await getChannelConnectionRecord(businessId, 'messenger');
      const storeCtx = await getStoreContext(businessId);

      let voiceTranscription: string | undefined;
      let transcriptionStatus: 'transcribed' | 'failed' | 'unavailable' | undefined;
      // Transcribe incoming audio attachment before saving customer message
      if (firstAudio?.payload?.url) {
        const downloadedAudio = await fetchSafeRemoteAttachment(firstAudio.payload.url, {
          expectedKind: 'audio',
          maxBytes: 5 * 1024 * 1024,
          timeoutMs: 10000,
        });
        if (downloadedAudio.ok && downloadedAudio.base64 && downloadedAudio.mimeType) {
          const sttRes = await transcribeVoiceAudio({
            businessId,
            audioBase64: downloadedAudio.base64,
            mimeType: downloadedAudio.mimeType,
            languageHint: storeCtx?.language,
          });
          if (sttRes.ok && (sttRes.result?.normalizedText || sttRes.result?.text)) {
            const transcriptText = sttRes.result.normalizedText || sttRes.result.text || '';
            voiceTranscription = transcriptText;
            transcriptionStatus = 'transcribed';
            rawText = evt.message?.text?.trim()
              ? `${evt.message.text.trim()}\n[Voice Note]: ${transcriptText}`
              : `[Voice Note]: ${transcriptText}`;
          } else {
            if (sttRes.error) summary.errors.push(`Voice note transcription failed: ${sttRes.error}`);
            transcriptionStatus = sttRes.error ? 'failed' : 'unavailable';
            rawText = evt.message?.text?.trim()
              ? `${evt.message.text.trim()}\n[Voice Note could not be transcribed automatically]`
              : '[Customer sent audio — automatic transcription unavailable]';
          }
        } else {
          transcriptionStatus = 'unavailable';
          if (downloadedAudio.error) {
            summary.errors.push(`Voice note download failed: ${downloadedAudio.error}`);
          }
        }
      }

      const existingConv = inbox.conversations.find(
        (c) => c.channel === 'messenger' && c.externalParticipantId === senderPsid
      );

      let profileName: string | undefined;
      if (!existingConv) {
        const prof = await fetchFacebookSenderProfile({ businessId, senderPsid });
        profileName = prof.fullName;
      }

      const customer = upsertMessengerCustomer(inbox, businessId, senderPsid, profileName);
      const conv = getOrCreateMessengerConversation(inbox, businessId, customer, senderPsid);
      const nowIso = evt.timestamp
        ? new Date(evt.timestamp > 1e12 ? evt.timestamp : evt.timestamp * 1000).toISOString()
        : new Date().toISOString();

      const customerMsg: Message = {
        id: `msg_${Date.now()}_${randomHex(3)}`,
        businessId,
        conversationId: conv.id,
        senderType: 'customer',
        text: rawText,
        deliveryStatus: 'delivered',
        idempotencyKey: eventKey,
        ...(firstAudio
          ? {
              mediaType: 'audio' as const,
              mediaUrl: firstAudio.payload?.url,
              transcription: voiceTranscription,
              transcriptionStatus: transcriptionStatus || 'unavailable',
            }
          : !firstAudio && firstImage
          ? { mediaType: 'image' as const, mediaUrl: firstImage.payload?.url }
          : {}),
        createdAt: nowIso,
      };

      const alreadyStored = conv.messages.some((m) => m.idempotencyKey === eventKey);
      if (!alreadyStored) {
        conv.messages.push(customerMsg);
        conv.lastMessage = customerMsg.text;
        conv.unreadCount += 1;
        conv.status = 'open';
        conv.updatedAt = new Date().toISOString();
        inbox.updatedAt = conv.updatedAt;
        // Fresh customer message: clear old reply errors and arm the auto-retry
        // watchdog (attempt 1 becomes due if the deferred reply never starts).
        const queuedAtMs = Date.now();
        conv.processingStep = 'queued';
        delete conv.processingStartedAt;
        conv.processingUpdatedAt = new Date(queuedAtMs).toISOString();
        delete conv.processingError;
        delete conv.lastError;
        delete conv.lastErrorCode;
        delete conv.autoReplyLastAttemptAt;
        conv.autoReplyRetries = 1;
        conv.autoReplyNextAttemptAt = new Date(
          queuedAtMs + getMessengerReplyWatchdogDelayMs()
        ).toISOString();
        if (!isReplyLockActive(conv, queuedAtMs)) clearReplyLock(conv);
        inbox.conversations.sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        await saveBusinessMessengerInboxMerged(inbox);
      }
      summary.processedMessages += 1;
      // Record the terminal result at every exit below. A crash leaves the claim
      // 'claimed' so Meta can retry after the stale window; a completed event is
      // never processed twice (no duplicate replies or duplicate orders).
      let eventFinalized = false;
      const markEventHandled = async (result: {
        status: 'done' | 'failed';
        replyDelivery?: 'sent' | 'failed' | 'skipped' | 'none';
        note?: string;
      }) => {
        if (eventFinalized) return;
        eventFinalized = true;
        await completeWebhookEvent(eventKey, result).catch(() => {});
      };
      const customerMessageIndex = conv.messages.findIndex((m) => m.idempotencyKey === eventKey);
      const alreadyReplied =
        alreadyStored &&
        customerMessageIndex >= 0 &&
        conv.messages
          .slice(customerMessageIndex + 1)
          .some(
            (m) =>
              (m.senderType === 'ai' || m.senderType === 'human') &&
              m.deliveryStatus !== 'failed'
          );
      if (alreadyReplied) {
        await markEventHandled({ status: 'done', replyDelivery: 'skipped', note: 'already_replied' });
        continue;
      }

      // Worker mode: queue the reply in its own invocation and answer Meta now.
      // If queueing fails, continue inline so the message is still answered.
      if (options?.deferReply) {
        try {
          await options.deferReply({
            businessId,
            conversationId: conv.id,
            origin: publicBaseUrl,
            watchdogDelayMs: getMessengerReplyWatchdogDelayMs(),
          });
          summary.deferredReplies = (summary.deferredReplies || 0) + 1;
          continue;
        } catch (err) {
          summary.errors.push(
            `Reply queue failed: ${err instanceof Error ? err.message : 'unknown error'}`
          );
        }
      }

      // Everything after storing the customer message runs in this stage. In the
      // Cloudflare Worker it is handed to executionCtx.waitUntil so Meta gets a fast
      // 200 response; in tests/local dev it is awaited inline.
      const runReplyStage = async (): Promise<void> => {
        try {
        const markStep = async (step: string, error?: string) => {
          conv.processingStep = step;
          if (step === 'started') {
            // Inline processing owns the reply now; stop pending auto retries.
            delete conv.autoReplyRetries;
            delete conv.autoReplyNextAttemptAt;
          }
          if (step === 'started' || !conv.processingStartedAt) {
            conv.processingStartedAt = new Date().toISOString();
          }
          conv.processingUpdatedAt = new Date().toISOString();
          if (error) conv.processingError = error;
          else if (step === 'completed' || step === 'failed') {
            // keep processingError for failed
          } else {
            conv.processingError = undefined;
          }
          await saveBusinessMessengerInboxMerged(inbox).catch(() => {});
        };
        await markStep('started');
        // The per-channel switch (Integrations → Messenger / Inbox) is the consent for
        // Messenger auto-replies. New stores start with workspace.aiSettings.enabled=false
        // (AI Employee page toggle), so that workspace flag must NOT silently block a
        // channel the store owner explicitly switched on.
        const aiEnabledGlobal = latestConn ? latestConn.aiAutoReplyEnabled !== false : false;

        if (!aiEnabledGlobal || conv.aiPaused) {
          const code: MessengerReplyReasonCode = !aiEnabledGlobal ? 'ai_channel_off' : 'ai_paused';
          const skipReason = formatMessengerReplyReasonAr(code);
          conv.lastError = skipReason;
          conv.lastErrorCode = code;
          conv.processingStep = code;
          conv.processingUpdatedAt = new Date().toISOString();
          await saveBusinessMessengerInboxMerged(inbox);
          if (code === 'ai_paused') {
            const lastCustomer = [...conv.messages].reverse().find((m) => m.senderType === 'customer');
            await notifyStoreHumanNeeded({
              businessId,
              conversationId: conv.id,
              customerName: conv.customerName,
              reason: 'ai_paused',
              messageId: lastCustomer?.id,
            }).catch(() => {});
          }
            summary.skipReason = skipReason;
            summary.aiRepliesSkipped += 1;
            await markEventHandled({ status: 'done', replyDelivery: 'skipped', note: code });
            return;
        }

        conv.processingStep = 'subscription_check';
        conv.processingUpdatedAt = new Date().toISOString();
        const subscriptionCheck = await enforceBusinessSubscription(businessId, 'ai_reply');
        if (!subscriptionCheck.allowed) {
          const detail =
            subscriptionCheck.errorMessage ||
            `AI reply blocked by subscription (${subscriptionCheck.reasonCode}).`;
          const code = mapSubscriptionFailureCode(subscriptionCheck.reasonCode);
          conv.lastError = formatMessengerReplyReasonAr(code, detail);
          conv.lastErrorCode = code;
          conv.processingStep = code;
          conv.processingUpdatedAt = new Date().toISOString();
          await saveBusinessMessengerInboxMerged(inbox);
          if (/quota|حد|daily|limit/i.test(`${subscriptionCheck.reasonCode || ''} ${detail}`)) {
            await notifyStoreAiQuota({ businessId, reason: detail }).catch(() => {});
          }
          summary.aiRepliesSkipped += 1;
          summary.errors.push(detail);
          summary.skipReason = conv.lastError;
          await markEventHandled({ status: 'done', replyDelivery: 'skipped', note: code });
          return;
        }

        let visualSearchContext: string | undefined;
        if (firstImage?.payload?.url) {
          const downloadedImage = await fetchSafeRemoteAttachment(firstImage.payload.url, {
            expectedKind: 'image',
            maxBytes: 4 * 1024 * 1024,
            timeoutMs: 10000,
          });
          if (downloadedImage.ok && downloadedImage.base64 && downloadedImage.mimeType) {
            const categories = Array.from(
              new Set((storeCtx?.products ?? []).map((p) => p.category).filter(Boolean))
            );
            const visionRes = await analyzeCustomerImage({
              businessId,
              imageBase64: downloadedImage.base64,
              mimeType: downloadedImage.mimeType,
              catalogCategories: categories,
            });
            if (visionRes.ok && visionRes.attributes) {
              const visualMatch = matchCatalogProductsByVisualAttributes(
                storeCtx?.products ?? [],
                visionRes.attributes,
                {
                  maxResults: storeCtx?.aiSettings?.maxRecommendations ?? 3,
                  hideOutOfStock: storeCtx?.aiSettings?.hideOutOfStockRecommendations !== false,
                  showPrices: storeCtx?.aiSettings?.showProductPrices !== false,
                }
              );
              const attrs = visionRes.attributes;
              const imageSummaryLines = [
                `Visual Product Search: Customer sent a photo. Analyzed image: category="${
                  attrs.category || 'unknown'
                }", colors=[${attrs.colors.join(', ')}]${
                  attrs.description ? `, description="${attrs.description}"` : ''
                }.`,
                visualMatch.promptContext,
              ];
              visualSearchContext = imageSummaryLines.join('\n');
            } else {
              if (visionRes.error) summary.errors.push(`Image recognition failed: ${visionRes.error}`);
              visualSearchContext =
                'Visual Product Search: Customer sent an image, but automatic image recognition is unavailable right now. Do NOT guess the product; politely ask the customer for the product name or code.';
            }
          } else {
            if (downloadedImage.error) summary.errors.push(`Customer image download failed: ${downloadedImage.error}`);
          }
        }

        const knowledge =
          storeCtx?.knowledge || buildFallbackKnowledge(businessId, connection.accountName);
        const conversationLanguage: Language =
          storeCtx?.language || storeCtx?.aiSettings?.defaultLanguage || 'ar';
        // Persistent conversation memory + server-priced order draft survive restarts.
        let conversationMemoryContext = '';
        let autoConfirmThisOrder = false;
        let orderDraftSaved: boolean | undefined;
        let orderDraftReady = false;
        let conversationMemoryRef: ConversationMemory | undefined;
        try {
          const memResult = await refreshConversationMemory({
            businessId,
            conversation: conv,
            products: storeCtx?.products,
            deliveryAreas: storeCtx?.deliveryAreas,
          });
          const customerMsgIndex = conv.messages.findIndex((m) => m.id === customerMsg.id);
          const previousAiMessage = conv.messages
            .slice(0, customerMsgIndex >= 0 ? customerMsgIndex : conv.messages.length)
            .reverse()
            .find((m) => m.senderType === 'ai' && m.deliveryStatus !== 'failed')?.text;
          const autoConfirmCandidate = canAutoConfirmOrder({
            settings: storeCtx?.aiSettings,
            draft: memResult.memory.orderDraft,
            products: storeCtx?.products,
            deliveryAreas: storeCtx?.deliveryAreas,
            customerConfirmed: hasExplicitOrderConfirmation(rawText),
            previousAiMessage,
          });
          const syncResult = await syncOrderDraftToOrders({
            businessId,
            conv,
            draft: memResult.memory.orderDraft,
            autoConfirm: autoConfirmCandidate,
          });
          orderDraftReady = Boolean(memResult.memory.orderDraft?.readyForApproval);
          orderDraftSaved = memResult.memory.orderDraft ? syncResult.ok : undefined;
          conversationMemoryRef = memResult.memory;
          autoConfirmThisOrder = autoConfirmCandidate && syncResult.confirmed;
          conversationMemoryContext = buildConversationMemoryPrompt(
            memResult.memory,
            Boolean(storeCtx?.aiSettings?.autoConfirmOrders)
          );
          if (!autoConfirmThisOrder) {
            await maybeNotifyOrderDraft({
              businessId,
              conv,
              memory: memResult.memory,
              draftBecameReady: memResult.draftBecameReady,
              language: conversationLanguage,
            });
          }
        } catch (err) {
          // Memory is best-effort and must never block the reply. If we could not
          // confirm the draft was saved, the AI must not claim it was saved.
          orderDraftSaved = false;
          try {
            // eslint-disable-next-line no-console
            console.log(
              JSON.stringify({
                event: 'messenger_order_draft_failed',
                businessId,
                conversationId: conv.id,
                error: err instanceof Error ? err.message : String(err),
              })
            );
          } catch {
            // ignore
          }
        }
        const recentHistory = conv.messages
          .slice(0, -1)
          .filter((m) => m.deliveryStatus !== 'failed' && Boolean(m.text?.trim()))
          .slice(-8)
          .map((m) => ({
            role: (m.senderType === 'customer' ? 'user' : 'model') as 'user' | 'model',
            text: m.text,
          }));
        const systemInstruction = buildGroundedSystemInstruction({
          language: conversationLanguage,
          products: storeCtx?.products ?? [],
          knowledge,
          aiSettings: storeCtx?.aiSettings,
          deliveryAreas: storeCtx?.deliveryAreas,
          customerMessage: rawText,
          conversationHistory: recentHistory,
          visualSearchContext,
          conversationMemoryContext,
          autoConfirmThisReply: autoConfirmThisOrder,
          orderDraftSaved,
          orderDraftReady,
          conversationMemory: conversationMemoryRef,
        });

        await markStep('ai_generation');
        const aiResult = await generateMessengerAiReply({
          businessId,
          systemInstruction,
          userPrompt: rawText,
          conversationHistory: recentHistory,
          source: 'messenger_webhook',
        });

        if (!aiResult.ok || !aiResult.text) {
          const detail = aiResult.error || 'AI service unavailable for auto-reply.';
          conv.lastError = formatMessengerReplyReasonAr('ai_provider_failed', detail);
          conv.lastErrorCode = 'ai_provider_failed';
          conv.processingStep = 'ai_failed';
          conv.processingUpdatedAt = new Date().toISOString();
          await saveBusinessMessengerInboxMerged(inbox);
          await notifyStoreReplyFailed({
            businessId,
            conversationId: conv.id,
            customerName: conv.customerName,
            code: 'ai_provider_failed',
            detail,
            messageId: conv.messages[conv.messages.length - 1]?.id,
          }).catch(() => {});
          if (/quota|حد|daily|limit/i.test(detail)) {
            await notifyStoreAiQuota({ businessId, reason: detail }).catch(() => {});
          }
          summary.aiRepliesSkipped += 1;
          summary.errors.push(detail);
          // 'failed' lets a later Meta retry try the reply again (no send happened).
          await markEventHandled({ status: 'failed', replyDelivery: 'none', note: detail });
          return;
        }

        const showProductImages = storeCtx?.aiSettings?.showProductImages !== false;
        const replyText = ensureHonestOrderReply({
          replyText: ensureHonestPhotoReply({
            replyText: aiResult.text,
            customerMessage: rawText,
            products: storeCtx?.products,
            businessId,
            baseUrl: publicBaseUrl,
          }),
          customerMessage: rawText,
          autoConfirmThisOrder,
          orderDraftSaved,
        });
        await markStep('sending_reply');
        const sendOutcome = await recordAndSendMessengerReply({
          businessId,
          recipientPsid: senderPsid,
          conversationId: conv.id,
          text: replyText,
          senderType: 'ai',
          providerUsed: aiResult.providerUsed,
          explanation: visualSearchContext
            ? 'Automated Messenger reply grounded in visual catalog matching, store prices, and policies.'
            : 'Automated Messenger reply grounded in store products, prices, and policies.',
          replyToMessageId: customerMsg.id,
          inbox,
        });

        if (sendOutcome.ok) {
          summary.aiRepliesSent += 1;
          const imageOutcome = await sendRecommendedMessengerImages({
            businessId,
            recipientPsid: senderPsid,
            replyText,
            customerMessage: rawText,
            products: storeCtx?.products,
            showProductImages,
            inbox: sendOutcome.inbox,
            conversation: sendOutcome.conversation,
            baseUrl: publicBaseUrl,
            replyToMessageId: customerMsg.id,
          });
          summary.errors.push(...imageOutcome.errors);
          if (imageOutcome.errors.length > 0) {
            // Re-read to keep the image failure reason visible in summary.
            summary.skipReason = sendOutcome.conversation?.lastError || summary.skipReason;
          }
        } else if (sendOutcome.error) {
          summary.errors.push(sendOutcome.error);
        }
        if (sendOutcome.inbox) inbox = sendOutcome.inbox;
        if (sendOutcome.conversation) {
          // replace conv reference by mutating the captured variable is impossible;
          // instead copy fields onto the existing conv object.
          Object.assign(conv, sendOutcome.conversation);
        }
        await markStep(sendOutcome.ok ? 'completed' : 'send_failed');
        // A sent reply (or a definite Meta send failure) is terminal so a webhook
        // retry never sends the same AI response twice. Merchants can retry manually.
        await markEventHandled({
          status: 'done',
          replyDelivery: sendOutcome.ok ? 'sent' : 'failed',
          note: sendOutcome.ok ? undefined : sendOutcome.error,
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'Webhook reply processing failed.';
        try {
          conv.lastErrorCode = 'processing_interrupted';
          conv.lastError = formatMessengerReplyReasonAr('processing_interrupted', detail);
          conv.processingStep = 'interrupted';
          conv.processingError = detail;
          conv.processingUpdatedAt = new Date().toISOString();
          await saveBusinessMessengerInboxMerged(inbox);
        } catch {
          // Best effort; never mask the original error.
        }
        summary.aiRepliesSkipped += 1;
        summary.errors.push(detail);
        summary.skipReason = conv.lastError || detail;
        try {
          await markEventHandled({ status: 'failed', replyDelivery: 'none', note: detail });
        } catch {
          // Best effort.
        }
      }
      };

      if (options?.waitUntil) {
        const task = runReplyStage()
          .catch((err) => {
            summary.errors.push(
              err instanceof Error ? err.message : 'Webhook reply processing failed.'
            );
          })
          .finally(async () => {
            try {
              await options.onBackgroundDone?.(summary);
            } catch {
              // Diagnostics must never break webhook processing.
            }
          });
        options.waitUntil(task);
      } else {
        await runReplyStage();
      }
    }
  }

  return summary;
}

const retryInFlight = new Set<string>();

const RETRY_IN_PROGRESS_ERROR = 'A retry for this conversation is already in progress.';

export async function retryMessengerAiReply(params: {
  businessId: string;
  conversationId: string;
  origin?: string;
}): Promise<{
  ok: boolean;
  alreadyReplied?: boolean;
  text?: string;
  providerUsed?: string;
  error?: string;
  conversation?: Conversation;
}> {
  const retryKey = `${params.businessId}:${params.conversationId}`;
  if (retryInFlight.has(retryKey)) {
    return { ok: false, error: RETRY_IN_PROGRESS_ERROR };
  }
  retryInFlight.add(retryKey);
  let lockId: string | undefined;
  try {
    // Persisted lock works across Worker isolates: a manual retry must not run
    // while an automatic task is generating, and a stale lock expires on its own.
    const lockCandidate = await getBusinessMessengerInbox(params.businessId);
    const lockConv = lockCandidate.conversations.find((c) => c.id === params.conversationId);
    if (lockConv && isReplyLockActive(lockConv)) {
      return { ok: false, error: RETRY_IN_PROGRESS_ERROR };
    }
    if (lockConv) {
      lockId = setReplyLock(lockConv);
      await saveBusinessMessengerInboxMerged(lockCandidate);
    }
    return await retryMessengerAiReplyUnlocked(params);
  } finally {
    if (lockId) {
      // Release only our lock on the latest stored inbox so stale pre-retry state
      // (old errors/pending flags) is never written back over the new reply.
      try {
        const latestInbox = isLiveServerFirestoreConfigured()
          ? await loadFreshMessengerInbox(params.businessId)
          : await getBusinessMessengerInbox(params.businessId);
        const conv = latestInbox.conversations.find((c) => c.id === params.conversationId);
        if (conv && conv.replyLockId === lockId) {
          clearReplyLock(conv);
          await saveBusinessMessengerInboxMerged(latestInbox);
        }
      } catch {
        // Best-effort lock release; expiry covers a failure here.
      }
    }
    retryInFlight.delete(retryKey);
  }
}

async function retryMessengerAiReplyUnlocked(params: {
  businessId: string;
  conversationId: string;
  origin?: string;
  /** Skip non-essential work (memory, extra photos) to stay under the subrequest limit. */
  lean?: boolean;
}): Promise<{
  ok: boolean;
  alreadyReplied?: boolean;
  text?: string;
  providerUsed?: string;
  error?: string;
  conversation?: Conversation;
  inbox?: BusinessMessengerInbox;
}> {
  const inbox = await getBusinessMessengerInbox(params.businessId);
  const conv = inbox.conversations.find((c) => c.id === params.conversationId);
  if (!conv) return { ok: false, error: 'Conversation not found.', inbox };
  markSubrequestStep('reply_loaded');

  const leanRetry =
    params.lean === true ||
    isMessengerSubrequestLimitError(conv.processingError || conv.lastError || '');

  const unansweredIndexes = findUnansweredCustomerMessageIndexes(conv);
  if (unansweredIndexes.length === 0) {
    const hasAnyCustomer = conv.messages.some((m) => m.senderType === 'customer');
    if (!hasAnyCustomer) {
      return { ok: false, error: 'No customer message found in this conversation.' };
    }
    const alreadyReplied = true;
    const hadState = Boolean(
      conv.lastError ||
        conv.lastErrorCode ||
        conv.autoReplyRetries ||
        conv.autoReplyNextAttemptAt ||
        conv.replyLockId ||
        (conv.processingStep && conv.processingStep !== 'completed')
    );
    clearReplyAutoState(conv);
    if (hadState) await saveBusinessMessengerInboxMerged(inbox);
    return { ok: true, alreadyReplied, conversation: conv, inbox };
  }
  const lastCustomerIndex = unansweredIndexes[unansweredIndexes.length - 1];
  const firstUnansweredIndex = unansweredIndexes[0];

  // The caller already ran prefetchReplyDocuments before loading the inbox.
  markSubrequestStep('reply_prefetched');
  const [latestConn, storeCtx] = await Promise.all([
    getChannelConnectionRecord(params.businessId, 'messenger'),
    getStoreContext(params.businessId),
  ]);
  markSubrequestStep('reply_context_loaded');
  const aiEnabled = latestConn ? latestConn.aiAutoReplyEnabled !== false : false;
  if (!aiEnabled || conv.aiPaused) {
    const code: MessengerReplyReasonCode = !aiEnabled ? 'ai_channel_off' : 'ai_paused';
    const skipReason = formatMessengerReplyReasonAr(code);
    conv.lastError = skipReason;
    conv.lastErrorCode = code;
    conv.processingStep = code;
    conv.processingUpdatedAt = new Date().toISOString();
    await saveBusinessMessengerInboxMerged(inbox);
    if (code === 'ai_paused') {
      const lastCustomer = [...conv.messages].reverse().find((m) => m.senderType === 'customer');
      await notifyStoreHumanNeeded({
        businessId: params.businessId,
        conversationId: conv.id,
        customerName: conv.customerName,
        reason: 'ai_paused',
        messageId: lastCustomer?.id,
      }).catch(() => {});
    }
    return { ok: false, error: skipReason, conversation: conv, inbox };
  }

  const subscriptionCheck = await enforceBusinessSubscription(params.businessId, 'ai_reply');
  if (!subscriptionCheck.allowed) {
    const detail = subscriptionCheck.errorMessage || 'AI reply blocked by subscription.';
    const code = mapSubscriptionFailureCode(subscriptionCheck.reasonCode);
    const message = formatMessengerReplyReasonAr(code, detail);
    conv.lastError = message;
    conv.lastErrorCode = code;
    conv.processingStep = code;
    conv.processingUpdatedAt = new Date().toISOString();
    await saveBusinessMessengerInboxMerged(inbox);
    if (/quota|حد|daily|limit/i.test(`${subscriptionCheck.reasonCode || ''} ${detail}`)) {
      await notifyStoreAiQuota({ businessId: params.businessId, reason: detail }).catch(() => {});
    }
    return { ok: false, error: message, conversation: conv, inbox };
  }

  // The reply is really starting now: refresh the visible processing step and
  // drop the previous failure text until this attempt produces a new result.
  const startedIso = new Date().toISOString();
  conv.processingStep = 'generation';
  conv.processingStartedAt = startedIso;
  conv.processingUpdatedAt = startedIso;
  delete conv.processingError;
  delete conv.lastError;
  delete conv.lastErrorCode;

  const customerMsg = conv.messages[lastCustomerIndex];
  // Combine every still-unanswered customer message into one AI reply, so a
  // burst of messages is answered together instead of one-by-one.
  const unansweredCustomerMessages = unansweredIndexes.map((idx) => conv.messages[idx]);
  const combinedCustomerText =
    unansweredCustomerMessages.map((m) => m.text.trim()).join('\n') || customerMsg.text;
  const knowledge =
    storeCtx?.knowledge || buildFallbackKnowledge(params.businessId, latestConn?.accountName || '');
  const conversationLanguage: Language =
    storeCtx?.language || storeCtx?.aiSettings?.defaultLanguage || 'ar';
  let conversationMemoryContext = '';
  let autoConfirmThisOrder = false;
  let orderDraftSaved: boolean | undefined;
  let orderDraftReady = Boolean(conv.orderDraft?.readyForApproval);
  let conversationMemoryRef: ConversationMemory | undefined;
  if (!leanRetry) {
    try {
      const memResult = await refreshConversationMemory({
        businessId: params.businessId,
        conversation: conv,
        products: storeCtx?.products,
        deliveryAreas: storeCtx?.deliveryAreas,
      });
      const previousAiMessage = conv.messages
        .slice(0, lastCustomerIndex)
        .reverse()
        .find((m) => m.senderType === 'ai' && m.deliveryStatus !== 'failed')?.text;
      const customerConfirmed =
        hasExplicitOrderConfirmation(customerMsg.text) ||
        (unansweredCustomerMessages.length > 1 &&
          hasExplicitOrderConfirmation(combinedCustomerText));
      const autoConfirmCandidate = canAutoConfirmOrder({
        settings: storeCtx?.aiSettings,
        draft: memResult.memory.orderDraft,
        products: storeCtx?.products,
        deliveryAreas: storeCtx?.deliveryAreas,
        customerConfirmed,
        previousAiMessage,
      });
      const syncResult = await syncOrderDraftToOrders({
        businessId: params.businessId,
        conv,
        draft: memResult.memory.orderDraft,
        autoConfirm: autoConfirmCandidate,
      });
      orderDraftReady = Boolean(memResult.memory.orderDraft?.readyForApproval);
      orderDraftSaved = memResult.memory.orderDraft ? syncResult.ok : undefined;
      conversationMemoryRef = memResult.memory;
      autoConfirmThisOrder = autoConfirmCandidate && syncResult.confirmed;

      conversationMemoryContext = buildConversationMemoryPrompt(
        memResult.memory,
        Boolean(storeCtx?.aiSettings?.autoConfirmOrders)
      );
      if (!autoConfirmThisOrder) {
        await maybeNotifyOrderDraft({
          businessId: params.businessId,
          conv,
          memory: memResult.memory,
          draftBecameReady: memResult.draftBecameReady,
          language: conversationLanguage,
        });
      }
    } catch (err) {
      // Memory is best-effort and must never block the reply.
      orderDraftSaved = false;
      try {
        // eslint-disable-next-line no-console
        console.log(
          JSON.stringify({
            event: 'messenger_order_draft_failed',
            businessId: params.businessId,
            conversationId: params.conversationId,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      } catch {
        // ignore
      }
    }
  }
  const recentHistory = conv.messages
    .slice(0, firstUnansweredIndex >= 0 ? firstUnansweredIndex : lastCustomerIndex)
    .filter((m) => m.deliveryStatus !== 'failed' && Boolean(m.text?.trim()))
    .slice(-8)
    .map((m) => ({
      role: (m.senderType === 'customer' ? 'user' : 'model') as 'user' | 'model',
      text: m.text,
    }));
  const systemInstruction = buildGroundedSystemInstruction({
    language: conversationLanguage,
    products: storeCtx?.products ?? [],
    knowledge,
    aiSettings: storeCtx?.aiSettings,
    deliveryAreas: storeCtx?.deliveryAreas,
    customerMessage: combinedCustomerText,
    conversationHistory: recentHistory,
    conversationMemoryContext,
    autoConfirmThisReply: autoConfirmThisOrder,
    orderDraftSaved,
    orderDraftReady,
    conversationMemory: conversationMemoryRef,
  });

  const aiResult = await generateMessengerAiReply({
    businessId: params.businessId,
    systemInstruction,
    userPrompt: combinedCustomerText,
    conversationHistory: recentHistory,
    source: 'messenger_retry',
  });
  markSubrequestStep('reply_ai_generated');
  if (!aiResult.ok || !aiResult.text) {
    const err = aiResult.error || 'AI service unavailable for auto-reply.';
    conv.lastError = formatMessengerReplyReasonAr('ai_provider_failed', err);
    conv.lastErrorCode = 'ai_provider_failed';
    conv.processingStep = 'ai_failed';
    conv.processingError = err;
    conv.processingUpdatedAt = new Date().toISOString();
    await saveBusinessMessengerInboxMerged(inbox);
    await notifyStoreReplyFailed({
      businessId: params.businessId,
      conversationId: conv.id,
      customerName: conv.customerName,
      code: 'ai_provider_failed',
      detail: err,
      messageId: conv.messages[lastCustomerIndex]?.id,
    }).catch(() => {});
    if (/quota|حد|daily|limit/i.test(err)) {
      await notifyStoreAiQuota({ businessId: params.businessId, reason: err }).catch(() => {});
    }
    return { ok: false, error: err, conversation: conv, inbox };
  }

  const recipientPsid = conv.externalParticipantId || '';
  const showProductImages = storeCtx?.aiSettings?.showProductImages !== false;
  const publicBaseUrl = resolvePublicBaseUrl(params.origin);
  const replyText = ensureHonestOrderReply({
    replyText: ensureHonestPhotoReply({
      replyText: aiResult.text,
      customerMessage: combinedCustomerText,
      products: storeCtx?.products,
      businessId: params.businessId,
      baseUrl: publicBaseUrl,
    }),
    customerMessage: combinedCustomerText,
    autoConfirmThisOrder,
    orderDraftSaved,
  });

  // Final duplicate guard: another invocation may have sent the reply while this
  // one was generating. Never send a second AI reply for the same message.
  const freshInbox = await getBusinessMessengerInbox(params.businessId);
  const freshConv = freshInbox.conversations.find((c) => c.id === params.conversationId);
  if (freshConv) {
    const freshUnanswered = findUnansweredCustomerMessageIndexes(freshConv);
    if (freshUnanswered.length === 0) {
      clearReplyAutoState(freshConv);
      await saveBusinessMessengerInboxMerged(freshInbox);
      return { ok: true, alreadyReplied: true, conversation: freshConv, inbox: freshInbox };
    }
  }

  conv.processingStep = 'sending_reply';
  conv.processingUpdatedAt = new Date().toISOString();
  const sendOutcome = await recordAndSendMessengerReply({
    businessId: params.businessId,
    recipientPsid,
    conversationId: conv.id,
    text: replyText,
    senderType: 'ai',
    providerUsed: aiResult.providerUsed,
    explanation: 'Automated Messenger reply regenerated for the latest customer message.',
    replyToMessageId: customerMsg.id,
    inbox,
    skipInboxSave: true,
  });
  markSubrequestStep('reply_sent');
  const finalInbox = sendOutcome.inbox || inbox;
  const finalConv = sendOutcome.conversation || conv;
  let imageErrors: string[] = [];
  if (sendOutcome.ok && recipientPsid) {
    const imageOutcome = await sendRecommendedMessengerImages({
      businessId: params.businessId,
      recipientPsid,
      replyText,
      customerMessage: combinedCustomerText,
      products: storeCtx?.products,
      showProductImages,
      inbox: finalInbox,
      conversation: finalConv,
      baseUrl: publicBaseUrl,
      replyToMessageId: customerMsg.id,
      maxImages: leanRetry ? 1 : 3,
      skipInboxSave: true,
    });
    imageErrors = imageOutcome.errors;
  }
  markSubrequestStep('reply_images_done');
  if (sendOutcome.ok) {
    // Text was delivered; keep an image error visible but never re-send the text.
    const imageErrorCode = /^image_/.test(finalConv.lastErrorCode || '')
      ? finalConv.lastErrorCode
      : undefined;
    const imageErrorText = imageErrorCode ? finalConv.lastError : undefined;
    clearReplyAutoState(finalConv);
    if (imageErrorCode) {
      finalConv.lastErrorCode = imageErrorCode;
      if (imageErrorText) finalConv.lastError = imageErrorText;
    }
    await saveBusinessMessengerInboxMerged(finalInbox);
  } else {
    finalConv.processingStep = 'send_failed';
    finalConv.processingError = sendOutcome.error || 'Messenger send failed.';
    finalConv.processingUpdatedAt = new Date().toISOString();
    // Do not save here: processMessengerReplyTask persists the failed state and
    // schedules the retry in one merged save to stay under the subrequest limit.
  }
  return {
    ok: sendOutcome.ok,
    text: aiResult.text,
    providerUsed: aiResult.providerUsed,
    error: sendOutcome.error || imageErrors[0],
    conversation: finalConv,
    inbox: finalInbox,
  };
}

/**
 * Runs one automatic Messenger reply task and guards it with the persisted lock.
 * On a retryable failure it schedules the next bounded retry; when replies were
 * already sent it stops so the customer never gets a duplicate answer.
 */
export async function processMessengerReplyTask(params: {
  businessId: string;
  conversationId: string;
  origin?: string;
  attempt: number;
  kind: MessengerReplyTaskKind;
  /** Skip non-essential work (memory, extra photos) to stay under the subrequest limit. */
  lean?: boolean;
  scheduleTask?: (task: MessengerReplyTaskScheduleInput) => Promise<void> | void;
  retryDelaysMs?: number[];
  /** Internal recursion guard: how many newer customer messages this invocation may answer. */
  round?: number;
}): Promise<MessengerReplyTaskResult> {
  const attempt = Math.max(0, Math.min(10, Math.floor(Number(params.attempt) || 0)));
  // Prefetch all reply documents in one :batchGet before reading the inbox.
  await prefetchReplyDocuments(params.businessId, params.conversationId);
  let inbox = await getBusinessMessengerInbox(params.businessId);
  const conv = inbox.conversations.find((c) => c.id === params.conversationId);
  if (!conv) return { ok: false, error: 'Conversation not found.', attempt };

  const unanswered = findUnansweredCustomerMessageIndexes(conv);
  if (unanswered.length === 0) {
    const hasAnyCustomer = conv.messages.some((m) => m.senderType === 'customer');
    if (!hasAnyCustomer) {
      return { ok: false, error: 'No customer message found in this conversation.', attempt };
    }
    clearReplyAutoState(conv);
    await saveBusinessMessengerInboxMerged(inbox);
    return { ok: true, alreadyReplied: true, attempt, conversation: conv };
  }

  const nowMs = Date.now();
  const retryDelays = getMessengerAutoRetryDelaysMs(params.retryDelaysMs);
  const schedule = async (task: MessengerReplyTaskScheduleInput): Promise<boolean> => {
    if (!params.scheduleTask) return false;
    try {
      // Make the saved failure state visible to the next invocation before queueing it.
      await flushFirestoreRequestSession().catch(() => {});
      await params.scheduleTask(task);
      return true;
    } catch {
      return false;
    }
  };

  // Another invocation is generating/sending right now. Do not queue a delayed
  // watchdog inside waitUntil: the running invocation releases the lock right
  // after it sends and immediately answers any newer unanswered customer message.
  // If it dies, the persisted autoReplyNextAttemptAt still lets the inbox sweep resume.
  if (isReplyLockActive(conv, nowMs)) {
    return {
      ok: false,
      skipped: true,
      error: 'A reply is already running for this conversation.',
      attempt,
      conversation: conv,
    };
  }

  // A newer retry is already queued for this message: do not start a parallel one.
  // Watchdog and scheduled retry tasks can arrive together; only the highest
  // queued attempt may run so the retry cap really bounds the AI calls.
  const queuedAt = conv.autoReplyNextAttemptAt ? Date.parse(conv.autoReplyNextAttemptAt) : NaN;
  const queuedAttempt = Math.floor(Number(conv.autoReplyRetries) || 0);
  if (
    attempt > 0 &&
    ((Number.isFinite(queuedAt) && queuedAt > nowMs + 500) || queuedAttempt > attempt)
  ) {
    return { ok: false, skipped: true, error: 'A retry is already scheduled.', attempt, conversation: conv };
  }

  if (attempt > MESSENGER_MAX_AUTO_REPLIES) {
    clearReplyLock(conv);
    delete conv.autoReplyNextAttemptAt;
    conv.processingStep = 'failed';
    conv.processingUpdatedAt = new Date(nowMs).toISOString();
    await saveBusinessMessengerInboxMerged(inbox);
    return {
      ok: false,
      retryable: false,
      exhausted: true,
      error: conv.lastError || 'Automatic reply retries were exhausted.',
      attempt,
      conversation: conv,
    };
  }

  const leanRetry =
    params.lean === true || isMessengerSubrequestLimitError(conv.processingError || conv.lastError || '');
  const startedIso = new Date(nowMs).toISOString();
  setReplyLock(conv, nowMs);
  // Recovery marker: if this invocation dies mid-run (host kill or subrequest
  // limit), the inbox sweep resumes the task after the reply lock expires.
  conv.autoReplyNextAttemptAt = new Date(nowMs + REPLY_LOCK_TTL_MS + 2_000).toISOString();
  conv.autoReplyRetries = attempt > 0 ? attempt : 1;
  conv.autoReplyLastAttemptAt = startedIso;
  conv.processingStep = 'generation';
  conv.processingStartedAt = startedIso;
  conv.processingUpdatedAt = startedIso;
  delete conv.processingError;
  delete conv.lastError;
  delete conv.lastErrorCode;
  await saveBusinessMessengerInboxMerged(inbox);
  // Persist the reply lock once before AI generation so a duplicate invocation
  // cannot generate/send a second reply. Final state is committed once at the end.
  await flushFirestoreRequestSession().catch(() => {});

  let result: { ok: boolean; alreadyReplied?: boolean; error?: string; conversation?: Conversation };
  try {
    result = await retryMessengerAiReplyUnlocked({
      businessId: params.businessId,
      conversationId: params.conversationId,
      origin: params.origin,
      lean: leanRetry,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Reply processing failed.';
    conv.lastErrorCode = 'processing_interrupted';
    conv.lastError = formatMessengerReplyReasonAr('processing_interrupted', detail);
    conv.processingStep = 'interrupted';
    conv.processingError = detail;
    conv.processingUpdatedAt = new Date().toISOString();
    await saveBusinessMessengerInboxMerged(inbox).catch(() => {});
    result = { ok: false, error: detail };
  }

  markSubrequestStep('reply_task_result');
  if (result.inbox) inbox = result.inbox;
  // Use the conversation returned by the reply step when available: it carries
  // the real failure code/conversation state, not the stale pre-generation object.
  const currentConv =
    result.conversation ||
    inbox.conversations.find((c) => c.id === params.conversationId) ||
    conv;
  if (result.ok) {
    // retryMessengerAiReplyUnlocked already cleared the lock and saved the final
    // state merged with the latest stored inbox. Release is committed now so the
    // next message's task (or our own immediate follow-up) sees the fresh inbox.
    await flushFirestoreRequestSession().catch(() => {});
    const round = params.round || 0;
    if (round < 2) {
      try {
        // The final merged save refreshed the held inbox in place with any
        // concurrently-arrived customer messages; the cached inbox is enough.
        const latestInbox = await getBusinessMessengerInbox(params.businessId);
        const latestConv = latestInbox.conversations.find((c) => c.id === params.conversationId);
        if (latestConv && findUnansweredCustomerMessageIndexes(latestConv).length > 0) {
          // A newer customer message arrived while we were generating/sending.
          // Answer it immediately in this same invocation, without any long delay.
          return await processMessengerReplyTask({
            ...params,
            attempt: 0,
            kind: 'reply',
            round: round + 1,
          });
        }
      } catch {
        // Follow-up check is best-effort; the persisted pending state covers a failure.
      }
    }
    return {
      ok: true,
      alreadyReplied: result.alreadyReplied,
      attempt,
      conversation: result.conversation || currentConv,
    };
  }

  const errorDetail =
    result.error || currentConv.processingError || currentConv.lastError || 'AI reply failed.';
  if (currentConv.lastErrorCode && NON_RETRYABLE_REPLY_CODES.has(currentConv.lastErrorCode)) {
    clearReplyLock(currentConv);
    delete currentConv.autoReplyRetries;
    delete currentConv.autoReplyNextAttemptAt;
    currentConv.processingStep = currentConv.lastErrorCode;
    currentConv.processingUpdatedAt = new Date().toISOString();
    await saveBusinessMessengerInboxMerged(inbox);
    return {
      ok: false,
      retryable: false,
      error: errorDetail,
      attempt,
      conversation: currentConv,
    };
  }
  if (!currentConv.lastError || !currentConv.lastErrorCode) {
    currentConv.lastErrorCode = 'processing_interrupted';
    currentConv.lastError = formatMessengerReplyReasonAr('processing_interrupted', errorDetail);
    currentConv.processingStep = 'interrupted';
    currentConv.processingError = errorDetail;
    currentConv.processingUpdatedAt = new Date().toISOString();
  }
  clearReplyLock(currentConv);

  if (attempt >= MESSENGER_MAX_AUTO_REPLIES) {
    delete currentConv.autoReplyNextAttemptAt;
    currentConv.processingStep = 'failed';
    currentConv.processingError = currentConv.processingError || errorDetail;
    currentConv.processingUpdatedAt = new Date().toISOString();
    await saveBusinessMessengerInboxMerged(inbox);
    return {
      ok: false,
      retryable: true,
      exhausted: true,
      error: errorDetail,
      attempt,
      conversation: currentConv,
    };
  }

  const nextAttempt = attempt + 1;
  const delayMs = retryDelays[Math.min(attempt, retryDelays.length - 1)] ?? 5_000;
  currentConv.autoReplyRetries = nextAttempt;
  currentConv.autoReplyNextAttemptAt = new Date(Date.now() + delayMs).toISOString();
  currentConv.processingStep = 'auto_retry_scheduled';
  currentConv.processingUpdatedAt = new Date().toISOString();
  await saveBusinessMessengerInboxMerged(inbox).catch(() => {});
  const nextTask: MessengerReplyTaskScheduleInput = { kind: 'reply', attempt: nextAttempt, delayMs };
  const scheduled = await schedule(nextTask);
  // autoReplyNextAttemptAt was already persisted by the save above, so no extra
  // inbox save is needed when scheduling fails; the inbox sweep resumes it.
  return {
    ok: false,
    retryable: true,
    error: errorDetail,
    attempt,
    scheduled: scheduled ? nextTask : undefined,
    conversation: currentConv,
  };
}


export type IncomingMetaChannel = 'instagram' | 'whatsapp';

export interface MetaChannelWebhookResult {
  ok: true;
  channel: IncomingMetaChannel;
  status: 'processed' | 'partial' | 'deduplicated' | 'unsupported' | 'unmapped';
  processed: boolean;
  processedMessages: number;
  unsupportedEvents: number;
  deduplicatedEvents: number;
  ignoredEchoes: number;
  unmappedAccounts: string[];
  errors: string[];
  reason?: string;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asCleanString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function webhookTimestampToIso(value: unknown): string {
  const numeric = typeof value === 'number' ? value : Number(asCleanString(value));
  if (Number.isFinite(numeric) && numeric > 0) {
    return new Date(numeric > 1e12 ? numeric : numeric * 1000).toISOString();
  }
  return new Date().toISOString();
}

function extractInstagramMessageText(evt: UnknownRecord): string {
  const message = asRecord(evt.message);
  const postback = asRecord(evt.postback);
  const direct =
    asCleanString(message.text) ||
    asCleanString(postback.title) ||
    asCleanString(postback.payload);
  if (direct) return direct;
  const attachments = asArray(message.attachments);
  if (attachments.length > 0) {
    const first = asRecord(attachments[0]);
    return `[Customer sent ${asCleanString(first.type) || 'attachment'}]`;
  }
  return '';
}

function extractWhatsAppMessageText(msg: UnknownRecord): string {
  const type = asCleanString(msg.type).toLowerCase();
  if (type === 'text') {
    return asCleanString(asRecord(msg.text).body);
  }
  if (type === 'button') {
    const button = asRecord(msg.button);
    return asCleanString(button.text) || asCleanString(button.payload);
  }
  if (type === 'interactive') {
    const interactive = asRecord(msg.interactive);
    const reply =
      asRecord(interactive.button_reply).title || asRecord(interactive.list_reply).title;
    return asCleanString(reply);
  }
  if (type === 'image') {
    const image = asRecord(msg.image);
    return asCleanString(image.caption) || '[Customer sent an image]';
  }
  if (type === 'audio') return '[Customer sent an audio message]';
  if (type === 'video') {
    const video = asRecord(msg.video);
    return asCleanString(video.caption) || '[Customer sent a video]';
  }
  if (type === 'document') {
    const doc = asRecord(msg.document);
    return asCleanString(doc.caption) || `[Customer sent a document${doc.filename ? `: ${asCleanString(doc.filename)}` : ''}]`;
  }
  if (type === 'sticker') return '[Customer sent a sticker]';
  if (type === 'location') {
    const loc = asRecord(msg.location);
    const label = asCleanString(loc.name) || asCleanString(loc.address);
    return label ? `[Customer shared a location: ${label}]` : '[Customer shared a location]';
  }
  return '';
}

async function appendIncomingChannelMessage(params: {
  businessId: string;
  channel: IncomingMetaChannel;
  participantId: string;
  displayName?: string;
  phone?: string;
  text: string;
  eventKey: string;
  createdAt: string;
}): Promise<void> {
  const inbox = await getBusinessMessengerInbox(params.businessId);
  const customer = upsertMessengerCustomer(
    inbox,
    params.businessId,
    params.participantId,
    params.displayName,
    params.channel,
    params.phone
  );
  const conv = getOrCreateMessengerConversation(
    inbox,
    params.businessId,
    customer,
    params.participantId,
    params.channel
  );
  const customerMsg: Message = {
    id: `msg_${Date.now()}_${randomHex(3)}`,
    businessId: params.businessId,
    conversationId: conv.id,
    senderType: 'customer',
    text: params.text,
    deliveryStatus: 'delivered',
    idempotencyKey: params.eventKey,
    createdAt: params.createdAt,
  };
  conv.messages.push(customerMsg);
  conv.lastMessage = customerMsg.text;
  conv.unreadCount += 1;
  conv.status = 'open';
  conv.updatedAt = new Date().toISOString();
  inbox.updatedAt = conv.updatedAt;
  inbox.conversations.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  await saveBusinessMessengerInboxMerged(inbox);
}

function buildChannelWebhookResult(
  channel: IncomingMetaChannel,
  summary: {
    processedMessages: number;
    unsupportedEvents: number;
    deduplicatedEvents: number;
    ignoredEchoes: number;
    unmappedAccounts: Set<string>;
    errors: string[];
  }
): MetaChannelWebhookResult {
  const unmappedAccounts = Array.from(summary.unmappedAccounts);
  const processed = summary.processedMessages > 0;
  let status: MetaChannelWebhookResult['status'];
  let reason: string | undefined;

  if (processed) {
    status =
      summary.unsupportedEvents > 0 || unmappedAccounts.length > 0 || summary.errors.length > 0
        ? 'partial'
        : 'processed';
  } else if (
    summary.deduplicatedEvents > 0 &&
    summary.unsupportedEvents === 0 &&
    unmappedAccounts.length === 0 &&
    summary.ignoredEchoes === 0
  ) {
    status = 'deduplicated';
    reason = 'All incoming message events were already processed.';
  } else if (unmappedAccounts.length > 0 && summary.unsupportedEvents === 0) {
    status = 'unmapped';
    reason = 'No connected merchant matches the webhook account ID; message was not stored.';
  } else {
    status = 'unsupported';
    reason =
      'Webhook did not contain any supported incoming message event; nothing was stored in a merchant inbox.';
  }

  return {
    ok: true,
    channel,
    status,
    processed,
    processedMessages: summary.processedMessages,
    unsupportedEvents: summary.unsupportedEvents,
    deduplicatedEvents: summary.deduplicatedEvents,
    ignoredEchoes: summary.ignoredEchoes,
    unmappedAccounts,
    errors: summary.errors,
    ...(reason ? { reason } : {}),
  };
}

export async function processMetaChannelWebhookPayload(
  channel: IncomingMetaChannel,
  payload: unknown
): Promise<MetaChannelWebhookResult> {
  const body = asRecord(payload);
  const summary = {
    processedMessages: 0,
    unsupportedEvents: 0,
    deduplicatedEvents: 0,
    ignoredEchoes: 0,
    unmappedAccounts: new Set<string>(),
    errors: [] as string[],
  };

  if (channel === 'instagram') {
    if (asCleanString(body.object) !== 'instagram') {
      summary.unsupportedEvents += 1;
      return buildChannelWebhookResult(channel, summary);
    }

    const entries = asArray(body.entry);
    if (entries.length === 0) {
      summary.unsupportedEvents += 1;
      return buildChannelWebhookResult(channel, summary);
    }

    for (const rawEntry of entries) {
      const entry = asRecord(rawEntry);
      const entryId = asCleanString(entry.id);
      const events = asArray(entry.messaging);
      if (events.length === 0) {
        summary.unsupportedEvents += 1;
        continue;
      }

      for (const rawEvent of events) {
        const event = asRecord(rawEvent);
        const message = asRecord(event.message);
        const postback = asRecord(event.postback);
        const hasMessage = Boolean(event.message && typeof event.message === 'object');
        const hasPostback = Boolean(event.postback && typeof event.postback === 'object');

        if (message.is_echo === true) {
          summary.ignoredEchoes += 1;
          continue;
        }
        if (!hasMessage && !hasPostback) {
          // Read receipts, reactions, and other non-message events are not inbox messages.
          summary.unsupportedEvents += 1;
          continue;
        }

        const accountId = asCleanString(asRecord(event.recipient).id) || entryId;
        const senderId = asCleanString(asRecord(event.sender).id);
        if (!accountId || !senderId) {
          summary.unsupportedEvents += 1;
          continue;
        }
        if (senderId === accountId) {
          summary.ignoredEchoes += 1;
          continue;
        }

        const connection = await findConnectionByPageId('instagram', accountId);
        if (!connection) {
          summary.unmappedAccounts.add(accountId);
          continue;
        }

        const text = extractInstagramMessageText(event);
        if (!text) {
          summary.unsupportedEvents += 1;
          continue;
        }

        const mid = asCleanString(message.mid) || asCleanString(postback.mid);
        const fallbackHash = await sha1HexShort(
          `${accountId}:${senderId}:${asCleanString(event.timestamp)}:${text}`
        );
        const eventKey = mid ? `instagram:mid:${mid}` : `instagram:evt:${fallbackHash}`;
        if (!(await registerWebhookEventId(eventKey))) {
          summary.deduplicatedEvents += 1;
          continue;
        }

        try {
          await appendIncomingChannelMessage({
            businessId: connection.businessId,
            channel: 'instagram',
            participantId: senderId,
            text,
            eventKey,
            createdAt: webhookTimestampToIso(event.timestamp),
          });
          summary.processedMessages += 1;
        } catch (err) {
          summary.errors.push(
            err instanceof Error ? err.message : 'Failed to store Instagram message in inbox.'
          );
        }
      }
    }

    return buildChannelWebhookResult(channel, summary);
  }

  if (asCleanString(body.object) !== 'whatsapp_business_account') {
    summary.unsupportedEvents += 1;
    return buildChannelWebhookResult(channel, summary);
  }

  const entries = asArray(body.entry);
  if (entries.length === 0) {
    summary.unsupportedEvents += 1;
    return buildChannelWebhookResult(channel, summary);
  }

  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    const changes = asArray(entry.changes);
    if (changes.length === 0) {
      summary.unsupportedEvents += 1;
      continue;
    }

    for (const rawChange of changes) {
      const change = asRecord(rawChange);
      if (asCleanString(change.field) !== 'messages') {
        summary.unsupportedEvents += 1;
        continue;
      }
      const value = asRecord(change.value);
      const phoneNumberId = asCleanString(asRecord(value.metadata).phone_number_id);
      const contacts = new Map<string, string>();
      for (const rawContact of asArray(value.contacts)) {
        const contact = asRecord(rawContact);
        const waId = asCleanString(contact.wa_id);
        const profileName = asCleanString(asRecord(contact.profile).name);
        if (waId && profileName) contacts.set(waId, profileName);
      }

      const statuses = asArray(value.statuses);
      // Delivery/read status callbacks are not incoming customer messages.
      summary.unsupportedEvents += statuses.length;

      const messages = asArray(value.messages);
      if (messages.length === 0) {
        if (statuses.length === 0) summary.unsupportedEvents += 1;
        continue;
      }

      if (!phoneNumberId) {
        summary.unmappedAccounts.add('unknown_phone_number_id');
        continue;
      }
      const connection = await findConnectionByPageId('whatsapp', phoneNumberId);
      if (!connection) {
        summary.unmappedAccounts.add(phoneNumberId);
        continue;
      }

      for (const rawMessage of messages) {
        const message = asRecord(rawMessage);
        const senderId = asCleanString(message.from);
        if (!senderId) {
          summary.unsupportedEvents += 1;
          continue;
        }

        const text = extractWhatsAppMessageText(message);
        if (!text) {
          summary.unsupportedEvents += 1;
          continue;
        }

        const messageId = asCleanString(message.id);
        const fallbackHash = await sha1HexShort(
          `${phoneNumberId}:${senderId}:${asCleanString(message.timestamp)}:${text}`
        );
        const eventKey = messageId ? `whatsapp:msg:${messageId}` : `whatsapp:evt:${fallbackHash}`;
        if (!(await registerWebhookEventId(eventKey))) {
          summary.deduplicatedEvents += 1;
          continue;
        }

        try {
          await appendIncomingChannelMessage({
            businessId: connection.businessId,
            channel: 'whatsapp',
            participantId: senderId,
            displayName: contacts.get(senderId),
            phone: senderId.startsWith('+') ? senderId : `+${senderId}`,
            text,
            eventKey,
            createdAt: webhookTimestampToIso(message.timestamp),
          });
          summary.processedMessages += 1;
        } catch (err) {
          summary.errors.push(
            err instanceof Error ? err.message : 'Failed to store WhatsApp message in inbox.'
          );
        }
      }
    }
  }

  return buildChannelWebhookResult(channel, summary);
}

export async function processPendingMessengerReplies(params: {
  origin?: string;
  maxConversations?: number;
}): Promise<{ processed: number; pending: number; errors: string[] }> {
  const max = Math.max(1, Math.min(20, params.maxConversations || 5));
  const inboxes = await listServerCollectionDocs<BusinessMessengerInbox>(
    MESSENGER_INBOXES_COLLECTION,
    100
  ).catch(() => []);
  let processed = 0;
  let pending = 0;
  const errors: string[] = [];
  for (const inboxDoc of inboxes) {
    const businessId = inboxDoc.id;
    const inbox = inboxDoc.data;
    if (!inbox?.conversations?.length) continue;
    for (const conv of inbox.conversations) {
      if (findUnansweredCustomerMessageIndexes(conv).length === 0) continue;
      pending += 1;
      if (processed >= max) continue;
      try {
        const result = await processMessengerReplyTask({
          businessId,
          conversationId: conv.id,
          origin: params.origin,
          attempt: 0,
          kind: 'reply',
          lean: false,
        });
        if (result.ok) processed += 1;
        else if (result.error) errors.push(`${businessId}/${conv.id}: ${result.error}`);
      } catch (err) {
        errors.push(`${businessId}/${conv.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  await flushFirestoreRequestSession().catch(() => {});
  return { processed, pending, errors };
}
