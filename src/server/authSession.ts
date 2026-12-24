import type { Language } from '../shared/types';
import {
  deleteServerDoc,
  getServerDoc,
  getServiceAccountCredentials,
  pemPrivateKeyToBuffer,
  setServerDoc,
} from './firestoreRest';

/**
 * Persistent server-side login sessions.
 * The browser receives an HttpOnly cookie that holds only a random session id.
 * The session record itself lives in Firestore (survives restarts and clears of browser storage).
 */
export const SERVER_SESSION_COOKIE_NAME = 'op_session';
export const SERVER_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

const AUTH_SESSIONS_COLLECTION = 'authSessions';
const USER_PREFERENCES_COLLECTION = 'userPreferences';
const GOOGLE_IDENTITY_TOOLKIT_AUDIENCE =
  'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';

export interface ServerSessionRecord {
  uid: string;
  email: string;
  displayName?: string;
  createdAt: string;
  expiresAt: number;
  lastSeenAt: string;
}

export interface UserPreferences {
  language?: Language;
  theme?: 'light' | 'dark';
  updatedAt?: string;
}

function randomHex(byteCount = 48): string {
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

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlEncodeText(text: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(text));
}

function isValidSessionId(sessionId: string | undefined | null): sessionId is string {
  return typeof sessionId === 'string' && /^[a-f0-9]{32,128}$/i.test(sessionId);
}

export async function createServerSession(params: {
  uid: string;
  email: string;
  displayName?: string;
}): Promise<{ sessionId: string; expiresAt: number }> {
  const sessionId = randomHex(48);
  const docId = await sha256Hex(sessionId);
  const now = Date.now();
  const record: ServerSessionRecord = {
    uid: params.uid,
    email: (params.email || '').trim().toLowerCase(),
    ...(params.displayName ? { displayName: params.displayName.trim().slice(0, 120) } : {}),
    createdAt: new Date(now).toISOString(),
    expiresAt: now + SERVER_SESSION_TTL_SECONDS * 1000,
    lastSeenAt: new Date(now).toISOString(),
  };
  await setServerDoc(AUTH_SESSIONS_COLLECTION, docId, record);
  return { sessionId, expiresAt: record.expiresAt };
}

export async function getServerSession(
  sessionId: string | undefined | null
): Promise<ServerSessionRecord | null> {
  if (!isValidSessionId(sessionId)) return null;
  const docId = await sha256Hex(sessionId);
  let entry: ServerSessionRecord | null = null;
  try {
    entry = await getServerDoc<ServerSessionRecord>(AUTH_SESSIONS_COLLECTION, docId);
  } catch {
    return null;
  }
  if (!entry || !entry.uid) return null;
  if (!entry.expiresAt || entry.expiresAt <= Date.now()) {
    await deleteServerDoc(AUTH_SESSIONS_COLLECTION, docId).catch(() => {});
    return null;
  }
  return entry;
}

export async function deleteServerSession(sessionId: string | undefined | null): Promise<void> {
  if (!isValidSessionId(sessionId)) return;
  const docId = await sha256Hex(sessionId);
  await deleteServerDoc(AUTH_SESSIONS_COLLECTION, docId).catch(() => {});
}

/**
 * Mints a Firebase custom token for the stored session uid so the browser can
 * re-open a Firebase login without asking the user to sign in again.
 * Returns null when service-account signing is not available on the server.
 */
export async function createFirebaseCustomToken(uid: string): Promise<string | null> {
  const creds = getServiceAccountCredentials();
  if (!creds || !uid) return null;
  try {
    const now = Math.floor(Date.now() / 1000);
    const header = base64UrlEncodeText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64UrlEncodeText(
      JSON.stringify({
        iss: creds.clientEmail,
        sub: creds.clientEmail,
        aud: GOOGLE_IDENTITY_TOOLKIT_AUDIENCE,
        iat: now,
        exp: now + 3600,
        uid,
      })
    );
    const signingInput = `${header}.${payload}`;
    const cryptoKey = await crypto.subtle.importKey(
      'pkcs8',
      pemPrivateKeyToBuffer(creds.privateKey),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      new TextEncoder().encode(signingInput)
    );
    return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
  } catch {
    return null;
  }
}

export async function getUserPreferences(uid: string): Promise<UserPreferences | null> {
  if (!uid) return null;
  try {
    const doc = await getServerDoc<UserPreferences>(USER_PREFERENCES_COLLECTION, uid);
    if (!doc) return null;
    return {
      ...(doc.language === 'ar' || doc.language === 'fr' || doc.language === 'en'
        ? { language: doc.language }
        : {}),
      ...(doc.theme === 'light' || doc.theme === 'dark' ? { theme: doc.theme } : {}),
    };
  } catch {
    return null;
  }
}

export async function saveUserPreferences(
  uid: string,
  input: { language?: unknown; theme?: unknown }
): Promise<UserPreferences> {
  const next: UserPreferences = {
    ...(input.language === 'ar' || input.language === 'fr' || input.language === 'en'
      ? { language: input.language }
      : {}),
    ...(input.theme === 'light' || input.theme === 'dark' ? { theme: input.theme } : {}),
    updatedAt: new Date().toISOString(),
  };
  await setServerDoc(USER_PREFERENCES_COLLECTION, uid, next);
  return next;
}
