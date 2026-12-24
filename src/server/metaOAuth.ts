import type { EncryptedSecret } from './cryptoVault';
import { deleteServerDoc, getServerDoc, setServerDoc } from './firestoreRest';
import { getEnvVar } from './runtimeEnv';

const STATE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const OAUTH_SESSION_TTL_MS = 60 * 60 * 1000; // 60 minutes to select a Page
const OAUTH_STATES_COLLECTION = 'metaOAuthStates';
const OAUTH_SESSIONS_COLLECTION = 'metaOAuthSessions';

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const OAUTH_SESSION_COOKIE_NAME = 'meta_oauth_session';

export type MetaOAuthChannel = 'messenger' | 'instagram' | 'whatsapp';

export interface PendingOAuthState {
  nonceHash: string;
  businessId: string;
  ownerUid: string;
  channel?: MetaOAuthChannel;
  expiresAt: number;
}

export interface PendingMetaPage {
  id: string;
  name: string;
  category?: string;
  tasks?: string[];
  encryptedAccessToken: EncryptedSecret;
}

export interface PendingMetaAccount extends PendingMetaPage {
  channel?: MetaOAuthChannel;
  username?: string;
  phoneNumber?: string;
  pageId?: string;
  pageName?: string;
  wabaId?: string;
  businessId?: string;
  businessName?: string;
}

export type MetaPermissionStatus = 'granted' | 'declined' | 'expired' | 'unknown';

export interface MetaPermissionReview {
  name: string;
  status: MetaPermissionStatus;
}

export interface PendingPageSelectionSession {
  businessId: string;
  ownerUid: string;
  channel?: MetaOAuthChannel;
  pages: PendingMetaPage[];
  accounts?: PendingMetaAccount[];
  permissions?: MetaPermissionReview[];
  requestedScopes?: string[];
  expiresAt: number;
}

export interface MinimalHttpRequest {
  protocol?: string;
  secure?: boolean;
  header?: (name: string) => string | undefined;
}

export type AppOriginInput = MinimalHttpRequest | string | undefined;

function randomHex(byteCount = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function getAppUrl(reqOrOrigin?: AppOriginInput): string {
  const envUrl = getEnvVar('APP_URL')?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  if (typeof reqOrOrigin === 'string' && reqOrOrigin.trim()) {
    try {
      return new URL(reqOrOrigin.trim()).origin;
    } catch {
      return reqOrOrigin.trim().replace(/\/+$/, '');
    }
  }
  if (reqOrOrigin && typeof reqOrOrigin === 'object' && reqOrOrigin.header) {
    const forwardedHost = reqOrOrigin.header('x-forwarded-host')?.split(',')[0]?.trim();
    const host = forwardedHost || reqOrOrigin.header('host')?.trim();
    if (host) {
      const forwardedProto = reqOrOrigin.header('x-forwarded-proto')?.split(',')[0]?.trim();
      const proto =
        forwardedProto || (reqOrOrigin.secure ? 'https' : reqOrOrigin.protocol || 'http');
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  return 'http://localhost:3000';
}

export function getExpectedOrigin(reqOrOrigin?: AppOriginInput): string {
  return new URL(getAppUrl(reqOrOrigin)).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  reqOrOrigin?: AppOriginInput
): boolean {
  if (!originHeader) return false;
  try {
    if (originHeader === getExpectedOrigin(reqOrOrigin)) return true;
    if (typeof reqOrOrigin === 'string' && reqOrOrigin.trim()) {
      return new URL(originHeader).origin === new URL(reqOrOrigin.trim()).origin;
    }
    const host =
      typeof reqOrOrigin === 'object' ? reqOrOrigin?.header?.('host')?.trim() : undefined;
    if (host) {
      const originHost = new URL(originHeader).host;
      if (originHost === host) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getRedirectUri(
  callbackPath = '/auth/callback',
  reqOrOrigin?: AppOriginInput
): string {
  return `${getAppUrl(reqOrOrigin)}${callbackPath}`;
}

export function getOAuthCookieOptions(
  reqOrOrigin?: AppOriginInput,
  cookiePath = '/'
): {
  httpOnly: true;
  secure: boolean;
  sameSite: 'none' | 'lax';
  path: string;
} {
  const isHttps =
    (typeof reqOrOrigin === 'object' &&
      (Boolean(reqOrOrigin?.secure) ||
        Boolean(reqOrOrigin?.header?.('x-forwarded-proto')?.includes('https')))) ||
    getAppUrl(reqOrOrigin).startsWith('https://');
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: cookiePath,
  };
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

export async function createOAuthState(params: {
  businessId: string;
  ownerUid: string;
  channel?: MetaOAuthChannel;
}): Promise<{ state: string; nonce: string }> {
  const now = Date.now();
  const state = randomHex(32);
  const nonce = randomHex(32);
  const entry: PendingOAuthState = {
    nonceHash: await sha256Hex(nonce),
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    channel: params.channel || 'messenger',
    expiresAt: now + STATE_TTL_MS,
  };
  await setServerDoc(OAUTH_STATES_COLLECTION, state, entry);
  return { state, nonce };
}

export async function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): Promise<
  | { valid: true; businessId: string; ownerUid: string; channel: MetaOAuthChannel }
  | { valid: false }
> {
  if (!incomingState || !/^[a-f0-9]{32,128}$/i.test(incomingState)) {
    return { valid: false };
  }
  const entry = await getServerDoc<PendingOAuthState>(OAUTH_STATES_COLLECTION, incomingState);
  if (!entry) return { valid: false };
  await deleteServerDoc(OAUTH_STATES_COLLECTION, incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { valid: false };

  // The state record itself is stored on the server (single-use, random, short-lived),
  // so a lost browser cookie (in-app browser, redirect) does not break the link flow.
  // When the cookie is present it must still match.
  if (cookieNonce) {
    const actualHash = await sha256Hex(cookieNonce);
    if (!constantTimeEqualHex(entry.nonceHash, actualHash)) {
      return { valid: false };
    }
  }

  return {
    valid: true,
    businessId: entry.businessId,
    ownerUid: entry.ownerUid,
    channel: entry.channel || 'messenger',
  };
}

export async function createPendingPageSession(params: {
  businessId: string;
  ownerUid: string;
  pages?: PendingMetaPage[];
  accounts?: PendingMetaAccount[];
  channel?: MetaOAuthChannel;
  permissions?: MetaPermissionReview[];
  requestedScopes?: string[];
  sessionId?: string;
}): Promise<string> {
  const sessionId =
    params.sessionId && /^[a-f0-9]{32,128}$/i.test(params.sessionId)
      ? params.sessionId
      : randomHex(32);
  const accounts = params.accounts ?? params.pages ?? [];
  const session: PendingPageSelectionSession = {
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    channel: params.channel || 'messenger',
    pages: params.pages ?? accounts,
    accounts,
    permissions: params.permissions,
    requestedScopes: params.requestedScopes,
    expiresAt: Date.now() + OAUTH_SESSION_TTL_MS,
  };
  await setServerDoc(OAUTH_SESSIONS_COLLECTION, sessionId, session);
  return sessionId;
}

export async function getPendingPageSession(
  sessionId: string | undefined
): Promise<PendingPageSelectionSession | null> {
  if (!sessionId || !/^[a-f0-9]{32,128}$/i.test(sessionId)) return null;
  const entry = await getServerDoc<PendingPageSelectionSession>(OAUTH_SESSIONS_COLLECTION, sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    await deleteServerDoc(OAUTH_SESSIONS_COLLECTION, sessionId);
    return null;
  }
  return entry;
}

export async function deletePendingPageSession(sessionId: string | undefined): Promise<void> {
  if (sessionId && /^[a-f0-9]{32,128}$/i.test(sessionId)) {
    await deleteServerDoc(OAUTH_SESSIONS_COLLECTION, sessionId);
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
  sessionId?: string
): string {
  const payload = success
    ? sessionId
      ? { type: 'OAUTH_AUTH_SUCCESS', sessionId }
      : { type: 'OAUTH_AUTH_SUCCESS' }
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
        function notify() {
          if (!window.opener) return false;
          try {
            window.opener.postMessage(msg, window.location.origin);
            return true;
          } catch (err) {
            return false;
          }
        }
        if (notify()) {
          notify();
          setTimeout(function () {
            notify();
            window.close();
          }, 400);
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
