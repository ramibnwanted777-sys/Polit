import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EncryptedSecret } from './cryptoVault';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const OAUTH_SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes to select a Page
const MAX_OAUTH_SESSIONS = 1000;

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const OAUTH_SESSION_COOKIE_NAME = 'meta_oauth_session';

const DEFAULT_VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const SESSIONS_FILE = path.resolve(DEFAULT_VAULT_DIR, 'oauth-page-sessions.json');

function readSessionsFromDisk(): Map<string, PendingPageSelectionSession> {
  try {
    if (!fs.existsSync(SESSIONS_FILE)) return new Map();
    const raw = fs.readFileSync(SESSIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, PendingPageSelectionSession>;
    const map = new Map<string, PendingPageSelectionSession>();
    const now = Date.now();
    for (const [key, val] of Object.entries(parsed)) {
      if (val && val.expiresAt > now) {
        map.set(key, val);
      }
    }
    return map;
  } catch {
    return new Map();
  }
}

function writeSessionsToDisk(map: Map<string, PendingPageSelectionSession>): void {
  try {
    fs.mkdirSync(DEFAULT_VAULT_DIR, { recursive: true });
    const obj: Record<string, PendingPageSelectionSession> = {};
    const now = Date.now();
    for (const [k, v] of map.entries()) {
      if (v.expiresAt > now) obj[k] = v;
    }
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify(obj, null, 2), { mode: 0o600 });
  } catch {
    // Non-blocking
  }
}

export interface PendingOAuthState {
  nonceHash: string;
  businessId: string;
  ownerUid: string;
  redirectUri?: string;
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

export interface PendingOAuthLaunch {
  nonce: string;
  redirectUrl: string;
  expiresAt: number;
}

export interface RecentOAuthErrorEntry {
  error: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __metaOAuthPendingStates?: Map<string, PendingOAuthState>;
  __metaOAuthPageSessions?: Map<string, PendingPageSelectionSession>;
  __metaOAuthLaunches?: Map<string, PendingOAuthLaunch>;
  __metaOAuthRecentErrors?: Map<string, RecentOAuthErrorEntry>;
};

const pendingStates = (globalStore.__metaOAuthPendingStates ??= new Map());
const pendingPageSessions = (globalStore.__metaOAuthPageSessions ??= readSessionsFromDisk());
const pendingLaunches = (globalStore.__metaOAuthLaunches ??= new Map());
const recentOAuthErrors = (globalStore.__metaOAuthRecentErrors ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  requestHost?: string
): boolean {
  if (!originHeader) return false;
  try {
    if (originHeader === getExpectedOrigin()) return true;
    if (requestHost) {
      const originUrl = new URL(originHeader);
      if (originUrl.host === requestHost) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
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

export function createOAuthLaunchToken(params: {
  nonce: string;
  redirectUrl: string;
}): string {
  const now = Date.now();
  for (const [k, v] of pendingLaunches.entries()) {
    if (v.expiresAt <= now) pendingLaunches.delete(k);
  }
  const launchToken = crypto.randomBytes(24).toString('hex');
  pendingLaunches.set(launchToken, {
    nonce: params.nonce,
    redirectUrl: params.redirectUrl,
    expiresAt: now + 5 * 60 * 1000,
  });
  return launchToken;
}

export function consumeOAuthLaunchToken(
  launchToken: string | undefined
): PendingOAuthLaunch | null {
  if (!launchToken) return null;
  const entry = pendingLaunches.get(launchToken);
  if (!entry) return null;
  pendingLaunches.delete(launchToken);
  if (entry.expiresAt <= Date.now()) return null;
  return entry;
}

export function createOAuthState(params: {
  businessId: string;
  ownerUid: string;
  redirectUri?: string;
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

  recentOAuthErrors.delete(`${params.businessId}:${params.ownerUid}`);

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    redirectUri: params.redirectUri,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
):
  | { valid: true; businessId: string; ownerUid: string; redirectUri?: string }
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
    redirectUri: entry.redirectUri,
  };
}

export function recordRecentOAuthError(
  businessId: string,
  ownerUid: string,
  error: string
): void {
  const clean = String(error || '').trim();
  if (!businessId || !ownerUid || !clean) return;
  recentOAuthErrors.set(`${businessId}:${ownerUid}`, {
    error: clean,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
}

export function consumeRecentOAuthError(
  businessId: string,
  ownerUid: string
): string | null {
  const key = `${businessId}:${ownerUid}`;
  const entry = recentOAuthErrors.get(key);
  if (!entry) return null;
  recentOAuthErrors.delete(key);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.error;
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

  recentOAuthErrors.delete(`${params.businessId}:${params.ownerUid}`);

  const sessionId = crypto.randomBytes(32).toString('hex');
  pendingPageSessions.set(sessionId, {
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    pages: params.pages,
    expiresAt: now + OAUTH_SESSION_TTL_MS,
  });
  writeSessionsToDisk(pendingPageSessions);
  return sessionId;
}

export function getPendingPageSession(
  sessionId: string | undefined
): PendingPageSelectionSession | null {
  if (!sessionId) return null;
  let entry = pendingPageSessions.get(sessionId);
  if (!entry) {
    const fromDisk = readSessionsFromDisk();
    entry = fromDisk.get(sessionId);
    if (entry) {
      pendingPageSessions.set(sessionId, entry);
    }
  }
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    pendingPageSessions.delete(sessionId);
    writeSessionsToDisk(pendingPageSessions);
    return null;
  }
  return entry;
}

export function findPendingPageSessionForOwner(
  businessId: string,
  ownerUid: string
): { sessionId: string; session: PendingPageSelectionSession } | null {
  const now = Date.now();
  const disk = readSessionsFromDisk();
  for (const [sid, entry] of disk.entries()) {
    if (!pendingPageSessions.has(sid)) {
      pendingPageSessions.set(sid, entry);
    }
  }
  let matched: { sessionId: string; session: PendingPageSelectionSession } | null = null;
  for (const [sid, entry] of pendingPageSessions.entries()) {
    if (entry.expiresAt <= now) {
      pendingPageSessions.delete(sid);
      continue;
    }
    if (entry.businessId === businessId && entry.ownerUid === ownerUid) {
      if (!matched || entry.expiresAt > matched.session.expiresAt) {
        matched = { sessionId: sid, session: entry };
      }
    }
  }
  return matched;
}

export function deletePendingPageSession(sessionId: string | undefined): void {
  if (sessionId) {
    pendingPageSessions.delete(sessionId);
    writeSessionsToDisk(pendingPageSessions);
  }
}

function escapeHtmlText(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
  sessionId?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', sessionId, ts: Date.now() }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Meta authentication failed', ts: Date.now() };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'تمت المصادقة مع فيسبوك بنجاح. جاري العودة إلى OrderPilot AI... / Facebook authentication successful.'
    : `تعذر إتمام ربط فيسبوك: ${escapeHtmlText(errorMessage || 'Meta authentication failed')}`;

  return `<!doctype html>
<html dir="auto">
  <head><meta charset="utf-8" /><title>Meta OAuth Callback</title></head>
  <body style="font-family: system-ui, -apple-system, sans-serif; padding: 32px 24px; color: #172033; text-align: center; background: #F5F7FB;">
    <div style="max-width: 460px; margin: 24px auto; background: #fff; border: 1px solid #E5E7EB; border-radius: 16px; padding: 24px;">
      <p style="font-size: 14px; line-height: 1.6; margin: 0 0 16px; color: ${success ? '#16A36A' : '#E5484D'}; font-weight: 600;">${statusText}</p>
      <button type="button" onclick="window.close()" style="padding: 10px 18px; border-radius: 10px; border: 1px solid #CBD5E1; background: #172033; color: #fff; font-size: 13px; cursor: pointer;">إغلاق النافذة · Close Window</button>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var bc = new BroadcastChannel('orderpilot_meta_oauth');
            bc.postMessage(msg);
            bc.close();
          }
        } catch (e) {}
        try {
          if (window.localStorage) {
            window.localStorage.setItem('orderpilot_meta_oauth_event', JSON.stringify(msg));
          }
        } catch (e) {}
        if (window.opener) {
          try {
            if (msg.sessionId && window.opener.sessionStorage) {
              window.opener.sessionStorage.setItem('meta_oauth_pending_session', msg.sessionId);
            }
          } catch (e) {}
          try {
            window.opener.postMessage(msg, '*');
          } catch (err) {
            try {
              window.opener.postMessage(msg, window.location.origin);
            } catch (err2) {}
          }
        }
        ${success ? 'setTimeout(function() { try { window.close(); } catch (e) {} }, 600);' : ''}
      })();
    </script>
  </body>
</html>`;
}
