import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnvVar } from './runtimeEnv';

let adminClient: SupabaseClient | null = null;
let cachedKey = '';

function resolveSupabaseCreds(): { url: string; key: string } {
  const url = (getEnvVar('SUPABASE_URL') || '').trim();
  const key = (
    getEnvVar('SUPABASE_SERVICE_ROLE_KEY') ||
    getEnvVar('SUPABASE_ANON_KEY') ||
    ''
  ).trim();
  return { url, key };
}

export function isSupabaseAdminConfigured(): boolean {
  const { url, key } = resolveSupabaseCreds();
  return (
    Boolean(url) &&
    Boolean(key) &&
    url.startsWith('https://') &&
    !url.includes('your-project') &&
    key.length > 20
  );
}

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseAdminConfigured()) return null;
  const { url, key } = resolveSupabaseCreds();
  const nextKey = `${url}:${key.slice(0, 12)}`;
  if (!adminClient || cachedKey !== nextKey) {
    cachedKey = nextKey;
    adminClient = createClient(url, key, {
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
    return {
      ok: false,
      status: 503,
      error:
        'Supabase server configuration is missing. Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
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

    const { data: profile } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', authUser.id)
      .single();

    const superAdminEnv = (getEnvVar('SUPER_ADMIN_EMAIL') || '').toLowerCase();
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
