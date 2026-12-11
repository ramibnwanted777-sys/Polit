import type { Request, Response, NextFunction } from 'express';
import type { AuthenticatedUserContext } from './adminAuth';
import { verifyAdminBearerToken } from './adminAuth';

export async function requireAuthenticatedUser(
  req: Request & { authUser?: AuthenticatedUserContext },
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  const token = typeof authHeader === 'string' ? authHeader : '';
  const verification = await verifyAdminBearerToken(token);
  if (!verification.ok || !verification.user) {
    res.status(verification.status || 401).json({ ok: false, error: verification.error || 'Authentication required.' });
    return;
  }
  req.authUser = verification.user;
  next();
}

export async function requirePlatformAdmin(
  req: Request & { authUser?: AuthenticatedUserContext },
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireAuthenticatedUser(req, res, async () => {
    const user = req.authUser;
    if (!user) return;
    const isSuper = user.email === process.env['SUPER_ADMIN_EMAIL'] || user.email === 'ramibusnes@gmail.com';
    if (!isSuper) {
      res.status(403).json({ ok: false, error: 'Platform admin privileges required.' });
      return;
    }
    next();
  });
}

export async function requireSuperAdmin(
  req: Request & { authUser?: AuthenticatedUserContext },
  res: Response,
  next: NextFunction
): Promise<void> {
  await requirePlatformAdmin(req, res, next);
}
