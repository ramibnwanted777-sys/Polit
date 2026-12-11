import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AiSettings,
  BusinessKnowledge,
  Conversation,
  Customer,
  DeliveryArea,
  Language,
  Message,
  Product,
} from '../shared/types';
import {
  fetchFacebookSenderProfile,
  findConnectionByPageId,
  getChannelConnectionRecord,
  registerWebhookEventId,
  sendOfficialChannelMessage,
} from './channelAdapters';
import { recordMetaAiReplyResult, recordMetaWebhookEvent } from './metaConfigManager';
import { buildGroundedSystemInstruction, runPlatformAiChat } from './platformAiManager';
import { enforceBusinessSubscription } from './superAdminSystem';

const VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const STORE_CONTEXT_FILE = path.resolve(VAULT_DIR, 'store-context.json');
const MESSENGER_INBOX_FILE = path.resolve(VAULT_DIR, 'messenger-inbox.json');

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

const storeContexts = new Map<string, SyncedStoreContext>();
const messengerInboxes = new Map<string, BusinessMessengerInbox>();

function loadStoreContexts(): void {
  try {
    if (!fs.existsSync(STORE_CONTEXT_FILE)) return;
    const raw = fs.readFileSync(STORE_CONTEXT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as SyncedStoreContext[];
    if (!Array.isArray(parsed)) return;
    storeContexts.clear();
    for (const ctx of parsed) {
      if (ctx?.businessId) storeContexts.set(ctx.businessId, ctx);
    }
  } catch {
    // Graceful fallback
  }
}

function persistStoreContexts(): void {
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
    fs.writeFileSync(
      STORE_CONTEXT_FILE,
      JSON.stringify(Array.from(storeContexts.values()), null, 2),
      { mode: 0o600 }
    );
  } catch {
    // Ignore read-only filesystem edge cases
  }
}

function loadMessengerInboxes(): void {
  try {
    if (!fs.existsSync(MESSENGER_INBOX_FILE)) return;
    const raw = fs.readFileSync(MESSENGER_INBOX_FILE, 'utf8');
    const parsed = JSON.parse(raw) as BusinessMessengerInbox[];
    if (!Array.isArray(parsed)) return;
    messengerInboxes.clear();
    for (const inbox of parsed) {
      if (inbox?.businessId) messengerInboxes.set(inbox.businessId, inbox);
    }
  } catch {
    // Graceful fallback
  }
}

function persistMessengerInboxes(): void {
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
    fs.writeFileSync(
      MESSENGER_INBOX_FILE,
      JSON.stringify(Array.from(messengerInboxes.values()), null, 2),
      { mode: 0o600 }
    );
  } catch {
    // Ignore read-only filesystem edge cases
  }
}

loadStoreContexts();
loadMessengerInboxes();

export function resetMessengerServiceForTest(): void {
  storeContexts.clear();
  messengerInboxes.clear();
}

export function upsertStoreContext(ctx: SyncedStoreContext): void {
  storeContexts.set(ctx.businessId, {
    ...ctx,
    updatedAt: new Date().toISOString(),
  });
  persistStoreContexts();
}

export function updateStoreAiAutoReply(businessId: string, enabled: boolean): void {
  const existing = storeContexts.get(businessId);
  if (!existing) return;
  const now = new Date().toISOString();
  const nextSettings: AiSettings = existing.aiSettings
    ? {
        ...existing.aiSettings,
        enabled: enabled ? true : existing.aiSettings.enabled,
        autoReply: enabled,
        updatedAt: now,
      }
    : {
        businessId,
        enabled: true,
        autoReply: enabled,
        suggestedReplies: true,
        defaultLanguage: existing.language || 'ar',
        tone: 'friendly',
        maxResponseLength: 450,
        welcomeMessage: '',
        businessInstructions: '',
        restrictedSubjects: '',
        escalationRules: '',
        dailyMessageLimit: 500,
        maxTurns: 15,
        requireHumanApproval: true,
        updatedAt: now,
      };
  storeContexts.set(businessId, {
    ...existing,
    aiSettings: nextSettings,
    updatedAt: now,
  });
  persistStoreContexts();
}

export function getStoreContext(businessId: string): SyncedStoreContext | undefined {
  return storeContexts.get(businessId);
}

export function getBusinessMessengerInbox(businessId: string): BusinessMessengerInbox {
  let inbox = messengerInboxes.get(businessId);
  if (!inbox) {
    inbox = {
      businessId,
      customers: [],
      conversations: [],
      updatedAt: new Date().toISOString(),
    };
    messengerInboxes.set(businessId, inbox);
  }
  return inbox;
}

function upsertMessengerCustomer(
  inbox: BusinessMessengerInbox,
  businessId: string,
  senderPsid: string,
  displayName?: string
): Customer {
  const customerId = `cust_msg_${businessId}_${senderPsid}`;
  const now = new Date().toISOString();
  let customer = inbox.customers.find((c) => c.id === customerId);
  if (!customer) {
    customer = {
      id: customerId,
      businessId,
      fullName: displayName || `Messenger User #${senderPsid.slice(-4)}`,
      phone: '',
      channel: 'messenger',
      tags: ['messenger'],
      notes: `Facebook PSID: ${senderPsid}`,
      totalOrders: 0,
      confirmedSpending: 0,
      lastInteraction: now,
      createdAt: now,
      updatedAt: now,
    };
    inbox.customers.unshift(customer);
  } else {
    if (displayName && customer.fullName.startsWith('Messenger User #')) {
      customer.fullName = displayName;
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
  senderPsid: string
): Conversation {
  const convId = `conv_msg_${businessId}_${senderPsid}`;
  const now = new Date().toISOString();
  let conv = inbox.conversations.find((c) => c.id === convId);
  if (!conv) {
    conv = {
      id: convId,
      businessId,
      customerId: customer.id,
      customerName: customer.fullName,
      externalParticipantId: senderPsid,
      channel: 'messenger',
      status: 'open',
      priority: 'normal',
      aiPaused: false,
      unreadCount: 0,
      lastMessage: '',
      tags: ['messenger'],
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    inbox.conversations.unshift(conv);
  } else {
    conv.customerName = customer.fullName;
    conv.externalParticipantId = senderPsid;
  }
  return conv;
}

export function setMessengerConversationAiPaused(params: {
  businessId: string;
  conversationId: string;
  aiPaused: boolean;
  status?: 'open' | 'pending_human' | 'resolved';
}): Conversation | null {
  const inbox = getBusinessMessengerInbox(params.businessId);
  const conv = inbox.conversations.find((c) => c.id === params.conversationId);
  if (!conv) return null;
  conv.aiPaused = params.aiPaused;
  if (params.status) {
    conv.status = params.status;
  }
  conv.updatedAt = new Date().toISOString();
  inbox.updatedAt = conv.updatedAt;
  persistMessengerInboxes();
  return conv;
}

export function markMessengerConversationRead(params: {
  businessId: string;
  conversationId: string;
}): Conversation | null {
  const inbox = getBusinessMessengerInbox(params.businessId);
  const conv = inbox.conversations.find((c) => c.id === params.conversationId);
  if (!conv) return null;
  conv.unreadCount = 0;
  conv.updatedAt = new Date().toISOString();
  inbox.updatedAt = conv.updatedAt;
  persistMessengerInboxes();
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
}): Promise<{
  ok: boolean;
  message?: Message;
  conversation?: Conversation;
  error?: string;
}> {
  const sendRes = await sendOfficialChannelMessage({
    businessId: params.businessId,
    channel: 'messenger',
    recipientId: params.recipientPsid,
    text: params.text,
  });

  const inbox = getBusinessMessengerInbox(params.businessId);
  let conv =
    (params.conversationId
      ? inbox.conversations.find((c) => c.id === params.conversationId)
      : undefined) ||
    inbox.conversations.find((c) => c.externalParticipantId === params.recipientPsid);

  if (!conv) {
    const cust = upsertMessengerCustomer(inbox, params.businessId, params.recipientPsid);
    conv = getOrCreateMessengerConversation(inbox, params.businessId, cust, params.recipientPsid);
  }

  const now = new Date().toISOString();
  const msg: Message = {
    id: `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    businessId: params.businessId,
    conversationId: conv.id,
    senderType: params.senderType,
    text: params.text,
    deliveryStatus: sendRes.ok ? 'sent' : 'failed',
    deliveryError: sendRes.error,
    idempotencyKey: sendRes.externalMessageId,
    providerUsed: params.providerUsed,
    explanation: params.explanation,
    createdAt: now,
  };

  conv.messages.push(msg);
  conv.lastMessage = msg.text;
  conv.lastError = sendRes.ok ? undefined : sendRes.error;
  conv.unreadCount = 0;
  conv.updatedAt = now;
  inbox.updatedAt = now;

  // Move updated conversation to top
  inbox.conversations.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  persistMessengerInboxes();

  return {
    ok: sendRes.ok,
    message: msg,
    conversation: conv,
    error: sendRes.error,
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
    attachments?: { type?: string }[];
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
  aiRepliesSent: number;
  aiRepliesSkipped: number;
  errors: string[];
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

export async function processMetaMessengerWebhookPayload(
  payload: MetaWebhookPayload
): Promise<WebhookProcessingSummary> {
  const summary: WebhookProcessingSummary = {
    processedMessages: 0,
    deduplicatedEvents: 0,
    ignoredEchoes: 0,
    unmappedPages: [],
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

    const connection = findConnectionByPageId('messenger', pageId);
    if (!connection) {
      summary.unmappedPages.push(pageId);
      continue;
    }

    const businessId = connection.businessId;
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

      const rawText =
        evt.message?.text?.trim() ||
        evt.postback?.title?.trim() ||
        evt.postback?.payload?.trim() ||
        (evt.message?.attachments?.length
          ? `[Customer sent ${evt.message.attachments[0]?.type || 'attachment'}]`
          : '');

      if (!rawText) continue;

      const mid = evt.message?.mid || evt.postback?.mid;
      const fallbackHash = crypto
        .createHash('sha1')
        .update(`${pageId}:${senderPsid}:${evt.timestamp || ''}:${rawText}`)
        .digest('hex')
        .slice(0, 16);
      const eventKey = mid ? `messenger:mid:${mid}` : `messenger:evt:${fallbackHash}`;

      if (!registerWebhookEventId(eventKey)) {
        summary.deduplicatedEvents += 1;
        continue;
      }

      const inbox = getBusinessMessengerInbox(businessId);
      const existingConv = inbox.conversations.find(
        (c) => c.externalParticipantId === senderPsid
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
        id: `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        businessId,
        conversationId: conv.id,
        senderType: 'customer',
        text: rawText,
        deliveryStatus: 'delivered',
        idempotencyKey: eventKey,
        createdAt: nowIso,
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
      persistMessengerInboxes();
      summary.processedMessages += 1;
      recordMetaWebhookEvent({
        businessId,
        pageId,
        senderId: senderPsid,
        preview: rawText,
        signatureValid: true,
      });

      // Determine if OrderPilot AI auto-reply should run for this incoming customer message.
      // When Messenger channel AI auto-reply is ON and master AI is not disabled, do not block
      // on a stale initial aiSettings.autoReply === false value.
      const latestConn = getChannelConnectionRecord(businessId, 'messenger');
      const storeCtx = getStoreContext(businessId);
      const channelAiEnabled = latestConn ? latestConn.aiAutoReplyEnabled !== false : false;
      const storeMasterAiEnabled = !storeCtx?.aiSettings || storeCtx.aiSettings.enabled !== false;

      if (!channelAiEnabled || conv.aiPaused || !storeMasterAiEnabled) {
        const skipReason = conv.aiPaused
          ? 'AI auto-reply is paused for this specific conversation.'
          : !channelAiEnabled
          ? 'Messenger channel AI auto-reply toggle is OFF.'
          : 'Master AI Employee toggle is OFF.';
        summary.aiRepliesSkipped += 1;
        recordMetaAiReplyResult({
          businessId,
          ok: false,
          error: skipReason,
        });
        continue;
      }

      const subscriptionCheck = enforceBusinessSubscription(businessId, 'ai_reply');
      if (!subscriptionCheck.allowed) {
        const subErr = subscriptionCheck.errorMessage || 'Subscription quota or status prevented AI reply.';
        conv.lastError = subErr;
        persistMessengerInboxes();
        summary.aiRepliesSkipped += 1;
        recordMetaAiReplyResult({
          businessId,
          ok: false,
          error: subErr,
        });
        continue;
      }

      const knowledge =
        storeCtx?.knowledge || buildFallbackKnowledge(businessId, connection.accountName);
      const systemInstruction = buildGroundedSystemInstruction({
        language: storeCtx?.language || storeCtx?.aiSettings?.defaultLanguage || 'ar',
        products: storeCtx?.products ?? [],
        knowledge,
        aiSettings: storeCtx?.aiSettings,
        deliveryAreas: storeCtx?.deliveryAreas,
      });

      const aiResult = await runPlatformAiChat({
        businessId,
        systemInstruction,
        userPrompt: rawText,
      });

      if (!aiResult.ok || !aiResult.text) {
        const aiErr = aiResult.error || 'AI service unavailable for auto-reply.';
        conv.lastError = aiErr;
        persistMessengerInboxes();
        summary.aiRepliesSkipped += 1;
        if (aiResult.error) summary.errors.push(aiResult.error);
        recordMetaAiReplyResult({
          businessId,
          ok: false,
          error: aiErr,
        });
        continue;
      }

      const sendOutcome = await recordAndSendMessengerReply({
        businessId,
        recipientPsid: senderPsid,
        conversationId: conv.id,
        text: aiResult.text,
        senderType: 'ai',
        providerUsed: 'platform_ai',
        explanation:
          'Automated Messenger reply grounded in store products, prices, and policies.',
      });

      if (sendOutcome.ok) {
        summary.aiRepliesSent += 1;
        recordMetaAiReplyResult({ businessId, ok: true });
      } else {
        if (sendOutcome.error) summary.errors.push(sendOutcome.error);
        recordMetaAiReplyResult({
          businessId,
          ok: false,
          error: sendOutcome.error || 'Failed to send reply via Meta Graph API.',
        });
      }
    }
  }

  return summary;
}
