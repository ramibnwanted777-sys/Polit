export function isSupabaseAdminConfigured() { return false; }
export async function verifySupabaseAdminToken() { return { ok: false }; }
export async function verifySupabaseBearerToken(token: string) {
  return { ok: false, status: 401, error: 'Supabase not configured' };
}
export function getSupabaseAdmin() { return null; }
export async function getAdminActivationRequests() { return []; }
export async function reviewAdminActivationRequest() { return { ok: false }; }
export async function reviewStoreActivation() { return { ok: false }; }
