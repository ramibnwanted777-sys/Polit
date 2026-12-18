import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnvVar } from './runtimeEnv';

let cachedSupabaseAdmin: SupabaseClient | null = null;
let cachedKeySignature = '';

function getSupabaseCredentials(): { url: string; serviceRoleKey: string } {
  const url = (getEnvVar('SUPABASE_URL') || getEnvVar('VITE_SUPABASE_URL') || '').trim();
  const serviceRoleKey = (getEnvVar('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  return { url, serviceRoleKey };
}

export function isSupabaseAdminConfigured(): boolean {
  const { url, serviceRoleKey } = getSupabaseCredentials();
  return Boolean(url && serviceRoleKey && url.startsWith('http'));
}

export function getSupabaseAdmin(): SupabaseClient | null {
  const { url, serviceRoleKey } = getSupabaseCredentials();
  if (!url || !serviceRoleKey || !url.startsWith('http')) {
    return null;
  }
  const sig = `${url}|${serviceRoleKey.slice(0, 12)}`;
  if (!cachedSupabaseAdmin || cachedKeySignature !== sig) {
    cachedSupabaseAdmin = createClient(url, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
    cachedKeySignature = sig;
  }
  return cachedSupabaseAdmin;
}

export async function verifySupabaseBearerToken(authHeader?: string): Promise<
  | {
      ok: true;
      user: {
        uid: string;
        email: string;
        emailVerified: boolean;
        role?: string;
        status?: string;
      };
    }
  | { ok: false; status: number; error: string }
> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Authentication token missing.' };
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length < 20) {
    return { ok: false, status: 401, error: 'Invalid Supabase session token.' };
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, status: 503, error: 'Supabase admin client is not configured.' };
  }

  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      return { ok: false, status: 401, error: error?.message || 'Invalid Supabase token.' };
    }
    const uid = data.user.id;
    const email = (data.user.email || '').trim().toLowerCase();
    if (!uid || !email) {
      return { ok: false, status: 401, error: 'Supabase user identity missing.' };
    }

    let role = 'MERCHANT';
    let status = 'ACTIVE';
    try {
      const { data: profile } = await supabase
        .from('profiles')
        .select('role, status')
        .eq('id', uid)
        .maybeSingle();
      if (profile?.role) role = String(profile.role);
      if (profile?.status) status = String(profile.status);
    } catch {
      // Optional profiles lookup
    }

    return {
      ok: true,
      user: {
        uid,
        email,
        emailVerified: Boolean(data.user.email_confirmed_at),
        role,
        status,
      },
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      error: err instanceof Error ? err.message : 'Supabase verification failed.',
    };
  }
}

export async function verifySupabaseAdminToken(authHeader?: string) {
  const res = await verifySupabaseBearerToken(authHeader);
  if (!res.ok) return res;
  if (res.user.role !== 'SUPER_ADMIN' && res.user.role !== 'PLATFORM_ADMIN') {
    return { ok: false as const, status: 403, error: 'Supabase admin role required.' };
  }
  return res;
}

export async function getAdminActivationRequests(): Promise<{
  ok: boolean;
  requests: Record<string, unknown>[];
  error?: string;
}> {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return {
      ok: true,
      requests: [],
    };
  }

  try {
    const { data, error } = await supabase
      .from('activation_requests')
      .select('*, stores(id, name, category, language, currency, owner_id)')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      return { ok: false, requests: [], error: error.message };
    }
    return { ok: true, requests: (data || []) as Record<string, unknown>[] };
  } catch (err) {
    return {
      ok: false,
      requests: [],
      error: err instanceof Error ? err.message : 'Failed to load activation requests.',
    };
  }
}

export async function reviewStoreActivation(params: {
  requestId: string;
  status: 'APPROVED' | 'REJECTED' | 'CONFIGURATION_REQUIRED' | 'SUSPENDED';
  adminNotes?: string;
  adminId: string;
  adminEmail: string;
  assignPlanId?: string;
  expirationDays?: number;
}): Promise<{ ok: boolean; request?: Record<string, unknown>; error?: string }> {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return { ok: false, error: 'Supabase admin client is not configured.' };
  }

  try {
    const nowIso = new Date().toISOString();
    const { data: reqRow, error: fetchErr } = await supabase
      .from('activation_requests')
      .select('*')
      .eq('id', params.requestId)
      .maybeSingle();

    if (fetchErr || !reqRow) {
      return { ok: false, error: fetchErr?.message || 'Activation request not found.' };
    }

    const { data: updatedReq, error: updateErr } = await supabase
      .from('activation_requests')
      .update({
        status: params.status,
        admin_notes: params.adminNotes || null,
        reviewed_by: params.adminId,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', params.requestId)
      .select('*')
      .single();

    if (updateErr) {
      return { ok: false, error: updateErr.message };
    }

    if (reqRow.store_id && params.status === 'APPROVED') {
      await supabase
        .from('stores')
        .update({ is_suspended: false, updated_at: nowIso })
        .eq('id', reqRow.store_id);

      if (params.assignPlanId) {
        const days = Math.max(1, Number(params.expirationDays) || 30);
        const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
        await supabase.from('subscriptions').upsert(
          {
            store_id: reqRow.store_id,
            plan_id: params.assignPlanId,
            status: 'active',
            start_date: nowIso,
            expires_at: expiresAt,
            updated_at: nowIso,
          },
          { onConflict: 'store_id' }
        );
      }
    } else if (reqRow.store_id && params.status === 'SUSPENDED') {
      await supabase
        .from('stores')
        .update({ is_suspended: true, suspended_reason: params.adminNotes || 'Suspended', updated_at: nowIso })
        .eq('id', reqRow.store_id);
    }

    return { ok: true, request: updatedReq as Record<string, unknown> };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to review activation request.',
    };
  }
}
