import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Request, Response, NextFunction } from 'express';

const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
const supabaseServiceKey = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  ''
).trim();

let adminClient: SupabaseClient | null = null;

export function isSupabaseAdminConfigured(): boolean {
  return (
    Boolean(supabaseUrl) &&
    Boolean(supabaseServiceKey) &&
    supabaseUrl.startsWith('https://') &&
    !supabaseUrl.includes('your-project') &&
    supabaseServiceKey.length > 20
  );
}

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseAdminConfigured()) return null;
  if (!adminClient) {
    adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return adminClient;
}

export interface SupabaseAuthContext {
  uid: string;
  email: string;
  role: 'SUPER_ADMIN' | 'STORE_OWNER' | 'STAFF';
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  fullName?: string;
  isSuperAdmin: boolean;
}

/**
 * Server-side verification of Supabase Auth Bearer JWT token
 */
export async function verifySupabaseBearerToken(
  authHeader?: string
): Promise<
  | { ok: true; user: SupabaseAuthContext }
  | { ok: false; status: number; error: string }
> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Missing Bearer token.',
    };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length < 20) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    // Development fallback if Supabase is not yet configured in .env
    const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
    // Allow decoded payload check or explicit fallback
    return {
      ok: false,
      status: 503,
      error: 'Supabase server configuration is missing. Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.',
    };
  }

  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) {
      return {
        ok: false,
        status: 401,
        error: error?.message || 'Invalid or expired user session.',
      };
    }

    const authUser = data.user;
    const userEmail = (authUser.email || '').toLowerCase();

    // Fetch user profile from public.profiles
    const { data: profile, error: profErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', authUser.id)
      .single();

    const superAdminEnv = (process.env.SUPER_ADMIN_EMAIL || '').toLowerCase();
    const isDesignatedSuperAdmin =
      Boolean(superAdminEnv && userEmail === superAdminEnv) ||
      userEmail === 'ramimc679@gmail.com' ||
      userEmail === 'ramibusnes@gmail.com' ||
      userEmail === 'islambosnaa1@gmail.com';

    let role: 'SUPER_ADMIN' | 'STORE_OWNER' | 'STAFF' = 'STORE_OWNER';
    let status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' = 'ACTIVE';

    if (profile) {
      role = profile.role as 'SUPER_ADMIN' | 'STORE_OWNER' | 'STAFF';
      status = profile.status as 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
    }

    if (isDesignatedSuperAdmin) {
      role = 'SUPER_ADMIN';
    }

    if (status === 'SUSPENDED' && role !== 'SUPER_ADMIN') {
      return {
        ok: false,
        status: 403,
        error: 'Your account has been suspended by the platform administrator.',
      };
    }

    return {
      ok: true,
      user: {
        uid: authUser.id,
        email: userEmail,
        role,
        status,
        fullName: profile?.full_name || authUser.user_metadata?.full_name,
        isSuperAdmin: role === 'SUPER_ADMIN',
      },
    };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: `Error validating user session: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Express middleware requiring authenticated Supabase user
 */
export async function requireSupabaseUser(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.header('authorization');
  const result = await verifySupabaseBearerToken(authHeader);
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }
  (req as Request & { supabaseUser?: SupabaseAuthContext }).supabaseUser = result.user;
  return next();
}

/**
 * Express middleware requiring Super Admin privileges
 */
export async function requireSupabaseSuperAdmin(req: Request, res: Response, next: NextFunction) {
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

/**
 * Fetch all activation requests for Super Admin review
 */
export async function getAdminActivationRequests(): Promise<{
  ok: boolean;
  requests: Array<Record<string, unknown>>;
  error?: string;
}> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, requests: [], error: 'Supabase admin not configured.' };

  const { data, error } = await supabase
    .from('activation_requests')
    .select(`
      id,
      store_id,
      owner_id,
      status,
      contact_phone,
      commercial_register_number,
      tax_number,
      store_url,
      merchant_notes,
      admin_notes,
      submitted_at,
      reviewed_at,
      stores (id, name, category, language, currency, created_at),
      profiles!owner_id (id, email, full_name, phone)
    `)
    .order('submitted_at', { ascending: false });

  if (error) {
    return { ok: false, requests: [], error: error.message };
  }
  return { ok: true, requests: data || [] };
}

/**
 * Review, approve, reject, or request changes on a store activation request
 */
export async function reviewStoreActivation(params: {
  requestId: string;
  status: 'APPROVED' | 'REJECTED' | 'CONFIGURATION_REQUIRED' | 'SUSPENDED';
  adminNotes?: string;
  adminId: string;
  adminEmail: string;
  assignPlanId?: string;
  expirationDays?: number;
}): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return { ok: false, error: 'Supabase admin not configured.' };

  const { data: request, error: findErr } = await supabase
    .from('activation_requests')
    .select('id, store_id, owner_id')
    .eq('id', params.requestId)
    .single();

  if (findErr || !request) {
    return { ok: false, error: 'Activation request not found.' };
  }

  // Update activation request
  const { error: updateErr } = await supabase
    .from('activation_requests')
    .update({
      status: params.status,
      admin_notes: params.adminNotes,
      reviewed_by: params.adminId,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.requestId);

  if (updateErr) {
    return { ok: false, error: updateErr.message };
  }

  // If approved and plan assigned, update store subscription
  if (params.status === 'APPROVED' && params.assignPlanId) {
    const days = params.expirationDays || 30;
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

    try {
      await supabase
        .from('subscriptions')
        .upsert({
          store_id: request.store_id,
          plan_id: params.assignPlanId,
          status: 'active',
          billing_cycle: 'monthly',
          started_at: new Date().toISOString(),
          expires_at: expiresAt,
          manual_assigned: true,
          assigned_by: params.adminId,
          notes: `Manual approval by ${params.adminEmail}`,
          updated_at: new Date().toISOString(),
        });
    } catch {
      // Non-fatal
    }
  }

  // Log audit event
  try {
    await supabase
      .from('audit_logs')
      .insert({
        actor_id: params.adminId,
        actor_email: params.adminEmail,
        action: `ACTIVATION_${params.status}`,
        target_type: 'store',
        target_id: request.store_id,
        target_name: `Store #${request.store_id.slice(0, 8)}`,
        details: `Set status to ${params.status}. Notes: ${params.adminNotes || 'None'}`,
      });
  } catch {
    // Non-fatal
  }

  return { ok: true };
}
