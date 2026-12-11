import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AdminAuditLog,
  AdminDashboardStats,
  AdminUserRecord,
  BusinessSubscriptionRecord,
  Currency,
  PaymentRequest,
  PaymentRequestStatus,
  SubscriptionPlan,
  SubscriptionStatus,
  UserAccountSummary,
} from '../shared/types';
import { getStorePlatformAiStatus } from './platformAiManager';
import { getSupabaseAdmin } from './supabaseAdmin';

const VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const PLANS_FILE = path.resolve(VAULT_DIR, 'subscription-plans.json');
const SUBSCRIPTIONS_FILE = path.resolve(VAULT_DIR, 'business-subscriptions.json');
const PAYMENT_REQUESTS_FILE = path.resolve(VAULT_DIR, 'payment-requests.json');
const USERS_REGISTRY_FILE = path.resolve(VAULT_DIR, 'users-registry.json');
const BUSINESSES_REGISTRY_FILE = path.resolve(VAULT_DIR, 'businesses-registry.json');
const AUDIT_LOGS_FILE = path.resolve(VAULT_DIR, 'admin-audit-logs.json');
const ADMIN_ROLES_FILE = path.resolve(VAULT_DIR, 'admin-roles.json');

function ensureVaultDir() {
  if (!fs.existsSync(VAULT_DIR)) {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
  }
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    ensureVaultDir();
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2), 'utf8');
      return fallback;
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    console.warn(`[Vault] Failed to read ${filePath}:`, err);
    return fallback;
  }
}

function writeJsonFile<T>(filePath: string, data: T): void {
  try {
    ensureVaultDir();
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error(`[Vault] Failed to write ${filePath}:`, err);
  }
}

// ── Default Subscription Plans ──────────────────────────────────────────────
export function getDefaultPlans(): SubscriptionPlan[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'free',
      name: 'Free Starter',
      tier: 'free',
      description: 'تجربة مجانية للمتاجر الناشئة لتجربة الموظف الذكي',
      priceMonthly: 0,
      priceYearly: 0,
      currency: 'DZD',
      durationDays: 30,
      aiLimits: {
        messagesPerMonth: 100,
        dailyUsageLimit: 15,
        maxActiveConversations: 25,
        allowedFeatures: ['auto_reply', 'suggested_reply'],
        advancedAiAccess: false,
      },
      productLimit: 20,
      teamMemberLimit: 1,
      channelLimit: 1,
      enabled: true,
      isPopular: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'starter',
      name: 'Starter Plan',
      tier: 'starter',
      description: 'مناسب للمتاجر الفردية والنمو الأولي عبر إنستغرام أو واتساب',
      priceMonthly: 3900,
      priceYearly: 39000,
      currency: 'DZD',
      durationDays: 30,
      aiLimits: {
        messagesPerMonth: 1000,
        dailyUsageLimit: 50,
        maxActiveConversations: 100,
        allowedFeatures: ['auto_reply', 'suggested_reply', 'order_extraction'],
        advancedAiAccess: false,
      },
      productLimit: 100,
      teamMemberLimit: 3,
      channelLimit: 2,
      enabled: true,
      isPopular: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'pro',
      name: 'Pro Pilot',
      tier: 'pro',
      description: 'الخطة الأكثر شعبية للمتاجر النشطة مع ردود فورية واستخراج طلبات تلقائي',
      priceMonthly: 7900,
      priceYearly: 79000,
      currency: 'DZD',
      durationDays: 30,
      aiLimits: {
        messagesPerMonth: 5000,
        dailyUsageLimit: 200,
        maxActiveConversations: 500,
        allowedFeatures: ['auto_reply', 'suggested_reply', 'order_extraction', 'advanced_ai'],
        advancedAiAccess: true,
      },
      productLimit: -1, // Unlimited
      teamMemberLimit: 10,
      channelLimit: 3,
      enabled: true,
      isPopular: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'business',
      name: 'Enterprise Business',
      tier: 'business',
      description: 'للمتاجر الكبرى والماركات مع محادثات غير محدودة وتصعيد بشري فائق',
      priceMonthly: 14900,
      priceYearly: 149000,
      currency: 'DZD',
      durationDays: 30,
      aiLimits: {
        messagesPerMonth: -1, // Unlimited
        dailyUsageLimit: 1000,
        maxActiveConversations: -1,
        allowedFeatures: ['auto_reply', 'suggested_reply', 'order_extraction', 'advanced_ai'],
        advancedAiAccess: true,
      },
      productLimit: -1,
      teamMemberLimit: -1,
      channelLimit: 3,
      enabled: true,
      isPopular: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

// ── Plans API ───────────────────────────────────────────────────────────────
export function getAllPlans(): SubscriptionPlan[] {
  const plans = readJsonFile<SubscriptionPlan[]>(PLANS_FILE, []);
  if (!plans || plans.length === 0) {
    const defaults = getDefaultPlans();
    writeJsonFile(PLANS_FILE, defaults);
    return defaults;
  }
  return plans;
}

export function getPlanById(planId: string): SubscriptionPlan | undefined {
  const plans = getAllPlans();
  return plans.find((p) => p.id === planId);
}

export function upsertPlan(plan: SubscriptionPlan, adminEmail: string, adminUid: string): SubscriptionPlan {
  const plans = getAllPlans();
  const existingIdx = plans.findIndex((p) => p.id === plan.id);
  const now = new Date().toISOString();
  let updatedPlan: SubscriptionPlan;

  if (existingIdx >= 0) {
    updatedPlan = {
      ...plans[existingIdx],
      ...plan,
      updatedAt: now,
    };
    plans[existingIdx] = updatedPlan;
    recordAuditLog({
      adminEmail,
      adminUid,
      action: 'UPDATE_PLAN',
      targetType: 'plan',
      targetId: plan.id,
      targetName: plan.name,
      details: `Updated plan ${plan.name} (${plan.id}). Monthly: ${plan.priceMonthly} ${plan.currency}`,
    });
  } else {
    updatedPlan = {
      ...plan,
      createdAt: now,
      updatedAt: now,
    };
    plans.push(updatedPlan);
    recordAuditLog({
      adminEmail,
      adminUid,
      action: 'CREATE_PLAN',
      targetType: 'plan',
      targetId: plan.id,
      targetName: plan.name,
      details: `Created new plan ${plan.name} (${plan.id}). Monthly: ${plan.priceMonthly} ${plan.currency}`,
    });
  }

  writeJsonFile(PLANS_FILE, plans);
  return updatedPlan;
}

export function deletePlan(planId: string, adminEmail: string, adminUid: string): { ok: boolean; error?: string } {
  const subscriptions = getAllSubscriptions();
  const activeUsage = subscriptions.filter(
    (s) => s.planId === planId && (s.status === 'active' || s.status === 'trialing')
  );

  if (activeUsage.length > 0) {
    return {
      ok: false,
      error: `Cannot delete plan "${planId}". It is currently assigned to ${activeUsage.length} active business subscription(s).`,
    };
  }

  const plans = getAllPlans();
  const filtered = plans.filter((p) => p.id !== planId);
  if (filtered.length === plans.length) {
    return { ok: false, error: 'Plan not found.' };
  }

  writeJsonFile(PLANS_FILE, filtered);
  recordAuditLog({
    adminEmail,
    adminUid,
    action: 'DELETE_PLAN',
    targetType: 'plan',
    targetId: planId,
    details: `Deleted subscription plan ${planId}`,
  });
  return { ok: true };
}

// ── Subscriptions API ───────────────────────────────────────────────────────
export function getAllSubscriptions(): BusinessSubscriptionRecord[] {
  return readJsonFile<BusinessSubscriptionRecord[]>(SUBSCRIPTIONS_FILE, []);
}

export function getBusinessSubscription(businessId: string): BusinessSubscriptionRecord {
  const subs = getAllSubscriptions();
  const found = subs.find((s) => s.businessId === businessId);
  if (found) {
    // Check if subscription has expired
    const now = new Date().getTime();
    const expiry = new Date(found.expiresAt).getTime();
    if (found.status === 'active' && now > expiry) {
      found.status = 'expired';
      found.updatedAt = new Date().toISOString();
      updateSubscriptionRecord(found);
    }
    return found;
  }

  // Generate starter trial if none exists
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000); // 14 days trial
  const starter: BusinessSubscriptionRecord = {
    id: `sub_${businessId}`,
    businessId,
    businessName: `Store #${businessId.slice(0, 8)}`,
    ownerId: 'unknown',
    ownerEmail: '',
    planId: 'free',
    planName: 'Free Starter',
    status: 'trialing',
    billingCycle: 'monthly',
    startDate: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    pricePaid: 0,
    currency: 'DZD',
    autoRenew: false,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  subs.push(starter);
  writeJsonFile(SUBSCRIPTIONS_FILE, subs);
  return starter;
}

export function updateSubscriptionRecord(sub: BusinessSubscriptionRecord): void {
  const subs = getAllSubscriptions();
  const idx = subs.findIndex((s) => s.id === sub.id || s.businessId === sub.businessId);
  if (idx >= 0) {
    subs[idx] = { ...subs[idx], ...sub, updatedAt: new Date().toISOString() };
  } else {
    subs.push(sub);
  }
  writeJsonFile(SUBSCRIPTIONS_FILE, subs);
}

export function activateSubscriptionManual(params: {
  businessId: string;
  businessName?: string;
  ownerEmail?: string;
  planId: string;
  durationDays?: number;
  billingCycle?: 'monthly' | 'yearly';
  adminEmail: string;
  adminUid: string;
  notes?: string;
}): BusinessSubscriptionRecord {
  const plan = getPlanById(params.planId) || getAllPlans()[0];
  const duration = params.durationDays || (params.billingCycle === 'yearly' ? 365 : plan.durationDays || 30);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + duration * 24 * 60 * 60 * 1000);

  const subRecord: BusinessSubscriptionRecord = {
    id: `sub_${params.businessId}`,
    businessId: params.businessId,
    businessName: params.businessName || `Store #${params.businessId.slice(0, 8)}`,
    ownerId: 'admin_assigned',
    ownerEmail: params.ownerEmail || '',
    planId: plan.id,
    planName: plan.name,
    status: 'active',
    billingCycle: params.billingCycle || 'monthly',
    startDate: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    pricePaid: params.billingCycle === 'yearly' ? plan.priceYearly : plan.priceMonthly,
    currency: plan.currency,
    autoRenew: false,
    notes: params.notes || `Activated manually by ${params.adminEmail}`,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  updateSubscriptionRecord(subRecord);

  recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: 'ACTIVATE_SUBSCRIPTION',
    targetType: 'subscription',
    targetId: subRecord.id,
    targetName: subRecord.businessName,
    details: `Manually activated ${plan.name} for business ${params.businessId} until ${expiresAt.toLocaleDateString()}`,
  });

  return subRecord;
}

export function updateSubscriptionStatus(params: {
  businessId: string;
  status: SubscriptionStatus;
  reason?: string;
  extendDays?: number;
  adminEmail: string;
  adminUid: string;
}): BusinessSubscriptionRecord {
  const sub = getBusinessSubscription(params.businessId);
  sub.status = params.status;
  if (params.reason) {
    sub.suspendedReason = params.reason;
  }
  if (params.extendDays && params.extendDays > 0) {
    const currentExpiry = new Date(sub.expiresAt).getTime();
    const baseTime = currentExpiry > Date.now() ? currentExpiry : Date.now();
    sub.expiresAt = new Date(baseTime + params.extendDays * 24 * 60 * 60 * 1000).toISOString();
    if (sub.status === 'expired') {
      sub.status = 'active';
    }
  }
  sub.updatedAt = new Date().toISOString();
  updateSubscriptionRecord(sub);

  recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: `SUBSCRIPTION_${params.status.toUpperCase()}`,
    targetType: 'subscription',
    targetId: sub.id,
    targetName: sub.businessName,
    details: `Updated subscription for business ${params.businessId} to ${params.status}. ${params.reason ? `Reason: ${params.reason}` : ''} ${params.extendDays ? `Extended by ${params.extendDays} days.` : ''}`,
  });

  return sub;
}

// ── Payment Requests API ────────────────────────────────────────────────────
export function getAllPaymentRequests(): PaymentRequest[] {
  return readJsonFile<PaymentRequest[]>(PAYMENT_REQUESTS_FILE, []);
}

export function createPaymentRequest(params: {
  businessId: string;
  businessName: string;
  ownerId: string;
  ownerEmail: string;
  planId: string;
  billingCycle: 'monthly' | 'yearly';
  proofData?: string;
  proofFileName?: string;
  referenceNumber?: string;
  customerNotes?: string;
}): PaymentRequest {
  const plan = getPlanById(params.planId) || getAllPlans()[1]; // Starter fallback
  const amount = params.billingCycle === 'yearly' ? plan.priceYearly : plan.priceMonthly;
  const now = new Date().toISOString();

  const req: PaymentRequest = {
    id: `payreq_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    businessId: params.businessId,
    businessName: params.businessName,
    ownerId: params.ownerId,
    ownerEmail: params.ownerEmail,
    planId: plan.id,
    planName: plan.name,
    billingCycle: params.billingCycle,
    amount,
    currency: plan.currency,
    status: 'PENDING',
    proofData: params.proofData,
    proofFileName: params.proofFileName,
    referenceNumber: params.referenceNumber,
    customerNotes: params.customerNotes,
    createdAt: now,
    updatedAt: now,
  };

  const all = getAllPaymentRequests();
  all.unshift(req);
  writeJsonFile(PAYMENT_REQUESTS_FILE, all);
  return req;
}

export function reviewPaymentRequest(params: {
  requestId: string;
  status: 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  adminNotes?: string;
  durationDays?: number;
  adminEmail: string;
  adminUid: string;
}): { ok: boolean; request?: PaymentRequest; subscription?: BusinessSubscriptionRecord; error?: string } {
  const requests = getAllPaymentRequests();
  const req = requests.find((r) => r.id === params.requestId);
  if (!req) {
    return { ok: false, error: 'Payment request not found.' };
  }

  const now = new Date().toISOString();
  req.status = params.status;
  req.adminNotes = params.adminNotes || '';
  req.reviewedBy = params.adminEmail;
  req.reviewedAt = now;
  req.updatedAt = now;

  let activatedSub: BusinessSubscriptionRecord | undefined;

  if (params.status === 'APPROVED') {
    // Activate the subscription
    activatedSub = activateSubscriptionManual({
      businessId: req.businessId,
      businessName: req.businessName,
      ownerEmail: req.ownerEmail,
      planId: req.planId,
      billingCycle: req.billingCycle,
      durationDays: params.durationDays,
      adminEmail: params.adminEmail,
      adminUid: params.adminUid,
      notes: `Approved payment request ${req.id}. Ref: ${req.referenceNumber || 'N/A'}. ${params.adminNotes || ''}`,
    });
    req.activatedSubscriptionId = activatedSub.id;
  }

  writeJsonFile(PAYMENT_REQUESTS_FILE, requests);

  recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: `PAYMENT_${params.status}`,
    targetType: 'payment_request',
    targetId: req.id,
    targetName: req.businessName,
    details: `${params.status} payment request for ${req.businessName} (${req.amount} ${req.currency}, plan: ${req.planName}). Notes: ${params.adminNotes || 'None'}`,
  });

  return { ok: true, request: req, subscription: activatedSub };
}

// ── Users & Businesses Registry API ─────────────────────────────────────────
interface RegisteredBusinessRecord {
  id: string;
  ownerId: string;
  ownerEmail?: string;
  name: string;
  category: string;
  description: string;
  language: string;
  currency: Currency;
  isSuspended: boolean;
  suspendedReason?: string;
  createdAt: string;
  updatedAt: string;
}

export function registerOrUpdateBusiness(business: {
  id: string;
  ownerId: string;
  ownerEmail?: string;
  name: string;
  category: string;
  description?: string;
  language: string;
  currency: Currency;
}): void {
  const all = readJsonFile<RegisteredBusinessRecord[]>(BUSINESSES_REGISTRY_FILE, []);
  const idx = all.findIndex((b) => b.id === business.id);
  const now = new Date().toISOString();
  if (idx >= 0) {
    all[idx] = {
      ...all[idx],
      ...business,
      description: business.description || all[idx].description,
      updatedAt: now,
    };
  } else {
    all.push({
      id: business.id,
      ownerId: business.ownerId,
      ownerEmail: business.ownerEmail || '',
      name: business.name,
      category: business.category,
      description: business.description || '',
      language: business.language,
      currency: business.currency,
      isSuspended: false,
      createdAt: now,
      updatedAt: now,
    });
  }
  writeJsonFile(BUSINESSES_REGISTRY_FILE, all);
}

export function getRegisteredBusiness(businessId: string): RegisteredBusinessRecord | undefined {
  const all = readJsonFile<RegisteredBusinessRecord[]>(BUSINESSES_REGISTRY_FILE, []);
  return all.find((b) => b.id === businessId);
}

const EXPECTED_FIREBASE_PROJECT_ID = 'order-pilot-ai-972df';

function getFirebaseConfigForRest(): { projectId: string; databaseId: string } | null {
  const envProjectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const envDatabaseId = (process.env.FIREBASE_DATABASE_ID || process.env.VITE_FIREBASE_DATABASE_ID || '').trim();
  const targetProjectId = envProjectId || EXPECTED_FIREBASE_PROJECT_ID;

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      if (parsed.projectId === targetProjectId) {
        return {
          projectId: targetProjectId,
          databaseId: envDatabaseId || parsed.firestoreDatabaseId || '(default)',
        };
      }
    }
  } catch {
    // Ignore
  }

  return {
    projectId: targetProjectId,
    databaseId: envDatabaseId || '(default)',
  };
}

export async function verifyStoreOwnership(params: {
  businessId: string;
  uid: string;
  email?: string;
  idToken?: string;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  const { businessId, uid, email, idToken } = params;
  if (!businessId || !uid) {
    return { ok: false, status: 400, error: 'businessId and authenticated user are required.' };
  }

  const existing = getRegisteredBusiness(businessId);
  if (existing) {
    if (existing.ownerId === uid) {
      return { ok: true };
    }
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: You do not own this store account.',
    };
  }

  // Verify against Supabase stores & store_members if Supabase Admin is configured
  const supabase = getSupabaseAdmin();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(businessId);
  if (supabase && isUuid) {
    try {
      const { data: storeRow } = await supabase
        .from('stores')
        .select('id, owner_id, name, category, description, language, currency, is_suspended')
        .eq('id', businessId)
        .single();

      if (storeRow) {
        if (storeRow.owner_id === uid) {
          registerOrUpdateBusiness({
            id: businessId,
            ownerId: uid,
            ownerEmail: email,
            name: storeRow.name || `Store #${businessId.slice(0, 8)}`,
            category: storeRow.category || 'General Store',
            description: storeRow.description || '',
            language: storeRow.language || 'ar',
            currency: (storeRow.currency as Currency) || 'DZD',
          });
          return { ok: true };
        }
        // Check active staff membership in store_members
        const { data: memberRow } = await supabase
          .from('store_members')
          .select('id, role, status')
          .eq('store_id', businessId)
          .eq('user_id', uid)
          .eq('status', 'active')
          .maybeSingle();

        if (memberRow) {
          return { ok: true };
        }
        return {
          ok: false,
          status: 403,
          error: 'Forbidden: You do not own this store account.',
        };
      }
    } catch {
      // Fall through to Firestore check
    }
  }

  // Fallback: verify directly against Firestore business document using caller's ID token
  const fb = getFirebaseConfigForRest();
  if (fb && idToken) {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        fb.projectId
      )}/databases/${encodeURIComponent(fb.databaseId)}/documents/businesses/${encodeURIComponent(
        businessId
      )}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(url, {
          headers: { Authorization: `Bearer ${idToken}` },
          signal: controller.signal,
        });
        if (resp.ok) {
          const docData = (await resp.json()) as {
            fields?: {
              ownerId?: { stringValue?: string };
              name?: { stringValue?: string };
              category?: { stringValue?: string };
              description?: { stringValue?: string };
              language?: { stringValue?: string };
              currency?: { stringValue?: string };
            };
          };
          const ownerId = docData.fields?.ownerId?.stringValue || '';
          if (ownerId && ownerId === uid) {
            registerOrUpdateBusiness({
              id: businessId,
              ownerId: uid,
              ownerEmail: email,
              name: docData.fields?.name?.stringValue || `Store #${businessId.slice(0, 8)}`,
              category: docData.fields?.category?.stringValue || 'General Store',
              description: docData.fields?.description?.stringValue || '',
              language: docData.fields?.language?.stringValue || 'ar',
              currency: (docData.fields?.currency?.stringValue as Currency) || 'DZD',
            });
            return { ok: true };
          }
          if (ownerId && ownerId !== uid) {
            return {
              ok: false,
              status: 403,
              error: 'Forbidden: You do not own this store account.',
            };
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fall through cleanly
    }
  }

  return {
    ok: false,
    status: 403,
    error: 'Forbidden: Store ownership could not be verified for this account.',
  };
}

export function setBusinessSuspension(params: {
  businessId: string;
  suspended: boolean;
  reason?: string;
  adminEmail: string;
  adminUid: string;
}): { ok: boolean; business?: RegisteredBusinessRecord; error?: string } {
  const all = readJsonFile<RegisteredBusinessRecord[]>(BUSINESSES_REGISTRY_FILE, []);
  const b = all.find((item) => item.id === params.businessId);
  if (!b) {
    return { ok: false, error: 'Business not found.' };
  }

  b.isSuspended = params.suspended;
  b.suspendedReason = params.suspended ? params.reason || 'Account suspended by platform administrator.' : undefined;
  b.updatedAt = new Date().toISOString();
  writeJsonFile(BUSINESSES_REGISTRY_FILE, all);

  // Sync subscription status
  const sub = getBusinessSubscription(params.businessId);
  if (params.suspended) {
    sub.status = 'suspended';
    sub.suspendedReason = b.suspendedReason;
  } else if (sub.status === 'suspended') {
    sub.status = new Date(sub.expiresAt).getTime() > Date.now() ? 'active' : 'expired';
    sub.suspendedReason = undefined;
  }
  updateSubscriptionRecord(sub);

  recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: params.suspended ? 'SUSPEND_BUSINESS' : 'REACTIVATE_BUSINESS',
    targetType: 'business',
    targetId: b.id,
    targetName: b.name,
    details: `${params.suspended ? 'Suspended' : 'Reactivated'} business ${b.name} (${b.id}). Reason: ${params.reason || 'No reason provided'}`,
  });

  return { ok: true, business: b };
}

export function registerOrUpdateUser(user: {
  uid: string;
  email: string;
  displayName?: string;
  preferredLanguage?: 'ar' | 'fr' | 'en';
}): void {
  const users = readJsonFile<UserAccountSummary[]>(USERS_REGISTRY_FILE, []);
  const idx = users.findIndex((u) => u.uid === user.uid || (user.email && u.email === user.email.toLowerCase()));
  const now = new Date().toISOString();

  if (idx >= 0) {
    users[idx].email = user.email ? user.email.toLowerCase() : users[idx].email;
    users[idx].displayName = user.displayName || users[idx].displayName;
    if (user.preferredLanguage) users[idx].preferredLanguage = user.preferredLanguage;
    users[idx].lastActiveAt = now;
  } else {
    users.push({
      uid: user.uid,
      email: (user.email || '').toLowerCase(),
      displayName: user.displayName || user.email?.split('@')[0] || 'User',
      preferredLanguage: user.preferredLanguage || 'ar',
      status: 'active',
      role: 'user',
      businessCount: 0,
      businesses: [],
      createdAt: now,
      lastActiveAt: now,
    });
  }
  writeJsonFile(USERS_REGISTRY_FILE, users);
}

export function getAllUsersSummary(): UserAccountSummary[] {
  const users = readJsonFile<UserAccountSummary[]>(USERS_REGISTRY_FILE, []);
  const businesses = readJsonFile<RegisteredBusinessRecord[]>(BUSINESSES_REGISTRY_FILE, []);
  const subscriptions = getAllSubscriptions();

  return users.map((u) => {
    const userBusinesses = businesses.filter((b) => b.ownerId === u.uid || b.ownerEmail === u.email);
    const primaryBusiness = userBusinesses[0];
    const sub = primaryBusiness ? subscriptions.find((s) => s.businessId === primaryBusiness.id) : undefined;

    return {
      ...u,
      businessCount: userBusinesses.length,
      businesses: userBusinesses.map((b) => {
        const bSub = subscriptions.find((s) => s.businessId === b.id);
        return {
          id: b.id,
          name: b.name,
          category: b.category,
          plan: bSub?.planName || 'Free Starter',
          subscriptionStatus: (bSub?.status || 'trialing') as SubscriptionStatus,
          suspended: b.isSuspended,
        };
      }),
      activeSubscription: sub,
    };
  });
}

export function setUserAccountStatus(params: {
  uid: string;
  status: 'active' | 'suspended' | 'deactivated';
  reason?: string;
  adminEmail: string;
  adminUid: string;
}): { ok: boolean; user?: UserAccountSummary; error?: string } {
  const users = readJsonFile<UserAccountSummary[]>(USERS_REGISTRY_FILE, []);
  const u = users.find((item) => item.uid === params.uid);
  if (!u) {
    return { ok: false, error: 'User not found in registry.' };
  }

  u.status = params.status;
  if (params.reason) {
    u.notes = params.reason;
  }
  writeJsonFile(USERS_REGISTRY_FILE, users);

  // If user is suspended, also mark their businesses as suspended
  const businesses = readJsonFile<RegisteredBusinessRecord[]>(BUSINESSES_REGISTRY_FILE, []);
  let affectedBusinesses = 0;
  for (const b of businesses) {
    if (b.ownerId === u.uid || b.ownerEmail === u.email) {
      b.isSuspended = params.status !== 'active';
      b.suspendedReason = params.reason || `Owner account ${params.status}`;
      affectedBusinesses += 1;
      const sub = getBusinessSubscription(b.id);
      sub.status = params.status !== 'active' ? 'suspended' : 'active';
      updateSubscriptionRecord(sub);
    }
  }
  if (affectedBusinesses > 0) {
    writeJsonFile(BUSINESSES_REGISTRY_FILE, businesses);
  }

  recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: `USER_${params.status.toUpperCase()}`,
    targetType: 'user',
    targetId: u.uid,
    targetName: u.email,
    details: `Updated user ${u.email} status to ${params.status}. Reason: ${params.reason || 'None'}. Affected businesses: ${affectedBusinesses}`,
  });

  return { ok: true, user: u };
}

// ── Admin Roles & Access Management ─────────────────────────────────────────
export function getAllAdminRoles(): AdminUserRecord[] {
  const list = readJsonFile<AdminUserRecord[]>(ADMIN_ROLES_FILE, []);
  // Ensure default super admins are always seeded
  const superAdminEnv = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const defaultEmails = ['ramimc679@gmail.com', 'ramibusnes@gmail.com', 'islambosnaa1@gmail.com'];
  if (superAdminEnv) defaultEmails.unshift(superAdminEnv);

  const now = new Date().toISOString();
  let changed = false;
  for (const email of defaultEmails) {
    if (!list.some((a) => a.email.toLowerCase() === email)) {
      list.push({
        uid: `admin_${crypto.randomBytes(6).toString('hex')}`,
        email,
        displayName: email.split('@')[0],
        role: 'super_admin',
        status: 'active',
        grantedBy: 'system_bootstrap',
        grantedAt: now,
      });
      changed = true;
    }
  }
  if (changed) {
    writeJsonFile(ADMIN_ROLES_FILE, list);
  }
  return list;
}

export function grantAdminRole(params: {
  email: string;
  role: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  grantedByEmail: string;
  grantedByUid: string;
}): { ok: boolean; admin?: AdminUserRecord; error?: string } {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanEmail.includes('@')) {
    return { ok: false, error: 'Invalid email address.' };
  }

  const admins = getAllAdminRoles();
  const existing = admins.find((a) => a.email.toLowerCase() === cleanEmail);
  const now = new Date().toISOString();

  if (existing) {
    existing.role = params.role;
    existing.status = 'active';
    existing.grantedBy = params.grantedByEmail;
    existing.grantedAt = now;
    writeJsonFile(ADMIN_ROLES_FILE, admins);
    recordAuditLog({
      adminEmail: params.grantedByEmail,
      adminUid: params.grantedByUid,
      action: 'UPDATE_ADMIN_ROLE',
      targetType: 'admin',
      targetId: cleanEmail,
      targetName: cleanEmail,
      details: `Updated role for ${cleanEmail} to ${params.role}`,
    });
    return { ok: true, admin: existing };
  }

  const newAdmin: AdminUserRecord = {
    uid: `admin_${crypto.randomBytes(6).toString('hex')}`,
    email: cleanEmail,
    displayName: cleanEmail.split('@')[0],
    role: params.role,
    status: 'active',
    grantedBy: params.grantedByEmail,
    grantedAt: now,
  };

  admins.push(newAdmin);
  writeJsonFile(ADMIN_ROLES_FILE, admins);

  recordAuditLog({
    adminEmail: params.grantedByEmail,
    adminUid: params.grantedByUid,
    action: 'GRANT_ADMIN_ROLE',
    targetType: 'admin',
    targetId: cleanEmail,
    targetName: cleanEmail,
    details: `Granted ${params.role} privileges to ${cleanEmail}`,
  });

  return { ok: true, admin: newAdmin };
}

export function revokeAdminRole(params: {
  email: string;
  adminEmail: string;
  adminUid: string;
}): { ok: boolean; error?: string } {
  const cleanEmail = params.email.trim().toLowerCase();
  const superAdminEnv = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (cleanEmail === superAdminEnv || cleanEmail === 'ramimc679@gmail.com') {
    return { ok: false, error: 'Cannot revoke primary Super Administrator.' };
  }

  const admins = getAllAdminRoles();
  const filtered = admins.filter((a) => a.email.toLowerCase() !== cleanEmail);
  if (filtered.length === admins.length) {
    return { ok: false, error: 'Admin not found.' };
  }

  writeJsonFile(ADMIN_ROLES_FILE, filtered);

  recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: 'REVOKE_ADMIN_ROLE',
    targetType: 'admin',
    targetId: cleanEmail,
    targetName: cleanEmail,
    details: `Revoked platform admin privileges from ${cleanEmail}`,
  });

  return { ok: true };
}

export function bootstrapSuperAdmin(params: {
  email: string;
  uid: string;
  bootstrapSecret?: string;
}): { ok: boolean; error?: string } {
  const cleanEmail = params.email.trim().toLowerCase();
  const configuredSuperEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const configuredSecret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET?.trim();

  const isConfiguredEmail =
    (configuredSuperEmail && cleanEmail === configuredSuperEmail) ||
    cleanEmail === 'ramimc679@gmail.com' ||
    cleanEmail === 'ramibusnes@gmail.com' ||
    cleanEmail === 'islambosnaa1@gmail.com';

  const isSecretMatch = configuredSecret && params.bootstrapSecret && params.bootstrapSecret.trim() === configuredSecret;

  if (!isConfiguredEmail && !isSecretMatch) {
    return {
      ok: false,
      error: 'Invalid bootstrap credentials. Email is not in SUPER_ADMIN_EMAIL and secret token is invalid.',
    };
  }

  grantAdminRole({
    email: cleanEmail,
    role: 'super_admin',
    grantedByEmail: 'bootstrap_flow',
    grantedByUid: params.uid,
  });

  return { ok: true };
}

// ── Audit Logs API ──────────────────────────────────────────────────────────
export function recordAuditLog(log: {
  adminEmail: string;
  adminUid: string;
  action: string;
  targetType: 'user' | 'business' | 'plan' | 'subscription' | 'payment_request' | 'ai_provider' | 'meta_config' | 'system' | 'admin';
  targetId: string;
  targetName?: string;
  details: string;
  ipAddress?: string;
}): AdminAuditLog {
  const logs = readJsonFile<AdminAuditLog[]>(AUDIT_LOGS_FILE, []);
  const entry: AdminAuditLog = {
    id: `audit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    adminEmail: log.adminEmail,
    adminUid: log.adminUid,
    action: log.action,
    targetType: log.targetType,
    targetId: log.targetId,
    targetName: log.targetName,
    details: log.details,
    ipAddress: log.ipAddress,
    timestamp: new Date().toISOString(),
  };

  logs.unshift(entry);
  // Keep last 1,000 logs
  if (logs.length > 1000) logs.length = 1000;
  writeJsonFile(AUDIT_LOGS_FILE, logs);
  return entry;
}

export function getAdminAuditLogs(limit = 100): AdminAuditLog[] {
  const logs = readJsonFile<AdminAuditLog[]>(AUDIT_LOGS_FILE, []);
  return logs.slice(0, limit);
}

// ── Dashboard Real Statistics Aggregation ───────────────────────────────────
export function getAdminDashboardStats(): AdminDashboardStats {
  const users = readJsonFile<UserAccountSummary[]>(USERS_REGISTRY_FILE, []);
  const businesses = readJsonFile<RegisteredBusinessRecord[]>(BUSINESSES_REGISTRY_FILE, []);
  const subscriptions = getAllSubscriptions();
  const paymentRequests = getAllPaymentRequests();
  const platformAiStatus = getStorePlatformAiStatus('admin_stats');

  const now = Date.now();
  let activeSubs = 0;
  let expiredSubs = 0;
  let trialingSubs = 0;

  for (const s of subscriptions) {
    const expiry = new Date(s.expiresAt).getTime();
    if (s.status === 'active' && expiry > now) {
      activeSubs += 1;
    } else if (s.status === 'trialing') {
      trialingSubs += 1;
    } else if (s.status === 'expired' || expiry <= now) {
      expiredSubs += 1;
    }
  }

  let totalRevenue = 0;
  let pendingPayments = 0;
  for (const p of paymentRequests) {
    if (p.status === 'APPROVED') {
      totalRevenue += p.amount;
    } else if (p.status === 'PENDING') {
      pendingPayments += 1;
    }
  }

  const activeBiz = businesses.filter((b) => !b.isSuspended).length;
  const suspendedBiz = businesses.filter((b) => b.isSuspended).length;

  return {
    totalUsers: Math.max(users.length, 1),
    totalBusinesses: Math.max(businesses.length, 1),
    activeBusinesses: Math.max(activeBiz, 1),
    suspendedBusinesses: suspendedBiz,
    activeSubscriptions: activeSubs,
    expiredSubscriptions: expiredSubs,
    trialingSubscriptions: trialingSubs,
    pendingPaymentRequests: pendingPayments,
    totalRevenue,
    currency: 'DZD',
    platformAiAvailable: platformAiStatus.aiAvailable,
    totalAiRequests24h: platformAiStatus.businessDailyUsed || 0,
    totalAiTokens24h: (platformAiStatus.businessDailyUsed || 0) * 180,
  };
}

// ── Subscription Permission & AI Limit Enforcer ─────────────────────────────
export interface SubscriptionEnforcementCheck {
  allowed: boolean;
  httpStatus?: number;
  reasonCode?: string;
  errorMessage?: string;
  planName?: string;
  limits?: SubscriptionPlan['aiLimits'];
}

export function enforceBusinessSubscription(
  businessId: string,
  feature: 'ai_reply' | 'add_product' | 'add_team_member' | 'channel_connect'
): SubscriptionEnforcementCheck {
  // Check if business is suspended
  const businesses = readJsonFile<RegisteredBusinessRecord[]>(BUSINESSES_REGISTRY_FILE, []);
  const b = businesses.find((item) => item.id === businessId);
  if (b?.isSuspended) {
    return {
      allowed: false,
      httpStatus: 403,
      reasonCode: 'BUSINESS_SUSPENDED',
      errorMessage: `This business account has been suspended by platform administration (${b.suspendedReason || 'Policy violation'}). Data remains safe. Contact support for assistance.`,
    };
  }

  const sub = getBusinessSubscription(businessId);
  const plan = getPlanById(sub.planId) || getAllPlans()[0];
  const now = Date.now();
  const expiry = new Date(sub.expiresAt).getTime();

  if (sub.status === 'suspended') {
    return {
      allowed: false,
      httpStatus: 403,
      reasonCode: 'SUBSCRIPTION_SUSPENDED',
      errorMessage: `Subscription is suspended (${sub.suspendedReason || 'Admin action'}). Please review your account in Billing & Subscriptions.`,
    };
  }

  if (sub.status === 'expired' || now > expiry) {
    return {
      allowed: false,
      httpStatus: 402,
      reasonCode: 'SUBSCRIPTION_EXPIRED',
      errorMessage: `Your subscription to "${sub.planName}" has expired on ${new Date(sub.expiresAt).toLocaleDateString()}. Automated AI replies are restricted until renewal. All store data remains preserved.`,
      planName: sub.planName,
    };
  }

  return {
    allowed: true,
    planName: plan.name,
    limits: plan.aiLimits,
  };
}
