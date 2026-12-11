import { getEnvVar, getFirebaseProjectId } from './runtimeEnv';
import { getAllAdminRoles } from './superAdminSystem';

const DEFAULT_ADMIN_EMAILS = [
  'ramimc679@gmail.com',
  'ramibusnes@gmail.com',
  'ramibnwanted777@gmail.com',
];
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export interface AuthenticatedUserContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

export interface VerifiedAdminContext {
  uid: string;
  email: string;
  role: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  isSuperAdmin: boolean;
}

interface JwksCacheEntry {
  keys: JsonWebKey[];
  expiresAtMs: number;
}

const globalAuthHolder = globalThis as typeof globalThis & {
  __opFirebaseJwksCache?: JwksCacheEntry | null;
  __opTestTokenVerifier?:
    | ((
        authHeader?: string
      ) => Promise<
        { ok: true; user: AuthenticatedUserContext } | { ok: false; status: number; error: string }
      >)
    | null;
};

export function setTokenVerifierForTest(
  verifier:
    | ((
        authHeader?: string
      ) => Promise<
        { ok: true; user: AuthenticatedUserContext } | { ok: false; status: number; error: string }
      >)
    | null
): void {
  globalAuthHolder.__opTestTokenVerifier = verifier;
}

function decodeBase64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(input: string): T {
  const text = new TextDecoder().decode(decodeBase64UrlToBytes(input));
  return JSON.parse(text) as T;
}

async function fetchFirebaseJwks(forceRefresh = false): Promise<JsonWebKey[]> {
  const cached = globalAuthHolder.__opFirebaseJwksCache;
  if (!forceRefresh && cached && Date.now() < cached.expiresAtMs) {
    return cached.keys;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(FIREBASE_JWKS_URL, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error(`Failed to fetch Firebase JWKS (${resp.status})`);
    }
    const cacheControl = resp.headers.get('cache-control') || '';
    const maxAgeMatch = /max-age=(\d+)/.exec(cacheControl);
    const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
    const body = (await resp.json()) as { keys?: JsonWebKey[] };
    const keys = Array.isArray(body.keys) ? body.keys : [];
    globalAuthHolder.__opFirebaseJwksCache = {
      keys,
      expiresAtMs: Date.now() + maxAgeSec * 1000,
    };
    return keys;
  } finally {
    clearTimeout(timer);
  }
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
    // Graceful fallback
  }

  return result;
}

/**
 * Cryptographically verifies any signed-in Firebase Auth ID token (RS256)
 * directly via Web Crypto + Google public JWKS pinned strictly to `order-pilot-ai-972df`.
 */
export async function verifyFirebaseIdToken(
  authHeader?: string
): Promise<
  | { ok: true; user: AuthenticatedUserContext }
  | { ok: false; status: number; error: string }
> {
  if (globalAuthHolder.__opTestTokenVerifier) {
    return globalAuthHolder.__opTestTokenVerifier(authHeader);
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Please sign in to manage store integrations.',
    };
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  const parts = idToken.split('.');
  if (parts.length !== 3 || idToken.length < 30) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  try {
    header = decodeBase64UrlJson<typeof header>(headerB64);
    payload = decodeBase64UrlJson<typeof payload>(payloadB64);
  } catch {
    return { ok: false, status: 401, error: 'Malformed Firebase session token.' };
  }

  if (header.alg !== 'RS256' || !header.kid) {
    return { ok: false, status: 401, error: 'Unsupported token signature algorithm.' };
  }

  const projectId = getFirebaseProjectId();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId || payload.iss !== expectedIssuer) {
    return {
      ok: false,
      status: 401,
      error: `Firebase token project mismatch (expected ${projectId}).`,
    };
  }

  if (!payload.sub || typeof payload.exp !== 'number' || typeof payload.iat !== 'number') {
    return { ok: false, status: 401, error: 'Invalid Firebase token claims.' };
  }

  if (payload.exp <= nowSec || payload.iat > nowSec + 300) {
    return { ok: false, status: 401, error: 'Expired or invalid Firebase session token.' };
  }

  try {
    let keys = await fetchFirebaseJwks(false);
    let jwk = keys.find((k) => (k as JsonWebKey & { kid?: string }).kid === header.kid);
    if (!jwk) {
      keys = await fetchFirebaseJwks(true);
      jwk = keys.find((k) => (k as JsonWebKey & { kid?: string }).kid === header.kid);
    }
    if (!jwk) {
      return { ok: false, status: 401, error: 'Signing key not found for Firebase token.' };
    }

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const rawSig = decodeBase64UrlToBytes(sigB64);
    const sigBuffer = new ArrayBuffer(rawSig.byteLength);
    new Uint8Array(sigBuffer).set(rawSig);
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sigBuffer,
      signedData
    );

    if (!verified) {
      return { ok: false, status: 401, error: 'Invalid Firebase token signature.' };
    }

    const email = (payload.email || '').trim().toLowerCase();
    const uid = payload.sub.trim();
    if (!uid || !email) {
      return { ok: false, status: 401, error: 'Verified account identity not found.' };
    }

    return {
      ok: true,
      user: {
        uid,
        email,
        emailVerified: Boolean(payload.email_verified),
        idToken,
      },
    };
  } catch {
    return { ok: false, status: 503, error: 'Unable to verify user identity right now.' };
  }
}

export async function verifyAdminBearerToken(
  authHeader?: string
): Promise<
  | { ok: true; admin: VerifiedAdminContext }
  | { ok: false; status: number; error: string }
> {
  const userCheck = await verifyFirebaseIdToken(authHeader);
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

  const { uid, email } = userCheck.user;
  const admins = await getAuthorizedAdminEmails();
  if (!admins.has(email)) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: Only authorized platform administrators can access Super Admin Control Panel.',
    };
  }

  const adminRoles = await getAllAdminRoles();
  const roleRecord = adminRoles.find((r) => r.email.toLowerCase() === email);
  const superAdminEnv = getEnvVar('SUPER_ADMIN_EMAIL')?.trim().toLowerCase();
  const isSuperAdmin =
    roleRecord?.role === 'super_admin' ||
    email === superAdminEnv ||
    email === 'ramimc679@gmail.com' ||
    email === 'ramibusnes@gmail.com' ||
    email === 'ramibnwanted777@gmail.com';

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
