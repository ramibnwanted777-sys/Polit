import { getFirebaseDatabaseId, getFirebaseProjectId, getFirestoreGcpFetcher } from './runtimeEnv';

type JsonRecord = Record<string, unknown>;

export type FirestoreServerAuthMethod = 'direct_wif' | 'in_memory' | 'none';

export interface FirestoreServerDiagnostics {
  configured: boolean;
  mode: 'wif_federated_credentials' | 'in_memory' | 'unconfigured';
  configSource: 'wif_federated_credentials' | 'in_memory' | 'none';
  authMethod: FirestoreServerAuthMethod;
  provider: 'cloudflare_federated_credentials' | null;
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
  mode: 'wif_federated_credentials' | 'in_memory' | 'unconfigured';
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
}

export function hasRealFirestoreWifBinding(): boolean {
  return getFirestoreGcpFetcher() !== null;
}

export function isFirestoreServerConfigured(): boolean {
  return hasRealFirestoreWifBinding() || isInMemoryServerStoreEnabledForTest();
}

export function getFirestoreServerDiagnostics(): FirestoreServerDiagnostics {
  const fetcher = getFirestoreGcpFetcher();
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
  } else if (memoryAllowed) {
    mode = 'in_memory';
    configSource = 'in_memory';
    authMethod = 'in_memory';
  }

  return {
    configured: mode === 'wif_federated_credentials',
    mode,
    configSource,
    authMethod,
    provider,
    projectId,
    databaseId,
    hasWifBinding: fetcher !== null,
    missingSecrets: fetcher !== null ? [] : ['FIRESTORE_GCP'],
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
  const fetcher = getFirestoreGcpFetcher();
  if (!fetcher) {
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
    return await fetcher.fetch(url, { ...init, signal: controller.signal });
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

function getFirestoreDocumentUrl(collection: string, docId?: string): string {
  const projectId = encodeURIComponent(getFirebaseProjectId());
  const databaseId = encodeURIComponent(getFirebaseDatabaseId());
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/${encodeURIComponent(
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

  const resp = await firestoreWifFetch(getFirestoreDocumentUrl(collection, docId), { method: 'GET' });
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

  return items;
}

export async function testFirestoreServerPersistence(): Promise<FirestoreLiveProbeResult> {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();
  const projectId = getFirebaseProjectId();
  const databaseId = getFirebaseDatabaseId();
  const fetcher = getFirestoreGcpFetcher();

  if (!fetcher) {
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
      mode: 'wif_federated_credentials',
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
      mode: 'wif_federated_credentials',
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
