import { getAllAdminRoles } from './superAdminSystem';
import { isSupabaseAdminConfigured, verifySupabaseBearerToken } from './supabaseAdmin';
import { getEnvVar } from './runtimeEnv';

export const EXPECTED_FIREBASE_PROJECT_ID = 'order-pilot-ai-972df';
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const DEFAULT_ADMIN_EMAILS = ['ramimc679@gmail.com', 'ramibusnes@gmail.com', 'islambosnaa1@gmail.com'];

export interface BackendFirebaseConfigSummary {
  expectedProjectId: string;
  activeProjectId: string;
  databaseId: string;
  configSource: 'env' | 'firebase-applet-config.json' | 'default_expected';
  fileProjectId: string;
  projectMismatch: boolean;
  apiKey: string;
  hasServerApiKey: boolean;
}

export function getBackendFirebaseConfig(options?: {
  env?: Record<string, string | undefined>;
  configFileContent?: { projectId?: string; apiKey?: string; firestoreDatabaseId?: string } | null;
}): BackendFirebaseConfigSummary {
  const readEnv = (key: string): string => {
    if (options?.env) {
      return (options.env[key] || '').trim();
    }
    return (getEnvVar(key) || '').trim();
  };

  const parsedFile =
    options?.configFileContent !== undefined ? options.configFileContent : null;

  const fileProjectId = (parsedFile?.projectId || '').trim();
  // Server config uses FIREBASE_* only. Frontend VITE_FIREBASE_* values are build-time
  // Web App values and must not control backend project or enable server diagnostics.
  const envProjectId = readEnv('FIREBASE_PROJECT_ID');
  const envApiKey = readEnv('FIREBASE_API_KEY');
  const rawEnvDatabaseId = readEnv('FIREBASE_DATABASE_ID');
  const envDatabaseId = rawEnvDatabaseId.includes('ai-studio-polit-') ? '' : rawEnvDatabaseId;

  // Backend token verification is pinned to the production project. A wrong env value is
  // reported as a mismatch and never replaces the expected project.
  const activeProjectId = EXPECTED_FIREBASE_PROJECT_ID;
  const envMatchesExpected = envProjectId === EXPECTED_FIREBASE_PROJECT_ID;
  const fileMatchesExpected = fileProjectId === EXPECTED_FIREBASE_PROJECT_ID;

  const configSource: BackendFirebaseConfigSummary['configSource'] = envMatchesExpected
    ? 'env'
    : fileMatchesExpected
    ? 'firebase-applet-config.json'
    : 'default_expected';

  // Never reuse an apiKey from configFileContent if that file belongs to a mismatched project
  const apiKey = envApiKey || (fileMatchesExpected ? (parsedFile?.apiKey || '').trim() : '');
  const databaseId =
    envDatabaseId || (fileMatchesExpected ? (parsedFile?.firestoreDatabaseId || '').trim() : '') || '(default)';

  const projectMismatch = Boolean(
    (envProjectId && !envMatchesExpected) ||
      (fileProjectId && !fileMatchesExpected && !envMatchesExpected)
  );

  return {
    expectedProjectId: EXPECTED_FIREBASE_PROJECT_ID,
    activeProjectId,
    databaseId,
    configSource,
    fileProjectId,
    projectMismatch,
    apiKey,
    hasServerApiKey: Boolean(apiKey),
  };
}

export function getBackendFirebaseDiagnostics() {
  const cfg = getBackendFirebaseConfig();
  return {
    expectedProjectId: cfg.expectedProjectId,
    activeProjectId: cfg.activeProjectId,
    databaseId: cfg.databaseId,
    configSource: cfg.configSource,
    fileProjectId: cfg.fileProjectId,
    projectMismatch: cfg.projectMismatch,
    hasServerApiKey: cfg.hasServerApiKey,
    jwtVerificationMode: cfg.hasServerApiKey
      ? 'google_certs_and_identity_toolkit'
      : 'google_public_x509_certs',
    supabaseAdminConfigured: isSupabaseAdminConfigured(),
  };
}

let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

async function fetchGoogleSecureTokenCerts(forceRefresh = false): Promise<Record<string, string> | null> {
  if (!forceRefresh && cachedCerts && Date.now() < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, { signal: controller.signal });
    if (!res.ok) return null;
    const certs = (await res.json()) as Record<string, string>;
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const ttlSeconds = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
    cachedCerts = {
      certs,
      expiresAtMs: Date.now() + ttlSeconds * 1000,
    };
    return certs;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkGoogleCertsHealth(): Promise<{
  reachable: boolean;
  cached: boolean;
  certCount: number;
  expiresAt?: string;
  error?: string;
}> {
  const hadValidCache = Boolean(cachedCerts && Date.now() < cachedCerts.expiresAtMs);
  const certs = await fetchGoogleSecureTokenCerts(false);
  if (!certs) {
    return {
      reachable: false,
      cached: false,
      certCount: 0,
      error: 'Unable to fetch Google securetoken X.509 certificates.',
    };
  }
  const certCount = Object.keys(certs).length;
  return {
    reachable: certCount > 0,
    cached: hadValidCache,
    certCount,
    expiresAt: cachedCerts ? new Date(cachedCerts.expiresAtMs).toISOString() : undefined,
  };
}

function base64UrlToUint8Array(segment: string): Uint8Array {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const bytes = base64UrlToUint8Array(segment);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function pemBodyToBytes(pem: string): Uint8Array {
  const b64 = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

interface DerTlv {
  tag: number;
  start: number;
  contentStart: number;
  end: number;
}

function readDerTlv(bytes: Uint8Array, offset: number): DerTlv {
  if (offset >= bytes.length) {
    throw new Error('Unexpected end of ASN.1 DER buffer.');
  }
  const tag = bytes[offset];
  let pos = offset + 1;
  if (pos >= bytes.length) {
    throw new Error('Truncated ASN.1 DER length.');
  }
  const lenByte = bytes[pos];
  pos += 1;
  let contentLen = 0;
  if (lenByte < 0x80) {
    contentLen = lenByte;
  } else {
    const octets = lenByte & 0x7f;
    if (octets === 0 || octets > 4 || pos + octets > bytes.length) {
      throw new Error('Invalid ASN.1 DER length encoding.');
    }
    for (let i = 0; i < octets; i += 1) {
      contentLen = (contentLen << 8) | bytes[pos];
      pos += 1;
    }
  }
  const end = pos + contentLen;
  if (end > bytes.length) {
    throw new Error('ASN.1 DER element exceeds buffer bounds.');
  }
  return { tag, start: offset, contentStart: pos, end };
}

function extractSpkiFromX509CertDer(certDer: Uint8Array): Uint8Array {
  // Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signatureValue }
  const certSeq = readDerTlv(certDer, 0);
  if (certSeq.tag !== 0x30) {
    throw new Error('X.509 certificate outer DER element is not SEQUENCE.');
  }
  const tbsSeq = readDerTlv(certDer, certSeq.contentStart);
  if (tbsSeq.tag !== 0x30) {
    throw new Error('X.509 tbsCertificate is not SEQUENCE.');
  }

  let cursor = tbsSeq.contentStart;
  const first = readDerTlv(certDer, cursor);
  // Optional explicit [0] version
  if (first.tag === 0xa0) {
    cursor = first.end;
  }

  // Skip: serialNumber, signature alg, issuer, validity, subject (5 elements)
  for (let i = 0; i < 5; i += 1) {
    const field = readDerTlv(certDer, cursor);
    cursor = field.end;
  }

  // Next element is SubjectPublicKeyInfo SEQUENCE (0x30)
  const spki = readDerTlv(certDer, cursor);
  if (spki.tag !== 0x30) {
    throw new Error('X.509 SubjectPublicKeyInfo is not SEQUENCE.');
  }
  return certDer.slice(spki.start, spki.end);
}

async function importRsaPublicKeyFromPem(pem: string): Promise<CryptoKey> {
  const der = pemBodyToBytes(pem);
  const spkiBytes = pem.includes('-----BEGIN CERTIFICATE-----')
    ? extractSpkiFromX509CertDer(der)
    : der;

  const keyBuf = new ArrayBuffer(spkiBytes.byteLength);
  new Uint8Array(keyBuf).set(spkiBytes);

  return crypto.subtle.importKey(
    'spki',
    keyBuf,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
}

export function extractUnverifiedJwtIssuer(idToken: string): { aud?: string; iss?: string } | null {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  return decodeBase64UrlJson<{ aud?: string; iss?: string }>(parts[1]);
}

export async function verifyFirebaseJwtWithCerts(
  idToken: string,
  certsByKid: Record<string, string>,
  expectedProjectId = EXPECTED_FIREBASE_PROJECT_ID,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<
  | { ok: true; uid: string; email: string; emailVerified: boolean; projectId: string }
  | { ok: false; status: number; error: string; unknownKid?: boolean }
> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'Malformed Firebase JWT token.' };
  }

  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(parts[0]);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    exp?: number;
    iat?: number;
    auth_time?: number;
  }>(parts[1]);

  if (!header || !payload) {
    return { ok: false, status: 401, error: 'Unable to parse Firebase JWT claims.' };
  }
  if (header.alg !== 'RS256' || !header.kid) {
    return { ok: false, status: 401, error: 'Unsupported Firebase token algorithm or missing key ID.' };
  }

  const certPem = certsByKid[header.kid];
  if (!certPem) {
    return {
      ok: false,
      status: 401,
      error: 'Firebase signing certificate not found for token key ID.',
      unknownKid: true,
    };
  }

  try {
    const publicKey = await importRsaPublicKeyFromPem(certPem);
    const sigBytes = base64UrlToUint8Array(parts[2]);
    const sigBuf = new ArrayBuffer(sigBytes.byteLength);
    new Uint8Array(sigBuf).set(sigBytes);
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const inputBuf = new ArrayBuffer(signingInput.byteLength);
    new Uint8Array(inputBuf).set(signingInput);

    const signatureValid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      sigBuf,
      inputBuf
    );
    if (!signatureValid) {
      return { ok: false, status: 401, error: 'Invalid Firebase ID token signature.' };
    }
  } catch {
    return { ok: false, status: 401, error: 'Failed to verify Firebase ID token signature.' };
  }

  if (payload.aud !== expectedProjectId) {
    return {
      ok: false,
      status: 401,
      error: `Firebase token project mismatch: audience "${payload.aud || 'unknown'}" does not match expected project "${expectedProjectId}".`,
    };
  }

  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  if (payload.iss !== expectedIssuer) {
    return {
      ok: false,
      status: 401,
      error: `Invalid Firebase token issuer "${payload.iss || 'unknown'}".`,
    };
  }

  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) {
    return { ok: false, status: 401, error: 'Expired Firebase session token. Please sign in again.' };
  }

  if (typeof payload.iat !== 'number' || payload.iat > nowSeconds + 300) {
    return { ok: false, status: 401, error: 'Firebase token issued-at timestamp is invalid.' };
  }

  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    return { ok: false, status: 401, error: 'Verified Firebase account identity (sub) missing.' };
  }

  return {
    ok: true,
    uid: payload.sub.trim(),
    email: String(payload.email || '').trim().toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
    projectId: expectedProjectId,
  };
}

export async function getAuthorizedAdminEmails(): Promise<Set<string>> {
  const result = new Set<string>();

  for (const e of DEFAULT_ADMIN_EMAILS) {
    result.add(e.toLowerCase());
  }

  const superAdminEnv = getEnvVar('SUPER_ADMIN_EMAIL')?.trim().toLowerCase();
  if (superAdminEnv) {
    result.add(superAdminEnv);
  }

  const envRaw = getEnvVar('ADMIN_EMAILS');
  if (envRaw && envRaw.trim()) {
    envRaw.split(',').forEach((s) => {
      const trimmed = s.trim().toLowerCase();
      if (trimmed) result.add(trimmed);
    });
  }

  try {
    const roles = await getAllAdminRoles();
    for (const r of roles) {
      if (r.status === 'active' && r.email) {
        result.add(r.email.toLowerCase());
      }
    }
  } catch {
    // Fallback gracefully
  }

  return result;
}

export interface AuthenticatedUserContext {
  uid: string;
  email: string;
  idToken: string;
  emailVerified?: boolean;
  role?: string;
  status?: string;
}

export interface VerifiedAdminContext {
  uid: string;
  email: string;
  role: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  isSuperAdmin: boolean;
}

type TokenVerifierFn = (
  authHeader?: string
) => Promise<
  | { ok: true; user: AuthenticatedUserContext }
  | { ok: false; status: number; error: string }
>;

let tokenVerifierForTest: TokenVerifierFn | null = null;

export function setTokenVerifierForTest(fn: TokenVerifierFn | null): void {
  tokenVerifierForTest = fn;
}

/**
 * Verifies signed-in Firebase Auth user's Bearer ID token server-side strictly against order-pilot-ai-972df.
 */
export async function verifyFirebaseIdToken(
  authHeader?: string
): Promise<
  | { ok: true; user: AuthenticatedUserContext }
  | { ok: false; status: number; error: string }
> {
  if (tokenVerifierForTest) {
    return tokenVerifierForTest(authHeader);
  }
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Please sign in to manage store integrations.',
    };
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length < 20) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  const fbConfig = getBackendFirebaseConfig();
  const certs = await fetchGoogleSecureTokenCerts(false);

  if (certs) {
    let jwtResult = await verifyFirebaseJwtWithCerts(idToken, certs, fbConfig.activeProjectId);
    if (!jwtResult.ok && jwtResult.unknownKid) {
      const refreshed = await fetchGoogleSecureTokenCerts(true);
      if (refreshed) {
        jwtResult = await verifyFirebaseJwtWithCerts(idToken, refreshed, fbConfig.activeProjectId);
      }
    }
    if (!jwtResult.ok) {
      return { ok: false, status: jwtResult.status, error: jwtResult.error };
    }

    // Optional live check against Identity Toolkit if API key for the active project is configured
    if (fbConfig.apiKey) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const res = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
              fbConfig.apiKey
            )}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ idToken }),
              signal: controller.signal,
            }
          );
          if (!res.ok) {
            return { ok: false, status: 401, error: 'Expired or revoked Firebase session token.' };
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Cryptographic X.509 verification succeeded; allow if Identity Toolkit lookup is transiently unreachable
      }
    }

    if (!jwtResult.email) {
      return { ok: false, status: 401, error: 'Verified account email missing in Firebase token.' };
    }

    return {
      ok: true,
      user: {
        uid: jwtResult.uid,
        email: jwtResult.email,
        emailVerified: jwtResult.emailVerified,
        idToken,
      },
    };
  }

  // Fallback ONLY if public certs endpoint could not be reached AND we have an explicit API key for activeProjectId
  if (!fbConfig.apiKey) {
    return {
      ok: false,
      status: 503,
      error: `Unable to verify Firebase ID token for project "${fbConfig.activeProjectId}": Google public certificates unreachable and no server FIREBASE_API_KEY configured.`,
    };
  }

  const unverifiedClaims = extractUnverifiedJwtIssuer(idToken);
  if (unverifiedClaims?.aud && unverifiedClaims.aud !== fbConfig.activeProjectId) {
    return {
      ok: false,
      status: 401,
      error: `Firebase token project mismatch: audience "${unverifiedClaims.aud}" does not match expected project "${fbConfig.activeProjectId}".`,
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let res: globalThis.Response;
    try {
      res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
          fbConfig.apiKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
          signal: controller.signal,
        }
      );
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      return { ok: false, status: 401, error: 'Expired or invalid Firebase session token.' };
    }

    const payload = (await res.json()) as {
      users?: { localId?: string; email?: string; emailVerified?: boolean }[];
    };
    const user = payload.users?.[0];
    const email = (user?.email || '').trim().toLowerCase();
    const uid = user?.localId || '';

    if (!uid || !email) {
      return { ok: false, status: 401, error: 'Verified account identity not found.' };
    }

    return {
      ok: true,
      user: {
        uid,
        email,
        emailVerified: Boolean(user?.emailVerified),
        idToken,
      },
    };
  } catch {
    return { ok: false, status: 503, error: 'Unable to verify user identity right now.' };
  }
}

/**
 * Verifies bearer token against the matching configured provider without silent cross-project fallback.
 */
export async function verifyUniversalToken(
  authHeader?: string
): Promise<
  | { ok: true; user: AuthenticatedUserContext }
  | { ok: false; status: number; error: string }
> {
  if (tokenVerifierForTest) {
    return tokenVerifierForTest(authHeader);
  }
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Please sign in.',
    };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const unverified = extractUnverifiedJwtIssuer(token);
  const looksLikeFirebaseToken = Boolean(
    unverified?.iss && unverified.iss.startsWith('https://securetoken.google.com/')
  );

  if (!looksLikeFirebaseToken && isSupabaseAdminConfigured()) {
    const supaResult = (await verifySupabaseBearerToken(authHeader)) as {
      ok: boolean;
      status?: number;
      error: string;
      user?: { uid: string; email: string; emailVerified?: boolean; role?: string; status?: string };
    };
    if (supaResult.ok && supaResult.user) {
      return {
        ok: true,
        user: {
          uid: supaResult.user.uid,
          email: supaResult.user.email,
          emailVerified: supaResult.user.emailVerified,
          idToken: token,
          role: supaResult.user.role,
          status: supaResult.user.status,
        },
      };
    }
    return {
      ok: false,
      status: supaResult.status || 401,
      error: supaResult.error,
    };
  }

  return verifyFirebaseIdToken(authHeader);
}

/**
 * Verifies administrator bearer token across Firebase (order-pilot-ai-972df) or Supabase Auth
 */
export async function verifyAdminBearerToken(
  authHeader?: string
): Promise<
  | { ok: true; admin: VerifiedAdminContext }
  | { ok: false; status: number; error: string }
> {
  const userCheck = await verifyUniversalToken(authHeader);
  if (!userCheck.ok) {
    return {
      ok: false,
      status: userCheck.status,
      error:
        userCheck.status === 401 && !authHeader
          ? 'Authentication required. Sign in with an authorized administrator account.'
          : userCheck.error,
    };
  }

  const { uid, email, emailVerified, role: tokenRole } = userCheck.user;
  if (emailVerified !== true) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: A verified administrator email address is required.',
    };
  }
  const admins = await getAuthorizedAdminEmails();
  const isSuperAdminEnv =
    email === (getEnvVar('SUPER_ADMIN_EMAIL') || '').trim().toLowerCase() ||
    DEFAULT_ADMIN_EMAILS.includes(email);

  const isRoleSuperAdmin = tokenRole === 'SUPER_ADMIN';

  if (!admins.has(email) && !isSuperAdminEnv && !isRoleSuperAdmin) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: Only authorized platform administrators can access Super Admin Control Panel.',
    };
  }

  let adminRoles: Awaited<ReturnType<typeof getAllAdminRoles>> = [];
  try {
    adminRoles = await getAllAdminRoles();
  } catch {
    adminRoles = [];
  }
  const roleRecord = adminRoles.find(
    (r) => r.email.toLowerCase() === email && r.status === 'active'
  );
  const isSuperAdmin = isSuperAdminEnv || isRoleSuperAdmin || roleRecord?.role === 'super_admin';
  const role = isSuperAdmin ? 'super_admin' : roleRecord?.role || 'platform_admin';

  return {
    ok: true,
    admin: {
      uid,
      email,
      role,
      isSuperAdmin,
    },
  };
}

export async function probeFirestoreServiceConnectivity(opts?: {
  fetcher?: { fetch: (url: string, init?: RequestInit) => Promise<Response> };
  projectId?: string;
  databaseId?: string;
}): Promise<{
  ok: boolean;
  reachable: boolean;
  status: string | number;
  httpStatus: number;
  message: string;
}> {
  try {
    const fetcher = opts?.fetcher || { fetch: globalThis.fetch };
    const projectId = opts?.projectId || 'order-pilot-ai-972df';
    const databaseId = opts?.databaseId || '(default)';
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/_system_health/rw_probe`;
    const resp = await fetcher.fetch(url, { method: 'GET' });
    const text = await resp.text().catch(() => '');
    let json: any = {};
    try {
      json = JSON.parse(text);
    } catch {}

    if (resp.status === 403 || json?.error?.status === 'PERMISSION_DENIED') {
      return {
        ok: false,
        reachable: false,
        status: 'api_disabled',
        httpStatus: resp.status,
        message: json?.error?.message || 'Permission denied on the service.',
      };
    }

    if (resp.status === 404) {
      const msg = json?.error?.message || text;
      if (msg.includes('does not exist')) {
        return {
          ok: false,
          reachable: false,
          status: 'database_not_created',
          httpStatus: 404,
          message: msg,
        };
      }
      return {
        ok: true,
        reachable: true,
        status: 'reachable',
        httpStatus: 404,
        message: 'Document not found, but endpoint is reachable.',
      };
    }

    if (resp.ok) {
      return {
        ok: true,
        reachable: true,
        status: 'reachable',
        httpStatus: resp.status,
        message: 'Firestore endpoint reachable.',
      };
    }

    return {
      ok: false,
      reachable: true,
      status: resp.status,
      httpStatus: resp.status,
      message: `Firestore error status ${resp.status}: ${text}`,
    };
  } catch (err) {
    return {
      ok: false,
      reachable: false,
      status: 503,
      httpStatus: 503,
      message: err instanceof Error ? err.message : 'Network error reaching Firestore.',
    };
  }
}

