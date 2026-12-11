-- ==============================================================================
-- ORDERPILOT AI — COMPLETE SUPABASE DATABASE SCHEMA & ROW LEVEL SECURITY (RLS)
-- Multi-Tenant Architecture with Store Isolation, Roles, and Manual Approval
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. PROFILES (Extends Supabase auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT,
  role TEXT NOT NULL DEFAULT 'STORE_OWNER' CHECK (role IN ('SUPER_ADMIN', 'STORE_OWNER', 'STAFF')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'DEACTIVATED')),
  avatar_url TEXT,
  phone TEXT,
  preferred_language TEXT DEFAULT 'ar' CHECK (preferred_language IN ('ar', 'fr', 'en')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. STORES (Tenants)
CREATE TABLE IF NOT EXISTS public.stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT DEFAULT 'Clothing & Accessories',
  description TEXT,
  language TEXT DEFAULT 'ar' CHECK (language IN ('ar', 'fr', 'en')),
  currency TEXT DEFAULT 'DZD' CHECK (currency IN ('DZD', 'EUR', 'USD', 'MAD', 'TND', 'SAR', 'AED')),
  offers_delivery BOOLEAN DEFAULT true,
  working_hours JSONB DEFAULT '{"enabled":true,"days":["sunday","monday","tuesday","wednesday","thursday"],"from":"09:00","to":"18:00"}'::jsonb,
  delivery_areas JSONB DEFAULT '[]'::jsonb,
  ui_mode TEXT DEFAULT 'simple',
  onboarding_completed BOOLEAN DEFAULT false,
  onboarding_step INT DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. STORE MEMBERS (Team / Staff RBAC)
CREATE TABLE IF NOT EXISTS public.store_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'STAFF' CHECK (role IN ('OWNER', 'MANAGER', 'STAFF', 'SUPPORT')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'invited')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, user_id)
);

-- 4. ACTIVATION REQUESTS (Manual Store Approval by Super Admin)
CREATE TABLE IF NOT EXISTS public.activation_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'UNDER_REVIEW', 'CONFIGURATION_REQUIRED', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  contact_phone TEXT,
  commercial_register_number TEXT,
  tax_number TEXT,
  store_url TEXT,
  social_links JSONB DEFAULT '{}'::jsonb,
  merchant_notes TEXT,
  admin_notes TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. SUBSCRIPTION PLANS
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  name_fr TEXT NOT NULL,
  price_monthly NUMERIC NOT NULL DEFAULT 0,
  price_yearly NUMERIC NOT NULL DEFAULT 0,
  max_products INT NOT NULL DEFAULT 20,
  max_staff INT NOT NULL DEFAULT 2,
  max_ai_replies_monthly INT NOT NULL DEFAULT 200,
  max_storage_mb INT NOT NULL DEFAULT 250,
  supported_channels TEXT[] DEFAULT ARRAY['messenger', 'instagram', 'whatsapp']::TEXT[],
  features JSONB DEFAULT '[]'::jsonb,
  enabled BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. SUBSCRIPTIONS
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE UNIQUE,
  plan_id TEXT NOT NULL REFERENCES public.subscription_plans(id),
  status TEXT NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing', 'active', 'past_due', 'canceled', 'expired', 'suspended')),
  billing_cycle TEXT DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
  trial_ends_at TIMESTAMPTZ DEFAULT (now() + interval '14 days'),
  manual_assigned BOOLEAN DEFAULT false,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. PRODUCTS (Store Catalog)
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  sku TEXT NOT NULL,
  price NUMERIC NOT NULL CHECK (price >= 0),
  sale_price NUMERIC CHECK (sale_price IS NULL OR sale_price >= 0),
  stock_quantity INT NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  available BOOLEAN DEFAULT true,
  category TEXT DEFAULT 'General',
  tags TEXT[] DEFAULT '{}'::TEXT[],
  images TEXT[] DEFAULT '{}'::TEXT[],
  sizes TEXT[] DEFAULT '{}'::TEXT[],
  colors TEXT[] DEFAULT '{}'::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. ORDERS
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  order_code TEXT,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_address TEXT NOT NULL,
  delivery_area TEXT,
  delivery_fee NUMERIC DEFAULT 0 CHECK (delivery_fee >= 0),
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal NUMERIC NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  total NUMERIC NOT NULL DEFAULT 0 CHECK (total >= 0),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'collecting_info', 'ready_for_approval', 'draft', 'pending_approval', 'approved', 'rejected', 'preparing', 'submitted_to_delivery', 'submitted_delivery', 'shipped', 'delivered', 'cancelled', 'returned')),
  payment_status TEXT DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'cod', 'refunded', 'failed')),
  channel TEXT DEFAULT 'messenger' CHECK (channel IN ('instagram', 'whatsapp', 'messenger', 'manual')),
  conversation_id UUID,
  ai_extracted BOOLEAN DEFAULT false,
  ai_confidence_note TEXT,
  delivery_tracking_ref TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9. CONVERSATIONS
CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'messenger' CHECK (channel IN ('instagram', 'whatsapp', 'messenger')),
  unread BOOLEAN DEFAULT false,
  last_message_preview TEXT,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  auto_reply_enabled BOOLEAN DEFAULT true,
  is_ai_paused BOOLEAN DEFAULT false,
  sentiment TEXT DEFAULT 'neutral',
  intent TEXT DEFAULT 'inquiry',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, channel, customer_id)
);

-- 10. MESSAGES
CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'ai', 'human')),
  text TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  explanation TEXT,
  provider_used TEXT,
  raw_payload JSONB
);

-- 11. INTEGRATIONS (Public Status per Channel)
CREATE TABLE IF NOT EXISTS public.integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('instagram', 'whatsapp', 'messenger')),
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected', 'error')),
  page_or_phone_id TEXT,
  page_name TEXT,
  webhook_verified BOOLEAN DEFAULT false,
  token_status TEXT DEFAULT 'valid' CHECK (token_status IN ('valid', 'expired', 'permission_error', 'error')),
  ai_auto_reply_enabled BOOLEAN DEFAULT false,
  last_checked_at TIMESTAMPTZ,
  last_error TEXT,
  connected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, channel)
);

-- 12. INTEGRATION TOKENS (Encrypted Secrets, Server Only)
CREATE TABLE IF NOT EXISTS public.integration_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('instagram', 'whatsapp', 'messenger')),
  encrypted_access_token TEXT NOT NULL,
  encrypted_page_token TEXT,
  page_id TEXT,
  token_type TEXT DEFAULT 'PAGE',
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, channel)
);

-- 13. AI USAGE (Per-store rate limiting & resource tracking)
CREATE TABLE IF NOT EXISTS public.ai_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  replies_count INT NOT NULL DEFAULT 0,
  tokens_used INT NOT NULL DEFAULT 0,
  cost_estimate NUMERIC DEFAULT 0,
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, date)
);

-- 14. PLATFORM SETTINGS (Central Super Admin Config)
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key TEXT PRIMARY KEY,
  value_encrypted TEXT,
  value_public JSONB DEFAULT '{}'::jsonb,
  description TEXT,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 15. AUDIT LOGS
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_name TEXT,
  details TEXT,
  metadata JSONB DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- INDEXES FOR HIGH-PERFORMANCE MULTI-TENANCY
-- ==============================================================================
CREATE INDEX IF NOT EXISTS idx_stores_owner_id ON public.stores(owner_id);
CREATE INDEX IF NOT EXISTS idx_store_members_lookup ON public.store_members(store_id, user_id);
CREATE INDEX IF NOT EXISTS idx_activation_requests_status ON public.activation_requests(status);
CREATE INDEX IF NOT EXISTS idx_activation_requests_store ON public.activation_requests(store_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_store ON public.subscriptions(store_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON public.subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_products_store ON public.products(store_id);
CREATE INDEX IF NOT EXISTS idx_products_sku ON public.products(store_id, sku);
CREATE INDEX IF NOT EXISTS idx_orders_store ON public.orders(store_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON public.orders(store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_store ON public.conversations(store_id);
CREATE INDEX IF NOT EXISTS idx_conversations_updated ON public.conversations(store_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON public.messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_store ON public.messages(store_id);
CREATE INDEX IF NOT EXISTS idx_integrations_store ON public.integrations(store_id);
CREATE INDEX IF NOT EXISTS idx_ai_usage_store_date ON public.ai_usage(store_id, date);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);

-- ==============================================================================
-- SECURITY HELPER FUNCTIONS
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.is_super_admin(check_uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = check_uid AND role = 'SUPER_ADMIN' AND status = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_store_member(check_store_id UUID, check_uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.stores s
    WHERE s.id = check_store_id AND s.owner_id = check_uid
    UNION
    SELECT 1 FROM public.store_members sm
    WHERE sm.store_id = check_store_id AND sm.user_id = check_uid AND sm.status = 'active'
    UNION
    SELECT 1 FROM public.profiles p
    WHERE p.id = check_uid AND p.role = 'SUPER_ADMIN' AND p.status = 'ACTIVE'
  );
$$;

-- ==============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ==============================================================================

-- Enable RLS on all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 1. PROFILES POLICIES
DROP POLICY IF EXISTS "profiles_select_policy" ON public.profiles;
CREATE POLICY "profiles_select_policy" ON public.profiles
  FOR SELECT USING (auth.uid() = id OR public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "profiles_update_policy" ON public.profiles;
CREATE POLICY "profiles_update_policy" ON public.profiles
  FOR UPDATE USING (auth.uid() = id OR public.is_super_admin(auth.uid()))
  WITH CHECK (
    -- Normal users cannot elevate their own role
    (auth.uid() = id AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()))
    OR public.is_super_admin(auth.uid())
  );

-- 2. STORES POLICIES
DROP POLICY IF EXISTS "stores_select_policy" ON public.stores;
CREATE POLICY "stores_select_policy" ON public.stores
  FOR SELECT USING (public.is_store_member(id, auth.uid()));

DROP POLICY IF EXISTS "stores_insert_policy" ON public.stores;
CREATE POLICY "stores_insert_policy" ON public.stores
  FOR INSERT WITH CHECK (auth.uid() = owner_id OR public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "stores_update_policy" ON public.stores;
CREATE POLICY "stores_update_policy" ON public.stores
  FOR UPDATE USING (auth.uid() = owner_id OR public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "stores_delete_policy" ON public.stores;
CREATE POLICY "stores_delete_policy" ON public.stores
  FOR DELETE USING (auth.uid() = owner_id OR public.is_super_admin(auth.uid()));

-- 3. STORE MEMBERS POLICIES
DROP POLICY IF EXISTS "store_members_select" ON public.store_members;
CREATE POLICY "store_members_select" ON public.store_members
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()));

DROP POLICY IF EXISTS "store_members_modify" ON public.store_members;
CREATE POLICY "store_members_modify" ON public.store_members
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.stores s WHERE s.id = store_id AND s.owner_id = auth.uid())
    OR public.is_super_admin(auth.uid())
  );

-- 4. ACTIVATION REQUESTS POLICIES
DROP POLICY IF EXISTS "activation_requests_select" ON public.activation_requests;
CREATE POLICY "activation_requests_select" ON public.activation_requests
  FOR SELECT USING (auth.uid() = owner_id OR public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "activation_requests_insert" ON public.activation_requests;
CREATE POLICY "activation_requests_insert" ON public.activation_requests
  FOR INSERT WITH CHECK (auth.uid() = owner_id OR public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "activation_requests_update" ON public.activation_requests;
CREATE POLICY "activation_requests_update" ON public.activation_requests
  FOR UPDATE USING (public.is_super_admin(auth.uid()));

-- 5. SUBSCRIPTION PLANS POLICIES (Public read, Super Admin manage)
DROP POLICY IF EXISTS "subscription_plans_read" ON public.subscription_plans;
CREATE POLICY "subscription_plans_read" ON public.subscription_plans
  FOR SELECT USING (enabled = true OR public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "subscription_plans_admin_manage" ON public.subscription_plans;
CREATE POLICY "subscription_plans_admin_manage" ON public.subscription_plans
  FOR ALL USING (public.is_super_admin(auth.uid()));

-- 6. SUBSCRIPTIONS POLICIES
DROP POLICY IF EXISTS "subscriptions_select" ON public.subscriptions;
CREATE POLICY "subscriptions_select" ON public.subscriptions
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()));

DROP POLICY IF EXISTS "subscriptions_admin_manage" ON public.subscriptions;
CREATE POLICY "subscriptions_admin_manage" ON public.subscriptions
  FOR ALL USING (public.is_super_admin(auth.uid()));

-- 7. PRODUCTS POLICIES
DROP POLICY IF EXISTS "products_select" ON public.products;
CREATE POLICY "products_select" ON public.products
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()));

DROP POLICY IF EXISTS "products_all" ON public.products;
CREATE POLICY "products_all" ON public.products
  FOR ALL USING (public.is_store_member(store_id, auth.uid()));

-- 8. ORDERS POLICIES
DROP POLICY IF EXISTS "orders_select" ON public.orders;
CREATE POLICY "orders_select" ON public.orders
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()));

DROP POLICY IF EXISTS "orders_all" ON public.orders;
CREATE POLICY "orders_all" ON public.orders
  FOR ALL USING (public.is_store_member(store_id, auth.uid()));

-- 9. CONVERSATIONS POLICIES
DROP POLICY IF EXISTS "conversations_select" ON public.conversations;
CREATE POLICY "conversations_select" ON public.conversations
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()));

DROP POLICY IF EXISTS "conversations_all" ON public.conversations;
CREATE POLICY "conversations_all" ON public.conversations
  FOR ALL USING (public.is_store_member(store_id, auth.uid()));

-- 10. MESSAGES POLICIES
DROP POLICY IF EXISTS "messages_select" ON public.messages;
CREATE POLICY "messages_select" ON public.messages
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()));

DROP POLICY IF EXISTS "messages_all" ON public.messages;
CREATE POLICY "messages_all" ON public.messages
  FOR ALL USING (public.is_store_member(store_id, auth.uid()));

-- 11. INTEGRATIONS POLICIES
DROP POLICY IF EXISTS "integrations_select" ON public.integrations;
CREATE POLICY "integrations_select" ON public.integrations
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()));

DROP POLICY IF EXISTS "integrations_all" ON public.integrations;
CREATE POLICY "integrations_all" ON public.integrations
  FOR ALL USING (public.is_store_member(store_id, auth.uid()));

-- 12. INTEGRATION TOKENS POLICIES (Super Admin or Server Role only)
DROP POLICY IF EXISTS "integration_tokens_policy" ON public.integration_tokens;
CREATE POLICY "integration_tokens_policy" ON public.integration_tokens
  FOR ALL USING (public.is_super_admin(auth.uid()));

-- 13. AI USAGE POLICIES
DROP POLICY IF EXISTS "ai_usage_select" ON public.ai_usage;
CREATE POLICY "ai_usage_select" ON public.ai_usage
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()));

DROP POLICY IF EXISTS "ai_usage_all" ON public.ai_usage;
CREATE POLICY "ai_usage_all" ON public.ai_usage
  FOR ALL USING (public.is_store_member(store_id, auth.uid()));

-- 14. PLATFORM SETTINGS & AUDIT LOGS (Super Admin only)
DROP POLICY IF EXISTS "platform_settings_policy" ON public.platform_settings;
CREATE POLICY "platform_settings_policy" ON public.platform_settings
  FOR ALL USING (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "audit_logs_policy" ON public.audit_logs;
CREATE POLICY "audit_logs_policy" ON public.audit_logs
  FOR ALL USING (public.is_super_admin(auth.uid()));

-- ==============================================================================
-- AUTOMATIC PROFILE CREATION TRIGGER (auth.users -> public.profiles)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  assigned_role TEXT := 'STORE_OWNER';
  super_admin_env TEXT := '';
BEGIN
  -- Check if user is pre-designated super admin
  IF NEW.email IN ('ramimc679@gmail.com', 'ramibusnes@gmail.com', 'islambosnaa1@gmail.com') THEN
    assigned_role := 'SUPER_ADMIN';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, status)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
    assigned_role,
    'ACTIVE'
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      full_name = COALESCE(EXCLUDED.full_name, profiles.full_name),
      updated_at = now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ==============================================================================
-- SEED INITIAL SUBSCRIPTION PLANS
-- ==============================================================================
INSERT INTO public.subscription_plans (
  id, name, name_ar, name_fr, price_monthly, price_yearly,
  max_products, max_staff, max_ai_replies_monthly, max_storage_mb,
  supported_channels, features, enabled
) VALUES
(
  'free',
  'Free Trial',
  'الباقة التجريبية المجانية',
  'Essai Gratuit',
  0,
  0,
  15,
  1,
  100,
  100,
  ARRAY['messenger']::TEXT[],
  '[{"id":"f1","name":"AI Employee Drafts","enabled":true},{"id":"f2","name":"Messenger Live Chat","enabled":true}]'::jsonb,
  true
),
(
  'starter',
  'Starter Pilot',
  'باقة البداية الذكية',
  'Starter Pilot',
  2500,
  25000,
  50,
  3,
  1000,
  500,
  ARRAY['messenger', 'instagram']::TEXT[],
  '[{"id":"f1","name":"AI Employee Autonomous Reply","enabled":true},{"id":"f2","name":"Messenger & Instagram","enabled":true},{"id":"f3","name":"CSV Product Import","enabled":true}]'::jsonb,
  true
),
(
  'pro',
  'Professional Merchant',
  'باقة التاجر المحترف',
  'Professionnel',
  5000,
  50000,
  200,
  8,
  3500,
  1500,
  ARRAY['messenger', 'instagram', 'whatsapp']::TEXT[],
  '[{"id":"f1","name":"All Channels Integration","enabled":true},{"id":"f2","name":"High-Priority Platform AI","enabled":true},{"id":"f3","name":"Advanced Analytics & Export","enabled":true}]'::jsonb,
  true
),
(
  'business',
  'Enterprise Scale',
  'باقة المؤسسات والوكالات',
  'Entreprise',
  12000,
  120000,
  1000,
  25,
  12000,
  5000,
  ARRAY['messenger', 'instagram', 'whatsapp']::TEXT[],
  '[{"id":"f1","name":"Unlimited AI Capacity","enabled":true},{"id":"f2","name":"Multi-Branch & Staff Roles","enabled":true},{"id":"f3","name":"Dedicated Support & Custom Models","enabled":true}]'::jsonb,
  true
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    name_ar = EXCLUDED.name_ar,
    name_fr = EXCLUDED.name_fr,
    price_monthly = EXCLUDED.price_monthly,
    price_yearly = EXCLUDED.price_yearly,
    max_products = EXCLUDED.max_products,
    max_staff = EXCLUDED.max_staff,
    max_ai_replies_monthly = EXCLUDED.max_ai_replies_monthly,
    max_storage_mb = EXCLUDED.max_storage_mb,
    supported_channels = EXCLUDED.supported_channels,
    features = EXCLUDED.features,
    updated_at = now();
