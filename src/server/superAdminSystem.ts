import type {
  AdminAuditLog,
  AdminDashboardStats,
  AdminUserRecord,
  BusinessSubscriptionRecord,
  Currency,
  PaymentRequest,
  SubscriptionPlan,
  SubscriptionStatus,
  UserAccountSummary,
} from '../shared/types';
import { randomHex } from './cryptoVault';
import {
  deleteServerDoc,
  fetchBusinessDocWithUserToken,
  getServerDoc,
  listServerCollection,
  setServerDoc,
} from './firestoreRest';
import { getStorePlatformAiStatus } from './platformAiManager';
import { getEnvVar } from './runtimeEnv';

const PLANS_COLLECTION = '_serverPlans';
const SUBSCRIPTIONS_COLLECTION = '_serverSubscriptions';
const PAYMENT_REQUESTS_COLLECTION = '_serverPaymentRequests';
const BUSINESSES_COLLECTION = '_serverBusinesses';
const USERS_COLLECTION = '_serverUsers';
const ADMIN_ROLES_COLLECTION = '_serverAdmins';
const AUDIT_LOGS_COLLECTION = '_serverAuditLogs';

export interface RegisteredBusinessRecord {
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
      productLimit: -1,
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
        messagesPerMonth: -1,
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
export async function getAllPlans(): Promise<SubscriptionPlan[]> {
  const rows = await listServerCollection<SubscriptionPlan>(PLANS_COLLECTION);
  if (rows.length === 0) {
    const defaults = getDefaultPlans();
    for (const plan of defaults) {
      await setServerDoc(PLANS_COLLECTION, plan.id, plan);
    }
    return defaults;
  }
  const order = ['free', 'starter', 'pro', 'business'];
  return rows
    .map((r) => r.data)
    .sort((a, b) => {
      const ia = order.indexOf(a.id);
      const ib = order.indexOf(b.id);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.priceMonthly - b.priceMonthly;
    });
}

export async function getPlanById(planId: string): Promise<SubscriptionPlan | undefined> {
  const doc = await getServerDoc<SubscriptionPlan>(PLANS_COLLECTION, planId);
  if (doc) return doc;
  const plans = await getAllPlans();
  return plans.find((p) => p.id === planId);
}

export async function upsertPlan(
  plan: SubscriptionPlan,
  adminEmail: string,
  adminUid: string
): Promise<SubscriptionPlan> {
  const existing = await getServerDoc<SubscriptionPlan>(PLANS_COLLECTION, plan.id);
  const now = new Date().toISOString();
  const updatedPlan: SubscriptionPlan = existing
    ? { ...existing, ...plan, updatedAt: now }
    : { ...plan, createdAt: now, updatedAt: now };

  await setServerDoc(PLANS_COLLECTION, plan.id, updatedPlan);
  await recordAuditLog({
    adminEmail,
    adminUid,
    action: existing ? 'UPDATE_PLAN' : 'CREATE_PLAN',
    targetType: 'plan',
    targetId: plan.id,
    targetName: plan.name,
    details: `${existing ? 'Updated' : 'Created'} plan ${plan.name} (${plan.id}). Monthly: ${
      plan.priceMonthly
    } ${plan.currency}`,
  });
  return updatedPlan;
}

export async function deletePlan(
  planId: string,
  adminEmail: string,
  adminUid: string
): Promise<{ ok: boolean; error?: string }> {
  const subscriptions = await getAllSubscriptions();
  const activeUsage = subscriptions.filter(
    (s) => s.planId === planId && (s.status === 'active' || s.status === 'trialing')
  );
  if (activeUsage.length > 0) {
    return {
      ok: false,
      error: `Cannot delete plan "${planId}". It is currently assigned to ${activeUsage.length} active business subscription(s).`,
    };
  }

  const existing = await getServerDoc<SubscriptionPlan>(PLANS_COLLECTION, planId);
  if (!existing) {
    return { ok: false, error: 'Plan not found.' };
  }

  await deleteServerDoc(PLANS_COLLECTION, planId);
  await recordAuditLog({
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
export async function getAllSubscriptions(): Promise<BusinessSubscriptionRecord[]> {
  const rows = await listServerCollection<BusinessSubscriptionRecord>(SUBSCRIPTIONS_COLLECTION);
  return rows.map((r) => r.data);
}

export async function updateSubscriptionRecord(sub: BusinessSubscriptionRecord): Promise<void> {
  const next: BusinessSubscriptionRecord = {
    ...sub,
    updatedAt: new Date().toISOString(),
  };
  await setServerDoc(SUBSCRIPTIONS_COLLECTION, sub.businessId, next);
}

export async function getBusinessSubscription(businessId: string): Promise<BusinessSubscriptionRecord> {
  const found = await getServerDoc<BusinessSubscriptionRecord>(SUBSCRIPTIONS_COLLECTION, businessId);
  if (found) {
    const now = Date.now();
    const expiry = new Date(found.expiresAt).getTime();
    if (found.status === 'active' && now > expiry) {
      found.status = 'expired';
      found.updatedAt = new Date().toISOString();
      await updateSubscriptionRecord(found);
    }
    return found;
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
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

  await setServerDoc(SUBSCRIPTIONS_COLLECTION, businessId, starter);
  return starter;
}

export async function activateSubscriptionManual(params: {
  businessId: string;
  businessName?: string;
  ownerEmail?: string;
  planId: string;
  durationDays?: number;
  billingCycle?: 'monthly' | 'yearly';
  adminEmail: string;
  adminUid: string;
  notes?: string;
}): Promise<BusinessSubscriptionRecord> {
  const plan = (await getPlanById(params.planId)) || (await getAllPlans())[0];
  const duration =
    params.durationDays || (params.billingCycle === 'yearly' ? 365 : plan.durationDays || 30);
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

  await updateSubscriptionRecord(subRecord);
  await recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: 'ACTIVATE_SUBSCRIPTION',
    targetType: 'subscription',
    targetId: subRecord.id,
    targetName: subRecord.businessName,
    details: `Manually activated ${plan.name} for business ${params.businessId} until ${expiresAt.toISOString()}`,
  });

  return subRecord;
}

export async function updateSubscriptionStatus(params: {
  businessId: string;
  status: SubscriptionStatus;
  reason?: string;
  extendDays?: number;
  adminEmail: string;
  adminUid: string;
}): Promise<BusinessSubscriptionRecord> {
  const sub = await getBusinessSubscription(params.businessId);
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
  await updateSubscriptionRecord(sub);

  await recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: `SUBSCRIPTION_${params.status.toUpperCase()}`,
    targetType: 'subscription',
    targetId: sub.id,
    targetName: sub.businessName,
    details: `Updated subscription for business ${params.businessId} to ${params.status}. ${
      params.reason ? `Reason: ${params.reason}` : ''
    } ${params.extendDays ? `Extended by ${params.extendDays} days.` : ''}`,
  });

  return sub;
}

// ── Payment Requests API ────────────────────────────────────────────────────
export async function getAllPaymentRequests(): Promise<PaymentRequest[]> {
  const rows = await listServerCollection<PaymentRequest>(PAYMENT_REQUESTS_COLLECTION);
  return rows
    .map((r) => r.data)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function createPaymentRequest(params: {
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
}): Promise<PaymentRequest> {
  const plans = await getAllPlans();
  const plan = (await getPlanById(params.planId)) || plans[1] || plans[0];
  const amount = params.billingCycle === 'yearly' ? plan.priceYearly : plan.priceMonthly;
  const now = new Date().toISOString();

  const req: PaymentRequest = {
    id: `payreq_${Date.now()}_${randomHex(4)}`,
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

  await setServerDoc(PAYMENT_REQUESTS_COLLECTION, req.id, req);
  return req;
}

export async function reviewPaymentRequest(params: {
  requestId: string;
  status: 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  adminNotes?: string;
  durationDays?: number;
  adminEmail: string;
  adminUid: string;
}): Promise<{
  ok: boolean;
  request?: PaymentRequest;
  subscription?: BusinessSubscriptionRecord;
  error?: string;
}> {
  const req = await getServerDoc<PaymentRequest>(PAYMENT_REQUESTS_COLLECTION, params.requestId);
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
    activatedSub = await activateSubscriptionManual({
      businessId: req.businessId,
      businessName: req.businessName,
      ownerEmail: req.ownerEmail,
      planId: req.planId,
      billingCycle: req.billingCycle,
      durationDays: params.durationDays,
      adminEmail: params.adminEmail,
      adminUid: params.adminUid,
      notes: `Approved payment request ${req.id}. Ref: ${req.referenceNumber || 'N/A'}. ${
        params.adminNotes || ''
      }`,
    });
    req.activatedSubscriptionId = activatedSub.id;
  }

  await setServerDoc(PAYMENT_REQUESTS_COLLECTION, req.id, req);
  await recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: `PAYMENT_${params.status}`,
    targetType: 'payment_request',
    targetId: req.id,
    targetName: req.businessName,
    details: `${params.status} payment request for ${req.businessName} (${req.amount} ${
      req.currency
    }, plan: ${req.planName}). Notes: ${params.adminNotes || 'None'}`,
  });

  return { ok: true, request: req, subscription: activatedSub };
}

// ── Users & Businesses Registry API ─────────────────────────────────────────
export async function registerOrUpdateBusiness(business: {
  id: string;
  ownerId: string;
  ownerEmail?: string;
  name: string;
  category: string;
  description?: string;
  language: string;
  currency: Currency;
}): Promise<void> {
  const existing = await getServerDoc<RegisteredBusinessRecord>(BUSINESSES_COLLECTION, business.id);
  const now = new Date().toISOString();
  const next: RegisteredBusinessRecord = existing
    ? {
        ...existing,
        ...business,
        description: business.description || existing.description,
        updatedAt: now,
      }
    : {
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
      };
  await setServerDoc(BUSINESSES_COLLECTION, business.id, next);
}

export async function getRegisteredBusiness(
  businessId: string
): Promise<RegisteredBusinessRecord | undefined> {
  const doc = await getServerDoc<RegisteredBusinessRecord>(BUSINESSES_COLLECTION, businessId);
  return doc || undefined;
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

  const existing = await getRegisteredBusiness(businessId);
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

  if (idToken) {
    const remote = await fetchBusinessDocWithUserToken(businessId, idToken);
    if (remote.ok && remote.ownerId) {
      if (remote.ownerId === uid) {
        await registerOrUpdateBusiness({
          id: businessId,
          ownerId: uid,
          ownerEmail: email,
          name: remote.name || `Store #${businessId.slice(0, 8)}`,
          category: remote.category || 'General Store',
          description: remote.description || '',
          language: remote.language || 'ar',
          currency: (remote.currency as Currency) || 'DZD',
        });
        return { ok: true };
      }
      return {
        ok: false,
        status: 403,
        error: 'Forbidden: You do not own this store account.',
      };
    }
  }

  return {
    ok: false,
    status: 403,
    error: 'Forbidden: Store ownership could not be verified for this account.',
  };
}

export async function setBusinessSuspension(params: {
  businessId: string;
  suspended: boolean;
  reason?: string;
  adminEmail: string;
  adminUid: string;
}): Promise<{ ok: boolean; business?: RegisteredBusinessRecord; error?: string }> {
  const b = await getServerDoc<RegisteredBusinessRecord>(BUSINESSES_COLLECTION, params.businessId);
  if (!b) {
    return { ok: false, error: 'Business not found.' };
  }

  b.isSuspended = params.suspended;
  b.suspendedReason = params.suspended
    ? params.reason || 'Account suspended by platform administrator.'
    : undefined;
  b.updatedAt = new Date().toISOString();
  await setServerDoc(BUSINESSES_COLLECTION, b.id, b);

  const sub = await getBusinessSubscription(params.businessId);
  if (params.suspended) {
    sub.status = 'suspended';
    sub.suspendedReason = b.suspendedReason;
  } else if (sub.status === 'suspended') {
    sub.status = new Date(sub.expiresAt).getTime() > Date.now() ? 'active' : 'expired';
    sub.suspendedReason = undefined;
  }
  await updateSubscriptionRecord(sub);

  await recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: params.suspended ? 'SUSPEND_BUSINESS' : 'REACTIVATE_BUSINESS',
    targetType: 'business',
    targetId: b.id,
    targetName: b.name,
    details: `${params.suspended ? 'Suspended' : 'Reactivated'} business ${b.name} (${b.id}). Reason: ${
      params.reason || 'No reason provided'
    }`,
  });

  return { ok: true, business: b };
}

export async function registerOrUpdateUser(user: {
  uid: string;
  email: string;
  displayName?: string;
  preferredLanguage?: 'ar' | 'fr' | 'en';
}): Promise<void> {
  const existing = await getServerDoc<UserAccountSummary>(USERS_COLLECTION, user.uid);
  const now = new Date().toISOString();
  const next: UserAccountSummary = existing
    ? {
        ...existing,
        email: user.email ? user.email.toLowerCase() : existing.email,
        displayName: user.displayName || existing.displayName,
        preferredLanguage: user.preferredLanguage || existing.preferredLanguage,
        lastActiveAt: now,
      }
    : {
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
      };
  await setServerDoc(USERS_COLLECTION, user.uid, next);
}

export async function getAllUsersSummary(): Promise<UserAccountSummary[]> {
  const [userRows, bizRows, subscriptions] = await Promise.all([
    listServerCollection<UserAccountSummary>(USERS_COLLECTION),
    listServerCollection<RegisteredBusinessRecord>(BUSINESSES_COLLECTION),
    getAllSubscriptions(),
  ]);

  const users = userRows.map((r) => r.data);
  const businesses = bizRows.map((r) => r.data);

  return users.map((u) => {
    const userBusinesses = businesses.filter((b) => b.ownerId === u.uid || b.ownerEmail === u.email);
    const primaryBusiness = userBusinesses[0];
    const sub = primaryBusiness
      ? subscriptions.find((s) => s.businessId === primaryBusiness.id)
      : undefined;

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

export async function setUserAccountStatus(params: {
  uid: string;
  status: 'active' | 'suspended' | 'deactivated';
  reason?: string;
  adminEmail: string;
  adminUid: string;
}): Promise<{ ok: boolean; user?: UserAccountSummary; error?: string }> {
  const u = await getServerDoc<UserAccountSummary>(USERS_COLLECTION, params.uid);
  if (!u) {
    return { ok: false, error: 'User not found in registry.' };
  }

  u.status = params.status;
  if (params.reason) {
    u.notes = params.reason;
  }
  await setServerDoc(USERS_COLLECTION, u.uid, u);

  const bizRows = await listServerCollection<RegisteredBusinessRecord>(BUSINESSES_COLLECTION);
  let affectedBusinesses = 0;
  for (const row of bizRows) {
    const b = row.data;
    if (b.ownerId === u.uid || b.ownerEmail === u.email) {
      b.isSuspended = params.status !== 'active';
      b.suspendedReason = params.reason || `Owner account ${params.status}`;
      b.updatedAt = new Date().toISOString();
      await setServerDoc(BUSINESSES_COLLECTION, b.id, b);
      affectedBusinesses += 1;
      const sub = await getBusinessSubscription(b.id);
      sub.status = params.status !== 'active' ? 'suspended' : 'active';
      await updateSubscriptionRecord(sub);
    }
  }

  await recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: `USER_${params.status.toUpperCase()}`,
    targetType: 'user',
    targetId: u.uid,
    targetName: u.email,
    details: `Updated user ${u.email} status to ${params.status}. Reason: ${
      params.reason || 'None'
    }. Affected businesses: ${affectedBusinesses}`,
  });

  return { ok: true, user: u };
}

// ── Admin Roles & Access Management ─────────────────────────────────────────
function adminRoleDocId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_');
}

export async function getAllAdminRoles(): Promise<AdminUserRecord[]> {
  const rows = await listServerCollection<AdminUserRecord>(ADMIN_ROLES_COLLECTION);
  const list = rows.map((r) => r.data);

  const superAdminEnv = getEnvVar('SUPER_ADMIN_EMAIL')?.trim().toLowerCase();
  const defaultEmails = [
    'ramimc679@gmail.com',
    'ramibusnes@gmail.com',
    'ramibnwanted777@gmail.com',
  ];
  if (superAdminEnv) defaultEmails.unshift(superAdminEnv);

  const now = new Date().toISOString();
  for (const email of defaultEmails) {
    if (!list.some((a) => a.email.toLowerCase() === email)) {
      const seeded: AdminUserRecord = {
        uid: `admin_${randomHex(6)}`,
        email,
        displayName: email.split('@')[0],
        role: 'super_admin',
        status: 'active',
        grantedBy: 'system_bootstrap',
        grantedAt: now,
      };
      list.push(seeded);
      await setServerDoc(ADMIN_ROLES_COLLECTION, adminRoleDocId(email), seeded);
    }
  }
  return list;
}

export async function grantAdminRole(params: {
  email: string;
  role: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  grantedByEmail: string;
  grantedByUid: string;
}): Promise<{ ok: boolean; admin?: AdminUserRecord; error?: string }> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanEmail.includes('@')) {
    return { ok: false, error: 'Invalid email address.' };
  }

  const admins = await getAllAdminRoles();
  const existing = admins.find((a) => a.email.toLowerCase() === cleanEmail);
  const now = new Date().toISOString();

  if (existing) {
    existing.role = params.role;
    existing.status = 'active';
    existing.grantedBy = params.grantedByEmail;
    existing.grantedAt = now;
    await setServerDoc(ADMIN_ROLES_COLLECTION, adminRoleDocId(cleanEmail), existing);
    await recordAuditLog({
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
    uid: `admin_${randomHex(6)}`,
    email: cleanEmail,
    displayName: cleanEmail.split('@')[0],
    role: params.role,
    status: 'active',
    grantedBy: params.grantedByEmail,
    grantedAt: now,
  };

  await setServerDoc(ADMIN_ROLES_COLLECTION, adminRoleDocId(cleanEmail), newAdmin);
  await recordAuditLog({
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

export async function revokeAdminRole(params: {
  email: string;
  adminEmail: string;
  adminUid: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanEmail = params.email.trim().toLowerCase();
  const superAdminEnv = getEnvVar('SUPER_ADMIN_EMAIL')?.trim().toLowerCase();
  if (
    cleanEmail === superAdminEnv ||
    cleanEmail === 'ramimc679@gmail.com' ||
    cleanEmail === 'ramibusnes@gmail.com' ||
    cleanEmail === 'ramibnwanted777@gmail.com'
  ) {
    return { ok: false, error: 'Cannot revoke primary Super Administrator.' };
  }

  const admins = await getAllAdminRoles();
  const found = admins.find((a) => a.email.toLowerCase() === cleanEmail);
  if (!found) {
    return { ok: false, error: 'Admin not found.' };
  }

  await deleteServerDoc(ADMIN_ROLES_COLLECTION, adminRoleDocId(cleanEmail));
  await recordAuditLog({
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

export async function bootstrapSuperAdmin(params: {
  email: string;
  uid: string;
  bootstrapSecret?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanEmail = params.email.trim().toLowerCase();
  const configuredSuperEmail = getEnvVar('SUPER_ADMIN_EMAIL')?.trim().toLowerCase();
  const configuredSecret = getEnvVar('SUPER_ADMIN_BOOTSTRAP_SECRET')?.trim();

  const isConfiguredEmail =
    (configuredSuperEmail && cleanEmail === configuredSuperEmail) ||
    cleanEmail === 'ramimc679@gmail.com' ||
    cleanEmail === 'ramibusnes@gmail.com' ||
    cleanEmail === 'ramibnwanted777@gmail.com';

  const isSecretMatch =
    Boolean(configuredSecret && params.bootstrapSecret) &&
    params.bootstrapSecret!.trim() === configuredSecret;

  if (!isConfiguredEmail && !isSecretMatch) {
    return {
      ok: false,
      error: 'Invalid bootstrap credentials. Email is not in SUPER_ADMIN_EMAIL and secret token is invalid.',
    };
  }

  await grantAdminRole({
    email: cleanEmail,
    role: 'super_admin',
    grantedByEmail: 'bootstrap_flow',
    grantedByUid: params.uid,
  });

  return { ok: true };
}

// ── Audit Logs API ──────────────────────────────────────────────────────────
export async function recordAuditLog(log: {
  adminEmail: string;
  adminUid: string;
  action: string;
  targetType:
    | 'user'
    | 'business'
    | 'plan'
    | 'subscription'
    | 'payment_request'
    | 'ai_provider'
    | 'meta_config'
    | 'system'
    | 'admin';
  targetId: string;
  targetName?: string;
  details: string;
  ipAddress?: string;
}): Promise<AdminAuditLog> {
  const entry: AdminAuditLog = {
    id: `audit_${Date.now()}_${randomHex(4)}`,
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

  await setServerDoc(AUDIT_LOGS_COLLECTION, entry.id, entry).catch(() => {});
  return entry;
}

export async function getAdminAuditLogs(limit = 100): Promise<AdminAuditLog[]> {
  const rows = await listServerCollection<AdminAuditLog>(AUDIT_LOGS_COLLECTION, 500);
  return rows
    .map((r) => r.data)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limit);
}

// ── Dashboard Real Statistics Aggregation ───────────────────────────────────
export async function getAdminDashboardStats(): Promise<AdminDashboardStats> {
  const [userRows, bizRows, subscriptions, paymentRequests, platformAiStatus] = await Promise.all([
    listServerCollection<UserAccountSummary>(USERS_COLLECTION),
    listServerCollection<RegisteredBusinessRecord>(BUSINESSES_COLLECTION),
    getAllSubscriptions(),
    getAllPaymentRequests(),
    getStorePlatformAiStatus('admin_stats'),
  ]);

  const users = userRows.map((r) => r.data);
  const businesses = bizRows.map((r) => r.data);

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
    totalUsers: Math.max(users.length, 0),
    totalBusinesses: Math.max(businesses.length, 0),
    activeBusinesses: Math.max(activeBiz, 0),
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

export async function enforceBusinessSubscription(
  businessId: string,
  _feature: 'ai_reply' | 'add_product' | 'add_team_member' | 'channel_connect'
): Promise<SubscriptionEnforcementCheck> {
  const b = await getServerDoc<RegisteredBusinessRecord>(BUSINESSES_COLLECTION, businessId);
  if (b?.isSuspended) {
    return {
      allowed: false,
      httpStatus: 403,
      reasonCode: 'BUSINESS_SUSPENDED',
      errorMessage: `This business account has been suspended by platform administration (${
        b.suspendedReason || 'Policy violation'
      }). Data remains safe. Contact support for assistance.`,
    };
  }

  const sub = await getBusinessSubscription(businessId);
  const plan = (await getPlanById(sub.planId)) || (await getAllPlans())[0];
  const now = Date.now();
  const expiry = new Date(sub.expiresAt).getTime();

  if (sub.status === 'suspended') {
    return {
      allowed: false,
      httpStatus: 403,
      reasonCode: 'SUBSCRIPTION_SUSPENDED',
      errorMessage: `Subscription is suspended (${
        sub.suspendedReason || 'Admin action'
      }). Please review your account in Billing & Subscriptions.`,
    };
  }

  if (sub.status === 'expired' || now > expiry) {
    return {
      allowed: false,
      httpStatus: 402,
      reasonCode: 'SUBSCRIPTION_EXPIRED',
      errorMessage: `Your subscription to "${sub.planName}" has expired on ${new Date(
        sub.expiresAt
      ).toLocaleDateString()}. Automated AI replies are restricted until renewal. All store data remains preserved.`,
      planName: sub.planName,
    };
  }

  return {
    allowed: true,
    planName: plan.name,
    limits: plan.aiLimits,
  };
}
