import type {
  AiSettings,
  BusinessKnowledge,
  ChannelType,
  Conversation,
  Customer,
  DeliveryArea,
  Language,
  Message,
  Product,
} from '../shared/types';
import { matchCatalogProductsByVisualAttributes } from '../shared/visualSearch';
import {
  fetchFacebookSenderProfile,
  findConnectionByPageId,
  getChannelConnectionRecord,
  registerWebhookEventId,
  sendOfficialChannelMessage,
} from './channelAdapters';
import {
  getServerDoc,
  resetInMemoryServerStoreForTest,
  setServerDoc,
} from './firestoreRest';
import { buildGroundedSystemInstruction, runPlatformAiChat } from './platformAiManager';
import { analyzeProductImageWithGemini, fetchSafeRemoteAttachment } from './providers';
import { enforceBusinessSubscription } from './superAdminSystem';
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
  resetInMemoryServerStoreForTest();
}

export async function upsertStoreContext(ctx: SyncedStoreContext): Promise<void> {
  const next: SyncedStoreContext = {
    ...ctx,
    updatedAt: new Date().toISOString(),
  };
  await setServerDoc(STORE_CONTEXTS_COLLECTION, ctx.businessId, next);
  storeContextCache.set(ctx.businessId, {
    expiresAt: Date.now() + CONTEXT_CACHE_TTL_MS,
    data: next,
  });
}

export async function getStoreContext(businessId: string): Promise<SyncedStoreContext | undefined> {
  const cached = storeContextCache.get(businessId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }
  const doc = await getServerDoc<SyncedStoreContext>(STORE_CONTEXTS_COLLECTION, businessId);
  if (!doc || doc.businessId !== businessId) return undefined;
  storeContextCache.set(businessId, {
    expiresAt: Date.now() + CONTEXT_CACHE_TTL_MS,
    data: doc,
  });
  return doc;
}

export async function getBusinessMessengerInbox(
  businessId: string
): Promise<BusinessMessengerInbox> {
  const existing = await getServerDoc<BusinessMessengerInbox>(
    MESSENGER_INBOXES_COLLECTION,
    businessId
  );
  if (existing && existing.businessId === businessId) {
    return existing;
  }
  const empty: BusinessMessengerInbox = {
    businessId,
    customers: [],
    conversations: [],
    updatedAt: new Date().toISOString(),
  };
  return empty;
}

async function saveBusinessMessengerInbox(inbox: BusinessMessengerInbox): Promise<void> {
  await setServerDoc(MESSENGER_INBOXES_COLLECTION, inbox.businessId, inbox);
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
  await saveBusinessMessengerInbox(inbox);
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
  await saveBusinessMessengerInbox(inbox);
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

  const inbox = await getBusinessMessengerInbox(params.businessId);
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
  const msg: Message = {
    id: `msg_${Date.now()}_${randomHex(3)}`,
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

  inbox.conversations.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  await saveBusinessMessengerInbox(inbox);

  return {
    ok: sendRes.ok,
    message: msg,
    conversation: conv,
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

    const connection = await findConnectionByPageId('messenger', pageId);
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

      if (!(await registerWebhookEventId(eventKey))) {
        summary.deduplicatedEvents += 1;
        continue;
      }

      const [inbox, latestConn, storeCtx] = await Promise.all([
        getBusinessMessengerInbox(businessId),
        getChannelConnectionRecord(businessId, 'messenger'),
        getStoreContext(businessId),
      ]);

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
            rawText = evt.message?.text?.trim()
              ? `${evt.message.text.trim()}\n[Voice Note]: ${transcriptText}`
              : `[Voice Note]: ${transcriptText}`;
          } else {
            rawText = evt.message?.text?.trim()
              ? `${evt.message.text.trim()}\n[Voice Note could not be transcribed automatically]`
              : '[Customer sent audio — automatic transcription unavailable]';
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
      await saveBusinessMessengerInbox(inbox);
      summary.processedMessages += 1;

      const aiEnabledGlobal = latestConn ? latestConn.aiAutoReplyEnabled !== false : false;
      const aiSettingsEnabled =
        !storeCtx?.aiSettings ||
        (storeCtx.aiSettings.enabled !== false && storeCtx.aiSettings.autoReply !== false);

      if (!aiEnabledGlobal || conv.aiPaused || !aiSettingsEnabled) {
        summary.aiRepliesSkipped += 1;
        continue;
      }

      const subscriptionCheck = await enforceBusinessSubscription(businessId, 'ai_reply');
      if (!subscriptionCheck.allowed) {
        conv.lastError = subscriptionCheck.errorMessage;
        await saveBusinessMessengerInbox(inbox);
        summary.aiRepliesSkipped += 1;
        continue;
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
          const visionRes = await analyzeProductImageWithGemini({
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
            visualSearchContext = visualMatch.promptContext;
          } else {
            visualSearchContext =
              'Visual Product Search: Customer sent an image, but automatic visual matching failed or is unavailable. Do NOT guess the product; ask politely for the product name or code.';
          }
        }
      }

      const knowledge =
        storeCtx?.knowledge || buildFallbackKnowledge(businessId, connection.accountName);
      const systemInstruction = buildGroundedSystemInstruction({
        language: storeCtx?.language || storeCtx?.aiSettings?.defaultLanguage || 'ar',
        products: storeCtx?.products ?? [],
        knowledge,
        aiSettings: storeCtx?.aiSettings,
        deliveryAreas: storeCtx?.deliveryAreas,
        customerMessage: rawText,
        visualSearchContext,
      });

      const recentHistory = conv.messages
        .slice(0, -1)
        .filter((m) => m.deliveryStatus !== 'failed' && Boolean(m.text?.trim()))
        .slice(-8)
        .map((m) => ({
          role: (m.senderType === 'customer' ? 'user' : 'model') as 'user' | 'model',
          text: m.text,
        }));

      const aiResult = await runPlatformAiChat({
        businessId,
        systemInstruction,
        userPrompt: rawText,
        conversationHistory: recentHistory,
        requestType: 'auto_reply',
        source: 'messenger_webhook',
      });

      if (!aiResult.ok || !aiResult.text) {
        conv.lastError = aiResult.error || 'AI service unavailable for auto-reply.';
        await saveBusinessMessengerInbox(inbox);
        summary.aiRepliesSkipped += 1;
        if (aiResult.error) summary.errors.push(aiResult.error);
        continue;
      }

      const sendOutcome = await recordAndSendMessengerReply({
        businessId,
        recipientPsid: senderPsid,
        conversationId: conv.id,
        text: aiResult.text,
        senderType: 'ai',
        providerUsed: 'platform_ai',
        explanation: visualSearchContext
          ? 'Automated Messenger reply grounded in visual catalog matching, store prices, and policies.'
          : 'Automated Messenger reply grounded in store products, prices, and policies.',
      });

      if (sendOutcome.ok) {
        summary.aiRepliesSent += 1;
      } else if (sendOutcome.error) {
        summary.errors.push(sendOutcome.error);
      }
    }
  }

  return summary;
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
  await saveBusinessMessengerInbox(inbox);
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
