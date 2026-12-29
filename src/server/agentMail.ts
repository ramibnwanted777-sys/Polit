import { AgentMailClient, AgentMailError } from 'agentmail';
import { getEnvVar } from './runtimeEnv';
import { claimWebhookEvent, completeWebhookEvent } from './channelAdapters';

/**
 * AgentMail integration for the OrderPilot AI email agent.
 *
 * The API key and webhook signing secret are read from the server environment.
 * Never return either value to the browser or include it in logs.
 */

export const AGENTMAIL_INBOX_CLIENT_ID = 'orderpilot-ai-agent-inbox-v1';
export const AGENTMAIL_WEBHOOK_TOLERANCE_SECONDS = 300;

export type AgentMailHeaderSource = Headers | Record<string, string | string[] | undefined>;

export interface CreateAgentMailInboxOptions {
  username?: string;
  domain?: string;
  displayName?: string;
  clientId?: string;
}

export interface AgentMailInboxSummary {
  inboxId: string;
  email: string;
  displayName?: string;
  clientId?: string;
}

export interface SendAgentMailInput {
  inboxId?: string;
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  idempotencyKey?: string;
}

export interface AgentMailSendResult {
  inboxId: string;
  messageId: string;
  threadId: string;
}

export interface ReplyToAgentMailInput {
  inboxId: string;
  messageId: string;
  text: string;
  html?: string;
  idempotencyKey?: string;
}

export interface AgentMailInboundMessage {
  eventId: string;
  inboxId: string;
  messageId: string;
  threadId?: string;
  from: string[];
  subject?: string;
  text: string;
}

export interface AgentMailWebhookPayload {
  event_type?: string;
  event_id?: string;
  message?: {
    inbox_id?: string;
    message_id?: string;
    thread_id?: string;
    from_?: string[];
    from?: string[];
    to?: string[];
    subject?: string;
    text?: string;
    extracted_text?: string;
    preview?: string;
  };
}

export type AgentMailWebhookStatus = 'replied' | 'duplicate' | 'in_flight' | 'ignored';

export interface AgentMailWebhookResult {
  ok: true;
  status: AgentMailWebhookStatus;
  httpStatus: 200 | 409;
  eventType?: string;
  eventId?: string;
  inboxId?: string;
  replyMessageId?: string;
  threadId?: string;
}

export interface HandleAgentMailWebhookInput {
  rawBody: string | Uint8Array | ArrayBuffer;
  headers: AgentMailHeaderSource;
  signingSecret?: string;
  reply?: string | ((message: AgentMailInboundMessage) => string | Promise<string>);
}

export class AgentMailWebhookError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'AgentMailWebhookError';
    this.statusCode = statusCode;
  }
}

export function formatAgentMailError(error: unknown): string {
  if (error instanceof AgentMailError) {
    const status = error.statusCode ? ` (HTTP ${error.statusCode})` : '';
    return `AgentMail request failed${status}: ${(error.message || 'Unknown error').slice(0, 300)}`;
  }
  if (error instanceof Error) {
    return (error.message || 'AgentMail request failed.').slice(0, 300);
  }
  return 'AgentMail request failed.';
}

export function isAgentMailConfigured(): boolean {
  return Boolean((getEnvVar('AGENTMAIL_API_KEY') || '').trim());
}

export function createAgentMailClient(apiKey?: string): AgentMailClient {
  const key = (apiKey ?? getEnvVar('AGENTMAIL_API_KEY') ?? '').trim();
  if (!key) {
    throw new Error('AGENTMAIL_API_KEY is not set. Add the AgentMail API key to the server environment.');
  }
  return new AgentMailClient({ apiKey: key });
}

async function createInboxWithClient(
  client: AgentMailClient,
  options: CreateAgentMailInboxOptions = {}
): Promise<AgentMailInboxSummary> {
  const username = options.username?.trim();
  const domain = options.domain?.trim();
  const inbox = await client.inboxes.create({
    clientId: options.clientId?.trim() || AGENTMAIL_INBOX_CLIENT_ID,
    displayName: options.displayName?.trim() || 'OrderPilot AI',
    ...(username ? { username } : {}),
    ...(domain ? { domain } : {}),
  });
  return {
    inboxId: inbox.inboxId,
    email: inbox.email,
    displayName: inbox.displayName,
    clientId: inbox.clientId,
  };
}

/** Creates (or idempotently reuses) the agent's AgentMail inbox. */
export async function createAgentMailInbox(
  options: CreateAgentMailInboxOptions = {}
): Promise<AgentMailInboxSummary> {
  return createInboxWithClient(createAgentMailClient(), options);
}

/** Sends an email through an inbox, creating the default agent inbox if needed. */
export async function sendAgentMailEmail(input: SendAgentMailInput): Promise<AgentMailSendResult> {
  const to = (Array.isArray(input.to) ? input.to : [input.to])
    .map((address) => address.trim())
    .filter(Boolean);
  const subject = input.subject.trim();
  const text = input.text.trim();
  if (to.length === 0) throw new Error('At least one recipient email address is required.');
  if (!subject) throw new Error('Email subject is required.');
  if (!text) throw new Error('Email text is required.');

  const client = createAgentMailClient();
  const inboxId = input.inboxId?.trim() || (await createInboxWithClient(client)).inboxId;
  const sent = await client.inboxes.messages.send(
    inboxId,
    {
      to,
      subject,
      text,
      ...(input.html ? { html: input.html } : {}),
    },
    input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined
  );
  return { inboxId, messageId: sent.messageId, threadId: sent.threadId };
}

/** Replies in the thread of an existing message from the same inbox. */
export async function replyToAgentMailMessage(input: ReplyToAgentMailInput): Promise<AgentMailSendResult> {
  const inboxId = input.inboxId.trim();
  const messageId = input.messageId.trim();
  const text = input.text.trim();
  if (!inboxId) throw new Error('AgentMail inboxId is required.');
  if (!messageId) throw new Error('AgentMail messageId is required.');
  if (!text) throw new Error('Reply text is required.');

  const client = createAgentMailClient();
  const sent = await client.inboxes.messages.reply(
    inboxId,
    messageId,
    {
      text,
      ...(input.html ? { html: input.html } : {}),
    },
    input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined
  );
  return { inboxId, messageId: sent.messageId, threadId: sent.threadId };
}

function readHeader(headers: AgentMailHeaderSource, name: string): string | undefined {
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue;
    return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

function toBytes(rawBody: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof rawBody === 'string') return new TextEncoder().encode(rawBody);
  if (rawBody instanceof Uint8Array) return rawBody;
  return new Uint8Array(rawBody);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function base64ToBytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies AgentMail's Svix signature headers against the exact raw request body.
 * AgentMail signs `${svix-id}.${svix-timestamp}.${rawBody}` with HMAC-SHA256.
 */
export async function verifyAgentMailWebhookSignature(
  rawBody: string | Uint8Array | ArrayBuffer,
  headers: AgentMailHeaderSource,
  signingSecret: string
): Promise<boolean> {
  const svixId = readHeader(headers, 'svix-id')?.trim();
  const svixTimestamp = readHeader(headers, 'svix-timestamp')?.trim();
  const svixSignature = readHeader(headers, 'svix-signature')?.trim();
  const secret = signingSecret.trim();
  if (!svixId || !svixTimestamp || !svixSignature || !secret) return false;

  if (!/^\d+$/.test(svixTimestamp)) return false;
  const timestampSeconds = Number(svixTimestamp);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(timestampSeconds)) return false;
  if (Math.abs(nowSeconds - timestampSeconds) > AGENTMAIL_WEBHOOK_TOLERANCE_SECONDS) return false;

  const encodedKey = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  let keyBytes: Uint8Array;
  try {
    keyBytes = base64ToBytes(encodedKey);
  } catch {
    return false;
  }
  if (keyBytes.length === 0) return false;

  const prefix = new TextEncoder().encode(`${svixId}.${svixTimestamp}.`);
  const bodyBytes = toBytes(rawBody);
  const signedBytes = new Uint8Array(prefix.length + bodyBytes.length);
  signedBytes.set(prefix, 0);
  signedBytes.set(bodyBytes, prefix.length);

  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, toArrayBuffer(signedBytes))
  );
  const expected = bytesToBase64(digest);

  const candidates = svixSignature
    .split(/\s+/)
    .map((part) => {
      const comma = part.indexOf(',');
      if (comma < 0) return '';
      return part.slice(0, comma) === 'v1' ? part.slice(comma + 1) : '';
    })
    .filter(Boolean);
  return candidates.some((candidate) => constantTimeEqual(candidate, expected));
}

export function buildDefaultAgentMailReply(
  message: Pick<AgentMailInboundMessage, 'subject'>
): string {
  const subject = (message.subject || '').trim().slice(0, 80);
  return `Hello,\n\nThank you for contacting OrderPilot AI. Your message${
    subject ? ` about "${subject}"` : ''
  } was received. A member of our team will follow up with you soon.\n\nOrderPilot AI`;
}

/** Wraps a plain-text email in the OrderPilot AI branded HTML layout (navy/blue, logo). */
export function buildBrandedAgentMailHtml(text: string): string {
  const appUrl = (getEnvVar('APP_URL') || 'https://orderpilot-ai-oa898z.freebuff.site').replace(/\/+$/, '');
  const safe = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br />');
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>OrderPilot AI</title></head>
<body style="margin:0;padding:0;background:#F5F7FB;font-family:Arial,Helvetica,sans-serif;color:#121A2D;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F7FB;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border:1px solid #E4E7EC;border-radius:14px;overflow:hidden;">
        <tr><td style="background:#121A2D;padding:18px 24px;">
          <img src="${appUrl}/logo-email-white.png" width="210" height="44" alt="OrderPilot AI" style="display:block;border:0;outline:none;text-decoration:none;height:44px;width:auto;" />
        </td></tr>
        <tr><td style="padding:24px;font-size:15px;line-height:1.7;color:#121A2D;">${safe}</td></tr>
        <tr><td style="padding:16px 24px;border-top:1px solid #E4E7EC;font-size:12px;color:#5B6478;">
          OrderPilot AI — <a href="${appUrl}" style="color:#214FD8;">${appUrl.replace(/^https?:\/\//, '')}</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function normalizeInboundMessage(
  payload: AgentMailWebhookPayload,
  fallbackText?: string
): AgentMailInboundMessage {
  const raw = payload.message || {};
  const inboxId = typeof raw.inbox_id === 'string' ? raw.inbox_id.trim() : '';
  const messageId = typeof raw.message_id === 'string' ? raw.message_id.trim() : '';
  const eventId = typeof payload.event_id === 'string' ? payload.event_id.trim() : '';
  if (!eventId || !inboxId || !messageId) {
    throw new AgentMailWebhookError(
      'AgentMail webhook is missing event_id, message.inbox_id, or message.message_id.',
      400
    );
  }
  const rawFrom = raw.from_ ?? raw.from ?? [];
  const from = Array.isArray(rawFrom)
    ? rawFrom.filter((value): value is string => typeof value === 'string')
    : [];
  const text = (
    fallbackText ??
    raw.extracted_text ??
    raw.text ??
    raw.preview ??
    ''
  ).trim();
  return {
    eventId,
    inboxId,
    messageId,
    threadId: typeof raw.thread_id === 'string' ? raw.thread_id.trim() : undefined,
    from,
    subject: typeof raw.subject === 'string' ? raw.subject : undefined,
    text,
  };
}

/**
 * Verifies, deduplicates, and handles an AgentMail webhook delivery.
 * A verified `message.received` event is answered in-thread through the SDK.
 */
export async function handleAgentMailWebhook(
  input: HandleAgentMailWebhookInput
): Promise<AgentMailWebhookResult> {
  const signingSecret = (input.signingSecret ?? getEnvVar('AGENTMAIL_WEBHOOK_SECRET') ?? '').trim();
  if (!signingSecret) {
    throw new AgentMailWebhookError(
      'AGENTMAIL_WEBHOOK_SECRET is not set. Add the AgentMail webhook signing secret to the server environment.',
      500
    );
  }

  const signatureValid = await verifyAgentMailWebhookSignature(
    input.rawBody,
    input.headers,
    signingSecret
  );
  if (!signatureValid) {
    throw new AgentMailWebhookError('Invalid AgentMail webhook signature.', 401);
  }

  const rawText =
    typeof input.rawBody === 'string' ? input.rawBody : new TextDecoder().decode(toBytes(input.rawBody));
  let payload: AgentMailWebhookPayload;
  try {
    payload = JSON.parse(rawText) as AgentMailWebhookPayload;
  } catch {
    throw new AgentMailWebhookError('Malformed AgentMail webhook JSON payload.', 400);
  }
  if (!payload || typeof payload !== 'object') {
    throw new AgentMailWebhookError('Malformed AgentMail webhook JSON payload.', 400);
  }

  if (payload.event_type !== 'message.received') {
    return {
      ok: true,
      status: 'ignored',
      httpStatus: 200,
      eventType: payload.event_type,
      eventId: typeof payload.event_id === 'string' ? payload.event_id : undefined,
    };
  }

  const initial = normalizeInboundMessage(payload);
  const claimKey = `agentmail:${initial.eventId}`;
  let claim: Awaited<ReturnType<typeof claimWebhookEvent>>;
  try {
    claim = await claimWebhookEvent(claimKey);
  } catch (err) {
    throw new AgentMailWebhookError(
      `Could not record AgentMail webhook event: ${formatAgentMailError(err)}`,
      500
    );
  }
  if (!claim.claimed) {
    if (claim.reason === 'in_flight') {
      return {
        ok: true,
        status: 'in_flight',
        httpStatus: 409,
        eventType: payload.event_type,
        eventId: initial.eventId,
        inboxId: initial.inboxId,
      };
    }
    return {
      ok: true,
      status: 'duplicate',
      httpStatus: 200,
      eventType: payload.event_type,
      eventId: initial.eventId,
      inboxId: initial.inboxId,
    };
  }

  try {
    let inbound = initial;
    if (!inbound.text) {
      // AgentMail omits bodies larger than 64 KiB from the webhook. Fetch the full message.
      const client = createAgentMailClient();
      const fullMessage = await client.inboxes.messages.get(inbound.inboxId, inbound.messageId);
      inbound = normalizeInboundMessage(
        payload,
        fullMessage.extractedText ?? fullMessage.text ?? fullMessage.preview ?? ''
      );
    }

    const replyText = (
      typeof input.reply === 'function'
        ? await input.reply(inbound)
        : input.reply ?? buildDefaultAgentMailReply(inbound)
    ).trim();

    if (!replyText) {
      await completeWebhookEvent(claimKey, { status: 'done', replyDelivery: 'skipped' });
      return {
        ok: true,
        status: 'ignored',
        httpStatus: 200,
        eventType: payload.event_type,
        eventId: inbound.eventId,
        inboxId: inbound.inboxId,
      };
    }

    const sent = await replyToAgentMailMessage({
      inboxId: inbound.inboxId,
      messageId: inbound.messageId,
      text: replyText,
      html: buildBrandedAgentMailHtml(replyText),
      idempotencyKey: `agentmail-${inbound.eventId}`,
    });
    await completeWebhookEvent(claimKey, { status: 'done', replyDelivery: 'sent' });
    return {
      ok: true,
      status: 'replied',
      httpStatus: 200,
      eventType: payload.event_type,
      eventId: inbound.eventId,
      inboxId: inbound.inboxId,
      replyMessageId: sent.messageId,
      threadId: sent.threadId,
    };
  } catch (err) {
    const message = formatAgentMailError(err);
    await completeWebhookEvent(claimKey, {
      status: 'failed',
      replyDelivery: 'failed',
      note: message,
    }).catch(() => {});
    if (err instanceof AgentMailWebhookError) throw err;
    throw new AgentMailWebhookError(message, 502);
  }
}
