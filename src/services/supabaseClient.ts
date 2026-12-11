import { createClient, type SupabaseClient, type User, type Session } from '@supabase/supabase-js';
import type { Conversation, Currency, Order, Product } from '../shared/types';

// Read config safely across Vite client and Node server
const envUrl =
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_URL) ||
  (typeof process !== 'undefined' && process.env && process.env.SUPABASE_URL) ||
  '';

const envAnonKey =
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_SUPABASE_ANON_KEY) ||
  (typeof process !== 'undefined' && process.env && process.env.SUPABASE_ANON_KEY) ||
  '';

export const SUPABASE_URL = (envUrl || '').trim();
export const SUPABASE_ANON_KEY = (envAnonKey || '').trim();

let clientInstance: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return (
    Boolean(SUPABASE_URL) &&
    Boolean(SUPABASE_ANON_KEY) &&
    SUPABASE_URL.startsWith('https://') &&
    !SUPABASE_URL.includes('your-project') &&
    SUPABASE_ANON_KEY.length > 20
  );
}

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (!clientInstance) {
    clientInstance = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return clientInstance;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string | null;
  role: 'SUPER_ADMIN' | 'STORE_OWNER' | 'STAFF';
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  avatarUrl?: string | null;
  phone?: string | null;
  preferredLanguage?: 'ar' | 'fr' | 'en';
}

export interface StoreRecord {
  id: string;
  ownerId: string;
  name: string;
  category: string;
  description: string;
  language: 'ar' | 'fr' | 'en';
  currency: Currency;
  offersDelivery: boolean;
  workingHours: unknown;
  deliveryAreas: unknown;
  uiMode: string;
  onboardingCompleted: boolean;
  onboardingStep: number;
}

export interface ActivationRequestRecord {
  id: string;
  storeId: string;
  ownerId: string;
  status: 'PENDING' | 'UNDER_REVIEW' | 'CONFIGURATION_REQUIRED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  contactPhone?: string;
  commercialRegisterNumber?: string;
  taxNumber?: string;
  storeUrl?: string;
  merchantNotes?: string;
  adminNotes?: string;
  submittedAt: string;
  reviewedAt?: string;
}

/**
 * Register a new user with Supabase Auth
 */
export async function registerWithEmail(params: {
  email: string;
  password: string;
  fullName: string;
  preferredLanguage?: 'ar' | 'fr' | 'en';
}): Promise<{ user: User | null; session: Session | null; error: string | null; requiresEmailConfirmation: boolean }> {
  const supabase = getSupabase();
  if (!supabase) {
    return {
      user: null,
      session: null,
      error: 'Supabase credentials are not configured yet. Please configure SUPABASE_URL and SUPABASE_ANON_KEY.',
      requiresEmailConfirmation: false,
    };
  }

  const { data, error } = await supabase.auth.signUp({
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
    return {
      user: null,
      session: null,
      error: error.message,
      requiresEmailConfirmation: false,
    };
  }

  const requiresEmailConfirmation = Boolean(data.user && !data.session);
  return {
    user: data.user,
    session: data.session,
    error: null,
    requiresEmailConfirmation,
  };
}

/**
 * Sign in existing user with email and password
 */
export async function loginWithEmail(params: {
  email: string;
  password: string;
}): Promise<{ user: User | null; session: Session | null; error: string | null }> {
  const supabase = getSupabase();
  if (!supabase) {
    return {
      user: null,
      session: null,
      error: 'Supabase credentials are not configured yet. Please configure SUPABASE_URL and SUPABASE_ANON_KEY.',
    };
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: params.email.trim(),
    password: params.password,
  });

  if (error) {
    return {
      user: null,
      session: null,
      error: error.message,
    };
  }

  return {
    user: data.user,
    session: data.session,
    error: null,
  };
}

/**
 * Sign out current user and clear local session
 */
export async function logoutUser(): Promise<{ error: string | null }> {
  const supabase = getSupabase();
  if (!supabase) return { error: null };
  const { error } = await supabase.auth.signOut();
  return { error: error ? error.message : null };
}

/**
 * Google Sign-In via Supabase OAuth.
 * NOTE FOR AI / DEVELOPERS:
 * When VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY are configured, App.tsx automatically
 * routes Google login here instead of Firebase Auth to avoid Firebase's `auth/unauthorized-domain`
 * error across dynamic Cloud Run preview URLs.
 * In Supabase Dashboard -> Authentication -> URL Configuration, add `https://*.run.app/**`
 * (or your production domain) to Redirect URLs and enable the Google provider.
 */
export async function signInWithGoogleViaSupabase(): Promise<{ error: string | null }> {
  const supabase = getSupabase();
  if (!supabase) {
    return {
      error: 'Supabase credentials are not configured yet. Please configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
    };
  }
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: { prompt: 'select_account' },
    },
  });
  return { error: error ? error.message : null };
}

/**
 * Trigger password reset email via Supabase
 */
export async function requestPasswordReset(email: string): Promise<{ error: string | null }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { error: 'Supabase credentials are not configured yet.' };
  }
  const redirectUrl = typeof window !== 'undefined' ? `${window.location.origin}/reset-password` : '';
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: redirectUrl,
  });
  return { error: error ? error.message : null };
}

/**
 * Update authenticated user's password
 */
export async function updateAccountPassword(newPassword: string): Promise<{ error: string | null }> {
  const supabase = getSupabase();
  if (!supabase) return { error: 'Supabase credentials are not configured.' };
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  return { error: error ? error.message : null };
}

/**
 * Resend email confirmation
 */
export async function resendEmailConfirmation(email: string): Promise<{ error: string | null }> {
  const supabase = getSupabase();
  if (!supabase) return { error: 'Supabase credentials are not configured.' };
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: email.trim(),
  });
  return { error: error ? error.message : null };
}

/**
 * Fetch public profile for current user
 */
export async function fetchProfile(userId: string): Promise<UserProfile | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();

  if (error || !data) return null;
  return {
    id: data.id,
    email: data.email,
    fullName: data.full_name,
    role: data.role,
    status: data.status,
    avatarUrl: data.avatar_url,
    phone: data.phone,
    preferredLanguage: data.preferred_language,
  };
}

/**
 * Fetch or initialize primary store for store owner
 */
export async function fetchOrCreateUserStore(params: {
  userId: string;
  userEmail: string;
  userName?: string;
  language?: 'ar' | 'fr' | 'en';
}): Promise<StoreRecord | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  // Check existing owned store
  const { data: existing, error: selectErr } = await supabase
    .from('stores')
    .select('*')
    .eq('owner_id', params.userId)
    .order('created_at', { ascending: true })
    .limit(1);

  if (!selectErr && existing && existing.length > 0) {
    const s = existing[0];
    return {
      id: s.id,
      ownerId: s.owner_id,
      name: s.name,
      category: s.category,
      description: s.description || '',
      language: s.language || 'ar',
      currency: s.currency || 'DZD',
      offersDelivery: s.offers_delivery ?? true,
      workingHours: s.working_hours,
      deliveryAreas: s.delivery_areas,
      uiMode: s.ui_mode || 'simple',
      onboardingCompleted: Boolean(s.onboarding_completed),
      onboardingStep: s.onboarding_step || 1,
    };
  }

  // Create new store for new user
  const storeName = `${params.userName || params.userEmail.split('@')[0]}'s Store`;
  const { data: created, error: insertErr } = await supabase
    .from('stores')
    .insert({
      owner_id: params.userId,
      name: storeName,
      category: 'Clothing & Accessories',
      description: '',
      language: params.language || 'ar',
      currency: 'DZD',
      offers_delivery: true,
      onboarding_completed: false,
      onboarding_step: 1,
    })
    .select()
    .single();

  if (insertErr || !created) return null;

  // Auto-create initial trial subscription
  try {
    await supabase
      .from('subscriptions')
      .insert({
        store_id: created.id,
        plan_id: 'free',
        status: 'trialing',
        billing_cycle: 'monthly',
        notes: 'Initial Free Trial activation',
      });
  } catch {
    // Non-fatal if trial record already exists or triggers handle it
  }

  return {
    id: created.id,
    ownerId: created.owner_id,
    name: created.name,
    category: created.category,
    description: created.description || '',
    language: created.language,
    currency: created.currency,
    offersDelivery: created.offers_delivery,
    workingHours: created.working_hours,
    deliveryAreas: created.delivery_areas,
    uiMode: created.ui_mode,
    onboardingCompleted: created.onboarding_completed,
    onboardingStep: created.onboarding_step,
  };
}

/**
 * Fetch activation request for a store
 */
export async function fetchStoreActivationStatus(
  storeId: string
): Promise<ActivationRequestRecord | null> {
  const supabase = getSupabase();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('activation_requests')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
    .limit(1);

  if (error || !data || data.length === 0) return null;
  const r = data[0];
  return {
    id: r.id,
    storeId: r.store_id,
    ownerId: r.owner_id,
    status: r.status,
    contactPhone: r.contact_phone,
    commercialRegisterNumber: r.commercial_register_number,
    taxNumber: r.tax_number,
    storeUrl: r.store_url,
    merchantNotes: r.merchant_notes,
    adminNotes: r.admin_notes,
    submittedAt: r.submitted_at || r.created_at,
    reviewedAt: r.reviewed_at,
  };
}

/**
 * Submit manual activation request for store approval
 */
export async function submitStoreActivation(params: {
  storeId: string;
  ownerId: string;
  contactPhone?: string;
  commercialRegisterNumber?: string;
  taxNumber?: string;
  storeUrl?: string;
  merchantNotes?: string;
}): Promise<{ ok: boolean; request?: ActivationRequestRecord; error?: string }> {
  const supabase = getSupabase();
  if (!supabase) {
    return { ok: false, error: 'Supabase credentials not configured.' };
  }

  const { data, error } = await supabase
    .from('activation_requests')
    .insert({
      store_id: params.storeId,
      owner_id: params.ownerId,
      status: 'PENDING',
      contact_phone: params.contactPhone,
      commercial_register_number: params.commercialRegisterNumber,
      tax_number: params.taxNumber,
      store_url: params.storeUrl,
      merchant_notes: params.merchantNotes,
    })
    .select()
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message || 'Failed to submit activation request.' };
  }

  return {
    ok: true,
    request: {
      id: data.id,
      storeId: data.store_id,
      ownerId: data.owner_id,
      status: data.status,
      contactPhone: data.contact_phone,
      commercialRegisterNumber: data.commercial_register_number,
      taxNumber: data.tax_number,
      storeUrl: data.store_url,
      merchantNotes: data.merchant_notes,
      adminNotes: data.admin_notes,
      submittedAt: data.submitted_at,
    },
  };
}

/**
 * Load catalog products from Supabase
 */
export async function loadProductsFromSupabase(storeId: string): Promise<Product[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return data.map((p) => ({
    id: p.id,
    businessId: p.store_id,
    name: p.name,
    description: p.description || '',
    sku: p.sku,
    category: p.category || 'General',
    price: Number(p.price || 0),
    salePrice: p.sale_price !== null && p.sale_price !== undefined ? Number(p.sale_price) : undefined,
    stockQuantity: Number(p.stock_quantity || 0),
    available: Boolean(p.available),
    imageUrl: Array.isArray(p.images) && p.images.length > 0 ? String(p.images[0]) : undefined,
    sizes: Array.isArray(p.sizes) ? p.sizes : [],
    colors: Array.isArray(p.colors) ? p.colors : [],
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  }));
}

/**
 * Save product to Supabase
 */
export async function upsertProductInSupabase(
  storeId: string,
  product: Product
): Promise<{ ok: boolean; product?: Product; error?: string }> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, error: 'Supabase credentials not configured.' };

  const isUuid = Boolean(
    product.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(product.id)
  );

  const payload: Record<string, unknown> = {
    store_id: storeId,
    name: product.name,
    description: product.description,
    sku: product.sku,
    category: product.category,
    price: product.price,
    sale_price: product.salePrice ?? null,
    stock_quantity: product.stockQuantity,
    available: product.available,
    images: product.imageUrl ? [product.imageUrl] : [],
    sizes: product.sizes || [],
    colors: product.colors || [],
    updated_at: new Date().toISOString(),
  };
  if (isUuid && product.id) {
    payload.id = product.id;
  }

  const { data, error } = await supabase
    .from('products')
    .upsert(payload)
    .select()
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message || 'Failed to save product.' };
  }

  return {
    ok: true,
    product: {
      id: data.id,
      businessId: data.store_id,
      name: data.name,
      description: data.description || '',
      sku: data.sku,
      category: data.category || 'General',
      price: Number(data.price),
      salePrice: data.sale_price !== null && data.sale_price !== undefined ? Number(data.sale_price) : undefined,
      stockQuantity: Number(data.stock_quantity),
      available: Boolean(data.available),
      imageUrl: Array.isArray(data.images) && data.images.length > 0 ? String(data.images[0]) : undefined,
      sizes: data.sizes || [],
      colors: data.colors || [],
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    },
  };
}

/**
 * Load orders from Supabase
 */
export async function loadOrdersFromSupabase(storeId: string): Promise<Order[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return data.map((o) => ({
    id: o.id,
    businessId: o.store_id,
    orderCode: o.order_code || `ORD-${String(o.id).slice(0, 6).toUpperCase()}`,
    customerId: o.customer_id || undefined,
    customerName: o.customer_name,
    phone: o.customer_phone,
    address: o.customer_address || '',
    wilaya: o.delivery_area || '',
    channel: (o.channel || 'manual') as Order['channel'],
    items: Array.isArray(o.items) ? o.items : [],
    subtotal: Number(o.subtotal || 0),
    deliveryFee: Number(o.delivery_fee || 0),
    total: Number(o.total || 0),
    status: o.status as Order['status'],
    conversationId: o.conversation_id || undefined,
    aiExtracted: Boolean(o.ai_extracted),
    aiConfidenceNote: o.ai_confidence_note || undefined,
    deliveryTrackingRef: o.delivery_tracking_ref || undefined,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
  }));
}

/**
 * Upsert an order into Supabase (conflict-safe by id / idempotency)
 */
export async function upsertOrderInSupabase(
  storeId: string,
  order: Partial<Order>
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, error: 'Supabase credentials not configured.' };

  const isUuid = Boolean(
    order.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(order.id)
  );

  const payload: Record<string, unknown> = {
    store_id: storeId,
    order_code: order.orderCode || `ORD-${Date.now().toString().slice(-6)}`,
    customer_name: order.customerName || 'Customer',
    customer_phone: order.phone || '',
    customer_address: order.address || '',
    delivery_area: order.wilaya || '',
    channel: order.channel || 'manual',
    items: order.items || [],
    subtotal: Number(order.subtotal || 0),
    delivery_fee: Number(order.deliveryFee || 0),
    total: Number(order.total || 0),
    status: order.status || 'new',
    ai_extracted: Boolean(order.aiExtracted),
    delivery_tracking_ref: order.deliveryTrackingRef || null,
    updated_at: new Date().toISOString(),
  };
  if (isUuid && order.id) {
    payload.id = order.id;
  }

  try {
    const { error } = await supabase.from('orders').upsert(payload);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Load conversations and messages from Supabase
 */
export async function loadConversationsFromSupabase(storeId: string): Promise<Conversation[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('conversations')
    .select('*, messages (*)')
    .eq('store_id', storeId)
    .order('updated_at', { ascending: false });

  if (error || !data) return [];
  return data.map((c: Record<string, unknown>) => {
    const rawMessages = Array.isArray(c.messages) ? (c.messages as Array<Record<string, unknown>>) : [];
    return {
      id: String(c.id),
      businessId: String(c.store_id),
      customerId: String(c.customer_id || ''),
      customerName: String(c.customer_name || 'Customer'),
      customerPhone: c.customer_phone ? String(c.customer_phone) : undefined,
      externalParticipantId: c.external_participant_id ? String(c.external_participant_id) : undefined,
      channel: (String(c.channel || 'messenger') as Conversation['channel']),
      status: (String(c.status || 'open') as Conversation['status']),
      priority: (String(c.priority || 'normal') as Conversation['priority']),
      aiPaused: Boolean(c.is_ai_paused),
      unreadCount: c.unread ? 1 : 0,
      lastMessage: String(c.last_message_preview || ''),
      tags: Array.isArray(c.tags) ? (c.tags as string[]) : [],
      messages: rawMessages
        .map((m) => ({
          id: String(m.id),
          businessId: String(m.store_id || storeId),
          conversationId: String(m.conversation_id || c.id),
          senderType: String(m.sender_type || 'customer') as Conversation['messages'][0]['senderType'],
          text: String(m.text || ''),
          deliveryStatus: String(m.delivery_status || 'sent') as Conversation['messages'][0]['deliveryStatus'],
          providerUsed: m.provider_used ? String(m.provider_used) : undefined,
          modelUsed: m.model_used ? String(m.model_used) : undefined,
          explanation: m.explanation ? String(m.explanation) : undefined,
          createdAt: String(m.timestamp || m.created_at || new Date().toISOString()),
        }))
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
      createdAt: String(c.created_at || new Date().toISOString()),
      updatedAt: String(c.updated_at || new Date().toISOString()),
    };
  });
}

/**
 * Upload file to Supabase Storage (e.g., product images or payment receipts)
 */
export async function uploadFileToSupabaseStorage(params: {
  bucket: 'store-assets' | 'payment-proofs';
  storeId: string;
  file: File;
}): Promise<{ ok: boolean; publicUrl?: string; path?: string; error?: string }> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, error: 'Supabase credentials not configured.' };

  const safeName = params.file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filePath = `${params.storeId}/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from(params.bucket).upload(filePath, params.file, {
    cacheControl: '3600',
    upsert: false,
  });

  if (error) {
    return { ok: false, error: error.message };
  }

  const { data: pub } = supabase.storage.from(params.bucket).getPublicUrl(filePath);
  return { ok: true, path: filePath, publicUrl: pub?.publicUrl };
}

/**
 * Update store profile details in Supabase
 */
export async function updateStoreInSupabase(
  storeId: string,
  patch: Partial<{
    name: string;
    category: string;
    description: string;
    language: 'ar' | 'fr' | 'en';
    currency: string;
    offersDelivery: boolean;
    onboardingCompleted: boolean;
    onboardingStep: number;
  }>
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, error: 'Supabase not configured.' };

  const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) dbPatch.name = patch.name;
  if (patch.category !== undefined) dbPatch.category = patch.category;
  if (patch.description !== undefined) dbPatch.description = patch.description;
  if (patch.language !== undefined) dbPatch.language = patch.language;
  if (patch.currency !== undefined) dbPatch.currency = patch.currency;
  if (patch.offersDelivery !== undefined) dbPatch.offers_delivery = patch.offersDelivery;
  if (patch.onboardingCompleted !== undefined) dbPatch.onboarding_completed = patch.onboardingCompleted;
  if (patch.onboardingStep !== undefined) dbPatch.onboarding_step = patch.onboardingStep;

  const { error } = await supabase.from('stores').update(dbPatch).eq('id', storeId);
  return { ok: !error, error: error?.message };
}

/**
 * Delete product from Supabase
 */
export async function deleteProductFromSupabase(
  storeId: string,
  productId: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, error: 'Supabase not configured.' };
  const { error } = await supabase
    .from('products')
    .delete()
    .eq('id', productId)
    .eq('store_id', storeId);
  return { ok: !error, error: error?.message };
}
