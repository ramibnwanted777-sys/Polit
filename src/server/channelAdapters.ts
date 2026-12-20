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
  listServerCollection,
  resetInMemoryServerStoreForTest,
  setServerDoc,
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

function connectionDocId(businessId: string, channel: ChannelType): string {
  return `${businessId.trim()}:${channel}`;
}

async function getMetaGraphVersion(): Promise<string> {
  const creds = await getEffectiveMetaCredentials();
  return creds.graphApiVersion || 'v21.0';
}

export function resetChannelStoresForTest(): void {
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
  return record;
}

export async function disconnectChannelCredentials(
  businessId: string,
  channel: ChannelType
): Promise<void> {
  await deleteServerDoc(CHANNEL_CONNECTIONS_COLLECTION, connectionDocId(businessId, channel));
}

export async function getChannelConnectionRecord(
  businessId: string,
  channel: ChannelType
): Promise<StoredChannelConnection | undefined> {
  const record = await getServerDoc<StoredChannelConnection>(
    CHANNEL_CONNECTIONS_COLLECTION,
    connectionDocId(businessId, channel)
  );
  if (!record || record.businessId !== businessId || record.channel !== channel) {
    return undefined;
  }
  return record;
}

export async function findConnectionByPageId(
  channel: ChannelType,
  pageOrPhoneId: string
): Promise<StoredChannelConnection | undefined> {
  const cleanId = pageOrPhoneId.trim();
  if (!cleanId) return undefined;
  const rows = await listServerCollection<StoredChannelConnection>(CHANNEL_CONNECTIONS_COLLECTION);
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

export async function getChannelCredentials(
  businessId: string,
  channel: ChannelType
): Promise<ChannelCredentialConfig | undefined> {
  const conn = await getChannelConnectionRecord(businessId, channel);
  if (!conn) return undefined;
  try {
    const accessToken = await decryptSecret(conn.encryptedAccessToken);
    const appSecret = conn.encryptedAppSecret
      ? await decryptSecret(conn.encryptedAppSecret)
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

export async function registerWebhookEventId(eventId: string): Promise<boolean> {
  if (!eventId) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(eventId));
  const bytes = new Uint8Array(digest);
  let hashHex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hashHex += bytes[i].toString(16).padStart(2, '0');
  }
  return createServerDocIfAbsent(WEBHOOK_EVENTS_COLLECTION, hashHex, {
    eventId,
    createdAt: new Date().toISOString(),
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

    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.pageAccessToken.trim()}`,
      },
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
    if (!res.ok) {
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


