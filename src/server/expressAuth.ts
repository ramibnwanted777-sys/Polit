import type { NextFunction, Request, Response } from 'express';
import {
  verifyAdminBearerToken,
  verifyUniversalToken,
  type AuthenticatedUserContext,
  type VerifiedAdminContext,
} from './adminAuth';

export interface AuthenticatedExpressRequest extends Request {
  authUser?: AuthenticatedUserContext;
  adminUser?: VerifiedAdminContext;
}

export async function requireAuthenticatedUser(
  req: AuthenticatedExpressRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  const token = typeof authHeader === 'string' ? authHeader : '';
  const verification = await verifyUniversalToken(token);
  if (!verification.ok) {
    res.status(verification.status || 401).json({
      ok: false,
      error: verification.error || 'Authentication required.',
    });
    return;
  }
  req.authUser = verification.user;
  next();
}

export async function requirePlatformAdmin(
  req: AuthenticatedExpressRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  const token = typeof authHeader === 'string' ? authHeader : '';
  const verification = await verifyAdminBearerToken(token);
  if (!verification.ok) {
    res.status(verification.status || 403).json({
      ok: false,
      error: verification.error || 'Platform admin privileges required.',
    });
    return;
  }
  req.adminUser = verification.admin;
  next();
}

export async function requireSuperAdmin(
  req: AuthenticatedExpressRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  const token = typeof authHeader === 'string' ? authHeader : '';
  const verification = await verifyAdminBearerToken(token);
  if (!verification.ok) {
    res.status(verification.status || 403).json({
      ok: false,
      error: verification.error || 'Super Admin privileges required.',
    });
    return;
  }
  if (!verification.admin.isSuperAdmin) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Super Admin privileges are required.',
    });
    return;
  }
  req.adminUser = verification.admin;
  next();
}
