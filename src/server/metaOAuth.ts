import crypto from 'node:crypto';
import type { EncryptedSecret } from './cryptoVault';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const OAUTH_SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes to select a Page
const MAX_OAUTH_SESSIONS = 1000;

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const OAUTH_SESSION_COOKIE_NAME = 'meta_oauth_session';

export interface PendingOAuthState {
  nonceHash: string;
  businessId: string;
  ownerUid: string;
  expiresAt: number;
}

export interface PendingMetaPage {
  id: string;
  name: string;
  category?: string;
  tasks?: string[];
  encryptedAccessToken: EncryptedSecret;
}

export interface PendingPageSelectionSession {
  businessId: string;
  ownerUid: string;
  pages: PendingMetaPage[];
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __metaOAuthPendingStates?: Map<string, PendingOAuthState>;
  __metaOAuthPageSessions?: Map<string, PendingPageSelectionSession>;
};

const pendingStates = (globalStore.__metaOAuthPendingStates ??= new Map());
const pendingPageSessions = (globalStore.__metaOAuthPageSessions ??= new Map());

export interface MinimalHttpRequest {
  protocol?: string;
  secure?: boolean;
  header?: (name: string) => string | undefined;
}

export function getAppUrl(req?: MinimalHttpRequest): string {
  const envUrl = process.env['APP_URL']?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  if (req && req.header) {
    const forwardedHost = req.header('x-forwarded-host')?.split(',')[0]?.trim();
    const host = forwardedHost || req.header('host')?.trim();
    if (host) {
      const forwardedProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim();
      const proto = forwardedProto || (req.secure ? 'https' : req.protocol || 'http');
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  return 'http://localhost:3000';
}

export function getExpectedOrigin(req?: MinimalHttpRequest): string {
  return new URL(getAppUrl(req)).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  req?: MinimalHttpRequest
): boolean {
  if (!originHeader) return false;
  try {
    if (originHeader === getExpectedOrigin(req)) return true;
    const host = req?.header?.('host')?.trim();
    if (host) {
      const originHost = new URL(originHeader).host;
      if (originHost === host) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback', req?: MinimalHttpRequest): string {
  return `${getAppUrl(req)}${callbackPath}`;
}

export function getOAuthCookieOptions(
  req?: MinimalHttpRequest,
  cookiePath = '/'
): {
  httpOnly: true;
  secure: boolean;
  sameSite: 'none' | 'lax';
  path: string;
} {
  const isHttps =
    Boolean(req?.secure) ||
    Boolean(req?.header?.('x-forwarded-proto')?.includes('https')) ||
    getAppUrl(req).startsWith('https://');
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: cookiePath,
  };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function createOAuthState(params: {
  businessId: string;
  ownerUid: string;
}): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
):
  | { valid: true; businessId: string; ownerUid: string }
  | { valid: false } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return { valid: false };
  }

  return {
    valid: true,
    businessId: entry.businessId,
    ownerUid: entry.ownerUid,
  };
}

export function createPendingPageSession(params: {
  businessId: string;
  ownerUid: string;
  pages: PendingMetaPage[];
}): string {
  const now = Date.now();
  for (const [key, entry] of pendingPageSessions.entries()) {
    if (entry.expiresAt <= now) pendingPageSessions.delete(key);
  }
  while (pendingPageSessions.size >= MAX_OAUTH_SESSIONS) {
    const oldestKey = pendingPageSessions.keys().next().value;
    if (!oldestKey) break;
    pendingPageSessions.delete(oldestKey);
  }

  const sessionId = crypto.randomBytes(32).toString('hex');
  pendingPageSessions.set(sessionId, {
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    pages: params.pages,
    expiresAt: now + OAUTH_SESSION_TTL_MS,
  });
  return sessionId;
}

export function getPendingPageSession(
  sessionId: string | undefined
): PendingPageSelectionSession | null {
  if (!sessionId) return null;
  const entry = pendingPageSessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    pendingPageSessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deletePendingPageSession(sessionId: string | undefined): void {
  if (sessionId) pendingPageSessions.delete(sessionId);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Meta authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Facebook authentication successful. Returning to OrderPilot AI...'
    : 'Facebook authentication could not be completed. You may close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Meta OAuth Callback</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #172033;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
