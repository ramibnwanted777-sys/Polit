import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';

const DEFAULT_ADMIN_EMAILS = ['ramibusnes@gmail.com'];

let cachedFirebaseWebApiKey: string | null = null;

function getFirebaseWebApiKey(): string {
  if (cachedFirebaseWebApiKey) return cachedFirebaseWebApiKey;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    cachedFirebaseWebApiKey = parsed.apiKey || '';
    return cachedFirebaseWebApiKey;
  } catch {
    return '';
  }
}

export function getAuthorizedAdminEmails(): Set<string> {
  const envRaw = process.env.ADMIN_EMAILS;
  const list = envRaw && envRaw.trim()
    ? envRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    : DEFAULT_ADMIN_EMAILS;
  return new Set(list);
}

export interface VerifiedAdminContext {
  uid: string;
  email: string;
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
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Sign in with an authorized administrator account.',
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
      return { ok: false, status: 401, error: 'Verified account email not found.' };
    }

    const admins = getAuthorizedAdminEmails();
    if (!admins.has(email)) {
      return {
        ok: false,
        status: 403,
        error: 'Forbidden: Only authorized platform administrators can access AI Provider Control Center.',
      };
    }

    return { ok: true, admin: { uid, email } };
  } catch {
    return { ok: false, status: 503, error: 'Unable to verify administrator identity right now.' };
  }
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
