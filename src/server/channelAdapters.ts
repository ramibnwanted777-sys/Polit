import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChannelType } from '../shared/types';
import {
  decryptSecret,
  encryptSecret,
  type EncryptedSecret,
} from './cryptoVault';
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

const VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const CONNECTIONS_FILE = path.resolve(VAULT_DIR, 'channel-connections.json');
const WEBHOOK_EVENTS_FILE = path.resolve(VAULT_DIR, 'webhook-events.json');
const MAX_STORED_EVENTS = 5000;

function getMetaGraphVersion(businessId?: string): string {
  return getEffectiveMetaCredentials(businessId).graphApiVersion || 'v21.0';
}

const channelConnections = new Map<string, StoredChannelConnection>();
const processedWebhookIds = new Set<string>();

function loadPersistedConnections(): void {
  try {
    if (!fs.existsSync(CONNECTIONS_FILE)) return;
    const raw = fs.readFileSync(CONNECTIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredChannelConnection[];
    if (!Array.isArray(parsed)) return;
    channelConnections.clear();
    for (const item of parsed) {
      if (item && item.businessId && item.channel && item.encryptedAccessToken) {
        channelConnections.set(`${item.businessId}:${item.channel}`, item);
      }
    }
  } catch {
    // Graceful recovery on corrupt or unreadable file
  }
}

function persistConnections(): void {
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
    const list = Array.from(channelConnections.values());
    fs.writeFileSync(CONNECTIONS_FILE, JSON.stringify(list, null, 2), { mode: 0o600 });
  } catch {
    // Ignore read-only filesystem edge cases
  }
}

function loadPersistedWebhookEvents(): void {
  try {
    if (!fs.existsSync(WEBHOOK_EVENTS_FILE)) return;
    const raw = fs.readFileSync(WEBHOOK_EVENTS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as string[];
    if (!Array.isArray(parsed)) return;
    processedWebhookIds.clear();
    for (const id of parsed.slice(-MAX_STORED_EVENTS)) {
      if (typeof id === 'string' && id) {
        processedWebhookIds.add(id);
      }
    }
  } catch {
    // Ignore
  }
}

function persistWebhookEvents(): void {
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
    const recent = Array.from(processedWebhookIds).slice(-MAX_STORED_EVENTS);
    fs.writeFileSync(WEBHOOK_EVENTS_FILE, JSON.stringify(recent), { mode: 0o600 });
  } catch {
    // Ignore
  }
}

loadPersistedConnections();
loadPersistedWebhookEvents();

export function resetChannelStoresForTest(): void {
  channelConnections.clear();
  processedWebhookIds.clear();
}

export function normalizeMetaAccessToken(rawToken: string): string {
  let clean = String(rawToken || '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  // Strip repeated "Bearer " prefixes if pasted from HTTP headers / Postman
  while (/^bearer\s+/i.test(clean)) {
    clean = clean
      .replace(/^bearer\s+/i, '')
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .trim();
  }
  // Strip any stray internal whitespace/newlines
  return clean.replace(/\s+/g, '');
}

export function validateManualMetaTokenFormat(
  rawToken: string,
  channel: ChannelType
): { ok: true; token: string } | { ok: false; error: string; errorAr: string } {
  const token = normalizeMetaAccessToken(rawToken);
  if (!token) {
    return {
      ok: false,
      error: 'Meta Access Token is required.',
      errorAr: 'يرجى إدخال رمز الوصول الرسمي (Meta Access Token).',
    };
  }
  if (/^https?:\/\//i.test(token) || token.includes('facebook.com/') || token.includes('instagram.com/')) {
    return {
      ok: false,
      error:
        'You entered a URL instead of a Meta Access Token. Paste the token generated from Meta Developers (usually starts with EAA... or IG...).',
      errorAr:
        'تم إدخال رابط صفحة بدلاً من رمز الوصول (Access Token). يرجى لصق الرمز الرسمي المستخرج من Meta Developers (غالباً يبدأ بـ EAA... أو IG...).',
    };
  }
  if (/^\d+$/.test(token)) {
    return {
      ok: false,
      error:
        'You entered a numeric ID in the Access Token field. Enter the Page/Phone ID in the first field and the Meta Access Token in the token field.',
      errorAr:
        'تم إدخال رقم معرف (ID) داخل حقل رمز الوصول. ضع المعرف في الحقل الأول وأدخل رمز الوصول (Access Token) في حقل الرمز.',
    };
  }
  if (/^[a-f0-9]{32}$/i.test(token)) {
    return {
      ok: false,
      error:
        'That looks like a 32-character Meta App Secret, not an Access Token. Generate a System User or Page Access Token in Meta Developers.',
      errorAr:
        'القيمة المُدخلة تبدو كـ App Secret (32 خانة) وليست رمز وصول (Access Token). يرجى إنشاء رمز وصول رسمي من Meta Developers.',
    };
  }
  if (token.length < 20) {
    return {
      ok: false,
      error: `The provided ${channel} Access Token is too short or incomplete. Copy the full token from Meta Developers without truncation.`,
      errorAr:
        'رمز الوصول المدخل قصير جداً أو غير مكتمل. يرجى نسخ رمز الوصول كاملاً من Meta Developers.',
    };
  }
  return { ok: true, token };
}

export function classifyMetaApiError(
  status: number,
  rawBody: unknown,
  channel: ChannelType = 'messenger'
): { tokenStatus: ChannelTokenStatus; message: string } {
  const errObj =
    rawBody && typeof rawBody === 'object' && 'error' in rawBody
      ? (rawBody as { error?: { code?: number; error_subcode?: number; message?: string; type?: string } }).error
      : undefined;

  const code = Number(errObj?.code || 0);
  const subcode = Number(errObj?.error_subcode || 0);
  const metaMsg = errObj?.message ? String(errObj.message) : '';
  const reconnectTarget =
    channel === 'messenger'
      ? 'your Facebook Page'
      : channel === 'instagram'
      ? 'your Instagram account with a valid Meta Access Token'
      : 'your WhatsApp Cloud API token';

  // Code 190 = OAuthException (expired, revoked, or invalid access token)
  if (code === 190 || status === 401) {
    if (subcode === 463 || subcode === 467) {
      return {
        tokenStatus: 'expired',
        message:
          channel === 'messenger'
            ? 'Facebook Page access token expired or was invalidated. Please reconnect your Facebook Page.'
            : `Meta access token expired or was invalidated. Please reconnect ${reconnectTarget}.`,
      };
    }
    if (/cannot parse access token/i.test(metaMsg)) {
      return {
        tokenStatus: 'expired',
        message:
          channel === 'messenger'
            ? `Facebook token error: ${metaMsg}. Please reconnect your Facebook Page.`
            : `Meta token error: ${metaMsg}. Verify that you pasted a complete Meta Access Token (not an App Secret or URL) and reconnect ${reconnectTarget}.`,
      };
    }
    return {
      tokenStatus: 'expired',
      message: metaMsg
        ? `Facebook token error: ${metaMsg}. Please reconnect ${reconnectTarget}.`
        : `Meta access token is invalid or expired. Please reconnect ${reconnectTarget}.`,
    };
  }

  // Codes 10, 200, 230, 294 = Permissions / App Review / Page role error
  if (code === 10 || code === 200 || code === 230 || code === 294 || status === 403) {
    return {
      tokenStatus: 'permission_error',
      message: metaMsg
        ? `Meta permission required: ${metaMsg}`
        : 'Missing required Meta permission (pages_messaging / pages_manage_metadata) or Meta App Review approval.',
    };
  }

  // Codes 551, 10903, 2018278 = Messaging window / recipient unreachable
  if (code === 551 || code === 10903 || code === 2018278) {
    return {
      tokenStatus: 'valid',
      message:
        metaMsg ||
        'Recipient cannot receive Messenger replies right now (outside Meta 24-hour messaging window or user blocked messages).',
    };
  }

  return {
    tokenStatus: 'error',
    message: metaMsg
      ? `Meta Graph API error (HTTP ${status}): ${metaMsg}`
      : `Meta Graph API returned HTTP ${status}.`,
  };
}

export function saveChannelCredentials(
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
): StoredChannelConnection {
  const key = `${businessId}:${channel}`;
  const existing = channelConnections.get(key);
  const now = new Date().toISOString();

  const cleanToken = normalizeMetaAccessToken(config.accessToken);
  const record: StoredChannelConnection = {
    businessId,
    channel,
    ownerUid: config.ownerUid ?? existing?.ownerUid,
    pageOrPhoneId: config.pageOrPhoneId.trim(),
    accountName: config.accountName?.trim() || existing?.accountName || config.pageOrPhoneId.trim(),
    encryptedAccessToken: encryptSecret(cleanToken),
    encryptedAppSecret: config.appSecret
      ? encryptSecret(config.appSecret.trim())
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

  channelConnections.set(key, record);
  persistConnections();
  return record;
}

export function disconnectChannelCredentials(
  businessId: string,
  channel: ChannelType
): void {
  channelConnections.delete(`${businessId}:${channel}`);
  persistConnections();
}

export function getChannelConnectionRecord(
  businessId: string,
  channel: ChannelType
): StoredChannelConnection | undefined {
  return channelConnections.get(`${businessId}:${channel}`);
}

export function findConnectionByPageId(
  channel: ChannelType,
  pageOrPhoneId: string
): StoredChannelConnection | undefined {
  const cleanId = pageOrPhoneId.trim();
  if (!cleanId) return undefined;
  for (const conn of channelConnections.values()) {
    if (conn.channel === channel && conn.pageOrPhoneId === cleanId) {
      return conn;
    }
  }
  return undefined;
}

export function setChannelAiAutoReply(
  businessId: string,
  channel: ChannelType,
  enabled: boolean
): StoredChannelConnection | null {
  const conn = channelConnections.get(`${businessId}:${channel}`);
  if (!conn) return null;
  conn.aiAutoReplyEnabled = enabled;
  conn.updatedAt = new Date().toISOString();
  persistConnections();
  return conn;
}

export function updateChannelHealth(
  businessId: string,
  channel: ChannelType,
  patch: {
    tokenStatus?: ChannelTokenStatus;
    lastError?: string;
    webhookVerified?: boolean;
    accountName?: string;
  }
): void {
  const conn = channelConnections.get(`${businessId}:${channel}`);
  if (!conn) return;
  if (patch.tokenStatus) conn.tokenStatus = patch.tokenStatus;
  conn.lastError = patch.lastError;
  if (typeof patch.webhookVerified === 'boolean') conn.webhookVerified = patch.webhookVerified;
  if (patch.accountName) conn.accountName = patch.accountName;
  conn.lastCheckedAt = new Date().toISOString();
  conn.updatedAt = conn.lastCheckedAt;
  persistConnections();
}

export function getSanitizedChannelStatus(
  businessId: string,
  channel: ChannelType
): SanitizedChannelStatus {
  const conn = channelConnections.get(`${businessId}:${channel}`);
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
    connected: conn.tokenStatus !== 'expired',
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

export function getChannelCredentials(
  businessId: string,
  channel: ChannelType
): ChannelCredentialConfig | undefined {
  const conn = channelConnections.get(`${businessId}:${channel}`);
  if (!conn) return undefined;
  try {
    const accessToken = normalizeMetaAccessToken(decryptSecret(conn.encryptedAccessToken));
    const appSecret = conn.encryptedAppSecret
      ? decryptSecret(conn.encryptedAppSecret).trim()
      : undefined;
    return {
      accessToken,
      pageOrPhoneId: conn.pageOrPhoneId,
      appSecret,
    };
  } catch {
    return undefined;
  }
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): boolean {
  if (!appSecret || !signatureHeader) return false;
  const expected = `sha256=${crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex')}`;
  const sigBuf = Buffer.from(signatureHeader);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function registerWebhookEventId(eventId: string): boolean {
  if (!eventId) return false;
  if (processedWebhookIds.has(eventId)) return false;
  processedWebhookIds.add(eventId);
  if (processedWebhookIds.size > MAX_STORED_EVENTS) {
    const first = processedWebhookIds.values().next().value;
    if (first) processedWebhookIds.delete(first);
  }
  persistWebhookEvents();
  return true;
}

export async function subscribePageToMessengerWebhooks(params: {
  pageId: string;
  pageAccessToken: string;
  businessId?: string;
}): Promise<{ ok: boolean; tokenStatus: ChannelTokenStatus; error?: string }> {
  try {
    const graphVersion = getMetaGraphVersion(params.businessId);
    const url = new URL(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        params.pageId.trim()
      )}/subscribed_apps`
    );
    url.searchParams.set('subscribed_fields', 'messages,messaging_postbacks');

    const cleanToken = normalizeMetaAccessToken(params.pageAccessToken);
    if (!cleanToken) {
      return {
        ok: false,
        tokenStatus: 'expired',
        error: 'Facebook Page access token is missing or empty. Please reconnect your Facebook Page.',
      };
    }

    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
      },
    });

    const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: unknown };
    if (!res.ok || data.success === false) {
      const classified = classifyMetaApiError(res.status, data, 'messenger');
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
      error: err instanceof Error ? err.message : 'Unable to subscribe Facebook Page webhook.',
    };
  }
}

export async function fetchFacebookSenderProfile(params: {
  businessId: string;
  senderPsid: string;
}): Promise<{ fullName?: string }> {
  const creds = getChannelCredentials(params.businessId, 'messenger');
  if (!creds) return {};
  try {
    const graphVersion = getMetaGraphVersion(params.businessId);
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
  const creds = getChannelCredentials(businessId, channel);
  if (!creds || !creds.accessToken || !creds.pageOrPhoneId) {
    return {
      ok: false,
      tokenStatus: 'error',
      error: `Missing verified ${channel} API token or account ID. Connect credentials first.`,
    };
  }

  try {
    const graphVersion = getMetaGraphVersion(businessId);
    const cleanId = encodeURIComponent(creds.pageOrPhoneId.trim());
    const url =
      channel === 'whatsapp'
        ? `https://graph.facebook.com/${graphVersion}/${cleanId}?fields=display_phone_number,verified_name`
        : channel === 'messenger'
        ? `https://graph.facebook.com/${graphVersion}/${cleanId}?fields=id,name`
        : `https://graph.facebook.com/${graphVersion}/${cleanId}?fields=name,username`;

    const cleanToken = normalizeMetaAccessToken(creds.accessToken);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${cleanToken}` },
    });
    const data = (await res.json().catch(() => ({}))) as {
      name?: string;
      username?: string;
      verified_name?: string;
      display_phone_number?: string;
      error?: unknown;
    };
    if (!res.ok) {
      const classified = classifyMetaApiError(res.status, data, channel);
      updateChannelHealth(businessId, channel, {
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
      creds.pageOrPhoneId;

    updateChannelHealth(businessId, channel, {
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
    updateChannelHealth(businessId, channel, {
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
  const creds = getChannelCredentials(params.businessId, params.channel);
  if (!creds) {
    return {
      ok: false,
      tokenStatus: 'error',
      error: `Channel ${params.channel} is not connected with verified credentials.`,
    };
  }

  try {
    const graphVersion = getMetaGraphVersion(params.businessId);
    const cleanId = encodeURIComponent(creds.pageOrPhoneId.trim());
    const endpoint =
      params.channel === 'whatsapp'
        ? `https://graph.facebook.com/${graphVersion}/${cleanId}/messages`
        : params.channel === 'messenger'
        ? `https://graph.facebook.com/${graphVersion}/${cleanId}/messages`
        : `https://graph.facebook.com/${graphVersion}/me/messages`;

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
        Authorization: `Bearer ${normalizeMetaAccessToken(creds.accessToken)}`,
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as {
      message_id?: string;
      messages?: { id: string }[];
      error?: unknown;
    };

    if (!res.ok) {
      const classified = classifyMetaApiError(res.status, data, params.channel);
      if (classified.tokenStatus === 'expired' || classified.tokenStatus === 'permission_error') {
        updateChannelHealth(params.businessId, params.channel, {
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
