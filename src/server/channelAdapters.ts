import type { ChannelType } from '../shared/types';
import {
  decryptSecret,
  encryptSecret,
  type EncryptedSecret,
} from './cryptoVault';
import {
  createServerDocIfAbsent,
  deleteServerDoc,
  getServerDoc,
  getServerDocWithUpdateTime,
  listServerCollection,
  resetInMemoryServerStoreForTest,
  setServerDoc,
  setServerDocWithPrecondition,
} from './firestoreRest';
import { getEffectiveMetaCredentials } from './metaConfigManager';

export interface ChannelCredentialConfig {
  accessToken: string;
  pageOrPhoneId: string;
  appSecret?: string;
}

export type ChannelTokenStatus = 'valid' | 'expired' | 'permission_error' | 'error';

export interface StoredChannelConnection {
  businessId: string;
  channel: ChannelType;
  ownerUid?: string;
  pageOrPhoneId: string;
  accountName: string;
  encryptedAccessToken: EncryptedSecret;
  encryptedAppSecret?: EncryptedSecret;
  tokenStatus: ChannelTokenStatus;
  aiAutoReplyEnabled: boolean;
  webhookVerified: boolean;
  webhookSubscribedFields?: string[];
  lastCheckedAt?: string;
  lastError?: string;
  connectedAt: string;
  updatedAt: string;
}

export interface SanitizedChannelStatus {
  connected: boolean;
  businessId: string;
  channel: ChannelType;
  status: 'connected' | 'disconnected' | 'error';
  pageOrPhoneId: string;
  accountName: string;
  tokenStatus?: ChannelTokenStatus;
  aiAutoReplyEnabled: boolean;
  webhookVerified: boolean;
  lastCheckedAt?: string;
  lastError?: string;
  connectedAt?: string;
  updatedAt?: string;
}

const CHANNEL_CONNECTIONS_COLLECTION = 'channelConnections';
const WEBHOOK_EVENTS_COLLECTION = 'webhookEvents';
const WEBHOOK_DIAG_COLLECTION = 'webhookDiagnostics';
const MESSENGER_WEBHOOK_DIAG_DOC_ID = 'messenger';
const WEBHOOK_DIAG_MAX_ENTRIES = 40;

export type MessengerWebhookDiagStage =
  | 'verify_ok'
  | 'verify_failed'
  | 'app_secret_missing'
  | 'invalid_signature'
  | 'unmapped_page'
  | 'duplicate_event'
  | 'ignored_no_message'
  | 'message_stored_and_replied'
  | 'message_stored_reply_queued'
  | 'message_stored_ai_skipped'
  | 'message_stored_error'
  | 'processing_exception'
  | 'reply_task_done'
  | 'reply_task_skipped'
  | 'reply_task_error';

export interface MessengerWebhookDiagEntry {
  at: string;
  stage: MessengerWebhookDiagStage;
  signatureValid: boolean;
  pageIds: string[];
  businessIds?: string[];
  events?: number;
  processedMessages?: number;
  aiRepliesSent?: number;
  aiRepliesSkipped?: number;
  error?: string;
  conversationId?: string;
  note?: string;
  provider?: string;
}

// Stores the last few webhook deliveries for the Messenger channel so a store
// owner can see whether Meta reached the server and where processing stopped.
// Customer message text is never stored here.
export async function appendMessengerWebhookDiag(
  entry: Omit<MessengerWebhookDiagEntry, 'at'>
): Promise<void> {
  try {
    const existing = await getServerDoc<{ events?: MessengerWebhookDiagEntry[] }>(
      WEBHOOK_DIAG_COLLECTION,
      MESSENGER_WEBHOOK_DIAG_DOC_ID
    );
    const next: MessengerWebhookDiagEntry = {
      ...entry,
      at: new Date().toISOString(),
      pageIds: Array.isArray(entry.pageIds) ? entry.pageIds.slice(0, 5) : [],
      businessIds: Array.isArray(entry.businessIds) ? entry.businessIds.slice(0, 5) : undefined,
      error: entry.error ? entry.error.slice(0, 300) : undefined,
      note: entry.note ? entry.note.slice(0, 300) : undefined,
      conversationId: entry.conversationId ? entry.conversationId.slice(0, 160) : undefined,
      provider: entry.provider ? entry.provider.slice(0, 80) : undefined,
    };
    const events = [next, ...(Array.isArray(existing?.events) ? existing!.events : [])].slice(
      0,
      WEBHOOK_DIAG_MAX_ENTRIES
    );
    await setServerDoc(WEBHOOK_DIAG_COLLECTION, MESSENGER_WEBHOOK_DIAG_DOC_ID, { events });
  } catch {
    // Diagnostics must never break webhook processing.
  }
}

export async function getMessengerWebhookDiag(): Promise<MessengerWebhookDiagEntry[]> {
  try {
    const doc = await getServerDoc<{ events?: MessengerWebhookDiagEntry[] }>(
      WEBHOOK_DIAG_COLLECTION,
      MESSENGER_WEBHOOK_DIAG_DOC_ID
    );
    return Array.isArray(doc?.events) ? doc!.events : [];
  } catch {
    return [];
  }
}

// One diagnostics document is shared by every store, so each store must only
// see events that belong to it: its own mapped deliveries (by businessId, or
// legacy events by linked Page ID) plus app-level verification/signature logs
// and unmapped-Page events (no store owns them).
export function filterMessengerWebhookDiagForStore(
  events: MessengerWebhookDiagEntry[],
  businessId: string,
  pageId: string
): MessengerWebhookDiagEntry[] {
  return events.filter((event) => {
    if (Array.isArray(event.businessIds) && event.businessIds.length > 0) {
      return event.businessIds.includes(businessId);
    }
    const ids = Array.isArray(event.pageIds)
      ? event.pageIds.filter((id) => id && id !== '0')
      : [];
    if (ids.length === 0) return true;
    if (pageId && ids.includes(pageId)) return true;
    return event.stage === 'unmapped_page';
  });
}

export async function pruneMessengerWebhookDiag(
  shouldRemove: (entry: MessengerWebhookDiagEntry) => boolean
): Promise<number> {
  const existing = await getServerDoc<{ events?: MessengerWebhookDiagEntry[] }>(
    WEBHOOK_DIAG_COLLECTION,
    MESSENGER_WEBHOOK_DIAG_DOC_ID
  );
  const events = Array.isArray(existing?.events) ? existing!.events : [];
  const kept = events.filter((entry) => !shouldRemove(entry));
  const removed = events.length - kept.length;
  if (removed > 0) {
    await setServerDoc(WEBHOOK_DIAG_COLLECTION, MESSENGER_WEBHOOK_DIAG_DOC_ID, { events: kept });
  }
  return removed;
}

function connectionDocId(businessId: string, channel: ChannelType): string {
  return `${businessId.trim()}:${channel}`;
}

async function getMetaGraphVersion(): Promise<string> {
  const creds = await getEffectiveMetaCredentials();
  return creds.graphApiVersion || 'v21.0';
}

export function resetChannelStoresForTest(): void {
  channelConnectionCache.clear();
  channelCredsCache.clear();
  resetInMemoryServerStoreForTest();
}

export function classifyMetaApiError(
  status: number,
  rawBody: unknown
): { tokenStatus: ChannelTokenStatus; message: string } {
  const errObj =
    rawBody && typeof rawBody === 'object' && 'error' in rawBody
      ? (rawBody as { error?: { code?: number; error_subcode?: number; message?: string; type?: string } }).error
      : undefined;

  const code = Number(errObj?.code || 0);
  const subcode = Number(errObj?.error_subcode || 0);
  const metaMsg = errObj?.message ? String(errObj.message) : '';

  if (code === 190 || status === 401) {
    if (/postcard|between the .* and the payload|\bjwt\b/i.test(metaMsg)) {
      return {
        tokenStatus: 'expired',
        message:
          'The pasted Facebook Page Access Token is incomplete or contains extra characters. Copy the full access_token value from the me/accounts response and try again.',
      };
    }
    return {
      tokenStatus: 'expired',
      message:
        subcode === 463 || subcode === 467
          ? 'Facebook Page access token expired or was invalidated. Please reconnect your Facebook Page.'
          : metaMsg
          ? `Facebook token error: ${metaMsg}. Please reconnect your Facebook Page.`
          : 'Facebook Page access token is invalid or expired. Please reconnect your Page.',
    };
  }

  if (code === 10 || code === 200 || code === 230 || code === 294 || status === 403) {
    return {
      tokenStatus: 'permission_error',
      message: metaMsg
        ? `Meta permission required: ${metaMsg}`
        : 'Missing required Meta permission (pages_messaging / pages_manage_metadata) or Meta App Review approval.',
    };
  }

  if (code === 551 || code === 10903 || code === 2018278) {
    return {
      tokenStatus: 'valid',
      message:
        metaMsg ||
        'Recipient cannot receive Messenger replies right now (outside Meta 24-hour messaging window or user blocked messages).',
    };
  }

  if (/client[_ ]secret/i.test(metaMsg)) {
    return {
      tokenStatus: 'error',
      message:
        'Meta rejected the saved Meta App Secret. The Super Admin must copy the App Secret again from Meta Developers > App Settings > Basic (click Show), save it in Meta & Facebook API Settings, then run Test Meta API Connection again.',
    };
  }

  return {
    tokenStatus: 'error',
    message: metaMsg
      ? `Meta Graph API error (HTTP ${status}): ${metaMsg}`
      : `Meta Graph API returned HTTP ${status}.`,
  };
}

export async function saveChannelCredentials(
  businessId: string,
  channel: ChannelType,
  config: ChannelCredentialConfig & {
    ownerUid?: string;
    accountName?: string;
    tokenStatus?: ChannelTokenStatus;
    aiAutoReplyEnabled?: boolean;
    webhookVerified?: boolean;
    webhookSubscribedFields?: string[];
    lastError?: string;
  }
): Promise<StoredChannelConnection> {
  const existing = await getChannelConnectionRecord(businessId, channel);
  const now = new Date().toISOString();

  const record: StoredChannelConnection = {
    businessId,
    channel,
    ownerUid: config.ownerUid ?? existing?.ownerUid,
    pageOrPhoneId: config.pageOrPhoneId.trim(),
    accountName: config.accountName?.trim() || existing?.accountName || config.pageOrPhoneId.trim(),
    encryptedAccessToken: await encryptSecret(config.accessToken),
    encryptedAppSecret: config.appSecret
      ? await encryptSecret(config.appSecret)
      : existing?.encryptedAppSecret,
    tokenStatus: config.tokenStatus ?? 'valid',
    aiAutoReplyEnabled: config.aiAutoReplyEnabled ?? existing?.aiAutoReplyEnabled ?? true,
    webhookVerified: config.webhookVerified ?? existing?.webhookVerified ?? false,
    webhookSubscribedFields: config.webhookSubscribedFields ?? existing?.webhookSubscribedFields,
    lastCheckedAt: now,
    lastError: config.lastError,
    connectedAt: existing?.connectedAt ?? now,
    updatedAt: now,
  };

  await setServerDoc(CHANNEL_CONNECTIONS_COLLECTION, connectionDocId(businessId, channel), record);
  const gen = (globalThis as any).__opStoreGeneration || 0;
  channelConnectionCache.set(`${gen}:${connectionDocId(businessId, channel)}`, { expiresAt: Date.now() + 60_000, data: record });
  for (const k of channelCredsCache.keys()) {
    if (k.endsWith(':' + connectionDocId(businessId, channel)) || k === connectionDocId(businessId, channel)) {
      channelCredsCache.delete(k);
    }
  }
  return record;
}

export async function disconnectChannelCredentials(
  businessId: string,
  channel: ChannelType
): Promise<void> {
  await deleteServerDoc(CHANNEL_CONNECTIONS_COLLECTION, connectionDocId(businessId, channel));
  for (const k of channelConnectionCache.keys()) {
    if (k.endsWith(':' + connectionDocId(businessId, channel)) || k === connectionDocId(businessId, channel)) {
      channelConnectionCache.delete(k);
    }
  }
  for (const k of channelCredsCache.keys()) {
    if (k.endsWith(':' + connectionDocId(businessId, channel)) || k === connectionDocId(businessId, channel)) {
      channelCredsCache.delete(k);
    }
  }
}

const channelConnectionCache = new Map<string, { expiresAt: number; data: StoredChannelConnection | undefined }>();
const CHANNEL_CONN_CACHE_TTL_MS = 60_000;

export async function getChannelConnectionRecord(
  businessId: string,
  channel: ChannelType
): Promise<StoredChannelConnection | undefined> {
  const gen = (globalThis as any).__opStoreGeneration || 0;
  const key = `${gen}:${connectionDocId(businessId, channel)}`;
  const cached = channelConnectionCache.get(key);
  if (cached && Date.now() < cached.expiresAt) return cached.data;
  const record = await getServerDoc<StoredChannelConnection>(
    CHANNEL_CONNECTIONS_COLLECTION,
    connectionDocId(businessId, channel)
  );
  const data =
    record && record.businessId === businessId && record.channel === channel ? record : undefined;
  channelConnectionCache.set(key, { expiresAt: Date.now() + CHANNEL_CONN_CACHE_TTL_MS, data });
  return data;
}

export async function findConnectionByPageId(
  channel: ChannelType,
  pageOrPhoneId: string
): Promise<StoredChannelConnection | undefined> {
  const cleanId = pageOrPhoneId.trim();
  if (!cleanId) return undefined;
  const rows = await listServerCollection<StoredChannelConnection>(CHANNEL_CONNECTIONS_COLLECTION);
  const gen = (globalThis as any).__opStoreGeneration || 0;
  // Warm the per-connection cache from the list so the same request does not
  // read the connection document again with a separate GET.
  for (const row of rows) {
    const conn = row.data;
    if (conn?.businessId && conn?.channel) {
      channelConnectionCache.set(`${gen}:${connectionDocId(conn.businessId, conn.channel)}`, {
        expiresAt: Date.now() + CHANNEL_CONN_CACHE_TTL_MS,
        data: conn,
      });
    }
  }
  for (const row of rows) {
    const conn = row.data;
    if (conn.channel === channel && conn.pageOrPhoneId === cleanId) {
      return conn;
    }
  }
  return undefined;
}

export async function setChannelAiAutoReply(
  businessId: string,
  channel: ChannelType,
  enabled: boolean
): Promise<StoredChannelConnection | null> {
  const conn = await getChannelConnectionRecord(businessId, channel);
  if (!conn) return null;
  conn.aiAutoReplyEnabled = enabled;
  conn.updatedAt = new Date().toISOString();
  await setServerDoc(CHANNEL_CONNECTIONS_COLLECTION, connectionDocId(businessId, channel), conn);
  for (const k of channelConnectionCache.keys()) {
    if (k.endsWith(':' + connectionDocId(businessId, channel)) || k === connectionDocId(businessId, channel)) {
      channelConnectionCache.delete(k);
    }
  }
  return conn;
}

export async function updateChannelHealth(
  businessId: string,
  channel: ChannelType,
  patch: {
    tokenStatus?: ChannelTokenStatus;
    lastError?: string;
    webhookVerified?: boolean;
    accountName?: string;
  }
): Promise<void> {
  const conn = await getChannelConnectionRecord(businessId, channel);
  if (!conn) return;
  if (patch.tokenStatus) conn.tokenStatus = patch.tokenStatus;
  conn.lastError = patch.lastError;
  if (typeof patch.webhookVerified === 'boolean') conn.webhookVerified = patch.webhookVerified;
  if (patch.accountName) conn.accountName = patch.accountName;
  conn.lastCheckedAt = new Date().toISOString();
  conn.updatedAt = conn.lastCheckedAt;
  await setServerDoc(CHANNEL_CONNECTIONS_COLLECTION, connectionDocId(businessId, channel), conn);
  for (const k of channelConnectionCache.keys()) {
    if (k.endsWith(':' + connectionDocId(businessId, channel)) || k === connectionDocId(businessId, channel)) {
      channelConnectionCache.delete(k);
    }
  }
}

export async function getSanitizedChannelStatus(
  businessId: string,
  channel: ChannelType
): Promise<SanitizedChannelStatus> {
  const conn = await getChannelConnectionRecord(businessId, channel);
  if (!conn) {
    return {
      connected: false,
      businessId,
      channel,
      status: 'disconnected',
      pageOrPhoneId: '',
      accountName: '',
      aiAutoReplyEnabled: false,
      webhookVerified: false,
    };
  }
  const hasError =
    conn.tokenStatus === 'expired' ||
    conn.tokenStatus === 'permission_error' ||
    conn.tokenStatus === 'error';

  return {
    connected: !hasError,
    businessId: conn.businessId,
    channel: conn.channel,
    status: hasError ? 'error' : 'connected',
    pageOrPhoneId: conn.pageOrPhoneId,
    accountName: conn.accountName,
    tokenStatus: conn.tokenStatus,
    aiAutoReplyEnabled: conn.aiAutoReplyEnabled,
    webhookVerified: conn.webhookVerified,
    lastCheckedAt: conn.lastCheckedAt,
    lastError: conn.lastError,
    connectedAt: conn.connectedAt,
    updatedAt: conn.updatedAt,
  };
}

export async function listSanitizedChannelStatuses(
  businessId: string
): Promise<SanitizedChannelStatus[]> {
  const channels: ChannelType[] = ['instagram', 'whatsapp', 'messenger'];
  return Promise.all(channels.map((ch) => getSanitizedChannelStatus(businessId, ch)));
}

const channelCredsCache = new Map<string, { expiresAt: number; data: ChannelCredentialConfig | undefined }>();

export async function getChannelCredentials(
  businessId: string,
  channel: ChannelType
): Promise<ChannelCredentialConfig | undefined> {
  const gen = (globalThis as any).__opStoreGeneration || 0;
  const key = `${gen}:${connectionDocId(businessId, channel)}`;
  const cached = channelCredsCache.get(key);
  if (cached && Date.now() < cached.expiresAt) return cached.data;
  const conn = await getChannelConnectionRecord(businessId, channel);
  if (!conn) {
    channelCredsCache.set(key, { expiresAt: Date.now() + 60_000, data: undefined });
    return undefined;
  }
  try {
    const accessToken = await decryptSecret(conn.encryptedAccessToken);
    const appSecret = conn.encryptedAppSecret
      ? await decryptSecret(conn.encryptedAppSecret)
      : undefined;
    const data = {
      accessToken,
      pageOrPhoneId: conn.pageOrPhoneId,
      appSecret,
    };
    channelCredsCache.set(key, { expiresAt: Date.now() + 60_000, data });
    return data;
  } catch {
    channelCredsCache.set(key, { expiresAt: Date.now() + 60_000, data: undefined });
    return undefined;
  }
}

export async function verifyMetaWebhookSignature(
  rawBody: ArrayBuffer | Uint8Array | string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): Promise<boolean> {
  if (!appSecret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const providedHex = signatureHeader.slice('sha256='.length).trim().toLowerCase();
  if (providedHex.length !== 64 || !/^[0-9a-f]{64}$/.test(providedHex)) {
    return false;
  }

  const keyBytes = new TextEncoder().encode(appSecret);
  const keyBuf = new ArrayBuffer(keyBytes.byteLength);
  new Uint8Array(keyBuf).set(keyBytes);

  const key = await crypto.subtle.importKey(
    'raw',
    keyBuf,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  let bodyBytes: Uint8Array;
  if (typeof rawBody === 'string') {
    bodyBytes = new TextEncoder().encode(rawBody);
  } else if (rawBody instanceof Uint8Array) {
    bodyBytes = rawBody;
  } else {
    bodyBytes = new Uint8Array(rawBody);
  }

  const bodyBuf = new ArrayBuffer(bodyBytes.byteLength);
  new Uint8Array(bodyBuf).set(bodyBytes);

  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, bodyBuf));
  let expectedHex = '';
  for (let i = 0; i < sig.length; i += 1) {
    expectedHex += sig[i].toString(16).padStart(2, '0');
  }

  let diff = 0;
  for (let i = 0; i < expectedHex.length; i += 1) {
    diff |= expectedHex.charCodeAt(i) ^ providedHex.charCodeAt(i);
  }
  return diff === 0;
}

async function hashWebhookEventId(eventId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(eventId));
  const bytes = new Uint8Array(digest);
  let hashHex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hashHex += bytes[i].toString(16).padStart(2, '0');
  }
  return hashHex;
}

export type WebhookEventStatus = 'claimed' | 'done' | 'failed';

export interface WebhookEventRecord {
  eventId: string;
  status: WebhookEventStatus;
  claimedAt?: string;
  updatedAt?: string;
  completedAt?: string;
  createdAt?: string;
  attempts?: number;
  replyDelivery?: 'sent' | 'failed' | 'skipped' | 'none';
  note?: string;
}

export interface WebhookClaimResult {
  claimed: boolean;
  reason?: 'duplicate' | 'in_flight' | 'invalid';
  record?: WebhookEventRecord;
}

const WEBHOOK_CLAIM_STALE_MS = 90_000;

/**
 * Atomically claims an incoming webhook event before any processing starts.
 * Uses a Firestore CREATE (HTTP 409 on conflict) as the lock, so concurrent
 * Worker executions and Meta retries cannot both process the same event.
 * A claim left behind by a crashed execution becomes retryable after the stale window.
 * Terminal states ('done' / 'failed') are never reclaimed automatically by a Meta retry.
 */
export async function claimWebhookEvent(
  eventId: string,
  opts?: { staleMs?: number }
): Promise<WebhookClaimResult> {
  if (!eventId) return { claimed: false, reason: 'invalid' };
  const hashHex = await hashWebhookEventId(eventId);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const staleMs = typeof opts?.staleMs === 'number' ? opts.staleMs : WEBHOOK_CLAIM_STALE_MS;

  const created = await createServerDocIfAbsent<WebhookEventRecord>(
    WEBHOOK_EVENTS_COLLECTION,
    hashHex,
    {
      eventId,
      status: 'claimed',
      claimedAt: nowIso,
      updatedAt: nowIso,
      attempts: 1,
    }
  );
  if (created) return { claimed: true };

  const existing = await getServerDocWithUpdateTime<WebhookEventRecord>(
    WEBHOOK_EVENTS_COLLECTION,
    hashHex
  );
  if (!existing) {
    // The doc vanished between CREATE and GET; try one more atomic CREATE.
    const retry = await createServerDocIfAbsent<WebhookEventRecord>(
      WEBHOOK_EVENTS_COLLECTION,
      hashHex,
      { eventId, status: 'claimed', claimedAt: nowIso, updatedAt: nowIso, attempts: 1 }
    );
    return retry ? { claimed: true } : { claimed: false, reason: 'in_flight' };
  }

  const record = existing.data || ({} as WebhookEventRecord);
  // Legacy markers (no status) and finished events are terminal duplicates.
  if (record.status === 'done' || !record.status) {
    return { claimed: false, reason: 'duplicate', record };
  }

  const claimedAtMs = Date.parse(record.claimedAt || record.updatedAt || record.createdAt || '');
  const isStale = !Number.isFinite(claimedAtMs) || now - claimedAtMs > staleMs;
  // A 'failed' event (no send happened) can be claimed again immediately.
  if (record.status === 'claimed' && !isStale) {
    return { claimed: false, reason: 'in_flight', record };
  }

  const takeover: WebhookEventRecord = {
    eventId,
    status: 'claimed',
    claimedAt: nowIso,
    updatedAt: nowIso,
    createdAt:
      record.createdAt ||
      (Number.isFinite(claimedAtMs) ? new Date(claimedAtMs).toISOString() : nowIso),
    attempts: (Number(record.attempts) || 1) + 1,
  };
  const tookOver = await setServerDocWithPrecondition(
    WEBHOOK_EVENTS_COLLECTION,
    hashHex,
    takeover,
    existing.updateTime
  );
  if (!tookOver) return { claimed: false, reason: 'in_flight', record };
  return { claimed: true, record: takeover };
}

/** Records the terminal result of a claimed webhook event. */
export async function completeWebhookEvent(
  eventId: string,
  result: {
    status: 'done' | 'failed';
    replyDelivery?: 'sent' | 'failed' | 'skipped' | 'none';
    note?: string;
  }
): Promise<void> {
  if (!eventId) return;
  const hashHex = await hashWebhookEventId(eventId);
  const existing = await getServerDoc<WebhookEventRecord>(WEBHOOK_EVENTS_COLLECTION, hashHex).catch(
    () => null
  );
  const nowIso = new Date().toISOString();
  await setServerDoc<WebhookEventRecord>(WEBHOOK_EVENTS_COLLECTION, hashHex, {
    eventId,
    status: result.status,
    claimedAt: existing?.claimedAt || nowIso,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
    completedAt: nowIso,
    attempts: existing?.attempts || 1,
    replyDelivery: result.replyDelivery,
    note: result.note ? result.note.slice(0, 300) : undefined,
  });
}

export async function isWebhookEventHandled(eventId: string): Promise<boolean> {
  if (!eventId) return false;
  const hashHex = await hashWebhookEventId(eventId);
  const doc = await getServerDoc<WebhookEventRecord>(WEBHOOK_EVENTS_COLLECTION, hashHex);
  return Boolean(doc && (doc.status === 'done' || doc.status === 'failed' || !doc.status));
}

export async function registerWebhookEventId(eventId: string): Promise<boolean> {
  if (!eventId) return false;
  const hashHex = await hashWebhookEventId(eventId);
  const nowIso = new Date().toISOString();
  return createServerDocIfAbsent(WEBHOOK_EVENTS_COLLECTION, hashHex, {
    eventId,
    status: 'done',
    claimedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
    completedAt: nowIso,
    attempts: 1,
  });
}

async function subscribePageWebhookFields(params: {
  pageId: string;
  pageAccessToken: string;
  fields: string;
  label: string;
}): Promise<{ ok: boolean; tokenStatus: ChannelTokenStatus; error?: string }> {
  try {
    const graphVersion = await getMetaGraphVersion();
    const url = new URL(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        params.pageId.trim()
      )}/subscribed_apps`
    );
    url.searchParams.set('subscribed_fields', params.fields);
    // Pass the Page token as the documented access_token parameter. Some Graph
    // versions answer POST /{page-id}/subscribed_apps with (#210) "A page access
    // token is required" when the token is sent only in the Authorization header.
    url.searchParams.set('access_token', params.pageAccessToken.trim());

    const res = await fetch(url.toString(), {
      method: 'POST',
    });

    const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: unknown };
    if (!res.ok || data.success === false) {
      const classified = classifyMetaApiError(res.status, data);
      return {
        ok: false,
        tokenStatus: classified.tokenStatus,
        error: classified.message,
      };
    }

    return { ok: true, tokenStatus: 'valid' };
  } catch (err) {
    return {
      ok: false,
      tokenStatus: 'error',
      error: err instanceof Error ? err.message : `Unable to subscribe ${params.label} webhook.`,
    };
  }
}

export async function subscribePageToMessengerWebhooks(params: {
  pageId: string;
  pageAccessToken: string;
}): Promise<{ ok: boolean; tokenStatus: ChannelTokenStatus; error?: string }> {
  return subscribePageWebhookFields({
    ...params,
    fields: 'messages,messaging_postbacks',
    label: 'Facebook Page',
  });
}

export interface PageWebhookSubscriptionApp {
  appId: string;
  name?: string;
  subscribedFields: string[];
}

// Reads the live Page→App webhook subscription from Meta Graph so the merchant
// can see whether the Page is actually subscribed to the app and to which fields.
export async function getPageWebhookSubscription(params: {
  pageId: string;
  pageAccessToken: string;
}): Promise<{
  ok: boolean;
  apps: PageWebhookSubscriptionApp[];
  tokenStatus: ChannelTokenStatus;
  error?: string;
}> {
  try {
    const graphVersion = await getMetaGraphVersion();
    const url = new URL(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        params.pageId.trim()
      )}/subscribed_apps`
    );
    url.searchParams.set('access_token', params.pageAccessToken.trim());
    const res = await fetch(url.toString(), { method: 'GET' });
    const data = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string; name?: string; subscribed_fields?: string[] }>;
      error?: unknown;
    };
    if (!res.ok || data.error) {
      const classified = classifyMetaApiError(res.status, data);
      return { ok: false, apps: [], tokenStatus: classified.tokenStatus, error: classified.message };
    }
    const rows = Array.isArray(data.data) ? data.data : [];
    const apps: PageWebhookSubscriptionApp[] = rows
      .filter((row) => row && String(row.id || '').trim())
      .map((row) => ({
        appId: String(row.id),
        name: row.name ? String(row.name) : undefined,
        subscribedFields: Array.isArray(row.subscribed_fields)
          ? row.subscribed_fields.map((f) => String(f))
          : [],
      }));
    return { ok: true, apps, tokenStatus: 'valid' };
  } catch (err) {
    return {
      ok: false,
      apps: [],
      tokenStatus: 'error',
      error: err instanceof Error ? err.message : 'Unable to read the Page webhook subscription.',
    };
  }
}

export async function subscribePageToInstagramWebhooks(params: {
  pageId: string;
  pageAccessToken: string;
}): Promise<{ ok: boolean; tokenStatus: ChannelTokenStatus; error?: string }> {
  return subscribePageWebhookFields({
    ...params,
    fields: 'messages,messaging_postbacks,message_reactions',
    label: 'Instagram',
  });
}

export async function subscribeWhatsAppBusinessWebhooks(params: {
  wabaId: string;
  accessToken: string;
}): Promise<{ ok: boolean; tokenStatus: ChannelTokenStatus; error?: string }> {
  try {
    const graphVersion = await getMetaGraphVersion();
    const url = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
      params.wabaId.trim()
    )}/subscribed_apps`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${params.accessToken.trim()}` },
    });
    const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: unknown };
    if (!res.ok || data.success === false) {
      const classified = classifyMetaApiError(res.status, data);
      return {
        ok: false,
        tokenStatus: classified.tokenStatus,
        error: classified.message,
      };
    }
    return { ok: true, tokenStatus: 'valid' };
  } catch (err) {
    return {
      ok: false,
      tokenStatus: 'error',
      error: err instanceof Error ? err.message : 'Unable to subscribe WhatsApp Business webhook.',
    };
  }
}

export async function fetchFacebookSenderProfile(params: {
  businessId: string;
  senderPsid: string;
}): Promise<{ fullName?: string }> {
  const creds = await getChannelCredentials(params.businessId, 'messenger');
  if (!creds) return {};
  try {
    const graphVersion = await getMetaGraphVersion();
    const res = await fetch(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        params.senderPsid
      )}?fields=first_name,last_name,name`,
      {
        headers: {
          Authorization: `Bearer ${creds.accessToken.trim()}`,
        },
      }
    );
    if (!res.ok) return {};
    const data = (await res.json()) as {
      name?: string;
      first_name?: string;
      last_name?: string;
    };
    const combined =
      data.name || [data.first_name, data.last_name].filter(Boolean).join(' ').trim();
    return combined ? { fullName: combined } : {};
  } catch {
    return {};
  }
}

export async function testOfficialChannelConnection(
  businessId: string,
  channel: ChannelType
): Promise<{
  ok: boolean;
  accountName?: string;
  tokenStatus?: ChannelTokenStatus;
  error?: string;
}> {
  const creds = await getChannelCredentials(businessId, channel);
  if (!creds || !creds.accessToken || !creds.pageOrPhoneId) {
    return {
      ok: false,
      tokenStatus: 'error',
      error: `Missing verified ${channel} API token or account ID. Connect credentials first.`,
    };
  }

  try {
    const graphVersion = await getMetaGraphVersion();
    const cleanId = encodeURIComponent(creds.pageOrPhoneId.trim());
    const url =
      channel === 'whatsapp'
        ? `https://graph.facebook.com/${graphVersion}/${cleanId}?fields=display_phone_number,verified_name`
        : channel === 'messenger'
        ? `https://graph.facebook.com/${graphVersion}/${cleanId}?fields=id,name`
        : `https://graph.facebook.com/${graphVersion}/${cleanId}?fields=name,username`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${creds.accessToken.trim()}` },
    });
    const data = (await res.json().catch(() => ({}))) as {
      name?: string;
      username?: string;
      verified_name?: string;
      display_phone_number?: string;
      error?: unknown;
    };
    let fallbackAccountName: string | undefined;
    if (!res.ok && channel !== 'whatsapp') {
      // Older Page tokens may not include pages_read_engagement. A Page token can still
      // identify itself through /me, so use that to confirm the token is valid.
      try {
        const meRes = await fetch(
          `https://graph.facebook.com/${graphVersion}/me?fields=id,name`,
          { headers: { Authorization: `Bearer ${creds.accessToken.trim()}` } }
        );
        const meData = (await meRes.json().catch(() => ({}))) as { name?: string };
        if (meRes.ok && meData.name) {
          fallbackAccountName = meData.name;
        }
      } catch {
        // Ignore fallback errors and report the original Meta error.
      }
    }

    if (!res.ok && !fallbackAccountName) {
      const classified = classifyMetaApiError(res.status, data);
      await updateChannelHealth(businessId, channel, {
        tokenStatus: classified.tokenStatus,
        lastError: classified.message,
      });
      return {
        ok: false,
        tokenStatus: classified.tokenStatus,
        error: classified.message,
      };
    }

    const accountName =
      data.verified_name ||
      data.name ||
      data.username ||
      data.display_phone_number ||
      fallbackAccountName ||
      creds.pageOrPhoneId;

    await updateChannelHealth(businessId, channel, {
      tokenStatus: 'valid',
      lastError: undefined,
      accountName,
    });

    return {
      ok: true,
      tokenStatus: 'valid',
      accountName,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach Meta Graph API.';
    await updateChannelHealth(businessId, channel, {
      tokenStatus: 'error',
      lastError: message,
    });
    return {
      ok: false,
      tokenStatus: 'error',
      error: message,
    };
  }
}

export async function sendMessengerImageMessage(params: {
  businessId: string;
  recipientId: string;
  imageUrl: string;
}): Promise<{ ok: boolean; externalMessageId?: string; error?: string }> {
  const creds = await getChannelCredentials(params.businessId, 'messenger');
  if (!creds) {
    return { ok: false, error: 'Channel messenger is not connected with verified credentials.' };
  }
  if (!/^https:\/\//i.test(params.imageUrl.trim())) {
    return { ok: false, error: 'Product image must be a public HTTPS URL.' };
  }
  try {
    const graphVersion = await getMetaGraphVersion();
    const cleanId = encodeURIComponent(creds.pageOrPhoneId.trim());
    const res = await fetch(
      `https://graph.facebook.com/${graphVersion}/${cleanId}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creds.accessToken.trim()}`,
        },
        body: JSON.stringify({
          recipient: { id: params.recipientId },
          messaging_type: 'RESPONSE',
          message: {
            attachment: {
              type: 'image',
              payload: { url: params.imageUrl.trim(), is_reusable: true },
            },
          },
        }),
        signal: AbortSignal.timeout(15000),
      }
    );
    const data = (await res.json().catch(() => ({}))) as {
      message_id?: string;
      error?: unknown;
    };
    if (!res.ok) {
      const classified = classifyMetaApiError(res.status, data);
      return { ok: false, error: classified.message };
    }
    return { ok: true, externalMessageId: data.message_id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error sending image.' };
  }
}

export async function sendOfficialChannelMessage(params: {
  businessId: string;
  channel: ChannelType;
  recipientId: string;
  text: string;
}): Promise<{
  ok: boolean;
  externalMessageId?: string;
  tokenStatus?: ChannelTokenStatus;
  error?: string;
}> {
  const creds = await getChannelCredentials(params.businessId, params.channel);
  if (!creds) {
    return {
      ok: false,
      tokenStatus: 'error',
      error: `Channel ${params.channel} is not connected with verified credentials.`,
    };
  }

  try {
    const graphVersion = await getMetaGraphVersion();
    const cleanId = encodeURIComponent(creds.pageOrPhoneId.trim());
    const endpoint = `https://graph.facebook.com/${graphVersion}/${cleanId}/messages`;

    const body =
      params.channel === 'whatsapp'
        ? {
            messaging_product: 'whatsapp',
            to: params.recipientId,
            type: 'text',
            text: { body: params.text },
          }
        : params.channel === 'messenger'
        ? {
            recipient: { id: params.recipientId },
            messaging_type: 'RESPONSE',
            message: { text: params.text },
          }
        : {
            recipient: { id: params.recipientId },
            message: { text: params.text },
          };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.accessToken.trim()}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      message_id?: string;
      messages?: { id: string }[];
      error?: unknown;
    };

    if (!res.ok) {
      const classified = classifyMetaApiError(res.status, data);
      if (classified.tokenStatus === 'expired' || classified.tokenStatus === 'permission_error') {
        await updateChannelHealth(params.businessId, params.channel, {
          tokenStatus: classified.tokenStatus,
          lastError: classified.message,
        });
      }
      return {
        ok: false,
        tokenStatus: classified.tokenStatus,
        error: classified.message,
      };
    }

    return {
      ok: true,
      tokenStatus: 'valid',
      externalMessageId: data.message_id || data.messages?.[0]?.id,
    };
  } catch (err) {
    return {
      ok: false,
      tokenStatus: 'error',
      error: err instanceof Error ? err.message : 'Network error sending message.',
    };
  }
}


