import type { ChannelType } from '../shared/types';
import {
  decryptSecret,
  encryptSecret,
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqualStrings,
  type EncryptedSecret,
} from './cryptoVault';
import {
  deleteServerDoc,
  getServerDoc,
  listServerCollection,
  resetInMemoryServerStoreForTest,
  setServerDoc,
} from './firestoreRest';
import { getEffectiveMetaCredentials } from './metaConfigManager';

const CHANNEL_CONNECTIONS_COLLECTION = '_serverChannelConnections';
const WEBHOOK_EVENTS_COLLECTION = '_serverWebhookEvents';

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
  webhookSubscribedFields?: string[];
  lastCheckedAt?: string;
  lastError?: string;
  connectedAt?: string;
  updatedAt?: string;
}

function channelDocId(businessId: string, channel: ChannelType): string {
  return `${businessId}__${channel}`;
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
  const docId = channelDocId(businessId, channel);
  const existing = await getServerDoc<StoredChannelConnection>(CHANNEL_CONNECTIONS_COLLECTION, docId);
  const now = new Date().toISOString();

  const encryptedAccessToken = await encryptSecret(config.accessToken);
  const encryptedAppSecret = config.appSecret
    ? await encryptSecret(config.appSecret)
    : existing?.encryptedAppSecret;

  const record: StoredChannelConnection = {
    businessId,
    channel,
    ownerUid: config.ownerUid ?? existing?.ownerUid,
    pageOrPhoneId: config.pageOrPhoneId.trim(),
    accountName: config.accountName?.trim() || existing?.accountName || config.pageOrPhoneId.trim(),
    encryptedAccessToken,
    encryptedAppSecret,
    tokenStatus: config.tokenStatus ?? 'valid',
    aiAutoReplyEnabled: config.aiAutoReplyEnabled ?? existing?.aiAutoReplyEnabled ?? true,
    webhookVerified: config.webhookVerified ?? existing?.webhookVerified ?? false,
    webhookSubscribedFields: config.webhookSubscribedFields ?? existing?.webhookSubscribedFields,
    lastCheckedAt: now,
    lastError: config.lastError,
    connectedAt: existing?.connectedAt ?? now,
    updatedAt: now,
  };

  await setServerDoc(CHANNEL_CONNECTIONS_COLLECTION, docId, record);
  return record;
}

export async function disconnectChannelCredentials(
  businessId: string,
  channel: ChannelType
): Promise<void> {
  await deleteServerDoc(CHANNEL_CONNECTIONS_COLLECTION, channelDocId(businessId, channel));
}

export async function getChannelConnectionRecord(
  businessId: string,
  channel: ChannelType
): Promise<StoredChannelConnection | undefined> {
  const doc = await getServerDoc<StoredChannelConnection>(
    CHANNEL_CONNECTIONS_COLLECTION,
    channelDocId(businessId, channel)
  );
  return doc || undefined;
}

export async function findConnectionByPageId(
  channel: ChannelType,
  pageOrPhoneId: string
): Promise<StoredChannelConnection | undefined> {
  const cleanId = pageOrPhoneId.trim();
  if (!cleanId) return undefined;
  const rows = await listServerCollection<StoredChannelConnection>(CHANNEL_CONNECTIONS_COLLECTION);
  for (const row of rows) {
    if (row.data.channel === channel && row.data.pageOrPhoneId === cleanId) {
      return row.data;
    }
  }
  return undefined;
}

export async function setChannelAiAutoReply(
  businessId: string,
  channel: ChannelType,
  enabled: boolean
): Promise<StoredChannelConnection | null> {
  const docId = channelDocId(businessId, channel);
  const conn = await getServerDoc<StoredChannelConnection>(CHANNEL_CONNECTIONS_COLLECTION, docId);
  if (!conn) return null;
  conn.aiAutoReplyEnabled = enabled;
  conn.updatedAt = new Date().toISOString();
  await setServerDoc(CHANNEL_CONNECTIONS_COLLECTION, docId, conn);
  return conn;
}

export async function updateChannelHealth(
  businessId: string,
  channel: ChannelType,
  patch: {
    tokenStatus?: ChannelTokenStatus;
    lastError?: string;
    webhookVerified?: boolean;
    webhookSubscribedFields?: string[];
    accountName?: string;
  }
): Promise<void> {
  const docId = channelDocId(businessId, channel);
  const conn = await getServerDoc<StoredChannelConnection>(CHANNEL_CONNECTIONS_COLLECTION, docId);
  if (!conn) return;
  if (patch.tokenStatus) conn.tokenStatus = patch.tokenStatus;
  conn.lastError = patch.lastError;
  if (typeof patch.webhookVerified === 'boolean') conn.webhookVerified = patch.webhookVerified;
  if (patch.webhookSubscribedFields) conn.webhookSubscribedFields = patch.webhookSubscribedFields;
  if (patch.accountName) conn.accountName = patch.accountName;
  conn.lastCheckedAt = new Date().toISOString();
  conn.updatedAt = conn.lastCheckedAt;
  await setServerDoc(CHANNEL_CONNECTIONS_COLLECTION, docId, conn);
}

function formatSanitizedStatus(
  businessId: string,
  channel: ChannelType,
  conn?: StoredChannelConnection
): SanitizedChannelStatus {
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
    connected: conn.tokenStatus === 'valid',
    businessId: conn.businessId,
    channel: conn.channel,
    status: hasError ? 'error' : 'connected',
    pageOrPhoneId: conn.pageOrPhoneId,
    accountName: conn.accountName,
    tokenStatus: conn.tokenStatus,
    aiAutoReplyEnabled: conn.aiAutoReplyEnabled,
    webhookVerified: conn.webhookVerified,
    webhookSubscribedFields: conn.webhookSubscribedFields,
    lastCheckedAt: conn.lastCheckedAt,
    lastError: conn.lastError,
    connectedAt: conn.connectedAt,
    updatedAt: conn.updatedAt,
  };
}

export async function getSanitizedChannelStatus(
  businessId: string,
  channel: ChannelType
): Promise<SanitizedChannelStatus> {
  const conn = await getChannelConnectionRecord(businessId, channel);
  return formatSanitizedStatus(businessId, channel, conn);
}

export async function listSanitizedChannelStatuses(
  channel: ChannelType
): Promise<SanitizedChannelStatus[]> {
  const rows = await listServerCollection<StoredChannelConnection>(CHANNEL_CONNECTIONS_COLLECTION);
  const items: SanitizedChannelStatus[] = [];
  for (const row of rows) {
    if (row.data.channel === channel) {
      items.push(formatSanitizedStatus(row.data.businessId, channel, row.data));
    }
  }
  return items;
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
  rawBody: Uint8Array | string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): Promise<boolean> {
  if (!appSecret || !signatureHeader) return false;
  const hex = await hmacSha256Hex(appSecret, rawBody);
  const expected = `sha256=${hex}`;
  return timingSafeEqualStrings(signatureHeader.trim(), expected);
}

export async function registerWebhookEventId(eventId: string): Promise<boolean> {
  if (!eventId) return false;
  const docId = await sha256Hex(eventId);
  const existing = await getServerDoc<{ eventId?: string }>(WEBHOOK_EVENTS_COLLECTION, docId);
  if (existing) return false;
  await setServerDoc(WEBHOOK_EVENTS_COLLECTION, docId, {
    eventId,
    createdAt: new Date().toISOString(),
  });
  return true;
}

export async function subscribePageToMessengerWebhooks(params: {
  pageId: string;
  pageAccessToken: string;
}): Promise<{ ok: boolean; tokenStatus: ChannelTokenStatus; error?: string }> {
  try {
    const graphVersion = await getMetaGraphVersion();
    const url = new URL(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        params.pageId.trim()
      )}/subscribed_apps`
    );
    url.searchParams.set('subscribed_fields', 'messages,messaging_postbacks');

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
      error: err instanceof Error ? err.message : 'Unable to subscribe Facebook Page webhook.',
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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let res: globalThis.Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${creds.accessToken.trim()}` },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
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
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'Timed out waiting for Meta Graph API.'
        : err instanceof Error
        ? err.message
        : 'Unable to reach Meta Graph API.';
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
