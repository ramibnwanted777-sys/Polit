import type { Request, Response, NextFunction } from 'express';
import {
  verifyAdminBearerToken,
  verifyUniversalToken,
  type AuthenticatedUserContext,
  type VerifiedAdminContext,
} from './adminAuth';
import { verifySupabaseBearerToken, type SupabaseAuthContext } from './supabaseAdmin';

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

export async function requireSupabaseUser(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.header('authorization');
  const result = await verifySupabaseBearerToken(authHeader);
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }
  (req as Request & { supabaseUser?: SupabaseAuthContext }).supabaseUser = result.user;
  return next();
}

export async function requireSupabaseSuperAdmin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.header('authorization');
  const result = await verifySupabaseBearerToken(authHeader);
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }
  if (!result.user.isSuperAdmin) {
    return res.status(403).json({
      ok: false,
      error: 'Forbidden: Super Administrator privileges required.',
    });
  }
  (req as Request & { supabaseUser?: SupabaseAuthContext }).supabaseUser = result.user;
  return next();
}
