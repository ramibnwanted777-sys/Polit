import { getEnvVar, getFirebaseDatabaseId, getFirebaseProjectId, getFirestoreGcpFetcher } from './runtimeEnv';
import { getActiveSubrequestBudget } from './subrequestBudget';

type JsonRecord = Record<string, unknown>;

export type FirestoreServerAuthMethod = 'direct_wif' | 'service_account' | 'in_memory' | 'none';

export type FirestoreServerMode =
  | 'wif_federated_credentials'
  | 'service_account'
  | 'in_memory'
  | 'unconfigured';

export interface FirestoreServerDiagnostics {
  configured: boolean;
  mode: FirestoreServerMode;
  configSource: FirestoreServerMode | 'none';
  authMethod: FirestoreServerAuthMethod;
  provider: 'cloudflare_federated_credentials' | 'google_service_account' | null;
  projectId: string;
  databaseId: string;
  hasWifBinding: boolean;
  missingSecrets: string[];
  wifBindingDetails: {
    binding: string;
    pool: string;
    provider: string;
    workloadIdentityProvider: string;
    workerSubject: string;
  };
  error?: string;
  cloudflareGuide: string[];
}

export interface FirestoreLiveProbeResult {
  ok: boolean;
  configured: boolean;
  mode: FirestoreServerMode;
  projectId: string;
  databaseId: string;
  authOk: boolean;
  writeOk: boolean;
  readOk: boolean;
  deleteOk: boolean;
  latencyMs: number;
  checkedAt: string;
  error?: string;
}

const FIRESTORE_TIMEOUT_MS = 10_000;

const globalStoreHolder = globalThis as typeof globalThis & {
  __opServerMemoryStore?: Map<string, Map<string, string>>;
  __opAllowMemoryStoreForTest?: boolean;
  __opStoreGeneration?: number;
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
  globalStoreHolder.__opStoreGeneration = (globalStoreHolder.__opStoreGeneration || 0) + 1;
}

export function hasRealFirestoreWifBinding(): boolean {
  return getFirestoreGcpFetcher() !== null;
}

/** True when Firestore is live (WIF binding or service account), not in-memory test mode. */
export function isLiveServerFirestoreConfigured(): boolean {
  return getFirestoreGcpFetcher() !== null || hasServiceAccountCredentials();
}

// ── Per-invocation Firestore session ────────────────────────────────────────
// In live mode (WIF or service account) reads are cached for the invocation,
// several document reads go through one :batchGet, and all writes are buffered
// and sent in one :commit request. This removes repeated reads/writes to the
// same document during one Messenger reply. In-memory tests stay immediate.

interface PendingFirestoreWrite {
  collection: string;
  docId: string;
  data?: unknown;
  delete?: boolean;
}

interface FirestoreRequestSession {
  reads: Map<string, unknown>;
  lists: Map<string, { id: string; data: unknown }[]>;
  writes: Map<string, PendingFirestoreWrite>;
  updateTimes: Map<string, string>;
}

import { AsyncLocalStorage } from 'node:async_hooks';

// Per-request session stack. Concurrent invocations in one isolate must never
// share reads/writes or pop each other's session.
const sessionStorage = new AsyncLocalStorage<FirestoreRequestSession[]>();

function sessionStack(): FirestoreRequestSession[] {
  return sessionStorage.getStore() || [];
}

function activeLiveSession(): FirestoreRequestSession | null {
  const stack = sessionStack();
  if (stack.length === 0) return null;
  // Only buffer when a real Firestore backend is configured.
  if (!getFirestoreGcpFetcher() && !hasServiceAccountCredentials()) return null;
  return stack[stack.length - 1];
}

function docKey(collection: string, docId: string): string {
  return `${collection}/${docId}`;
}

export function beginFirestoreRequestSession(): void {
  const previous = sessionStorage.getStore() || [];
  sessionStorage.enterWith([
    ...previous,
    {
      reads: new Map(),
      lists: new Map(),
      writes: new Map(),
      updateTimes: new Map(),
    },
  ]);
}

export function endFirestoreRequestSession(): void {
  const current = sessionStorage.getStore() || [];
  sessionStorage.enterWith(current.length > 1 ? current.slice(0, -1) : []);
}

/** Runs the callback inside its own Firestore request session (safe for concurrent invocations). */
export function runWithFirestoreRequestSession<T>(fn: () => T): T {
  const previous = sessionStorage.getStore() || [];
  return sessionStorage.run(
    [
      ...previous,
      {
        reads: new Map(),
        lists: new Map(),
        writes: new Map(),
        updateTimes: new Map(),
      },
    ],
    fn
  );
}

export async function flushFirestoreRequestSession(): Promise<void> {
  const session = activeLiveSession();
  if (!session || session.writes.size === 0) return;
  const pending = [...session.writes.entries()];
  const projectId = encodeURIComponent(getFirebaseProjectId());
  const databaseId = encodeURIComponent(getFirebaseDatabaseId());
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents:commit`;
  const writes = pending.map(([, op]) => {
    const name = getFirestoreDocumentName(op.collection, op.docId);
    if (op.delete) return { delete: name };
    return { update: { name, fields: toFirestoreDocumentFields(op.data) } };
  });
  const resp = await firestoreWifFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore commit failed (${resp.status}): ${txt.slice(0, 300)}`);
  }
  // Clear only the ops that were committed; keep any write queued during the request.
  for (const [key, op] of pending) {
    if (session.writes.get(key) === op) session.writes.delete(key);
  }
}

interface ServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
}

function normalizeServiceAccountKey(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

function parseServiceAccountJson(rawInput: string): ServiceAccountCredentials | null {
  const raw = rawInput.trim();
  if (!raw) return null;

  const candidates: string[] = [raw];
  // Accept a JSON string that wraps the key document (extra quotes).
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      const unwrapped = JSON.parse(raw);
      if (typeof unwrapped === 'string') candidates.push(unwrapped.trim());
    } catch {
      // Ignore.
    }
  }
  // Accept base64-encoded JSON (single line, no newline/quote problems).
  try {
    const compact = raw.replace(/\s+/g, '');
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
      candidates.push(atob(compact));
    }
  } catch {
    // Ignore.
  }
  // Accept JSON where private_key contains literal newlines inside the string.
  candidates.push(raw.replace(/\r?\n/g, '\\n'));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as { client_email?: string; private_key?: string };
      const clientEmail = (parsed.client_email || '').trim();
      const privateKey = normalizeServiceAccountKey(parsed.private_key || '');
      if (clientEmail && privateKey) {
        return { clientEmail, privateKey };
      }
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

export function getServiceAccountCredentials(): ServiceAccountCredentials | null {
  const rawJson = (getEnvVar('FIREBASE_SERVICE_ACCOUNT_JSON') || '').trim();
  if (rawJson) {
    const parsed = parseServiceAccountJson(rawJson);
    if (parsed) return parsed;
  }
  const clientEmail = (getEnvVar('FIREBASE_SERVICE_ACCOUNT_EMAIL') || '').trim();
  const privateKey = normalizeServiceAccountKey(getEnvVar('FIREBASE_PRIVATE_KEY') || '');
  if (clientEmail && privateKey) {
    return { clientEmail, privateKey };
  }
  return null;
}

function hasServiceAccountCredentials(): boolean {
  return getServiceAccountCredentials() !== null;
}

export function getServiceAccountSecretDebug(): { present: boolean; parseable: boolean } {
  const raw = (getEnvVar('FIREBASE_SERVICE_ACCOUNT_JSON') || '').trim();
  if (!raw) return { present: false, parseable: false };
  return { present: true, parseable: parseServiceAccountJson(raw) !== null };
}

const globalSaTokenHolder = globalThis as typeof globalThis & {
  __opFirestoreSaToken?: { cacheKey: string; token: string; expiresAt: number };
};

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

export function pemPrivateKeyToBuffer(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getServiceAccountAccessToken(creds: ServiceAccountCredentials): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const cacheKey = `${creds.clientEmail}:${creds.privateKey.slice(0, 40)}:${creds.privateKey.length}`;
  const cached = globalSaTokenHolder.__opFirestoreSaToken;
  if (cached && cached.cacheKey === cacheKey && cached.expiresAt - 60 > now) {
    return cached.token;
  }

  const header = base64UrlEncodeText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncodeText(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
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
  const assertion = `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore service account token exchange failed (${resp.status}): ${txt.slice(0, 300)}`);
  }
  const data = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('Firestore service account token exchange returned no access_token.');
  }
  globalSaTokenHolder.__opFirestoreSaToken = {
    cacheKey,
    token: data.access_token,
    expiresAt: now + (typeof data.expires_in === 'number' ? data.expires_in : 3600),
  };
  return data.access_token;
}

export function isFirestoreServerConfigured(): boolean {
  return (
    hasRealFirestoreWifBinding() ||
    hasServiceAccountCredentials() ||
    isInMemoryServerStoreEnabledForTest()
  );
}

export function getFirestoreServerDiagnostics(): FirestoreServerDiagnostics {
  const fetcher = getFirestoreGcpFetcher();
  const serviceAccountReady = hasServiceAccountCredentials();
  const memoryAllowed = isInMemoryServerStoreEnabledForTest();
  const projectId = getFirebaseProjectId();
  const databaseId = getFirebaseDatabaseId();

  let mode: FirestoreServerDiagnostics['mode'] = 'unconfigured';
  let configSource: FirestoreServerDiagnostics['configSource'] = 'none';
  let authMethod: FirestoreServerAuthMethod = 'none';
  let provider: FirestoreServerDiagnostics['provider'] = null;
  if (fetcher !== null) {
    mode = 'wif_federated_credentials';
    configSource = 'wif_federated_credentials';
    authMethod = 'direct_wif';
    provider = 'cloudflare_federated_credentials';
  } else if (serviceAccountReady) {
    mode = 'service_account';
    configSource = 'service_account';
    authMethod = 'service_account';
    provider = 'google_service_account';
  } else if (memoryAllowed) {
    mode = 'in_memory';
    configSource = 'in_memory';
    authMethod = 'in_memory';
  }

  const liveConfigured = mode === 'wif_federated_credentials' || mode === 'service_account';

  return {
    configured: liveConfigured,
    mode,
    configSource,
    authMethod,
    provider,
    projectId,
    databaseId,
    hasWifBinding: fetcher !== null,
    missingSecrets: liveConfigured ? [] : ['FIRESTORE_GCP'],
    wifBindingDetails: {
      binding: 'FIRESTORE_GCP',
      pool: 'cloudflare-pool',
      provider: 'cloudflare-provider',
      workloadIdentityProvider:
        'projects/562604228245/locations/global/workloadIdentityPools/cloudflare-pool/providers/cloudflare-provider',
      workerSubject: 'worker:04357f3184d14f82886e25a7b40aa406',
    },
    error:
      mode === 'unconfigured'
        ? 'FIRESTORE_SERVER_NOT_CONFIGURED / FIRESTORE_WIF_NOT_CONFIGURED: FIRESTORE_GCP federated credential binding is missing from Worker environment.'
        : mode === 'in_memory'
        ? 'Using local in-memory test store (FIRESTORE_GCP WIF binding not attached).'
        : undefined,
    cloudflareGuide: [
      'Cloudflare Direct Workload Identity Federation (WIF) is configured via wrangler.jsonc federated_credentials.',
      'Ensure FIRESTORE_GCP binding is bound to projects/562604228245/locations/global/workloadIdentityPools/cloudflare-pool/providers/cloudflare-provider.',
      'No manual Service Account private keys or JWT exchanges are used in production.',
    ],
  };
}

async function firestoreWifFetch(
  url: string,
  init: RequestInit,
  timeoutMs = FIRESTORE_TIMEOUT_MS
): Promise<Response> {
  // Prefer the service account path when its secret is present: a WIF binding
  // call can consume several Worker subrequests internally, while a normal REST
  // fetch (with a cached OAuth token) uses one. Keep WIF as the fallback.
  const serviceAccount = getServiceAccountCredentials();
  const fetcher = serviceAccount ? null : getFirestoreGcpFetcher();
  if (!fetcher && !serviceAccount) {
    if (isInMemoryServerStoreEnabledForTest()) {
      throw new Error('FIRESTORE_IN_MEMORY_FALLBACK');
    }
    throw new Error(
      'FIRESTORE_SERVER_NOT_CONFIGURED / FIRESTORE_WIF_NOT_CONFIGURED: FIRESTORE_GCP federated credential binding is missing from Worker environment.'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (fetcher) {
      // The WIF binding fetch is a real Worker subrequest too; count it.
      getActiveSubrequestBudget()?.recordBinding(url, init);
      return await fetcher.fetch(url, { ...init, signal: controller.signal });
    }
    const token = await getServiceAccountAccessToken(serviceAccount as ServiceAccountCredentials);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return await fetch(url, { ...init, headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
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

function encodeCollectionPath(collection: string): string {
  return collection
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function getFirestoreDocumentUrl(collection: string, docId?: string): string {
  const projectId = encodeURIComponent(getFirebaseProjectId());
  const databaseId = encodeURIComponent(getFirebaseDatabaseId());
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/${encodeCollectionPath(
    collection
  )}`;
  return docId ? `${base}/${encodeURIComponent(docId)}` : base;
}

export async function getServerDoc<T>(collection: string, docId: string): Promise<T | null> {
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
      const col = getMemoryStore().get(collection);
      const raw = col?.get(docId);
      return raw ? (JSON.parse(raw) as T) : null;
    }
  }

  const session = activeLiveSession();
  const key = docKey(collection, docId);
  if (session && session.reads.has(key)) {
    return session.reads.get(key) as T | null;
  }

  const resp = await firestoreWifFetch(getFirestoreDocumentUrl(collection, docId), { method: 'GET' });
  if (resp.status === 404) {
    session?.reads.set(key, null);
    return null;
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore GET ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
  const doc = (await resp.json()) as { fields?: Record<string, FirestoreValue>; updateTime?: string };
  const parsed = fromFirestoreDocumentFields<T>(doc.fields);
  if (session) {
    session.reads.set(key, parsed);
    if (doc.updateTime) session.updateTimes.set(key, doc.updateTime);
  }
  return parsed;
}

export interface FirestoreDocRef {
  collection: string;
  docId: string;
}

function getFirestoreDocumentName(collection: string, docId: string): string {
  const projectId = getFirebaseProjectId();
  const databaseId = getFirebaseDatabaseId();
  return `projects/${projectId}/databases/${databaseId}/documents/${collection}/${docId}`;
}

/** Reads several documents (any collections) in one Firestore batchGet request. */
export async function getServerDocs<T>(refs: FirestoreDocRef[]): Promise<(T | null)[]> {
  if (refs.length === 0) return [];
  if (!getFirestoreGcpFetcher() && isInMemoryServerStoreEnabledForTest()) {
    const store = getMemoryStore();
    return refs.map((r) => {
      const raw = store.get(r.collection)?.get(r.docId);
      return raw ? (JSON.parse(raw) as T) : null;
    });
  }

  const session = activeLiveSession();
  const missingIndexes: number[] = [];
  const missingRefs: FirestoreDocRef[] = [];
  const results: (T | null)[] = new Array(refs.length).fill(null);
  refs.forEach((r, index) => {
    const key = docKey(r.collection, r.docId);
    if (session && session.reads.has(key)) {
      results[index] = session.reads.get(key) as T | null;
    } else {
      missingIndexes.push(index);
      missingRefs.push(r);
    }
  });
  if (missingRefs.length === 0) return results;

  const projectId = encodeURIComponent(getFirebaseProjectId());
  const databaseId = encodeURIComponent(getFirebaseDatabaseId());
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents:batchGet`;
  const names = missingRefs.map((r) => getFirestoreDocumentName(r.collection, r.docId));
  const resp = await firestoreWifFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ documents: names }),
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore batchGet failed (${resp.status}): ${txt.slice(0, 300)}`);
  }
  const items = (await resp.json()) as (
    | { found?: { name?: string; fields?: Record<string, FirestoreValue> } }
    | { missing?: string }
  )[];
  const byName = new Map<string, T>();
  for (const item of Array.isArray(items) ? items : []) {
    if (item && 'found' in item && item.found?.name) {
      byName.set(item.found.name, fromFirestoreDocumentFields<T>(item.found.fields));
    }
  }
  missingRefs.forEach((r, offset) => {
    const value = byName.get(names[offset]) ?? null;
    results[missingIndexes[offset]] = value;
    session?.reads.set(docKey(r.collection, r.docId), value);
  });
  return results;
}

/**
 * Reads a document straight from Firestore, bypassing the in-session cache and
 * any earlier expression of it, then updates the session cache with the result.
 * Used to merge a reply into an inbox that another invocation updated.
 */
export async function getServerDocFresh<T>(collection: string, docId: string): Promise<T | null> {
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
      const raw = getMemoryStore().get(collection)?.get(docId);
      return raw ? (JSON.parse(raw) as T) : null;
    }
  }
  const resp = await firestoreWifFetch(getFirestoreDocumentUrl(collection, docId), { method: 'GET' });
  if (resp.status === 404) {
    activeLiveSession()?.reads.set(docKey(collection, docId), null);
    return null;
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore GET ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
  const doc = (await resp.json()) as { fields?: Record<string, FirestoreValue>; updateTime?: string };
  const parsed = fromFirestoreDocumentFields<T>(doc.fields);
  const session = activeLiveSession();
  if (session) {
    session.reads.set(docKey(collection, docId), parsed);
    if (doc.updateTime) session.updateTimes.set(docKey(collection, docId), doc.updateTime);
  }
  return parsed;
}

export function invalidateServerDocCache(collection: string, docId: string): void {
  const session = activeLiveSession();
  if (session) {
    session.reads.delete(docKey(collection, docId));
    session.updateTimes.delete(docKey(collection, docId));
  }
}

export async function setServerDoc<T>(collection: string, docId: string, data: T): Promise<void> {
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
      const store = getMemoryStore();
      let col = store.get(collection);
      if (!col) {
        col = new Map();
        store.set(collection, col);
      }
      col.set(docId, JSON.stringify(data));
      return;
    }
  }

  const session = activeLiveSession();
  if (session) {
    const key = docKey(collection, docId);
    session.reads.set(key, data);
    const list = session.lists.get(collection);
    if (list) {
      const idx = list.findIndex((row) => row.id === docId);
      if (idx >= 0) list[idx] = { id: docId, data };
      else list.push({ id: docId, data });
    }
    session.writes.set(key, { collection, docId, data });
    return;
  }

  const fields = toFirestoreDocumentFields(data);
  const resp = await firestoreWifFetch(getFirestoreDocumentUrl(collection, docId), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });

  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore PATCH ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
}

/** Reads a document together with its Firestore updateTime (for optimistic locking). */
export async function getServerDocWithUpdateTime<T>(
  collection: string,
  docId: string
): Promise<{ data: T; updateTime: string | null } | null> {
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
      const raw = getMemoryStore().get(collection)?.get(docId);
      return raw ? { data: JSON.parse(raw) as T, updateTime: null } : null;
    }
  }
  const resp = await firestoreWifFetch(getFirestoreDocumentUrl(collection, docId), { method: 'GET' });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore GET ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
  const doc = (await resp.json()) as {
    fields?: Record<string, FirestoreValue>;
    updateTime?: string;
  };
  return {
    data: fromFirestoreDocumentFields<T>(doc.fields),
    updateTime: doc.updateTime || null,
  };
}

/**
 * Writes a document only when its stored updateTime still matches the expected value.
 * Firestore rejects the write with HTTP 412 when another execution changed the doc.
 * Returns false on a precondition conflict instead of throwing.
 */
export async function setServerDocWithPrecondition<T>(
  collection: string,
  docId: string,
  data: T,
  expectedUpdateTime: string | null
): Promise<boolean> {
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
      const store = getMemoryStore();
      let col = store.get(collection);
      if (!col) {
        col = new Map();
        store.set(collection, col);
      }
      col.set(docId, JSON.stringify(data));
      return true;
    }
  }
  const url = new URL(getFirestoreDocumentUrl(collection, docId));
  if (expectedUpdateTime) {
    url.searchParams.set('currentDocument.updateTime', expectedUpdateTime);
  }
  const fields = toFirestoreDocumentFields(data);
  const resp = await firestoreWifFetch(url.toString(), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  if (resp.status === 409 || resp.status === 412) return false;
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore PATCH ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
  return true;
}

export async function createServerDocIfAbsent<T>(
  collection: string,
  docId: string,
  data: T
): Promise<boolean> {
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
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
  }

  const url = new URL(getFirestoreDocumentUrl(collection));
  url.searchParams.set('documentId', docId);
  const fields = toFirestoreDocumentFields(data);

  const resp = await firestoreWifFetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
      getMemoryStore().get(collection)?.delete(docId);
      return;
    }
  }

  const session = activeLiveSession();
  if (session) {
    const key = docKey(collection, docId);
    session.reads.delete(key);
    const list = session.lists.get(collection);
    if (list) {
      const idx = list.findIndex((row) => row.id === docId);
      if (idx >= 0) list.splice(idx, 1);
    }
    session.writes.set(key, { collection, docId, delete: true });
    return;
  }

  const resp = await firestoreWifFetch(getFirestoreDocumentUrl(collection, docId), { method: 'DELETE' });
  if (!resp.ok && resp.status !== 404) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore DELETE ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
}

export async function listServerCollection<T>(
  collection: string,
  pageSize = 200
): Promise<{ id: string; data: T }[]> {
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
      const col = getMemoryStore().get(collection);
      if (!col) return [];
      const results: { id: string; data: T }[] = [];
      for (const [id, raw] of col.entries()) {
        results.push({ id, data: JSON.parse(raw) as T });
      }
      return results;
    }
  }

  const session = activeLiveSession();
  if (session && session.lists.has(collection)) {
    return session.lists.get(collection)!.map((row) => ({ id: row.id, data: row.data as T }));
  }

  const items: { id: string; data: T }[] = [];
  let pageToken = '';

  do {
    const url = new URL(getFirestoreDocumentUrl(collection));
    url.searchParams.set('pageSize', String(pageSize));
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const resp = await firestoreWifFetch(url.toString(), { method: 'GET' });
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

  session?.lists.set(
    collection,
    items.map((row) => ({ id: row.id, data: row.data }))
  );
  return items;
}

export async function testFirestoreServerPersistence(): Promise<FirestoreLiveProbeResult> {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();
  const projectId = getFirebaseProjectId();
  const databaseId = getFirebaseDatabaseId();
  const fetcher = getFirestoreGcpFetcher();
  const liveMode: FirestoreServerMode = fetcher ? 'wif_federated_credentials' : 'service_account';

  if (!fetcher && !hasServiceAccountCredentials()) {
    return {
      ok: false,
      configured: false,
      mode: 'unconfigured',
      projectId,
      databaseId,
      authOk: false,
      writeOk: false,
      readOk: false,
      deleteOk: false,
      latencyMs: Date.now() - startedAt,
      checkedAt,
      error: 'FIRESTORE_WIF_NOT_CONFIGURED: FIRESTORE_GCP federated credential binding is missing from Worker environment.',
    };
  }

  let authOk = false;
  let writeOk = false;
  let readOk = false;
  let deleteOk = false;

  try {
    const probeDocId = `rw_probe_${Date.now()}`;
    const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const docUrl = getFirestoreDocumentUrl('_system_health', probeDocId);

    const writeResp = await firestoreWifFetch(docUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: toFirestoreDocumentFields({
          probeNonce: nonce,
          checkedAt,
          projectId,
        }),
      }),
    });
    if (writeResp.status === 401 || writeResp.status === 403) {
      const txt = await writeResp.text().catch(() => '');
      throw new Error(
        `Firestore WIF auth/permission rejected (${writeResp.status}): ${txt.slice(0, 300)}`
      );
    }
    if (!writeResp.ok) {
      authOk = true;
      const txt = await writeResp.text().catch(() => '');
      throw new Error(`Firestore write probe failed (${writeResp.status}): ${txt.slice(0, 300)}`);
    }
    authOk = true;
    writeOk = true;

    const readResp = await firestoreWifFetch(docUrl, { method: 'GET' });
    if (readResp.status === 401 || readResp.status === 403) {
      authOk = false;
      const txt = await readResp.text().catch(() => '');
      throw new Error(
        `Firestore WIF read auth/permission rejected (${readResp.status}): ${txt.slice(0, 300)}`
      );
    }
    if (!readResp.ok) {
      const txt = await readResp.text().catch(() => '');
      throw new Error(`Firestore read probe failed (${readResp.status}): ${txt.slice(0, 300)}`);
    }
    const docJson = (await readResp.json()) as { fields?: Record<string, FirestoreValue> };
    const decoded = fromFirestoreDocumentFields<{ probeNonce?: string }>(docJson.fields);
    if (decoded.probeNonce !== nonce) {
      throw new Error('Firestore readback verification failed: probe nonce mismatch.');
    }
    readOk = true;

    const delResp = await firestoreWifFetch(docUrl, { method: 'DELETE' });
    if (delResp.status === 401 || delResp.status === 403) {
      authOk = false;
    }
    deleteOk = delResp.ok || delResp.status === 404;

    return {
      ok: authOk && writeOk && readOk && deleteOk,
      configured: true,
      mode: liveMode,
      projectId,
      databaseId,
      authOk,
      writeOk,
      readOk,
      deleteOk,
      latencyMs: Date.now() - startedAt,
      checkedAt,
      error: !deleteOk
        ? `Firestore probe cleanup DELETE failed (${delResp.status}).`
        : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      mode: liveMode,
      projectId,
      databaseId,
      authOk,
      writeOk,
      readOk,
      deleteOk,
      latencyMs: Date.now() - startedAt,
      checkedAt,
      error: err instanceof Error ? err.message : 'Firestore live persistence check failed.',
    };
  }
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

export async function listServerCollectionDocs<T>(collection: string, pageSize = 100): Promise<{ id: string; data: T }[]> {
  if (!getFirestoreGcpFetcher()) {
    if (isInMemoryServerStoreEnabledForTest()) {
      const col = getMemoryStore().get(collection);
      if (!col) return [];
      return Array.from(col.entries()).map(([id, raw]) => ({ id, data: JSON.parse(raw) as T }));
    }
  }
  const url = new URL(getFirestoreDocumentUrl(collection));
  url.searchParams.set('pageSize', String(pageSize));
  const resp = await firestoreWifFetch(url.toString(), { method: 'GET' });
  if (resp.status === 404) return [];
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore LIST ${collection} failed (${resp.status}): ${txt}`);
  }
  const json = (await resp.json()) as { documents?: { name?: string; fields?: Record<string, FirestoreValue> }[] };
  const out: { id: string; data: T }[] = [];
  for (const d of json.documents || []) {
    if (!d?.name) continue;
    const id = decodeURIComponent(d.name.split('/').pop() || '');
    if (!id) continue;
    out.push({ id, data: fromFirestoreDocumentFields<T>(d.fields) });
  }
  return out;
}
