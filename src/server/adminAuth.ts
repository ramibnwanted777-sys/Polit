import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { getAllAdminRoles } from './superAdminSystem';

const DEFAULT_ADMIN_EMAILS = ['ramimc679@gmail.com', 'ramibusnes@gmail.com'];

let cachedFirebaseWebApiKey: string | null = null;
let cachedConfigMtimeMs = 0;

function getFirebaseWebApiKey(): string {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const stat = fs.statSync(configPath);
    if (cachedFirebaseWebApiKey && stat.mtimeMs === cachedConfigMtimeMs) {
      return cachedFirebaseWebApiKey;
    }
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    cachedFirebaseWebApiKey = parsed.apiKey || '';
    cachedConfigMtimeMs = stat.mtimeMs;
    return cachedFirebaseWebApiKey;
  } catch {
    return '';
  }
}

export function getAuthorizedAdminEmails(): Set<string> {
  const result = new Set<string>();

  // Add default platform emails
  for (const e of DEFAULT_ADMIN_EMAILS) {
    result.add(e.toLowerCase());
  }

  // Add SUPER_ADMIN_EMAIL from env
  const superAdminEnv = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (superAdminEnv) {
    result.add(superAdminEnv);
  }

  // Add ADMIN_EMAILS from env
  const envRaw = process.env.ADMIN_EMAILS;
  if (envRaw && envRaw.trim()) {
    envRaw.split(',').forEach((s) => {
      const trimmed = s.trim().toLowerCase();
      if (trimmed) result.add(trimmed);
    });
  }

  // Add dynamically registered admin roles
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
}

export interface VerifiedAdminContext {
  uid: string;
  email: string;
  role: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  isSuperAdmin: boolean;
}

/**
 * Verifies any signed-in Firebase Auth user's Bearer ID token server-side
 * via Google Identity Toolkit lookup.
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

  const apiKey = getFirebaseWebApiKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      error: 'Server Firebase configuration unavailable for token verification.',
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let res: globalThis.Response;
    try {
      res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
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

export async function requireAuthenticatedUser(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const result = await verifyFirebaseIdToken(req.header('authorization'));
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }
  (req as Request & { authUser?: AuthenticatedUserContext }).authUser = result.user;
  return next();
}

/**
 * Verifies a Firebase Auth ID token server-side via Google Identity Toolkit lookup
 * and checks whether the verified account email is in the authorized platform admin list.
 */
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
  const admins = getAuthorizedAdminEmails();
  if (!admins.has(email)) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: Only authorized platform administrators can access Super Admin Control Panel.',
    };
  }

  const adminRoles = getAllAdminRoles();
  const roleRecord = adminRoles.find((r) => r.email.toLowerCase() === email);
  const superAdminEnv = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const isSuperAdmin =
    roleRecord?.role === 'super_admin' ||
    email === superAdminEnv ||
    email === 'ramimc679@gmail.com' ||
    email === 'ramibusnes@gmail.com';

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
      error: 'Forbidden: Only the Super Administrator can execute this sensitive operation.',
    });
  }
  (req as Request & { adminUser?: VerifiedAdminContext }).adminUser = result.admin;
  return next();
}
