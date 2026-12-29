import { createClient, type SupabaseClient, type User as SupabaseAuthUser, type Session } from '@supabase/supabase-js';
import type { Conversation, Language, Order, Product } from '../shared/types';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'STORE_OWNER' | 'STAFF' | 'SUPER_ADMIN' | string;
  status: 'ACTIVE' | 'PENDING' | 'SUSPENDED' | string;
  preferredLanguage: Language;
  createdAt?: string;
  updatedAt?: string;
}

export interface StoreRecord {
  id: string;
  ownerId: string;
  name: string;
  category: string;
  description: string;
  language: Language;
  currency: 'DZD' | 'EUR' | 'USD' | 'MAD' | 'TND' | 'SAR' | 'AED';
  onboardingCompleted: boolean;
  onboardingStep: number;
  offersDelivery: boolean;
  uiMode?: 'simple' | 'advanced';
  createdAt?: string;
  updatedAt?: string;
}

export interface ActivationRequestRecord {
  id: string;
  storeId: string;
  ownerId: string;
  status: 'PENDING' | 'UNDER_REVIEW' | 'CONFIGURATION_REQUIRED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  submittedAt: string;
  reviewedAt?: string;
  adminNotes?: string;
}

function readSupabaseClientEnv(): { url: string; anonKey: string } {
  const viteEnv =
    typeof import.meta !== 'undefined' && (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ? (import.meta as unknown as { env: Record<string, string | undefined> }).env
      : {};
  const procEnv = typeof process !== 'undefined' && process.env ? process.env : {};

  const url = (viteEnv.VITE_SUPABASE_URL || procEnv.VITE_SUPABASE_URL || procEnv.SUPABASE_URL || '').trim();
  const anonKey = (
    viteEnv.VITE_SUPABASE_ANON_KEY ||
    procEnv.VITE_SUPABASE_ANON_KEY ||
    procEnv.SUPABASE_ANON_KEY ||
    ''
  ).trim();

  return { url, anonKey };
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = '';

export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = readSupabaseClientEnv();
  return Boolean(url && anonKey && url.startsWith('http'));
}

export function getSupabase(): SupabaseClient | null {
  const { url, anonKey } = readSupabaseClientEnv();
  if (!url || !anonKey || !url.startsWith('http')) {
    return null;
  }
  const key = `${url}::${anonKey}`;
  if (cachedClient && cachedConfigKey === key) {
    return cachedClient;
  }
  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  });
  cachedConfigKey = key;
  return cachedClient;
}

export async function loginWithEmail(params: {
  email: string;
  password: string;
}): Promise<{ user: SupabaseAuthUser | null; session?: Session | null; error?: string }> {
  const client = getSupabase();
  if (!client) {
    return {
      user: null,
      error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
    };
  }
  const { data, error } = await client.auth.signInWithPassword({
    email: params.email.trim(),
    password: params.password,
  });
  if (error) {
    return { user: null, error: error.message };
  }
  return { user: data.user, session: data.session };
}

export async function registerWithEmail(params: {
  email: string;
  password: string;
  fullName: string;
  preferredLanguage?: Language;
}): Promise<{
  user: SupabaseAuthUser | null;
  requiresEmailConfirmation?: boolean;
  error?: string;
}> {
  const client = getSupabase();
  if (!client) {
    return {
      user: null,
      error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
    };
  }
  const { data, error } = await client.auth.signUp({
    email: params.email.trim(),
    password: params.password,
    options: {
      data: {
        full_name: params.fullName.trim(),
        preferred_language: params.preferredLanguage || 'ar',
      },
    },
  });
  if (error) {
    return { user: null, error: error.message };
  }
  const requiresEmailConfirmation = Boolean(data.user && !data.session);
  return { user: data.user, requiresEmailConfirmation };
}

export async function requestPasswordReset(email: string): Promise<{ error?: string }> {
  const client = getSupabase();
  if (!client) {
    return {
      error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
    };
  }
  const { error } = await client.auth.resetPasswordForEmail(email.trim());
  return error ? { error: error.message } : {};
}

export async function resendEmailConfirmation(email: string): Promise<{ error?: string }> {
  const client = getSupabase();
  if (!client) {
    return {
      error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
    };
  }
  const { error } = await client.auth.resend({
    type: 'signup',
    email: email.trim(),
  });
  return error ? { error: error.message } : {};
}

export async function updateAccountPassword(newPassword: string): Promise<{ error?: string }> {
  const client = getSupabase();
  if (!client) {
    return {
      error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
    };
  }
  const { error } = await client.auth.updateUser({ password: newPassword });
  return error ? { error: error.message } : {};
}

export async function signInWithGoogleViaSupabase(): Promise<{ error?: string }> {
  const client = getSupabase();
  if (!client) {
    return {
      error: 'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.',
    };
  }
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: redirectTo ? { redirectTo } : undefined,
  });
  return error ? { error: error.message } : {};
}

export async function logoutUser(): Promise<void> {
  const client = getSupabase();
  if (!client) return;
  await client.auth.signOut().catch(() => {});
}

export async function fetchProfile(userId: string): Promise<UserProfile | null> {
  const client = getSupabase();
  if (!client) return null;
  const { data, error } = await client
    .from('profiles')
    .select('id, email, full_name, role, status, preferred_language, created_at, updated_at')
    .eq('id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: String(data.id),
    email: String(data.email || ''),
    fullName: String(data.full_name || ''),
    role: String(data.role || 'STORE_OWNER'),
    status: String(data.status || 'ACTIVE'),
    preferredLanguage: (data.preferred_language as Language) || 'ar',
    createdAt: data.created_at ? String(data.created_at) : undefined,
    updatedAt: data.updated_at ? String(data.updated_at) : undefined,
  };
}

export async function fetchOrCreateUserStore(params: {
  userId: string;
  userEmail: string;
  userName?: string;
  language?: Language;
}): Promise<StoreRecord | null> {
  const client = getSupabase();
  if (!client) return null;
  const { data: existing } = await client
    .from('stores')
    .select('*')
    .eq('owner_id', params.userId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (existing) {
    return {
      id: String(existing.id),
      ownerId: String(existing.owner_id),
      name: String(existing.name || 'My Store'),
      category: String(existing.category || 'Clothing & Accessories'),
      description: String(existing.description || ''),
      language: (existing.language as Language) || params.language || 'ar',
      currency: (existing.currency as StoreRecord['currency']) || 'DZD',
      onboardingCompleted: Boolean(existing.onboarding_completed),
      onboardingStep: Number(existing.onboarding_step || 1),
      offersDelivery: existing.offers_delivery !== false,
      uiMode: (existing.ui_mode as StoreRecord['uiMode']) || 'simple',
    };
  }

  const defaultName = params.userName ? `${params.userName} Store` : 'My Store';
  const { data: created, error } = await client
    .from('stores')
    .insert({
      owner_id: params.userId,
      name: defaultName,
      category: 'Clothing & Accessories',
      description: '',
      language: params.language || 'ar',
      currency: 'DZD',
      onboarding_completed: false,
      onboarding_step: 1,
      offers_delivery: true,
    })
    .select('*')
    .single();

  if (error || !created) return null;
  return {
    id: String(created.id),
    ownerId: String(created.owner_id),
    name: String(created.name || defaultName),
    category: String(created.category || 'Clothing & Accessories'),
    description: String(created.description || ''),
    language: (created.language as Language) || 'ar',
    currency: (created.currency as StoreRecord['currency']) || 'DZD',
    onboardingCompleted: Boolean(created.onboarding_completed),
    onboardingStep: Number(created.onboarding_step || 1),
    offersDelivery: created.offers_delivery !== false,
    uiMode: (created.ui_mode as StoreRecord['uiMode']) || 'simple',
  };
}

export async function updateStoreInSupabase(
  storeId: string,
  patch: Partial<StoreRecord>
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase is not configured.' };
  const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) payload.name = patch.name;
  if (patch.category !== undefined) payload.category = patch.category;
  if (patch.description !== undefined) payload.description = patch.description;
  if (patch.language !== undefined) payload.language = patch.language;
  if (patch.currency !== undefined) payload.currency = patch.currency;
  if (patch.onboardingCompleted !== undefined) payload.onboarding_completed = patch.onboardingCompleted;
  if (patch.onboardingStep !== undefined) payload.onboarding_step = patch.onboardingStep;
  if (patch.offersDelivery !== undefined) payload.offers_delivery = patch.offersDelivery;

  const { error } = await client.from('stores').update(payload).eq('id', storeId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function fetchStoreActivationStatus(
  storeId: string
): Promise<ActivationRequestRecord | null> {
  const client = getSupabase();
  if (!client) return null;
  const { data, error } = await client
    .from('activation_requests')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: String(data.id),
    storeId: String(data.store_id),
    ownerId: String(data.owner_id),
    status: (data.status as ActivationRequestRecord['status']) || 'PENDING',
    submittedAt: String(data.created_at || new Date().toISOString()),
    reviewedAt: data.reviewed_at ? String(data.reviewed_at) : undefined,
    adminNotes: data.admin_notes ? String(data.admin_notes) : undefined,
  };
}

export async function submitStoreActivation(params: {
  storeId: string;
  ownerId: string;
  notes?: string;
}): Promise<{ ok: boolean; request?: ActivationRequestRecord; error?: string }> {
  const client = getSupabase();
  if (!client) {
    return {
      ok: false,
      error: 'Supabase is not configured. Configure Supabase credentials before submitting activation.',
    };
  }
  const { data, error } = await client
    .from('activation_requests')
    .upsert(
      {
        store_id: params.storeId,
        owner_id: params.ownerId,
        status: 'PENDING',
        notes: params.notes || '',
      },
      { onConflict: 'store_id' }
    )
    .select('*')
    .single();
  if (error || !data) {
    return { ok: false, error: error?.message || 'Failed to submit activation request.' };
  }
  return {
    ok: true,
    request: {
      id: String(data.id),
      storeId: String(data.store_id),
      ownerId: String(data.owner_id),
      status: (data.status as ActivationRequestRecord['status']) || 'PENDING',
      submittedAt: String(data.created_at || new Date().toISOString()),
    },
  };
}

export async function loadProductsFromSupabase(storeId: string): Promise<Product[]> {
  const client = getSupabase();
  if (!client) return [];
  const { data, error } = await client
    .from('products')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false });
  if (error || !data) return [];
  return data.map((row) => {
    const primaryUrl = row.image_url ? String(row.image_url) : undefined;
    const rawImgs = Array.isArray(row.images)
      ? (row.images as string[]).filter((u) => typeof u === 'string' && u.length > 0).slice(0, 4)
      : primaryUrl
      ? [primaryUrl]
      : [];
    return {
      id: String(row.id),
      businessId: String(row.store_id || storeId),
      name: String(row.name || ''),
      description: String(row.description || ''),
      sku: String(row.sku || ''),
      category: String(row.category || ''),
      price: Number(row.price || 0),
      salePrice: typeof row.sale_price === 'number' ? row.sale_price : undefined,
      stockQuantity: Number(row.stock_quantity || 0),
      available: row.available !== false,
      sizes: Array.isArray(row.sizes) ? (row.sizes as string[]) : [],
      colors: Array.isArray(row.colors) ? (row.colors as string[]) : [],
      imageUrl: primaryUrl || rawImgs[0],
      images: rawImgs,
      ...(typeof row.length === 'number' ? { length: row.length } : {}),
      ...(typeof row.width === 'number' ? { width: row.width } : {}),
      ...(typeof row.height === 'number' ? { height: row.height } : {}),
      ...(typeof row.depth === 'number' ? { depth: row.depth } : {}),
      ...(typeof row.weight === 'number' ? { weight: row.weight } : {}),
      ...(typeof row.dimension_unit === 'string'
        ? { dimensionUnit: row.dimension_unit as Product['dimensionUnit'] }
        : {}),
      ...(typeof row.weight_unit === 'string'
        ? { weightUnit: row.weight_unit as Product['weightUnit'] }
        : {}),
      createdAt: String(row.created_at || new Date().toISOString()),
      updatedAt: String(row.updated_at || new Date().toISOString()),
    };
  });
}

export async function upsertProductInSupabase(
  storeId: string,
  product: Product
): Promise<{ ok: boolean; product?: Product; error?: string }> {
  const client = getSupabase();
  if (!client) {
    return { ok: false, error: 'Supabase is not configured.' };
  }
  const primaryImage = product.imageUrl || product.images?.[0] || null;
  const basePayload = {
    id: product.id,
    store_id: storeId,
    name: product.name,
    description: product.description,
    sku: product.sku,
    category: product.category,
    price: product.price,
    sale_price: product.salePrice ?? null,
    stock_quantity: product.stockQuantity,
    available: product.available,
    sizes: product.sizes,
    colors: product.colors,
    image_url: primaryImage,
    updated_at: new Date().toISOString(),
  };
  const hasMeasurements =
    typeof product.length === 'number' ||
    typeof product.width === 'number' ||
    typeof product.height === 'number' ||
    typeof product.depth === 'number' ||
    typeof product.weight === 'number';
  const fullPayload = hasMeasurements
    ? {
        ...basePayload,
        length: product.length ?? null,
        width: product.width ?? null,
        height: product.height ?? null,
        depth: product.depth ?? null,
        weight: product.weight ?? null,
        dimension_unit: product.dimensionUnit ?? null,
        weight_unit: product.weightUnit ?? null,
      }
    : basePayload;
  let { data, error } = await client
    .from('products')
    .upsert(fullPayload)
    .select('*')
    .single();
  // Graceful fallback when the optional measurement migration was not applied yet:
  // the product still saves, and measurement fields remain in the local workspace/Firestore.
  if (
    error &&
    hasMeasurements &&
    /(column|schema cache).*(length|width|height|depth|weight|dimension_unit|weight_unit)/i.test(
      error.message || ''
    )
  ) {
    ({ data, error } = await client.from('products').upsert(basePayload).select('*').single());
  }
  if (error || !data) {
    return { ok: false, error: error?.message || 'Failed to save product.' };
  }
  return {
    ok: true,
    product: {
      ...product,
      id: String(data.id),
      updatedAt: String(data.updated_at || product.updatedAt),
    },
  };
}

export async function deleteProductFromSupabase(
  storeId: string,
  productId: string
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase is not configured.' };
  const { error } = await client
    .from('products')
    .delete()
    .eq('store_id', storeId)
    .eq('id', productId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function loadOrdersFromSupabase(storeId: string): Promise<Order[]> {
  const client = getSupabase();
  if (!client) return [];
  const { data, error } = await client
    .from('orders')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    businessId: String(row.store_id || storeId),
    orderCode: String(row.order_code || ''),
    customerId: row.customer_id ? String(row.customer_id) : undefined,
    customerName: String(row.customer_name || ''),
    phone: String(row.phone ?? row.customer_phone ?? ''),
    address: String(row.customer_address || ''),
    wilaya: String(row.delivery_area || ''),
    channel: (row.channel as Order['channel']) || 'manual',
    items: Array.isArray(row.items) ? (row.items as Order['items']) : [],
    subtotal: Number(row.subtotal || 0),
    deliveryFee: Number(row.delivery_fee || 0),
    total: Number(row.total || 0),
    status: (row.status as Order['status']) || 'new',
    conversationId: row.conversation_id ? String(row.conversation_id) : undefined,
    aiExtracted: Boolean(row.ai_extracted),
    deliveryTrackingRef: row.delivery_tracking_ref ? String(row.delivery_tracking_ref) : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  }));
}

export async function upsertOrderInSupabase(
  storeId: string,
  order: Partial<Order>
): Promise<{ ok: boolean; order?: Order; error?: string }> {
  const client = getSupabase();
  if (!client) {
    return { ok: false, error: 'Supabase is not configured.' };
  }
  const nowIso = new Date().toISOString();
  const core: Record<string, unknown> = {
    id: order.id,
    store_id: storeId,
    order_code: order.orderCode,
    customer_name: order.customerName,
    customer_address: order.address || '',
    delivery_area: order.wilaya || '',
    channel: order.channel || 'manual',
    items: order.items || [],
    subtotal: order.subtotal ?? 0,
    delivery_fee: order.deliveryFee ?? 0,
    total: order.total ?? 0,
    status: order.status || 'ready_for_approval',
    created_at: order.createdAt || nowIso,
    updated_at: nowIso,
  };
  // Deployed order tables have different column sets: try the richest row first,
  // then the common columns, then the base schema.sql columns (customer_phone).
  const rows: Record<string, unknown>[] = [
    {
      ...core,
      phone: order.phone || '',
      ai_extracted: Boolean(order.aiExtracted),
      ...(order.conversationId ? { conversation_id: order.conversationId } : {}),
      notes: order.aiConfidenceNote || '',
      ...(order.deliveryTrackingRef ? { delivery_tracking_ref: order.deliveryTrackingRef } : {}),
    },
    { ...core, phone: order.phone || '', ai_extracted: Boolean(order.aiExtracted) },
    { ...core, customer_phone: order.phone || '' },
  ];
  let lastError = 'Failed to sync order.';
  for (const row of rows) {
    const { data, error } = await client.from('orders').upsert(row).select('*').single();
    if (!error && data) {
      return { ok: true, order: { ...(order as Order), id: String(data.id) } };
    }
    if (error?.message) lastError = error.message;
  }
  return { ok: false, error: lastError };
}

export async function loadConversationsFromSupabase(storeId: string): Promise<Conversation[]> {
  const client = getSupabase();
  if (!client) return [];
  const { data, error } = await client
    .from('conversations')
    .select('*')
    .eq('store_id', storeId)
    .order('updated_at', { ascending: false });
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    businessId: String(row.store_id || storeId),
    customerId: String(row.customer_id || ''),
    customerName: String(row.customer_name || 'Customer'),
    customerPhone: row.customer_phone ? String(row.customer_phone) : undefined,
    externalParticipantId: row.external_participant_id ? String(row.external_participant_id) : undefined,
    channel: (row.channel as Conversation['channel']) || 'messenger',
    status: (row.status as Conversation['status']) || 'open',
    priority: (row.priority as Conversation['priority']) || 'normal',
    aiPaused: Boolean(row.ai_paused),
    unreadCount: Number(row.unread_count || 0),
    lastMessage: String(row.last_message || ''),
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    messages: [],
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  }));
}
