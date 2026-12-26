import { getEnvVar } from './runtimeEnv';

// Signs the short-lived internal task that asks the Worker to generate and send
// a Messenger AI reply in its own invocation (same path as the manual retry).

export type MessengerReplyTaskKind = 'reply' | 'watchdog';

function getTaskSecret(): string {
  const secret = (getEnvVar('API_KEY_ENCRYPTION_SECRET') || '').trim();
  return secret.length >= 16 ? secret : '';
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

async function sign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return toHex(new Uint8Array(sig));
}

function normalizeTaskKind(value: unknown): MessengerReplyTaskKind {
  return value === 'watchdog' ? 'watchdog' : 'reply';
}

function normalizeAttempt(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 10);
}

function payloadFor(
  businessId: string,
  conversationId: string,
  expiresAt: number,
  attempt: number,
  kind: MessengerReplyTaskKind,
  lean: boolean
): string {
  return `messenger-reply:${businessId}:${conversationId}:${expiresAt}:${attempt}:${kind}:${lean ? 'lean' : 'full'}`;
}

export async function createMessengerReplyTaskToken(params: {
  businessId: string;
  conversationId: string;
  expiresAt: number;
  attempt?: number;
  kind?: MessengerReplyTaskKind;
  lean?: boolean;
}): Promise<string | null> {
  const secret = getTaskSecret();
  if (!secret) return null;
  return sign(
    payloadFor(
      params.businessId,
      params.conversationId,
      params.expiresAt,
      normalizeAttempt(params.attempt),
      normalizeTaskKind(params.kind),
      params.lean === true
    ),
    secret
  );
}

export async function verifyMessengerReplyTaskToken(params: {
  businessId: string;
  conversationId: string;
  expiresAt: number;
  token: string;
  attempt?: number;
  kind?: MessengerReplyTaskKind;
  lean?: boolean;
}): Promise<boolean> {
  const secret = getTaskSecret();
  if (!secret || !params.token) return false;
  const now = Date.now();
  if (!Number.isFinite(params.expiresAt) || params.expiresAt < now) return false;
  if (params.expiresAt > now + 10 * 60_000) return false;
  const expected = await sign(
    payloadFor(
      params.businessId,
      params.conversationId,
      params.expiresAt,
      normalizeAttempt(params.attempt),
      normalizeTaskKind(params.kind),
      params.lean === true
    ),
    secret
  );
  const provided = params.token.trim().toLowerCase();
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return diff === 0;
}
