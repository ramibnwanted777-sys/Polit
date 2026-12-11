import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { getAllAdminRoles } from './superAdminSystem';
import { isSupabaseAdminConfigured, verifySupabaseBearerToken } from './supabaseAdmin';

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
  env?: NodeJS.ProcessEnv;
  configFileContent?: { projectId?: string; apiKey?: string; firestoreDatabaseId?: string } | null;
}): BackendFirebaseConfigSummary {
  const env = options?.env ?? process.env;
  let parsedFile: { projectId?: string; apiKey?: string; firestoreDatabaseId?: string } | null =
    options?.configFileContent !== undefined ? options.configFileContent : null;

  if (options?.configFileContent === undefined) {
    try {
      const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(configPath)) {
        const raw = fs.readFileSync(configPath, 'utf8');
        parsedFile = JSON.parse(raw) as {
          projectId?: string;
          apiKey?: string;
          firestoreDatabaseId?: string;
        };
      }
    } catch {
      parsedFile = null;
    }
  }

  const fileProjectId = (parsedFile?.projectId || '').trim();
  const envProjectId = (env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const envApiKey = (env.FIREBASE_API_KEY || env.VITE_FIREBASE_API_KEY || '').trim();
  const envDatabaseId = (env.FIREBASE_DATABASE_ID || env.VITE_FIREBASE_DATABASE_ID || '').trim();

  const activeProjectId = envProjectId || EXPECTED_FIREBASE_PROJECT_ID;
  const fileMatchesExpected = fileProjectId === activeProjectId;

  const configSource: BackendFirebaseConfigSummary['configSource'] = envProjectId
    ? 'env'
    : fileMatchesExpected
    ? 'firebase-applet-config.json'
    : 'default_expected';

  // CRITICAL: Never reuse an apiKey from firebase-applet-config.json if that file still belongs to a mismatched project (e.g. gen-lang-client-0647965242)
  const apiKey = envApiKey || (fileMatchesExpected ? (parsedFile?.apiKey || '').trim() : '');
  const databaseId =
    envDatabaseId || (fileMatchesExpected ? (parsedFile?.firestoreDatabaseId || '').trim() : '') || '(default)';

  const projectMismatch = Boolean(fileProjectId && fileProjectId !== EXPECTED_FIREBASE_PROJECT_ID && !envProjectId);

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

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export function extractUnverifiedJwtIssuer(idToken: string): { aud?: string; iss?: string } | null {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  return decodeBase64UrlJson<{ aud?: string; iss?: string }>(parts[1]);
}

export function verifyFirebaseJwtWithCerts(
  idToken: string,
  certsByKid: Record<string, string>,
  expectedProjectId = EXPECTED_FIREBASE_PROJECT_ID,
  nowSeconds = Math.floor(Date.now() / 1000)
):
  | { ok: true; uid: string; email: string; emailVerified: boolean; projectId: string }
  | { ok: false; status: number; error: string; unknownKid?: boolean } {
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
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signatureValid = verifier.verify(certPem, Buffer.from(parts[2], 'base64url'));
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

export function getAuthorizedAdminEmails(): Set<string> {
  const result = new Set<string>();

  for (const e of DEFAULT_ADMIN_EMAILS) {
    result.add(e.toLowerCase());
  }

  const superAdminEnv = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (superAdminEnv) {
    result.add(superAdminEnv);
  }

  const envRaw = process.env.ADMIN_EMAILS;
  if (envRaw && envRaw.trim()) {
    envRaw.split(',').forEach((s) => {
      const trimmed = s.trim().toLowerCase();
      if (trimmed) result.add(trimmed);
    });
  }

  try {
    const roles = getAllAdminRoles();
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
  role?: string;
  status?: string;
}

export interface VerifiedAdminContext {
  uid: string;
  email: string;
  role: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  isSuperAdmin: boolean;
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
    let jwtResult = verifyFirebaseJwtWithCerts(idToken, certs, fbConfig.activeProjectId);
    if (!jwtResult.ok && jwtResult.unknownKid) {
      const refreshed = await fetchGoogleSecureTokenCerts(true);
      if (refreshed) {
        jwtResult = verifyFirebaseJwtWithCerts(idToken, refreshed, fbConfig.activeProjectId);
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

    return { ok: true, user: { uid: jwtResult.uid, email: jwtResult.email, idToken } };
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

    return { ok: true, user: { uid, email, idToken } };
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
    const supaResult = await verifySupabaseBearerToken(authHeader);
    if (supaResult.ok) {
      return {
        ok: true,
        user: {
          uid: supaResult.user.uid,
          email: supaResult.user.email,
          idToken: token,
          role: supaResult.user.role,
          status: supaResult.user.status,
        },
      };
    }
    return {
      ok: false,
      status: supaResult.status,
      error: supaResult.error,
    };
  }

  return verifyFirebaseIdToken(authHeader);
}

export async function requireAuthenticatedUser(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const result = await verifyUniversalToken(req.header('authorization'));
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }
  (req as Request & { authUser?: AuthenticatedUserContext }).authUser = result.user;
  return next();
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

  const { uid, email, role: tokenRole } = userCheck.user;
  const admins = getAuthorizedAdminEmails();
  const isSuperAdminEnv =
    email === (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase() ||
    DEFAULT_ADMIN_EMAILS.includes(email);

  const isRoleSuperAdmin = tokenRole === 'SUPER_ADMIN';

  if (!admins.has(email) && !isSuperAdminEnv && !isRoleSuperAdmin) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: Only authorized platform administrators can access Super Admin Control Panel.',
    };
  }

  const adminRoles = getAllAdminRoles();
  const roleRecord = adminRoles.find((r) => r.email.toLowerCase() === email);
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

export async function requirePlatformAdmin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const result = await verifyAdminBearerToken(req.header('authorization'));
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }
  (req as Request & { adminUser?: VerifiedAdminContext }).adminUser = result.admin;
  return next();
}

export async function requireSuperAdmin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const result = await verifyAdminBearerToken(req.header('authorization'));
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }
  if (!result.admin.isSuperAdmin) {
    return res.status(403).json({
      ok: false,
      error: 'Forbidden: Super Administrator privileges required.',
    });
  }
  (req as Request & { adminUser?: VerifiedAdminContext }).adminUser = result.admin;
  return next();
}
