-- OrderPilot AI — Supabase PostgreSQL Schema & Row-Level Security (RLS)
-- Compatible with Supabase SQL Editor and migrations.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Profiles
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  phone TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'OWNER' CHECK (role IN ('OWNER', 'MANAGER', 'AGENT', 'SUPER_ADMIN')),
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Stores
CREATE TABLE IF NOT EXISTS public.stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Retail',
  description TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'ar',
  currency TEXT NOT NULL DEFAULT 'DZD',
  status TEXT NOT NULL DEFAULT 'PENDING',
  onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
  onboarding_step INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Store Members
CREATE TABLE IF NOT EXISTS public.store_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'AGENT' CHECK (role IN ('OWNER', 'MANAGER', 'AGENT')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, user_id)
);

-- 4. Activation Requests
CREATE TABLE IF NOT EXISTS public.activation_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'UNDER_REVIEW', 'CONFIGURATION_REQUIRED', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  contact_phone TEXT DEFAULT '',
  commercial_register_number TEXT DEFAULT '',
  tax_number TEXT DEFAULT '',
  store_url TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  admin_notes TEXT DEFAULT '',
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Subscription Plans
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'starter',
  price_monthly NUMERIC NOT NULL DEFAULT 0,
  price_yearly NUMERIC NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'DZD',
  duration_days INTEGER NOT NULL DEFAULT 30,
  ai_limits JSONB NOT NULL DEFAULT '{}'::JSONB,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Subscriptions
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  plan_id TEXT REFERENCES public.subscription_plans(id),
  status TEXT NOT NULL DEFAULT 'trialing',
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  start_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Products
CREATE TABLE IF NOT EXISTS public.products (
  id TEXT PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sku TEXT DEFAULT '',
  category TEXT DEFAULT 'General',
  price NUMERIC NOT NULL DEFAULT 0 CHECK (price >= 0),
  sale_price NUMERIC CHECK (sale_price IS NULL OR sale_price >= 0),
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  available BOOLEAN NOT NULL DEFAULT TRUE,
  description TEXT DEFAULT '',
  sizes TEXT[] NOT NULL DEFAULT '{}',
  colors TEXT[] NOT NULL DEFAULT '{}',
  image_url TEXT DEFAULT '',
  length NUMERIC,
  width NUMERIC,
  height NUMERIC,
  depth NUMERIC,
  weight NUMERIC,
  dimension_unit TEXT,
  weight_unit TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Orders
CREATE TABLE IF NOT EXISTS public.orders (
  id TEXT PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  order_code TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_address TEXT NOT NULL DEFAULT '',
  delivery_area TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'manual',
  items JSONB NOT NULL DEFAULT '[]'::JSONB,
  subtotal NUMERIC NOT NULL DEFAULT 0,
  delivery_fee NUMERIC NOT NULL DEFAULT 0,
  total NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ready_for_approval' CHECK (
    status IN ('new', 'ready_for_approval', 'awaiting_confirmation', 'approved', 'rejected', 'submitted_to_delivery', 'delivered', 'cancelled')
  ),
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Conversations
CREATE TABLE IF NOT EXISTS public.conversations (
  id TEXT PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'messenger',
  status TEXT NOT NULL DEFAULT 'ai_active',
  last_message TEXT DEFAULT '',
  unread_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Messages
CREATE TABLE IF NOT EXISTS public.messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL DEFAULT 'customer',
  text TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Integrations
CREATE TABLE IF NOT EXISTS public.integrations (
  id TEXT PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'disconnected',
  account_name TEXT DEFAULT '',
  page_or_phone_id TEXT DEFAULT '',
  webhook_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ai_auto_reply_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Integration Tokens (encrypted server-only)
CREATE TABLE IF NOT EXISTS public.integration_tokens (
  id TEXT PRIMARY KEY,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  encrypted_payload TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. AI Usage
CREATE TABLE IF NOT EXISTS public.ai_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  model TEXT NOT NULL,
  request_type TEXT NOT NULL,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  success BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Platform Settings
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_by UUID REFERENCES public.profiles(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_uid UUID REFERENCES public.profiles(id),
  admin_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Helper Functions
CREATE OR REPLACE FUNCTION public.is_super_admin(check_uid UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = check_uid AND (is_super_admin = TRUE OR role = 'SUPER_ADMIN')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_store_member(check_store_id UUID, check_uid UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.stores s WHERE s.id = check_store_id AND s.owner_id = check_uid
  ) OR EXISTS (
    SELECT 1 FROM public.store_members sm WHERE sm.store_id = check_store_id AND sm.user_id = check_uid
  );
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE PLPGSQL
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    'OWNER'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Enable RLS across all 15 tables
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

-- Baseline RLS Policies
CREATE POLICY profiles_self_or_admin ON public.profiles
  FOR ALL USING (auth.uid() = id OR public.is_super_admin(auth.uid()));

CREATE POLICY stores_member_or_admin ON public.stores
  FOR ALL USING (public.is_store_member(id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY store_members_access ON public.store_members
  FOR ALL USING (public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY activation_requests_access ON public.activation_requests
  FOR ALL USING (owner_id = auth.uid() OR public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY subscription_plans_read ON public.subscription_plans
  FOR SELECT USING (TRUE);

CREATE POLICY subscriptions_access ON public.subscriptions
  FOR ALL USING (public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY products_tenant_access ON public.products
  FOR ALL USING (public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY orders_tenant_access ON public.orders
  FOR ALL USING (public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY conversations_tenant_access ON public.conversations
  FOR ALL USING (public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY messages_tenant_access ON public.messages
  FOR ALL USING (public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY integrations_tenant_access ON public.integrations
  FOR ALL USING (public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY integration_tokens_admin_only ON public.integration_tokens
  FOR ALL USING (public.is_super_admin(auth.uid()));

CREATE POLICY ai_usage_tenant_access ON public.ai_usage
  FOR SELECT USING (public.is_store_member(store_id, auth.uid()) OR public.is_super_admin(auth.uid()));

CREATE POLICY platform_settings_admin_only ON public.platform_settings
  FOR ALL USING (public.is_super_admin(auth.uid()));

CREATE POLICY audit_logs_admin_only ON public.audit_logs
  FOR SELECT USING (public.is_super_admin(auth.uid()));
