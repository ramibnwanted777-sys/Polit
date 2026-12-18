import { getEnvVar, getFirebaseDatabaseId, getFirebaseProjectId } from './runtimeEnv';

type JsonRecord = Record<string, unknown>;

interface CachedAccessToken {
  token: string;
  expiresAtMs: number;
  cacheKey: string;
}

export interface ServiceAccountResolution {
  configured: boolean;
  source: 'split_env' | 'service_account_json' | 'none';
  email?: string;
  privateKeyPem?: string;
  projectIdFromJson?: string;
  projectMismatch?: boolean;
  hasServiceAccountEmail: boolean;
  hasPrivateKey: boolean;
  hasServiceAccountJson: boolean;
  privateKeyFormatValid: boolean;
  missingSecrets: string[];
  error?: string;
}

export interface FirestoreServerDiagnostics {
  configured: boolean;
  configSource: ServiceAccountResolution['source'];
  projectId: string;
  databaseId: string;
  hasServiceAccountEmail: boolean;
  hasPrivateKey: boolean;
  hasServiceAccountJson: boolean;
  privateKeyFormatValid: boolean;
  projectMismatch: boolean;
  missingSecrets: string[];
  tokenCached: boolean;
  tokenExpiresAt?: string;
  error?: string;
  requiredSecrets: {
    name: string;
    required: boolean;
    configured: boolean;
    description: string;
  }[];
  cloudflareGuide: string[];
}

export interface FirestoreLiveProbeResult {
  ok: boolean;
  configured: boolean;
  mode: 'firestore_rest' | 'unconfigured';
  projectId: string;
  databaseId: string;
  authOk: boolean;
  writeOk: boolean;
  readOk: boolean;
  deleteOk: boolean;
  latencyMs: number;
  checkedAt: string;
  error?: string;
  missingSecrets?: string[];
}

const FIRESTORE_TIMEOUT_MS = 10_000;
const OAUTH_TIMEOUT_MS = 8_000;

const globalStoreHolder = globalThis as typeof globalThis & {
  __opServerMemoryStore?: Map<string, Map<string, string>>;
  __opAllowMemoryStoreForTest?: boolean;
  __opSaAccessToken?: CachedAccessToken | null;
  __opSaTokenInFlight?: { cacheKey: string; promise: Promise<string | null> } | null;
  __opLastSaTokenError?: string | null;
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
  globalStoreHolder.__opSaTokenInFlight = null;
  globalStoreHolder.__opLastSaTokenError = null;
}

export function clearFirestoreAccessTokenCache(): void {
  globalStoreHolder.__opSaAccessToken = null;
  globalStoreHolder.__opSaTokenInFlight = null;
}

function unwrapSurroundingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function normalizeServiceAccountPrivateKey(rawInput: string):
  | { ok: true; pem: string }
  | { ok: false; error: string } {
  const unquoted = unwrapSurroundingQuotes(rawInput || '');
  if (!unquoted) {
    return { ok: false, error: 'FIREBASE_PRIVATE_KEY is empty.' };
  }

  const normalized = unquoted
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r/g, '')
    .trim();

  if (normalized.includes('BEGIN RSA PRIVATE KEY')) {
    return {
      ok: false,
      error:
        'FIREBASE_PRIVATE_KEY uses legacy PKCS#1 ("BEGIN RSA PRIVATE KEY"). Provide the PKCS#8 "private_key" value ("-----BEGIN PRIVATE KEY-----...") from your Firebase Service Account JSON.',
    };
  }

  const beginMarker = '-----BEGIN PRIVATE KEY-----';
  const endMarker = '-----END PRIVATE KEY-----';
  if (!normalized.includes(beginMarker) || !normalized.includes(endMarker)) {
    return {
      ok: false,
      error:
        'FIREBASE_PRIVATE_KEY is malformed: missing "-----BEGIN PRIVATE KEY-----" / "-----END PRIVATE KEY-----" PEM boundaries.',
    };
  }

  const body = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');

  if (!body || body.length < 128) {
    return {
      ok: false,
      error: 'FIREBASE_PRIVATE_KEY body is truncated or incomplete.',
    };
  }

  try {
    atob(body);
  } catch {
    return {
      ok: false,
      error: 'FIREBASE_PRIVATE_KEY contains invalid base64 characters.',
    };
  }

  const wrappedLines = body.match(/.{1,64}/g)?.join('\n') || body;
  return {
    ok: true,
    pem: `${beginMarker}\n${wrappedLines}\n${endMarker}`,
  };
}

export function resolveServiceAccountConfig(overrides?: {
  email?: string;
  privateKey?: string;
  json?: string;
  expectedProjectId?: string;
}): ServiceAccountResolution {
  const rawEmail =
    overrides?.email !== undefined
      ? unwrapSurroundingQuotes(overrides.email)
      : unwrapSurroundingQuotes(getEnvVar('FIREBASE_SERVICE_ACCOUNT_EMAIL') || '');
  const rawKey =
    overrides?.privateKey !== undefined
      ? overrides.privateKey
      : getEnvVar('FIREBASE_PRIVATE_KEY') || '';
  const rawJson =
    overrides?.json !== undefined
      ? unwrapSurroundingQuotes(overrides.json)
      : unwrapSurroundingQuotes(getEnvVar('FIREBASE_SERVICE_ACCOUNT_JSON') || '');
  const expectedProjectId = (overrides?.expectedProjectId || getFirebaseProjectId()).trim();

  const hasServiceAccountEmail = Boolean(rawEmail);
  const hasPrivateKey = Boolean(unwrapSurroundingQuotes(rawKey));
  const hasServiceAccountJson = Boolean(rawJson);

  // Path 1: Split Cloudflare secrets (preferred & canonical)
  if (hasServiceAccountEmail && hasPrivateKey) {
    if (!rawEmail.includes('@') || !rawEmail.includes('.')) {
      return {
        configured: false,
        source: 'split_env',
        hasServiceAccountEmail,
        hasPrivateKey,
        hasServiceAccountJson,
        privateKeyFormatValid: false,
        missingSecrets: [],
        error: 'FIREBASE_SERVICE_ACCOUNT_EMAIL does not look like a valid service-account email.',
      };
    }
    const keyRes = normalizeServiceAccountPrivateKey(rawKey);
    if (!keyRes.ok) {
      return {
        configured: false,
        source: 'split_env',
        email: rawEmail,
        hasServiceAccountEmail,
        hasPrivateKey,
        hasServiceAccountJson,
        privateKeyFormatValid: false,
        missingSecrets: [],
        error: keyRes.error,
      };
    }
    return {
      configured: true,
      source: 'split_env',
      email: rawEmail,
      privateKeyPem: keyRes.pem,
      hasServiceAccountEmail,
      hasPrivateKey,
      hasServiceAccountJson,
      privateKeyFormatValid: true,
      missingSecrets: [],
    };
  }

  // Path 2: Single JSON secret (optional alternative)
  if (hasServiceAccountJson) {
    try {
      const parsed = JSON.parse(rawJson) as {
        client_email?: unknown;
        private_key?: unknown;
        project_id?: unknown;
      };
      const jsonEmail =
        typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
      const jsonKey =
        typeof parsed.private_key === 'string' ? parsed.private_key : '';
      const jsonProjectId =
        typeof parsed.project_id === 'string' ? parsed.project_id.trim() : undefined;

      if (!jsonEmail || !jsonEmail.includes('@') || !jsonKey) {
        return {
          configured: false,
          source: 'service_account_json',
          hasServiceAccountEmail,
          hasPrivateKey,
          hasServiceAccountJson,
          privateKeyFormatValid: false,
          missingSecrets: [],
          error:
            'FIREBASE_SERVICE_ACCOUNT_JSON is missing valid "client_email" or "private_key" fields.',
        };
      }
      const keyRes = normalizeServiceAccountPrivateKey(jsonKey);
      if (!keyRes.ok) {
        return {
          configured: false,
          source: 'service_account_json',
          email: jsonEmail,
          projectIdFromJson: jsonProjectId,
          hasServiceAccountEmail,
          hasPrivateKey,
          hasServiceAccountJson,
          privateKeyFormatValid: false,
          missingSecrets: [],
          error: keyRes.error,
        };
      }
      const projectMismatch = Boolean(
        jsonProjectId && expectedProjectId && jsonProjectId !== expectedProjectId
      );
      if (projectMismatch) {
        return {
          configured: false,
          source: 'service_account_json',
          email: jsonEmail,
          projectIdFromJson: jsonProjectId,
          projectMismatch: true,
          hasServiceAccountEmail,
          hasPrivateKey,
          hasServiceAccountJson,
          privateKeyFormatValid: true,
          missingSecrets: [],
          error: `Service account JSON belongs to project "${jsonProjectId}" instead of "${expectedProjectId}".`,
        };
      }
      return {
        configured: true,
        source: 'service_account_json',
        email: jsonEmail,
        privateKeyPem: keyRes.pem,
        projectIdFromJson: jsonProjectId,
        projectMismatch: false,
        hasServiceAccountEmail: true,
        hasPrivateKey: true,
        hasServiceAccountJson: true,
        privateKeyFormatValid: true,
        missingSecrets: [],
      };
    } catch {
      return {
        configured: false,
        source: 'service_account_json',
        hasServiceAccountEmail,
        hasPrivateKey,
        hasServiceAccountJson,
        privateKeyFormatValid: false,
        missingSecrets: [],
        error: 'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.',
      };
    }
  }

  const missingSecrets: string[] = [];
  if (!hasServiceAccountEmail) missingSecrets.push('FIREBASE_SERVICE_ACCOUNT_EMAIL');
  if (!hasPrivateKey) missingSecrets.push('FIREBASE_PRIVATE_KEY');

  return {
    configured: false,
    source: 'none',
    hasServiceAccountEmail,
    hasPrivateKey,
    hasServiceAccountJson,
    privateKeyFormatValid: false,
    missingSecrets,
    error: `Missing ${missingSecrets.join(' and ')} for Firestore REST persistence.`,
  };
}

function getServiceAccountConfig(): { email: string; privateKeyPem: string } | null {
  const res = resolveServiceAccountConfig();
  if (!res.configured || !res.email || !res.privateKeyPem) {
    return null;
  }
  return { email: res.email, privateKeyPem: res.privateKeyPem };
}

function assertMemoryFallbackAllowed(resolution?: ServiceAccountResolution): void {
  if (!globalStoreHolder.__opAllowMemoryStoreForTest) {
    const resolved = resolution || resolveServiceAccountConfig();
    const detail =
      resolved.error ||
      'Missing FIREBASE_SERVICE_ACCOUNT_EMAIL or FIREBASE_PRIVATE_KEY for Firestore REST persistence.';
    throw new Error(`FIRESTORE_SERVER_NOT_CONFIGURED: ${detail}`);
  }
}

export function isFirestoreServerConfigured(): boolean {
  return getServiceAccountConfig() !== null;
}

export function getFirestoreServerDiagnostics(): FirestoreServerDiagnostics {
  const res = resolveServiceAccountConfig();
  const projectId = getFirebaseProjectId();
  const databaseId = getFirebaseDatabaseId();
  const cached = globalStoreHolder.__opSaAccessToken;
  const tokenValid = Boolean(cached && Date.now() < cached.expiresAtMs - 60_000);

  return {
    configured: res.configured,
    configSource: res.source,
    projectId,
    databaseId,
    hasServiceAccountEmail: res.hasServiceAccountEmail,
    hasPrivateKey: res.hasPrivateKey,
    hasServiceAccountJson: res.hasServiceAccountJson,
    privateKeyFormatValid: res.privateKeyFormatValid,
    projectMismatch: Boolean(res.projectMismatch),
    missingSecrets: res.missingSecrets,
    tokenCached: tokenValid,
    tokenExpiresAt: tokenValid && cached ? new Date(cached.expiresAtMs).toISOString() : undefined,
    error: res.configured ? globalStoreHolder.__opLastSaTokenError || undefined : res.error,
    requiredSecrets: [
      {
        name: 'FIREBASE_SERVICE_ACCOUNT_EMAIL',
        required: !res.hasServiceAccountJson,
        configured: res.hasServiceAccountEmail,
        description:
          'Google Cloud service account email (client_email from Firebase Service Account JSON).',
      },
      {
        name: 'FIREBASE_PRIVATE_KEY',
        required: !res.hasServiceAccountJson,
        configured: res.hasPrivateKey && (res.privateKeyFormatValid || res.source !== 'split_env'),
        description:
          'PKCS#8 private key (private_key field from Firebase Service Account JSON, keeping -----BEGIN PRIVATE KEY-----).',
      },
      {
        name: 'FIREBASE_PROJECT_ID',
        required: false,
        configured: Boolean((getEnvVar('FIREBASE_PROJECT_ID') || '').trim()),
        description: `Defaults to "${projectId}" via wrangler.jsonc vars.`,
      },
      {
        name: 'FIREBASE_DATABASE_ID',
        required: false,
        configured: Boolean((getEnvVar('FIREBASE_DATABASE_ID') || '').trim()),
        description: `Defaults to "${databaseId}".`,
      },
    ],
    cloudflareGuide: [
      'Open Firebase Console -> Project Settings -> Service accounts -> Generate new private key.',
      'In Cloudflare Dashboard (Workers & Pages -> Settings -> Variables and Secrets) or Wrangler CLI, configure these encrypted Worker secrets:',
      'npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_EMAIL',
      'npx wrangler secret put FIREBASE_PRIVATE_KEY',
      'Ensure the service account has "Cloud Datastore User" (roles/datastore.user) or "Firebase Admin SDK Administrator Service Agent" IAM role.',
      'Redeploy or run the Live Firestore Persistence Test in Super Admin > System Health.',
    ],
  };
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

function computeNonSecretCacheKey(email: string, pem: string): string {
  // FNV-1a digest avoids keeping raw key material inside cache metadata
  let hash = 2166136261;
  const input = `${email}|${pem}`;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${email}:${pem.length}:${(hash >>> 0).toString(16)}`;
}

export async function createServiceAccountJwtAssertion(
  email: string,
  privateKeyPem: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<string> {
  const header = base64UrlEncodeText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncodeText(
    JSON.stringify({
      iss: email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );
  const unsignedJwt = `${header}.${claimSet}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(unsignedJwt)
  );

  return `${unsignedJwt}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
}

export async function getGoogleServiceAccountAccessToken(
  forceRefresh = false
): Promise<string | null> {
  const sa = getServiceAccountConfig();
  if (!sa) return null;

  const cacheKey = computeNonSecretCacheKey(sa.email, sa.privateKeyPem);
  if (forceRefresh) {
    globalStoreHolder.__opSaAccessToken = null;
  } else {
    const cached = globalStoreHolder.__opSaAccessToken;
    if (cached && cached.cacheKey === cacheKey && Date.now() < cached.expiresAtMs - 60_000) {
      return cached.token;
    }
    const inFlight = globalStoreHolder.__opSaTokenInFlight;
    if (inFlight && inFlight.cacheKey === cacheKey) {
      return inFlight.promise;
    }
  }

  const exchangePromise = (async (): Promise<string | null> => {
    try {
      const assertion = await createServiceAccountJwtAssertion(sa.email, sa.privateKeyPem);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), OAUTH_TIMEOUT_MS);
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
        const msg = `Google OAuth2 token exchange failed (${resp.status}): ${errText.slice(0, 300)}`;
        globalStoreHolder.__opLastSaTokenError = msg;
        throw new Error(msg);
      }

      const payload = (await resp.json()) as { access_token?: string; expires_in?: number };
      if (!payload.access_token) {
        const msg = 'Google OAuth2 response missing access_token.';
        globalStoreHolder.__opLastSaTokenError = msg;
        throw new Error(msg);
      }

      globalStoreHolder.__opLastSaTokenError = null;
      globalStoreHolder.__opSaAccessToken = {
        token: payload.access_token,
        expiresAtMs: Date.now() + (payload.expires_in || 3600) * 1000,
        cacheKey,
      };
      return payload.access_token;
    } finally {
      if (globalStoreHolder.__opSaTokenInFlight?.cacheKey === cacheKey) {
        globalStoreHolder.__opSaTokenInFlight = null;
      }
    }
  })();

  globalStoreHolder.__opSaTokenInFlight = { cacheKey, promise: exchangePromise };
  return exchangePromise;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FIRESTORE_TIMEOUT_MS
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function firestoreAuthenticatedFetch(
  url: string,
  init: RequestInit,
  initialToken: string
): Promise<globalThis.Response> {
  const buildHeaders = (tok: string): Headers => {
    const headers = new Headers(init.headers || {});
    headers.set('Authorization', `Bearer ${tok}`);
    return headers;
  };

  let resp = await fetchWithTimeout(url, { ...init, headers: buildHeaders(initialToken) });
  if (resp.status === 401) {
    const refreshedToken = await getGoogleServiceAccountAccessToken(true);
    if (refreshedToken) {
      resp = await fetchWithTimeout(url, { ...init, headers: buildHeaders(refreshedToken) });
    }
  }
  return resp;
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
  const resolution = resolveServiceAccountConfig();
  const token = resolution.configured ? await getGoogleServiceAccountAccessToken() : null;
  if (!token) {
    assertMemoryFallbackAllowed(resolution);
    const col = getMemoryStore().get(collection);
    const raw = col?.get(docId);
    return raw ? (JSON.parse(raw) as T) : null;
  }

  const resp = await firestoreAuthenticatedFetch(
    getFirestoreDocumentUrl(collection, docId),
    { method: 'GET' },
    token
  );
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
  const resolution = resolveServiceAccountConfig();
  const token = resolution.configured ? await getGoogleServiceAccountAccessToken() : null;
  if (!token) {
    assertMemoryFallbackAllowed(resolution);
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
  const resp = await firestoreAuthenticatedFetch(
    getFirestoreDocumentUrl(collection, docId),
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    },
    token
  );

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
  const resolution = resolveServiceAccountConfig();
  const token = resolution.configured ? await getGoogleServiceAccountAccessToken() : null;
  if (!token) {
    assertMemoryFallbackAllowed(resolution);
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

  const resp = await firestoreAuthenticatedFetch(
    url.toString(),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    },
    token
  );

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
  const resolution = resolveServiceAccountConfig();
  const token = resolution.configured ? await getGoogleServiceAccountAccessToken() : null;
  if (!token) {
    assertMemoryFallbackAllowed(resolution);
    getMemoryStore().get(collection)?.delete(docId);
    return;
  }

  const resp = await firestoreAuthenticatedFetch(
    getFirestoreDocumentUrl(collection, docId),
    { method: 'DELETE' },
    token
  );
  if (!resp.ok && resp.status !== 404) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore DELETE ${collection}/${docId} failed (${resp.status}): ${txt}`);
  }
}

export async function listServerCollection<T>(
  collection: string,
  pageSize = 200
): Promise<{ id: string; data: T }[]> {
  const resolution = resolveServiceAccountConfig();
  const token = resolution.configured ? await getGoogleServiceAccountAccessToken() : null;
  if (!token) {
    assertMemoryFallbackAllowed(resolution);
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

    const resp = await firestoreAuthenticatedFetch(url.toString(), { method: 'GET' }, token);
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

/**
 * Verifies real end-to-end authenticated Firestore REST connectivity:
 * 1. Validates service-account secrets & mints a fresh OAuth2 access token.
 * 2. Writes a probe doc to _system_health/rw_probe.
 * 3. Reads it back from Firestore and confirms the nonce matches.
 * 4. Deletes the probe doc cleanly.
 * Never simulates success or falls back to in-memory storage.
 */
export async function testFirestoreServerPersistence(): Promise<FirestoreLiveProbeResult> {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();
  const projectId = getFirebaseProjectId();
  const databaseId = getFirebaseDatabaseId();
  const resolution = resolveServiceAccountConfig();

  if (!resolution.configured) {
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
      error: `FIRESTORE_SERVER_NOT_CONFIGURED: ${resolution.error || 'Missing service account secrets.'}`,
      missingSecrets: resolution.missingSecrets,
    };
  }

  let token: string | null = null;
  let authOk = false;
  let writeOk = false;
  let readOk = false;
  let deleteOk = false;

  try {
    token = await getGoogleServiceAccountAccessToken(true);
    authOk = Boolean(token);
    if (!token) {
      return {
        ok: false,
        configured: true,
        mode: 'firestore_rest',
        projectId,
        databaseId,
        authOk: false,
        writeOk: false,
        readOk: false,
        deleteOk: false,
        latencyMs: Date.now() - startedAt,
        checkedAt,
        error: 'Failed to obtain Google OAuth2 access token from service account credentials.',
      };
    }

    const probeDocId = `rw_probe_${Date.now()}`;
    const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const docUrl = getFirestoreDocumentUrl('_system_health', probeDocId);

    // 1. Write test
    const writeResp = await firestoreAuthenticatedFetch(
      docUrl,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: toFirestoreDocumentFields({
            probeNonce: nonce,
            checkedAt,
            projectId,
          }),
        }),
      },
      token
    );
    if (!writeResp.ok) {
      const txt = await writeResp.text().catch(() => '');
      throw new Error(`Firestore write probe failed (${writeResp.status}): ${txt.slice(0, 300)}`);
    }
    writeOk = true;

    // 2. Readback verification
    const readResp = await firestoreAuthenticatedFetch(docUrl, { method: 'GET' }, token);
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

    // 3. Cleanup probe document
    const delResp = await firestoreAuthenticatedFetch(docUrl, { method: 'DELETE' }, token);
    deleteOk = delResp.ok || delResp.status === 404;

    return {
      ok: authOk && writeOk && readOk,
      configured: true,
      mode: 'firestore_rest',
      projectId,
      databaseId,
      authOk,
      writeOk,
      readOk,
      deleteOk,
      latencyMs: Date.now() - startedAt,
      checkedAt,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      mode: 'firestore_rest',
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
