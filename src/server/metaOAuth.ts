import {
  randomHex,
  sha256Hex,
  timingSafeEqualStrings,
  type EncryptedSecret,
} from './cryptoVault';
import { deleteServerDoc, getServerDoc, setServerDoc } from './firestoreRest';
import { getEnvVar } from './runtimeEnv';

const STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_SESSION_TTL_MS = 15 * 60 * 1000;
const OAUTH_STATES_COLLECTION = '_serverOAuthStates';
const OAUTH_SESSIONS_COLLECTION = '_serverOAuthSessions';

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

export function getAppUrl(fallbackOrigin?: string): string {
  const raw = (getEnvVar('APP_URL') || fallbackOrigin || 'http://localhost:3000').trim();
  if (!raw || raw === 'MY_APP_URL') {
    return (fallbackOrigin || 'http://localhost:3000').replace(/\/+$/, '');
  }
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(fallbackOrigin?: string): string {
  return new URL(getAppUrl(fallbackOrigin)).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  requestOrigin?: string
): boolean {
  if (!originHeader) return false;
  try {
    if (originHeader === getExpectedOrigin(requestOrigin)) return true;
    if (requestOrigin && originHeader === new URL(requestOrigin).origin) return true;
    return false;
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback', fallbackOrigin?: string): string {
  return `${getAppUrl(fallbackOrigin)}${callbackPath}`;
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
}): Promise<{ state: string; nonce: string }> {
  const state = randomHex(32);
  const nonce = randomHex(32);
  const nonceHash = await sha256Hex(nonce);

  await setServerDoc<PendingOAuthState>(OAUTH_STATES_COLLECTION, state, {
    nonceHash,
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    expiresAt: Date.now() + STATE_TTL_MS,
  });

  return { state, nonce };
}

export async function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): Promise<
  | { valid: true; businessId: string; ownerUid: string }
  | { valid: false }
> {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = await getServerDoc<PendingOAuthState>(OAUTH_STATES_COLLECTION, incomingState);
  if (!entry) return { valid: false };

  // Single-use cleanup
  await deleteServerDoc(OAUTH_STATES_COLLECTION, incomingState);

  if (entry.expiresAt <= Date.now()) return { valid: false };

  const actualHash = await sha256Hex(cookieNonce);
  if (!timingSafeEqualStrings(entry.nonceHash, actualHash)) {
    return { valid: false };
  }

  return {
    valid: true,
    businessId: entry.businessId,
    ownerUid: entry.ownerUid,
  };
}

export async function createPendingPageSession(params: {
  businessId: string;
  ownerUid: string;
  pages: PendingMetaPage[];
}): Promise<string> {
  const sessionId = randomHex(32);
  await setServerDoc<PendingPageSelectionSession>(OAUTH_SESSIONS_COLLECTION, sessionId, {
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    pages: params.pages,
    expiresAt: Date.now() + OAUTH_SESSION_TTL_MS,
  });
  return sessionId;
}

export async function getPendingPageSession(
  sessionId: string | undefined
): Promise<PendingPageSelectionSession | null> {
  if (!sessionId) return null;
  const entry = await getServerDoc<PendingPageSelectionSession>(
    OAUTH_SESSIONS_COLLECTION,
    sessionId
  );
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    await deleteServerDoc(OAUTH_SESSIONS_COLLECTION, sessionId);
    return null;
  }
  return entry;
}

export async function deletePendingPageSession(sessionId: string | undefined): Promise<void> {
  if (sessionId) {
    await deleteServerDoc(OAUTH_SESSIONS_COLLECTION, sessionId);
  }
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
