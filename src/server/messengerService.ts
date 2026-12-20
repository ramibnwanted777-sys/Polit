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
    inbox.conversations.find((c) => c.externalParticipantId === params.recipientPsid);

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
