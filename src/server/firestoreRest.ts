import { getEnvVar, getFirebaseDatabaseId, getFirebaseProjectId } from './runtimeEnv';

type JsonRecord = Record<string, unknown>;

interface CachedAccessToken {
  token: string;
  expiresAtMs: number;
  cacheKey: string;
}

const globalStoreHolder = globalThis as typeof globalThis & {
  __opServerMemoryStore?: Map<string, Map<string, string>>;
  __opAllowMemoryStoreForTest?: boolean;
  __opSaAccessToken?: CachedAccessToken | null;
};

function getMemoryStore(): Map<string, Map<string, string>> {
  if (!globalStoreHolder.__opServerMemoryStore) {
    globalStoreHolder.__opServerMemoryStore = new Map();
  }
  return globalStoreHolder.__opServerMemoryStore;
}

export function enableInMemoryServerStoreForTest(enabled: boolean): void {
  globalStoreHolder.__opAllowMemoryStoreForTest = enabled;
  if (!enabled) {
    globalStoreHolder.__opServerMemoryStore = new Map();
  }
}

export function isInMemoryServerStoreEnabledForTest(): boolean {
  return Boolean(globalStoreHolder.__opAllowMemoryStoreForTest);
}

export function resetInMemoryServerStoreForTest(): void {
  globalStoreHolder.__opAllowMemoryStoreForTest = true;
  globalStoreHolder.__opServerMemoryStore = new Map();
  globalStoreHolder.__opSaAccessToken = null;
}

function assertMemoryFallbackAllowed(): void {
  if (!globalStoreHolder.__opAllowMemoryStoreForTest) {
    throw new Error(
      'FIRESTORE_SERVER_NOT_CONFIGURED: Missing FIREBASE_SERVICE_ACCOUNT_EMAIL or FIREBASE_PRIVATE_KEY for Firestore REST persistence.'
    );
  }
}

function getServiceAccountConfig(): { email: string; privateKeyPem: string } | null {
  const email = (getEnvVar('FIREBASE_SERVICE_ACCOUNT_EMAIL') || '').trim();
  const rawKey = (getEnvVar('FIREBASE_PRIVATE_KEY') || '').trim();
  if (!email || !rawKey || !rawKey.includes('PRIVATE KEY')) {
    return null;
  }
  return {
    email,
    privateKeyPem: rawKey.replace(/\\n/g, '\n'),
  };
}

export function isFirestoreServerConfigured(): boolean {
  return getServiceAccountConfig() !== null;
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

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getGoogleServiceAccountAccessToken(): Promise<string | null> {
  const sa = getServiceAccountConfig();
  if (!sa) return null;

  const cacheKey = `${sa.email}:${sa.privateKeyPem.slice(0, 32)}`;
  const cached = globalStoreHolder.__opSaAccessToken;
  if (cached && cached.cacheKey === cacheKey && Date.now() < cached.expiresAtMs - 60_000) {
    return cached.token;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncodeText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncodeText(
    JSON.stringify({
      iss: sa.email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );
  const unsignedJwt = `${header}.${claimSet}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(unsignedJwt)
  );

  const assertion = `${unsignedJwt}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let resp: globalThis.Response;
  try {
    resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Google OAuth2 token exchange failed (${resp.status}): ${errText}`);
  }

  const payload = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!payload.access_token) {
    throw new Error('Google OAuth2 response missing access_token.');
  }

  globalStoreHolder.__opSaAccessToken = {
    token: payload.access_token,
    expiresAtMs: Date.now() + (payload.expires_in || 3600) * 1000,
    cacheKey,
  };
  return payload.access_token;
}

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as JsonRecord)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(val: FirestoreValue): unknown {
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const out: JsonRecord = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

export function toFirestoreDocumentFields(data: unknown): Record<string, FirestoreValue> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { value: toFirestoreValue(data) };
  }
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(data as JsonRecord)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

export function fromFirestoreDocumentFields<T>(fields?: Record<string, FirestoreValue>): T {
  const out: JsonRecord = {};
  for (const [k, v] of Object.entries(fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out as T;
}

function getFirestoreDocumentUrl(collection: string, docId?: string): string {
  const projectId = encodeURIComponent(getFirebaseProjectId());
  const databaseId = encodeURIComponent(getFirebaseDatabaseId());
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/${encodeURIComponent(
    collection
  )}`;
  return docId ? `${base}/${encodeURIComponent(docId)}` : base;
}

export async function getServerDoc<T>(collection: string, docId: string): Promise<T | null> {
  const token = await getGoogleServiceAccountAccessToken();
  if (!token) {
    assertMemoryFallbackAllowed();
    const col = getMemoryStore().get(collection);
    const raw = col?.get(docId);
    return raw ? (JSON.parse(raw) as T) : null;
  }

  const resp = await fetch(getFirestoreDocumentUrl(collection, docId), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status === 404) {
    return null;
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore GET ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
  const doc = (await resp.json()) as { fields?: Record<string, FirestoreValue> };
  return fromFirestoreDocumentFields<T>(doc.fields);
}

export async function setServerDoc<T>(collection: string, docId: string, data: T): Promise<void> {
  const token = await getGoogleServiceAccountAccessToken();
  if (!token) {
    assertMemoryFallbackAllowed();
    const store = getMemoryStore();
    let col = store.get(collection);
    if (!col) {
      col = new Map();
      store.set(collection, col);
    }
    col.set(docId, JSON.stringify(data));
    return;
  }

  const fields = toFirestoreDocumentFields(data);
  const resp = await fetch(getFirestoreDocumentUrl(collection, docId), {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });

  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore PATCH ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
}

export async function createServerDocIfAbsent<T>(
  collection: string,
  docId: string,
  data: T
): Promise<boolean> {
  const token = await getGoogleServiceAccountAccessToken();
  if (!token) {
    assertMemoryFallbackAllowed();
    const store = getMemoryStore();
    let col = store.get(collection);
    if (!col) {
      col = new Map();
      store.set(collection, col);
    }
    if (col.has(docId)) return false;
    col.set(docId, JSON.stringify(data));
    return true;
  }

  const url = new URL(getFirestoreDocumentUrl(collection));
  url.searchParams.set('documentId', docId);
  const fields = toFirestoreDocumentFields(data);

  const resp = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });

  if (resp.status === 409) {
    return false;
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore CREATE ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
  return true;
}

export async function deleteServerDoc(collection: string, docId: string): Promise<void> {
  const token = await getGoogleServiceAccountAccessToken();
  if (!token) {
    assertMemoryFallbackAllowed();
    getMemoryStore().get(collection)?.delete(docId);
    return;
  }

  const resp = await fetch(getFirestoreDocumentUrl(collection, docId), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok && resp.status !== 404) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore DELETE ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
}

export async function listServerCollection<T>(
  collection: string,
  pageSize = 200
): Promise<{ id: string; data: T }[]> {
  const token = await getGoogleServiceAccountAccessToken();
  if (!token) {
    assertMemoryFallbackAllowed();
    const col = getMemoryStore().get(collection);
    if (!col) return [];
    const results: { id: string; data: T }[] = [];
    for (const [id, raw] of col.entries()) {
      results.push({ id, data: JSON.parse(raw) as T });
    }
    return results;
  }

  const items: { id: string; data: T }[] = [];
  let pageToken = '';

  do {
    const url = new URL(getFirestoreDocumentUrl(collection));
    url.searchParams.set('pageSize', String(pageSize));
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const resp = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (resp.status === 404) break;
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`Firestore LIST ${collection} failed (${resp.status}): ${txt}`);
    }
    const body = (await resp.json()) as {
      documents?: { name: string; fields?: Record<string, FirestoreValue> }[];
      nextPageToken?: string;
    };
    for (const doc of body.documents || []) {
      const id = decodeURIComponent(doc.name.split('/').pop() || '');
      if (id) {
        items.push({ id, data: fromFirestoreDocumentFields<T>(doc.fields) });
      }
    }
    pageToken = body.nextPageToken || '';
  } while (pageToken);

  return items;
}

export async function fetchBusinessDocWithUserToken(
  businessId: string,
  idToken: string
): Promise<{
  ok: boolean;
  ownerId?: string;
  name?: string;
  category?: string;
  description?: string;
  language?: string;
  currency?: string;
}> {
  const url = getFirestoreDocumentUrl('businesses', businessId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: controller.signal,
    });
    if (!resp.ok) return { ok: false };
    const docData = (await resp.json()) as {
      fields?: Record<string, FirestoreValue>;
    };
    const decoded = fromFirestoreDocumentFields<Record<string, unknown>>(docData.fields);
    return {
      ok: true,
      ownerId: typeof decoded.ownerId === 'string' ? decoded.ownerId : undefined,
      name: typeof decoded.name === 'string' ? decoded.name : undefined,
      category: typeof decoded.category === 'string' ? decoded.category : undefined,
      description: typeof decoded.description === 'string' ? decoded.description : undefined,
      language: typeof decoded.language === 'string' ? decoded.language : undefined,
      currency: typeof decoded.currency === 'string' ? decoded.currency : undefined,
    };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}
