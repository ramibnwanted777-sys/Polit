import crypto from 'node:crypto';
import type { ChannelType } from '../shared/types';

export interface ChannelCredentialConfig {
  accessToken: string;
  pageOrPhoneId: string;
  appSecret?: string;
}

const channelSecrets = new Map<string, ChannelCredentialConfig>();
const processedWebhookIds = new Set<string>();

export function saveChannelCredentials(
  businessId: string,
  channel: ChannelType,
  config: ChannelCredentialConfig
): void {
  channelSecrets.set(`${businessId}:${channel}`, config);
}

export function disconnectChannelCredentials(
  businessId: string,
  channel: ChannelType
): void {
  channelSecrets.delete(`${businessId}:${channel}`);
}

export function getChannelCredentials(
  businessId: string,
  channel: ChannelType
): ChannelCredentialConfig | undefined {
  return channelSecrets.get(`${businessId}:${channel}`);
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
  if (processedWebhookIds.size > 10000) {
    const first = processedWebhookIds.values().next().value;
    if (first) processedWebhookIds.delete(first);
  }
  return true;
}

export async function testOfficialChannelConnection(
  businessId: string,
  channel: ChannelType
): Promise<{ ok: boolean; accountName?: string; error?: string }> {
  const creds = getChannelCredentials(businessId, channel);
  if (!creds || !creds.accessToken || !creds.pageOrPhoneId) {
    return {
      ok: false,
      error: `Missing verified ${channel} API token or account ID. Connect credentials first or use Demo mode.`,
    };
  }

  try {
    const cleanId = encodeURIComponent(creds.pageOrPhoneId.trim());
    const url =
      channel === 'whatsapp'
        ? `https://graph.facebook.com/v21.0/${cleanId}?fields=display_phone_number,verified_name`
        : `https://graph.facebook.com/v21.0/${cleanId}?fields=name,username`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${creds.accessToken.trim()}` },
    });
    if (!res.ok) {
      return {
        ok: false,
        error: `Meta Graph API rejected credentials (HTTP ${res.status}).`,
      };
    }
    const data = (await res.json()) as {
      name?: string;
      username?: string;
      verified_name?: string;
      display_phone_number?: string;
    };
    return {
      ok: true,
      accountName: data.verified_name || data.name || data.username || data.display_phone_number || creds.pageOrPhoneId,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Meta Graph API.',
    };
  }
}

export async function sendOfficialChannelMessage(params: {
  businessId: string;
  channel: ChannelType;
  recipientId: string;
  text: string;
}): Promise<{ ok: boolean; externalMessageId?: string; error?: string }> {
  const creds = getChannelCredentials(params.businessId, params.channel);
  if (!creds) {
    return {
      ok: false,
      error: `Channel ${params.channel} is not connected with verified credentials.`,
    };
  }

  try {
    const cleanId = encodeURIComponent(creds.pageOrPhoneId.trim());
    const endpoint =
      params.channel === 'whatsapp'
        ? `https://graph.facebook.com/v21.0/${cleanId}/messages`
        : `https://graph.facebook.com/v21.0/me/messages`;

    const body =
      params.channel === 'whatsapp'
        ? {
            messaging_product: 'whatsapp',
            to: params.recipientId,
            type: 'text',
            text: { body: params.text },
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

    if (!res.ok) {
      return {
        ok: false,
        error: `Channel send failed with HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as { message_id?: string; messages?: { id: string }[] };
    return {
      ok: true,
      externalMessageId: data.message_id || data.messages?.[0]?.id,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error sending message.',
    };
  }
}
