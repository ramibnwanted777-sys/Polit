import type {
  AdminAuditLog,
  AdminDashboardStats,
  AdminUserRecord,
  BusinessSubscriptionRecord,
  Currency,
  Language,
  NotificationItem,
  PaymentInstructionsConfig,
  PaymentRequest,
  PlatformSubscriptionSettings,
  SubscriptionHistoryEntry,
  SubscriptionPlan,
  SubscriptionStatus,
  TrialEligibilityResult,
  UserAccountSummary,
} from '../shared/types';
import {
  createServerDocIfAbsent,
  deleteServerDoc,
  fetchBusinessDocWithUserToken,
  getServerDoc,
  listServerCollection,
  resetInMemoryServerStoreForTest,
  setServerDoc,
} from './firestoreRest';
import { getBusinessAiUsageCounters, getStorePlatformAiStatus } from './platformAiManager';
import { getAdminAiUsageSummary } from './merchantAiInsights';
import { getEnvVar } from './runtimeEnv';
import { getSupabaseAdmin } from './supabaseAdmin';
import { ADMIN_BYPASS_PLAN_ID } from '../shared/aiRouter';

const PLANS_COLLECTION = 'serverPlans';
const SUBSCRIPTIONS_COLLECTION = 'serverSubscriptions';
const PAYMENT_REQUESTS_COLLECTION = 'serverPaymentRequests';
const CLIENT_PAYMENT_REQUESTS_COLLECTION = 'paymentRequests';
const USERS_COLLECTION = 'serverUsers';
const BUSINESSES_COLLECTION = 'serverBusinesses';
const AUDIT_LOGS_COLLECTION = 'serverAuditLogs';
const ADMIN_ROLES_COLLECTION = 'serverAdminRoles';
const PLATFORM_CONFIG_COLLECTION = 'platformConfig';
const TRIAL_CLAIMS_COLLECTION = 'trialClaims';
const SUBSCRIPTION_HISTORY_COLLECTION = 'serverSubscriptionHistory';
const STORE_NOTIFICATIONS_COLLECTION = 'serverStoreNotifications';
const BOOTSTRAP_LOCK_DOC_ID = 'bootstrapLock';
const PAYMENT_INSTRUCTIONS_DOC_ID = 'paymentInstructions';
const SUBSCRIPTION_SETTINGS_DOC_ID = 'subscriptionSettings';
const DEFAULT_TRIAL_DURATION_DAYS = 7;

interface BootstrapLockDoc {
  locked: boolean;
  bootstrappedByEmail: string;
  bootstrappedByUid: string;
  lockedAt: string;
}

function randomHex(byteCount: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function resetSuperAdminSystemForTest(): void {
  resetInMemoryServerStoreForTest();
}

// ── Default Subscription Plans ──────────────────────────────────────────────
export function getDefaultPlans(): SubscriptionPlan[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'free',
      name: 'Free Starter',
      tier: 'free',
      description: 'باقة البداية للمتاجر الناشئة',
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
      channelLimit: 3,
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

// ── Admin No-Payment Plan ───────────────────────────────────────────────────
// Stores owned by platform admins never pay a subscription. They get an
// effective active plan with unlimited quotas, without changing stored billing.
export const ADMIN_BYPASS_PLAN_NAME = 'Admin Unlimited — No Payment Required';
const ADMIN_BYPASS_DURATION_DAYS = 36500;
const DEFAULT_ADMIN_EMAILS = ['ramimc679@gmail.com', 'ramibusnes@gmail.com', 'islambosnaa1@gmail.com'];

export function getAdminBypassPlan(): SubscriptionPlan {
  const now = new Date().toISOString();
  return {
    id: ADMIN_BYPASS_PLAN_ID,
    name: ADMIN_BYPASS_PLAN_NAME,
    tier: 'admin',
    description: 'Admin account: all store features are free and unlimited. No payment is needed.',
    priceMonthly: 0,
    priceYearly: 0,
    currency: 'DZD',
    durationDays: ADMIN_BYPASS_DURATION_DAYS,
    aiLimits: {
      messagesPerMonth: -1,
      dailyUsageLimit: -1,
      maxActiveConversations: -1,
      allowedFeatures: ['auto_reply', 'suggested_reply', 'order_extraction', 'advanced_ai'],
      advancedAiAccess: true,
    },
    productLimit: -1,
    teamMemberLimit: -1,
    channelLimit: -1,
    enabled: true,
    isPopular: false,
    createdAt: now,
    updatedAt: now,
  };
}

async function isActiveAdminEmail(rawEmail: string | undefined): Promise<boolean> {
  const clean = String(rawEmail || '').trim().toLowerCase();
  if (!clean) return false;
  if (DEFAULT_ADMIN_EMAILS.includes(clean)) return true;
  const superAdminEnv = getEnvVar('SUPER_ADMIN_EMAIL')?.trim().toLowerCase();
  if (superAdminEnv && clean === superAdminEnv) return true;
  const envRaw = getEnvVar('ADMIN_EMAILS');
  if (envRaw && envRaw.trim()) {
    const envList = envRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (envList.includes(clean)) return true;
  }
  const role = await getServerDoc<AdminUserRecord>(ADMIN_ROLES_COLLECTION, clean);
  return Boolean(role && role.status === 'active' && role.email);
}

function isAdminUserRole(role: string | undefined): boolean {
  const clean = String(role || '').trim().toLowerCase();
  return clean === 'super_admin' || clean === 'platform_admin' || clean === 'admin';
}

/** True when the store owner is a platform admin and must not pay a subscription. */
export async function isAdminOwnedBusiness(
  business: { ownerId?: string; ownerEmail?: string } | undefined,
  opts?: { ownerEmail?: string }
): Promise<boolean> {
  if (!business && !opts?.ownerEmail) return false;
  const emailCandidates = [business?.ownerEmail, opts?.ownerEmail]
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
  for (const email of emailCandidates) {
    if (await isActiveAdminEmail(email)) return true;
  }
  const ownerId = String(business?.ownerId || '').trim();
  if (ownerId) {
    const user = await getServerDoc<UserAccountSummary>(USERS_COLLECTION, ownerId);
    if (user) {
      if (isAdminUserRole(user.role)) return true;
      if (await isActiveAdminEmail(user.email)) return true;
    }
  }
  return false;
}

function buildAdminBypassSubscription(base: BusinessSubscriptionRecord): BusinessSubscriptionRecord {
  const isSuspended = base.status === 'suspended';
  const now = Date.now();
  return {
    ...base,
    planId: ADMIN_BYPASS_PLAN_ID,
    planName: ADMIN_BYPASS_PLAN_NAME,
    status: isSuspended ? 'suspended' : 'active',
    billingCycle: base.billingCycle || 'monthly',
    startDate: base.startDate || new Date(now).toISOString(),
    expiresAt: new Date(now + ADMIN_BYPASS_DURATION_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    pricePaid: 0,
    autoRenew: false,
    notes: 'Admin account: subscription fees are waived.',
    cancelledAt: undefined,
    cancelReason: undefined,
    pendingPaymentRequestId: undefined,
    suspendedReason: isSuspended ? base.suspendedReason : undefined,
  };
}

// ── Plans API ───────────────────────────────────────────────────────────────
export async function getAllPlans(): Promise<SubscriptionPlan[]> {
  const rows = await listServerCollection<SubscriptionPlan>(PLANS_COLLECTION);
  if (rows.length === 0) {
    const defaults = getDefaultPlans();
    await Promise.all(defaults.map((plan) => setServerDoc(PLANS_COLLECTION, plan.id, plan)));
    return defaults;
  }
  return rows.map((r) => r.data).sort((a, b) => a.priceMonthly - b.priceMonthly);
}

export async function getPlanById(planId: string): Promise<SubscriptionPlan | undefined> {
  if (planId === ADMIN_BYPASS_PLAN_ID) return getAdminBypassPlan();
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
  let updatedPlan: SubscriptionPlan;

  if (existing) {
    updatedPlan = {
      ...existing,
      ...plan,
      updatedAt: now,
    };
    await setServerDoc(PLANS_COLLECTION, plan.id, updatedPlan);
    await recordAuditLog({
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
    await setServerDoc(PLANS_COLLECTION, plan.id, updatedPlan);
    await recordAuditLog({
      adminEmail,
      adminUid,
      action: 'CREATE_PLAN',
      targetType: 'plan',
      targetId: plan.id,
      targetName: plan.name,
      details: `Created new plan ${plan.name} (${plan.id}). Monthly: ${plan.priceMonthly} ${plan.currency}`,
    });
  }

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

// ── Trial Settings, Anti-Abuse Claims, Notifications & History ────────────────
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

interface TrialClaimDoc {
  claimKey: string;
  businessId: string;
  uid?: string;
  claimedAt: string;
}

export async function getPlatformSubscriptionSettings(): Promise<PlatformSubscriptionSettings> {
  const existing = await getServerDoc<PlatformSubscriptionSettings>(
    PLATFORM_CONFIG_COLLECTION,
    SUBSCRIPTION_SETTINGS_DOC_ID
  );
  // Free trials are no longer offered on the platform.
  if (existing && typeof existing.trialDurationDays === 'number') {
    return {
      trialDurationDays: Math.min(60, Math.max(1, Math.round(existing.trialDurationDays))),
      allowFreeTrial: false,
      updatedAt: existing.updatedAt || new Date().toISOString(),
      updatedBy: existing.updatedBy,
    };
  }
  return {
    trialDurationDays: DEFAULT_TRIAL_DURATION_DAYS,
    allowFreeTrial: false,
    updatedAt: new Date(0).toISOString(),
  };
}

export async function savePlatformSubscriptionSettings(
  input: Partial<PlatformSubscriptionSettings>,
  adminEmail: string,
  adminUid: string
): Promise<PlatformSubscriptionSettings> {
  const current = await getPlatformSubscriptionSettings();
  const parsedDays =
    typeof input.trialDurationDays === 'number' && Number.isFinite(input.trialDurationDays)
      ? Math.min(60, Math.max(1, Math.round(input.trialDurationDays)))
      : current.trialDurationDays;
  const next: PlatformSubscriptionSettings = {
    trialDurationDays: parsedDays,
    // Trials are removed; the flag is kept only for stored-schema compatibility.
    allowFreeTrial: false,
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail,
  };
  await setServerDoc(PLATFORM_CONFIG_COLLECTION, SUBSCRIPTION_SETTINGS_DOC_ID, next);
  await recordAuditLog({
    adminEmail,
    adminUid,
    action: 'UPDATE_SUBSCRIPTION_SETTINGS',
    targetType: 'system',
    targetId: SUBSCRIPTION_SETTINGS_DOC_ID,
    details: `Updated trial duration to ${next.trialDurationDays} days (allowFreeTrial=${next.allowFreeTrial})`,
  });
  return next;
}

export async function checkTrialEligibility(_params: {
  uid?: string;
  email?: string;
  businessId?: string;
}): Promise<TrialEligibilityResult> {
  // Free trials are removed: every new store starts on pending_payment.
  return {
    eligible: false,
    trialDurationDays: 0,
    reason: 'Choose a subscription plan and submit payment to activate your store.',
  };
}

export async function recordSubscriptionHistory(
  entry: Omit<SubscriptionHistoryEntry, 'id' | 'createdAt'>
): Promise<SubscriptionHistoryEntry> {
  const item: SubscriptionHistoryEntry = {
    id: `subhist_${Date.now()}_${randomHex(4)}`,
    ...entry,
    createdAt: new Date().toISOString(),
  };
  await setServerDoc(SUBSCRIPTION_HISTORY_COLLECTION, item.id, item);
  return item;
}

export async function getBusinessSubscriptionHistory(
  businessId: string
): Promise<SubscriptionHistoryEntry[]> {
  const rows = await listServerCollection<SubscriptionHistoryEntry>(SUBSCRIPTION_HISTORY_COLLECTION);
  return rows
    .map((r) => r.data)
    .filter((item) => item.businessId === businessId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function notificationDedupeId(businessId: string, dedupeKey: string): string {
  const raw = `${businessId}:${dedupeKey}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `notif_d_${(hash >>> 0).toString(36)}`;
}

export async function createStoreNotification(input: {
  businessId: string;
  category: NotificationItem['category'];
  title: string;
  body: string;
  targetSection?: NotificationItem['targetSection'];
  targetId?: string;
  dedupeKey?: string;
}): Promise<NotificationItem> {
  const id = input.dedupeKey
    ? notificationDedupeId(input.businessId, input.dedupeKey)
    : `notif_${Date.now()}_${randomHex(4)}`;
  if (input.dedupeKey) {
    const existing = await getServerDoc<NotificationItem>(STORE_NOTIFICATIONS_COLLECTION, id);
    if (existing && existing.id) return existing;
  }
  const item: NotificationItem = {
    id,
    businessId: input.businessId,
    category: input.category,
    title: input.title,
    body: input.body,
    read: false,
    createdAt: new Date().toISOString(),
    ...(input.targetSection ? { targetSection: input.targetSection } : {}),
    ...(input.targetId ? { targetId: input.targetId } : {}),
    ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
  };
  await setServerDoc(STORE_NOTIFICATIONS_COLLECTION, item.id, item);
  return item;
}

/**
 * Marks one or all persistent store notifications as read.
 * Without an id, every unread notification for the store is marked read.
 */
export async function markStoreNotificationRead(
  businessId: string,
  id?: string
): Promise<number> {
  const rows = await listServerCollection<NotificationItem>(STORE_NOTIFICATIONS_COLLECTION);
  let updated = 0;
  for (const row of rows) {
    const item = row.data;
    if (!item || item.businessId !== businessId) continue;
    if (id && item.id !== id) continue;
    if (item.read) continue;
    await setServerDoc(STORE_NOTIFICATIONS_COLLECTION, item.id, { ...item, read: true });
    updated += 1;
  }
  return updated;
}

export async function listStoreNotifications(businessId: string): Promise<NotificationItem[]> {
  const rows = await listServerCollection<NotificationItem>(STORE_NOTIFICATIONS_COLLECTION);
  return rows
    .map((r) => r.data)
    .filter((n) => n.businessId === businessId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/** Deletes one notification only when it belongs to the given store. */
export async function deleteStoreNotification(businessId: string, id: string): Promise<boolean> {
  const cleanId = id.trim();
  if (!businessId || !cleanId) return false;
  const existing = await getServerDoc<NotificationItem>(STORE_NOTIFICATIONS_COLLECTION, cleanId);
  if (!existing || existing.businessId !== businessId) return false;
  await deleteServerDoc(STORE_NOTIFICATIONS_COLLECTION, cleanId);
  return true;
}

export function computeTrialExpiryStatus(sub: BusinessSubscriptionRecord): {
  trialExpiringSoon: boolean;
  hoursRemaining: number;
  daysRemaining: number;
  isExpired: boolean;
} {
  const nowMs = Date.now();
  const expiryMs = new Date(sub.expiresAt).getTime();
  const diffMs = expiryMs - nowMs;
  const hoursRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60)));
  const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const isExpired = sub.status === 'expired' || (diffMs <= 0 && sub.status !== 'pending_payment');
  const trialExpiringSoon = sub.status === 'trialing' && diffMs > 0 && hoursRemaining <= 48;
  return { trialExpiringSoon, hoursRemaining, daysRemaining, isExpired };
}

// ── Subscriptions API ───────────────────────────────────────────────────────
export async function getAllSubscriptions(): Promise<BusinessSubscriptionRecord[]> {
  const rows = await listServerCollection<BusinessSubscriptionRecord>(SUBSCRIPTIONS_COLLECTION);
  return rows.map((r) => r.data);
}

export async function getBusinessSubscription(
  businessId: string,
  opts?: { ownerId?: string; ownerEmail?: string; businessName?: string }
): Promise<BusinessSubscriptionRecord> {
  const found = await getServerDoc<BusinessSubscriptionRecord>(SUBSCRIPTIONS_COLLECTION, businessId);
  if (found) {
    if (await isAdminOwnedBusiness({ ownerId: found.ownerId, ownerEmail: found.ownerEmail }, opts)) {
      return buildAdminBypassSubscription(found);
    }
    const nowMs = Date.now();
    const expiry = new Date(found.expiresAt).getTime();
    if ((found.status === 'active' || found.status === 'trialing') && nowMs > expiry) {
      found.status = 'expired';
      found.updatedAt = new Date().toISOString();
      await setServerDoc(SUBSCRIPTIONS_COLLECTION, businessId, found);
      await recordSubscriptionHistory({
        businessId: found.businessId,
        eventType: 'expired',
        planId: found.planId,
        planName: found.planName,
        status: 'expired',
        notes: 'Subscription period ended; store data preserved safely.',
      });
    }
    // Keep the client Firestore subscription record in sync with the server so
    // the two stores never disagree (the server is the source of truth).
    void (async () => {
      try {
        const clientRecord = await getServerDoc<BusinessSubscriptionRecord>(
          'businessSubscriptions',
          businessId
        );
        if (
          clientRecord &&
          (clientRecord.status !== found.status ||
            clientRecord.expiresAt !== found.expiresAt ||
            clientRecord.planId !== found.planId)
        ) {
          await setServerDoc('businessSubscriptions', businessId, found);
        }
      } catch {
        // Best effort: never block subscription reads on client sync.
      }
    })();
    return found;
  }

  const regBiz = await getServerDoc<RegisteredBusinessRecord>(BUSINESSES_COLLECTION, businessId);
  const resolvedOwnerId = opts?.ownerId || regBiz?.ownerId || 'unknown';
  const resolvedOwnerEmail = opts?.ownerEmail || regBiz?.ownerEmail || '';
  const resolvedBizName =
    opts?.businessName || regBiz?.name || `Store #${businessId.slice(0, 8)}`;

  const now = new Date();

  const starter: BusinessSubscriptionRecord = {
    id: `sub_${businessId}`,
    businessId,
    businessName: resolvedBizName,
    ownerId: resolvedOwnerId,
    ownerEmail: resolvedOwnerEmail,
    planId: 'free',
    planName: 'Free Starter',
    status: 'pending_payment',
    billingCycle: 'monthly',
    startDate: now.toISOString(),
    expiresAt: now.toISOString(),
    pricePaid: 0,
    currency: regBiz?.currency || 'DZD',
    autoRenew: false,
    trialUsed: false,
    trialDurationDays: 0,
    notes: 'Subscription pending payment. Choose a plan to activate this store.',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };

  await setServerDoc(SUBSCRIPTIONS_COLLECTION, businessId, starter);
  await recordSubscriptionHistory({
    businessId,
    eventType: 'created',
    planId: starter.planId,
    planName: starter.planName,
    status: starter.status,
    actorEmail: resolvedOwnerEmail || undefined,
    notes: starter.notes,
  });

  if (
    await isAdminOwnedBusiness(
      { ownerId: resolvedOwnerId, ownerEmail: resolvedOwnerEmail },
      opts
    )
  ) {
    return buildAdminBypassSubscription(starter);
  }

  return starter;
}

export async function updateSubscriptionRecord(sub: BusinessSubscriptionRecord): Promise<void> {
  const existing = await getServerDoc<BusinessSubscriptionRecord>(
    SUBSCRIPTIONS_COLLECTION,
    sub.businessId
  );
  const next: BusinessSubscriptionRecord = existing
    ? { ...existing, ...sub, updatedAt: new Date().toISOString() }
    : sub;
  await setServerDoc(SUBSCRIPTIONS_COLLECTION, sub.businessId, next);
}

export async function activateSubscriptionManual(params: {
  businessId: string;
  businessName?: string;
  ownerEmail?: string;
  planId: string;
  durationDays?: number;
  billingCycle?: 'monthly' | 'yearly';
  /** Set only for an explicit extension. Otherwise the new period starts now. */
  explicitExtension?: boolean;
  adminEmail: string;
  adminUid: string;
  notes?: string;
}): Promise<BusinessSubscriptionRecord> {
  const [plans, existing] = await Promise.all([
    getAllPlans(),
    getServerDoc<BusinessSubscriptionRecord>(SUBSCRIPTIONS_COLLECTION, params.businessId),
  ]);
  const plan = plans.find((p) => p.id === params.planId) || plans[0];
  const duration =
    params.durationDays || (params.billingCycle === 'yearly' ? 365 : plan.durationDays || 30);
  const now = new Date();
  const isRenewal = Boolean(
    existing && (existing.status === 'active' || existing.status === 'expired' || existing.status === 'cancelled')
  );
  const existingExpiryMs = existing ? new Date(existing.expiresAt).getTime() : 0;
  // Days stack only when the caller explicitly asks for an extension.
  // Regular activation or renewal starts a fresh period from now.
  const startBaseMs =
    params.explicitExtension === true &&
    existing?.status === 'active' &&
    existingExpiryMs > now.getTime()
      ? existingExpiryMs
      : now.getTime();
  const expiresAt = new Date(startBaseMs + duration * 24 * 60 * 60 * 1000);

  const subRecord: BusinessSubscriptionRecord = {
    id: existing?.id || `sub_${params.businessId}`,
    businessId: params.businessId,
    businessName:
      params.businessName || existing?.businessName || `Store #${params.businessId.slice(0, 8)}`,
    ownerId: existing?.ownerId || 'admin_assigned',
    ownerEmail: params.ownerEmail || existing?.ownerEmail || '',
    planId: plan.id,
    planName: plan.name,
    status: 'active',
    billingCycle: params.billingCycle || 'monthly',
    startDate: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    pricePaid: params.billingCycle === 'yearly' ? plan.priceYearly : plan.priceMonthly,
    currency: plan.currency,
    autoRenew: false,
    cancelledAt: undefined,
    cancelReason: undefined,
    suspendedReason: undefined,
    notes: params.notes || `Activated manually by ${params.adminEmail}`,
    createdAt: existing?.createdAt || now.toISOString(),
    updatedAt: now.toISOString(),
  };

  await updateSubscriptionRecord(subRecord);
  // Keep the client Firestore record aligned with the authoritative server record.
  await setServerDoc('businessSubscriptions', params.businessId, subRecord).catch(() => {});

  await recordSubscriptionHistory({
    businessId: params.businessId,
    eventType: isRenewal ? 'renewed' : 'activated',
    planId: plan.id,
    planName: plan.name,
    status: 'active',
    amount: subRecord.pricePaid,
    currency: subRecord.currency,
    actorEmail: params.adminEmail,
    notes: subRecord.notes,
  });

  await recordAuditLog({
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

  await recordSubscriptionHistory({
    businessId: params.businessId,
    eventType:
      params.status === 'suspended'
        ? 'suspended'
        : params.status === 'cancelled'
        ? 'cancelled'
        : params.status === 'expired'
        ? 'expired'
        : params.extendDays && params.extendDays > 0
        ? 'renewed'
        : 'reactivated',
    planId: sub.planId,
    planName: sub.planName,
    status: sub.status,
    actorEmail: params.adminEmail,
    notes: params.reason || (params.extendDays ? `Extended by ${params.extendDays} days` : undefined),
  });

  await recordAuditLog({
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

export async function cancelBusinessSubscription(params: {
  businessId: string;
  actorEmail: string;
  actorUid: string;
  reason?: string;
}): Promise<BusinessSubscriptionRecord> {
  const sub = await getBusinessSubscription(params.businessId);
  const nowIso = new Date().toISOString();
  sub.status = 'cancelled';
  sub.autoRenew = false;
  sub.cancelledAt = nowIso;
  sub.cancelReason = params.reason?.trim() || 'Cancelled by store owner.';
  sub.updatedAt = nowIso;
  await updateSubscriptionRecord(sub);

  await recordSubscriptionHistory({
    businessId: params.businessId,
    eventType: 'cancelled',
    planId: sub.planId,
    planName: sub.planName,
    status: 'cancelled',
    actorEmail: params.actorEmail,
    notes: sub.cancelReason,
  });

  await createStoreNotification({
    businessId: params.businessId,
    category: 'subscription',
    title: 'Subscription Cancelled',
    body: `Your "${sub.planName}" subscription has been cancelled. All products, orders, and conversations remain safely preserved.`,
  });

  await recordAuditLog({
    adminEmail: params.actorEmail,
    adminUid: params.actorUid,
    action: 'SUBSCRIPTION_CANCELLED',
    targetType: 'subscription',
    targetId: sub.id,
    targetName: sub.businessName,
    details: `Cancelled subscription for business ${params.businessId}. Reason: ${sub.cancelReason}`,
  });

  return sub;
}

// ── Dynamic Payment Instructions (Admin-Configured, No Fake Accounts) ───────
export async function getPaymentInstructions(): Promise<PaymentInstructionsConfig> {
  const existing = await getServerDoc<PaymentInstructionsConfig>(
    PLATFORM_CONFIG_COLLECTION,
    PAYMENT_INSTRUCTIONS_DOC_ID
  );
  if (existing) {
    return existing;
  }
  return {
    beneficiaryName: '',
    ccpAccount: '',
    ccpKey: '',
    ripBaridiMob: '',
    bankDetails: '',
    contactPhone: '',
    contactEmail: '',
    instructionsAr:
      'يرجى تحويل مبلغ الخطة المختارة إلى بيانات الحساب الظاهرة أعلاه ثم رفع إثبات الدفع ورقم المرجع. تتم المراجعة والتفعيل يدوياً خلال 24 إلى 48 ساعة.',
    instructionsFr:
      'Veuillez effectuer le virement selon les coordonnées ci-dessus puis soumettre votre justificatif et référence. Vérification et activation manuelles sous 24 à 48 heures.',
    instructionsEn:
      'Please transfer the selected plan amount using the official details above, then submit your payment proof and reference number. Manual verification and activation take 24 to 48 hours.',
    reviewTimeNotice: '24-48h',
    configured: false,
    updatedAt: new Date(0).toISOString(),
  };
}

export async function savePaymentInstructions(
  input: Partial<PaymentInstructionsConfig>,
  adminEmail: string,
  adminUid: string
): Promise<PaymentInstructionsConfig> {
  const current = await getPaymentInstructions();
  const next: PaymentInstructionsConfig = {
    beneficiaryName: (input.beneficiaryName ?? current.beneficiaryName).trim(),
    ccpAccount: (input.ccpAccount ?? current.ccpAccount).trim(),
    ccpKey: (input.ccpKey ?? current.ccpKey).trim(),
    ripBaridiMob: (input.ripBaridiMob ?? current.ripBaridiMob).trim(),
    bankDetails: (input.bankDetails ?? current.bankDetails).trim(),
    contactPhone: (input.contactPhone ?? current.contactPhone).trim(),
    contactEmail: (input.contactEmail ?? current.contactEmail).trim(),
    instructionsAr: (input.instructionsAr ?? current.instructionsAr).trim(),
    instructionsFr: (input.instructionsFr ?? current.instructionsFr).trim(),
    instructionsEn: (input.instructionsEn ?? current.instructionsEn).trim(),
    reviewTimeNotice: (input.reviewTimeNotice ?? current.reviewTimeNotice ?? '24-48h').trim(),
    configured: Boolean(
      (input.ripBaridiMob ?? current.ripBaridiMob).trim() ||
        (input.ccpAccount ?? current.ccpAccount).trim() ||
        (input.bankDetails ?? current.bankDetails).trim()
    ),
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail,
  };
  await setServerDoc(PLATFORM_CONFIG_COLLECTION, PAYMENT_INSTRUCTIONS_DOC_ID, next);
  await recordAuditLog({
    adminEmail,
    adminUid,
    action: 'UPDATE_PAYMENT_INSTRUCTIONS',
    targetType: 'system',
    targetId: PAYMENT_INSTRUCTIONS_DOC_ID,
    details: `Updated platform manual payment instructions (configured=${next.configured}) by ${adminEmail}`,
  });
  return next;
}

// ── Payment Proof Validation & Requests API ─────────────────────────────────
const ALLOWED_PROOF_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/pdf',
]);
const MAX_PROOF_BASE64_LENGTH = 1_400_000; // ~1MB binary limit

export function validatePaymentProofData(proofData?: string): { ok: boolean; error?: string } {
  if (!proofData) return { ok: true };
  const trimmed = proofData.trim();
  const match = /^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: 'Payment proof must be a valid base64 PNG, JPEG, WebP, or PDF file.',
    };
  }
  const mime = match[1].toLowerCase();
  const b64 = match[2];
  if (!ALLOWED_PROOF_MIME.has(mime)) {
    return {
      ok: false,
      error: `Unsupported receipt format "${mime}". Allowed types: PNG, JPEG, WebP, PDF.`,
    };
  }
  if (b64.length > MAX_PROOF_BASE64_LENGTH) {
    return {
      ok: false,
      error: 'Payment proof exceeds maximum 1MB encoded size.',
    };
  }

  let prefix = '';
  try {
    prefix = atob(b64.slice(0, 24));
  } catch {
    return { ok: false, error: 'Payment proof contains invalid base64 data.' };
  }

  const isPng =
    prefix.length >= 4 &&
    prefix.charCodeAt(0) === 0x89 &&
    prefix.charCodeAt(1) === 0x50 &&
    prefix.charCodeAt(2) === 0x4e &&
    prefix.charCodeAt(3) === 0x47;
  const isJpeg =
    prefix.length >= 3 &&
    prefix.charCodeAt(0) === 0xff &&
    prefix.charCodeAt(1) === 0xd8 &&
    prefix.charCodeAt(2) === 0xff;
  const isWebp =
    prefix.length >= 12 && prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP';
  const isPdf = prefix.startsWith('%PDF-');

  if (mime === 'image/png' && !isPng) {
    return { ok: false, error: 'PNG file signature check failed.' };
  }
  if ((mime === 'image/jpeg' || mime === 'image/jpg') && !isJpeg) {
    return { ok: false, error: 'JPEG file signature check failed.' };
  }
  if (mime === 'image/webp' && !isWebp) {
    return { ok: false, error: 'WebP file signature check failed.' };
  }
  if (mime === 'application/pdf' && !isPdf) {
    return { ok: false, error: 'PDF file signature check failed.' };
  }

  return { ok: true };
}

export async function getAllPaymentRequests(): Promise<PaymentRequest[]> {
  const serverRows = await listServerCollection<PaymentRequest>(PAYMENT_REQUESTS_COLLECTION);
  const clientRows = await listServerCollection<PaymentRequest>(CLIENT_PAYMENT_REQUESTS_COLLECTION);
  const merged = new Map<string, PaymentRequest>();
  for (const row of serverRows) merged.set(row.data.id || row.id, row.data);
  for (const row of clientRows) merged.set(row.data.id || row.id, row.data);
  return Array.from(merged.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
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
  const proofCheck = validatePaymentProofData(params.proofData);
  if (!proofCheck.ok) {
    throw new Error(proofCheck.error || 'Invalid payment proof file.');
  }

  const normalizedRef = (params.referenceNumber || '').trim();
  if (normalizedRef && normalizedRef.length < 4) {
    throw new Error('Transaction reference number must be at least 4 characters.');
  }

  const existingRequests = await getAllPaymentRequests();
  const hasPendingForBusiness = existingRequests.some(
    (r) =>
      r.businessId === params.businessId &&
      (r.status === 'PENDING' || r.status === 'PAYMENT_SUBMITTED' || r.status === 'UNDER_REVIEW')
  );
  if (hasPendingForBusiness) {
    throw new Error(
      'You already have a pending payment request under review for this store. Please wait for review or cancel it first.'
    );
  }

  if (normalizedRef) {
    const duplicateRef = existingRequests.find(
      (r) =>
        r.referenceNumber &&
        r.referenceNumber.trim().toLowerCase() === normalizedRef.toLowerCase() &&
        r.status !== 'REJECTED' &&
        r.status !== 'CANCELLED' &&
        r.status !== 'EXPIRED'
    );
    if (duplicateRef) {
      throw new Error(
        `Transaction reference "${normalizedRef}" has already been submitted and cannot be reused.`
      );
    }
  }

  const plans = await getAllPlans();
  const plan = plans.find((p) => p.id === params.planId) || plans[1] || plans[0];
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
    referenceNumber: normalizedRef || undefined,
    customerNotes: params.customerNotes,
    createdAt: now,
    updatedAt: now,
  };

  await setServerDoc(PAYMENT_REQUESTS_COLLECTION, req.id, req);

  const currentSub = await getBusinessSubscription(params.businessId, {
    ownerId: params.ownerId,
    ownerEmail: params.ownerEmail,
    businessName: params.businessName,
  });
  if (currentSub.status !== 'active') {
    currentSub.status = 'payment_submitted';
    currentSub.pendingPaymentRequestId = req.id;
    currentSub.updatedAt = now;
    await updateSubscriptionRecord(currentSub);
  } else {
    currentSub.pendingPaymentRequestId = req.id;
    currentSub.updatedAt = now;
    await updateSubscriptionRecord(currentSub);
  }

  return req;
}

export async function reviewPaymentRequest(params: {
  requestId: string;
  status: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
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
  // A payment request can live in either the server-scoped collection
  // (serverPaymentRequests) or the client-created Firestore collection
  // (paymentRequests). The admin dashboard merges both, so review must look in
  // both and update the collection where the request actually exists.
  let sourceCollection = PAYMENT_REQUESTS_COLLECTION;
  let req = await getServerDoc<PaymentRequest>(PAYMENT_REQUESTS_COLLECTION, params.requestId);
  if (!req) {
    req = await getServerDoc<PaymentRequest>(CLIENT_PAYMENT_REQUESTS_COLLECTION, params.requestId);
    if (req) sourceCollection = CLIENT_PAYMENT_REQUESTS_COLLECTION;
  }
  if (!req) {
    return { ok: false, error: 'Payment request not found.' };
  }

  if (req.status === 'APPROVED' && params.status === 'APPROVED') {
    return {
      ok: false,
      error: 'Payment request has already been approved and cannot be approved twice.',
    };
  }

  if (
    (req.status === 'REJECTED' || req.status === 'CANCELLED' || req.status === 'EXPIRED') &&
    params.status === 'APPROVED'
  ) {
    return {
      ok: false,
      error: `Cannot approve a payment request that is already "${req.status}". Ask the store owner to submit a new request.`,
    };
  }

  if (
    req.ownerId &&
    req.ownerId !== 'unknown' &&
    params.adminUid &&
    params.adminUid !== 'admin' &&
    req.ownerId === params.adminUid
  ) {
    return {
      ok: false,
      error: 'Security policy: An administrator cannot self-approve their own store payment request.',
    };
  }

  const previousStatus = req.status;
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
      notes: `Approved payment request ${req.id}. Ref: ${req.referenceNumber || 'N/A'}. ${params.adminNotes || ''}`,
    });
    req.activatedSubscriptionId = activatedSub.id;
    const regBizForLang = await getServerDoc<RegisteredBusinessRecord>(
      BUSINESSES_COLLECTION,
      req.businessId
    ).catch(() => null);
    const businessLang: Language =
      regBizForLang?.language === 'fr' || regBizForLang?.language === 'en'
        ? (regBizForLang.language as Language)
        : 'ar';
    const approvedTitle =
      businessLang === 'ar'
        ? 'تم تأكيد الدفع وتفعيل الاشتراك'
        : businessLang === 'fr'
        ? 'Paiement approuvé'
        : 'Subscription Payment Approved';
    const approvedBody =
      businessLang === 'ar'
        ? `تمت الموافقة على دفعك لباقة "${req.planName}" (${req.amount} ${req.currency}). الاشتراك فعال حتى ${new Date(
            activatedSub.expiresAt
          ).toLocaleDateString()}.`
        : businessLang === 'fr'
        ? `Votre paiement pour "${req.planName}" (${req.amount} ${req.currency}) a été approuvé. L'abonnement est actif jusqu'au ${new Date(
            activatedSub.expiresAt
          ).toLocaleDateString()}.`
        : `Your payment for "${req.planName}" (${req.amount} ${req.currency}) was approved. Plan is active until ${new Date(
            activatedSub.expiresAt
          ).toLocaleDateString()}.`;
    await createStoreNotification({
      businessId: req.businessId,
      category: 'subscription',
      title: approvedTitle,
      body: approvedBody,
    });
  } else if (params.status === 'UNDER_REVIEW') {
    const sub = await getBusinessSubscription(req.businessId);
    if (sub.status !== 'active') {
      sub.status = 'under_review';
      sub.updatedAt = now;
      await updateSubscriptionRecord(sub);
    }
    activatedSub = sub;
      await setServerDoc('businessSubscriptions', req.businessId, sub).catch(() => {});
  } else if (params.status === 'REJECTED') {
    const sub = await getBusinessSubscription(req.businessId);
    if (sub.status === 'payment_submitted' || sub.status === 'under_review') {
      sub.status = 'pending_payment';
      sub.notes = params.adminNotes || 'Payment proof rejected; please resubmit.';
      sub.updatedAt = now;
      await updateSubscriptionRecord(sub);
    }
    activatedSub = sub;
    await setServerDoc('businessSubscriptions', req.businessId, sub).catch(() => {});
    const regBizForReject = await getServerDoc<RegisteredBusinessRecord>(
      BUSINESSES_COLLECTION,
      req.businessId
    ).catch(() => null);
    const rejectLang: Language =
      regBizForReject?.language === 'fr' || regBizForReject?.language === 'en'
        ? (regBizForReject.language as Language)
        : 'ar';
    const rejectedTitle =
      rejectLang === 'ar'
        ? 'تم رفض إثبات الدفع'
        : rejectLang === 'fr'
        ? 'Paiement refusé'
        : 'Payment Proof Rejected';
    const rejectedReason =
      params.adminNotes ||
      (rejectLang === 'ar'
        ? 'يرجى رفع إيصال تحويل صالح ورقم مرجع.'
        : rejectLang === 'fr'
        ? 'Veuillez téléverser un reçu de virement valide et une référence.'
        : 'Please upload a valid transfer receipt and transaction reference.');
    const rejectedBody =
      rejectLang === 'ar'
        ? `تم رفض طلب الدفع لباقة "${req.planName}". السبب: ${rejectedReason}`
        : rejectLang === 'fr'
        ? `Votre demande de paiement pour "${req.planName}" a été refusée. Motif : ${rejectedReason}`
        : `Your payment request for "${req.planName}" was rejected. Reason: ${rejectedReason}`;
    await createStoreNotification({
      businessId: req.businessId,
      category: 'subscription',
      title: rejectedTitle,
      body: rejectedBody,
    });
  }

  await setServerDoc(sourceCollection, req.id, req);

  await recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: `PAYMENT_${params.status}`,
    targetType: 'payment_request',
    targetId: req.id,
    targetName: req.businessName,
    details: `${params.status} payment request ${req.id} (previousStatus=${previousStatus}, newStatus=${params.status}, adminUid=${params.adminUid}${
      activatedSub ? `, activatedAt=${activatedSub.startDate}, expiresAt=${activatedSub.expiresAt}` : ''
    }) for ${req.businessName} (${req.amount} ${req.currency}, plan: ${req.planName}). Notes: ${
      params.adminNotes || 'None'
    }`,
  });

  return { ok: true, request: req, subscription: activatedSub };
}

// ── Users & Businesses Registry API ─────────────────────────────────────────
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

  const record: RegisteredBusinessRecord = existing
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

  await setServerDoc(BUSINESSES_COLLECTION, business.id, record);
}

export async function getRegisteredBusiness(
  businessId: string
): Promise<RegisteredBusinessRecord | undefined> {
  const doc = await getServerDoc<RegisteredBusinessRecord>(BUSINESSES_COLLECTION, businessId);
  return doc || undefined;
}

export async function getAllRegisteredBusinesses(): Promise<
  Array<RegisteredBusinessRecord & { subscription?: BusinessSubscriptionRecord }>
> {
  const [rows, subscriptions] = await Promise.all([
    listServerCollection<RegisteredBusinessRecord>(BUSINESSES_COLLECTION),
    getAllSubscriptions(),
  ]);
  const subByBusinessId = new Map(subscriptions.map((s) => [s.businessId, s]));
  return rows
    .map((r) => r.data)
    .filter((b) => Boolean(b?.id))
    .map((b) => ({ ...b, subscription: subByBusinessId.get(b.id) }))
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function listBusinessesByOwner(
  uid: string,
  email?: string
): Promise<RegisteredBusinessRecord[]> {
  const cleanUid = (uid || '').trim();
  const cleanEmail = (email || '').trim().toLowerCase();
  const rows = await listServerCollection<RegisteredBusinessRecord>(BUSINESSES_COLLECTION);
  const matched = rows
    .map((r) => r.data)
    .filter(
      (b) =>
        Boolean(b?.id) &&
        ((cleanUid && b.ownerId === cleanUid) ||
          (cleanEmail && (b.ownerEmail || '').trim().toLowerCase() === cleanEmail))
    );
  if (matched.length > 0) {
    return matched;
  }

  const supabase = getSupabaseAdmin();
  if (supabase && cleanUid) {
    try {
      const { data: stores } = await supabase
        .from('stores')
        .select('id, owner_id, name, category, description, language, currency, is_suspended')
        .eq('owner_id', cleanUid)
        .limit(10);
      if (Array.isArray(stores) && stores.length > 0) {
        const now = new Date().toISOString();
        return stores.map((s) => ({
          id: String(s.id),
          ownerId: String(s.owner_id || cleanUid),
          ownerEmail: cleanEmail,
          name: String(s.name || 'Store'),
          category: String(s.category || 'General Store'),
          description: String(s.description || ''),
          language: String(s.language || 'ar'),
          currency: (s.currency as Currency) || 'DZD',
          isSuspended: Boolean(s.is_suspended),
          createdAt: now,
          updatedAt: now,
        }));
      }
    } catch {
      // Non-fatal Supabase lookup fallback
    }
  }

  return [];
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
          await registerOrUpdateBusiness({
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

  if (idToken) {
    const docData = await fetchBusinessDocWithUserToken(businessId, idToken);
    if (docData.ok) {
      const ownerId = docData.ownerId || '';
      if (ownerId && ownerId === uid) {
        await registerOrUpdateBusiness({
          id: businessId,
          ownerId: uid,
          ownerEmail: email,
          name: docData.name || `Store #${businessId.slice(0, 8)}`,
          category: docData.category || 'General Store',
          description: docData.description || '',
          language: docData.language || 'ar',
          currency: (docData.currency as Currency) || 'DZD',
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
    details: `${params.suspended ? 'Suspended' : 'Reactivated'} business ${b.name} (${b.id}). Reason: ${params.reason || 'No reason provided'}`,
  });

  return { ok: true, business: b };
}

export async function registerOrUpdateUser(user: {
  uid: string;
  email: string;
  displayName?: string;
  preferredLanguage?: 'ar' | 'fr' | 'en';
}): Promise<void> {
  const now = new Date().toISOString();
  const cleanEmail = (user.email || '').toLowerCase();
  let existing = await getServerDoc<UserAccountSummary>(USERS_COLLECTION, user.uid);
  if (!existing && cleanEmail) {
    const all = await listServerCollection<UserAccountSummary>(USERS_COLLECTION);
    existing = all.map((r) => r.data).find((u) => u.email === cleanEmail) || null;
  }

  const record: UserAccountSummary = existing
    ? {
        ...existing,
        uid: existing.uid || user.uid,
        email: cleanEmail || existing.email,
        displayName: user.displayName || existing.displayName,
        preferredLanguage: user.preferredLanguage || existing.preferredLanguage,
        lastActiveAt: now,
      }
    : {
        uid: user.uid,
        email: cleanEmail,
        displayName: user.displayName || user.email?.split('@')[0] || 'User',
        preferredLanguage: user.preferredLanguage || 'ar',
        status: 'active',
        role: 'user',
        businessCount: 0,
        businesses: [],
        createdAt: now,
        lastActiveAt: now,
      };

  await setServerDoc(USERS_COLLECTION, record.uid, record);
}

export async function getAllUsersSummary(): Promise<UserAccountSummary[]> {
  const [usersRows, businessesRows, subscriptions] = await Promise.all([
    listServerCollection<UserAccountSummary>(USERS_COLLECTION),
    listServerCollection<RegisteredBusinessRecord>(BUSINESSES_COLLECTION),
    getAllSubscriptions(),
  ]);

  const users = usersRows.map((r) => r.data);
  const businesses = businessesRows.map((r) => r.data);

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

  const businessesRows = await listServerCollection<RegisteredBusinessRecord>(BUSINESSES_COLLECTION);
  const businesses = businessesRows.map((r) => r.data);
  let affectedBusinesses = 0;

  for (const b of businesses) {
    if (b.ownerId === u.uid || b.ownerEmail === u.email) {
      b.isSuspended = params.status !== 'active';
      b.suspendedReason = params.reason || `Owner account ${params.status}`;
      affectedBusinesses += 1;
      await setServerDoc(BUSINESSES_COLLECTION, b.id, b);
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
    details: `Updated user ${u.email} status to ${params.status}. Reason: ${params.reason || 'None'}. Affected businesses: ${affectedBusinesses}`,
  });

  return { ok: true, user: u };
}

// ── Admin Roles & Access Management ─────────────────────────────────────────
export async function getAllAdminRoles(): Promise<AdminUserRecord[]> {
  const rows = await listServerCollection<AdminUserRecord>(ADMIN_ROLES_COLLECTION);
  const list = rows.map((r) => r.data);
  const superAdminEnv = getEnvVar('SUPER_ADMIN_EMAIL')?.trim().toLowerCase();
  const defaultEmails = ['ramimc679@gmail.com', 'ramibusnes@gmail.com', 'islambosnaa1@gmail.com'];
  if (superAdminEnv) defaultEmails.unshift(superAdminEnv);

  const now = new Date().toISOString();
  const created: AdminUserRecord[] = [];
  for (const email of defaultEmails) {
    if (!list.some((a) => a.email.toLowerCase() === email)) {
      const rec: AdminUserRecord = {
        uid: `admin_${randomHex(6)}`,
        email,
        displayName: email.split('@')[0],
        role: 'super_admin',
        status: 'active',
        grantedBy: 'system_bootstrap',
        grantedAt: now,
      };
      list.push(rec);
      created.push(rec);
    }
  }
  if (created.length > 0) {
    await Promise.all(created.map((rec) => setServerDoc(ADMIN_ROLES_COLLECTION, rec.email.toLowerCase(), rec)));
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
    await setServerDoc(ADMIN_ROLES_COLLECTION, cleanEmail, existing);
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

  await setServerDoc(ADMIN_ROLES_COLLECTION, cleanEmail, newAdmin);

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
  if (cleanEmail === superAdminEnv || cleanEmail === 'ramimc679@gmail.com') {
    return { ok: false, error: 'Cannot revoke primary Super Administrator.' };
  }

  const existing = await getServerDoc<AdminUserRecord>(ADMIN_ROLES_COLLECTION, cleanEmail);
  if (!existing) {
    return { ok: false, error: 'Admin not found.' };
  }

  await deleteServerDoc(ADMIN_ROLES_COLLECTION, cleanEmail);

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
  const existingLock = await getServerDoc<BootstrapLockDoc>(
    PLATFORM_CONFIG_COLLECTION,
    BOOTSTRAP_LOCK_DOC_ID
  );
  if (existingLock?.locked) {
    return {
      ok: false,
      error: 'Super Admin bootstrap is permanently locked.',
    };
  }

  const cleanEmail = params.email.trim().toLowerCase();
  const configuredSuperEmail = getEnvVar('SUPER_ADMIN_EMAIL')?.trim().toLowerCase();
  const configuredSecret = getEnvVar('SUPER_ADMIN_BOOTSTRAP_SECRET')?.trim();

  const isConfiguredEmail =
    (configuredSuperEmail && cleanEmail === configuredSuperEmail) ||
    cleanEmail === 'ramimc679@gmail.com' ||
    cleanEmail === 'ramibusnes@gmail.com' ||
    cleanEmail === 'islambosnaa1@gmail.com';

  const isSecretMatch = Boolean(
    configuredSecret && params.bootstrapSecret && params.bootstrapSecret.trim() === configuredSecret
  );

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

  await setServerDoc<BootstrapLockDoc>(PLATFORM_CONFIG_COLLECTION, BOOTSTRAP_LOCK_DOC_ID, {
    locked: true,
    bootstrappedByEmail: cleanEmail,
    bootstrappedByUid: params.uid,
    lockedAt: new Date().toISOString(),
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

  await setServerDoc(AUDIT_LOGS_COLLECTION, entry.id, entry);
  return entry;
}

export async function getAdminAuditLogs(limit = 100): Promise<AdminAuditLog[]> {
  const rows = await listServerCollection<AdminAuditLog>(AUDIT_LOGS_COLLECTION);
  return rows
    .map((r) => r.data)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limit);
}

// ── Dashboard Real Statistics Aggregation ───────────────────────────────────
export async function getAdminDashboardStats(): Promise<AdminDashboardStats> {
  const [usersRows, businessesRows, subscriptions, paymentRequests, platformAiStatus, aiUsage] =
    await Promise.all([
      listServerCollection<UserAccountSummary>(USERS_COLLECTION),
      listServerCollection<RegisteredBusinessRecord>(BUSINESSES_COLLECTION),
      getAllSubscriptions(),
      getAllPaymentRequests(),
      getStorePlatformAiStatus('admin_stats'),
      getAdminAiUsageSummary().catch(() => null),
    ]);

  const users = usersRows.map((r) => r.data);
  const businesses = businessesRows.map((r) => r.data);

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
    } else if (
      p.status === 'PENDING' ||
      p.status === 'PAYMENT_SUBMITTED' ||
      p.status === 'UNDER_REVIEW'
    ) {
      pendingPayments += 1;
    }
  }

  const activeBiz = businesses.filter((b) => !b.isSuspended).length;
  const suspendedBiz = businesses.filter((b) => b.isSuspended).length;

  return {
    totalUsers: users.length,
    totalBusinesses: businesses.length,
    activeBusinesses: activeBiz,
    suspendedBusinesses: suspendedBiz,
    activeSubscriptions: activeSubs,
    expiredSubscriptions: expiredSubs,
    trialingSubscriptions: trialingSubs,
    pendingPaymentRequests: pendingPayments,
    totalRevenue,
    currency: 'DZD',
    platformAiAvailable: platformAiStatus.aiAvailable,
    totalAiRequests24h: aiUsage?.requests24h ?? 0,
    totalAiTokens24h: aiUsage?.tokens24h ?? 0,
  };
}

// ── Subscription Permission & Plan Quota Enforcer ───────────────────────────
export interface SubscriptionQuotaMetrics {
  currentProductCount?: number;
  currentTeamCount?: number;
  currentChannelCount?: number;
  activeConversationsCount?: number;
  requestedAiFeature?: 'auto_reply' | 'suggested_reply' | 'order_extraction' | 'advanced_ai' | string;
  // Activation test conversations verify the AI employee during setup and must not be
  // blocked by the store's plan daily/monthly quota.
  skipAiQuotaGate?: boolean;
  dailyAiUsed?: number;
  monthlyAiUsed?: number;
}

export interface SubscriptionEnforcementCheck {
  allowed: boolean;
  httpStatus?: number;
  reasonCode?: string;
  errorMessage?: string;
  planName?: string;
  limits?: SubscriptionPlan['aiLimits'];
  usage?: {
    dailyUsed: number;
    dailyLimit: number;
    monthlyUsed: number;
    monthlyLimit: number;
  };
}

export async function enforceBusinessSubscription(
  businessId: string,
  feature:
    | 'ai_reply'
    | 'add_product'
    | 'add_team_member'
    | 'channel_connect'
    | 'active_conversation',
  metrics?: SubscriptionQuotaMetrics
): Promise<SubscriptionEnforcementCheck> {
  const b = await getServerDoc<RegisteredBusinessRecord>(BUSINESSES_COLLECTION, businessId);
  if (b?.isSuspended) {
    return {
      allowed: false,
      httpStatus: 403,
      reasonCode: 'BUSINESS_SUSPENDED',
      errorMessage: `This business account has been suspended by platform administration (${b.suspendedReason || 'Policy violation'}). Data remains safe. Contact support for assistance.`,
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
      errorMessage: `Subscription is suspended (${sub.suspendedReason || 'Admin action'}). Please review your account in Billing & Subscriptions.`,
    };
  }

  const adminOwned = sub.planId === ADMIN_BYPASS_PLAN_ID || (await isAdminOwnedBusiness(b));
  if (adminOwned) {
    const counters = await getBusinessAiUsageCounters(businessId);
    return {
      allowed: true,
      planName: ADMIN_BYPASS_PLAN_NAME,
      limits: getAdminBypassPlan().aiLimits,
      usage: {
        dailyUsed:
          typeof metrics?.dailyAiUsed === 'number' ? metrics.dailyAiUsed : counters.dailyUsed,
        dailyLimit: -1,
        monthlyUsed:
          typeof metrics?.monthlyAiUsed === 'number' ? metrics.monthlyAiUsed : counters.monthlyUsed,
        monthlyLimit: -1,
      },
    };
  }

  if (sub.status === 'cancelled') {
    return {
      allowed: false,
      httpStatus: 402,
      reasonCode: 'SUBSCRIPTION_CANCELLED',
      errorMessage: `Your "${sub.planName}" subscription has been cancelled. Renew or upgrade a plan to re-enable automated AI and expansion quotas. All store records remain intact.`,
      planName: sub.planName,
    };
  }

  if (
    sub.status === 'pending_payment' ||
    sub.status === 'payment_submitted' ||
    sub.status === 'under_review' ||
    sub.status === 'past_due'
  ) {
    return {
      allowed: false,
      httpStatus: 402,
      reasonCode: 'PAYMENT_REQUIRED',
      errorMessage: `Your store subscription is "${sub.status.replace(/_/g, ' ')}" (${sub.notes || 'Payment required'}). Please complete or await plan activation to unlock this feature. Store data remains safely preserved.`,
      planName: sub.planName,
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

  const counters = await getBusinessAiUsageCounters(businessId);
  const dailyUsed =
    typeof metrics?.dailyAiUsed === 'number' ? metrics.dailyAiUsed : counters.dailyUsed;
  const monthlyUsed =
    typeof metrics?.monthlyAiUsed === 'number' ? metrics.monthlyAiUsed : counters.monthlyUsed;

  const usage = {
    dailyUsed,
    dailyLimit: plan.aiLimits.dailyUsageLimit,
    monthlyUsed,
    monthlyLimit: plan.aiLimits.messagesPerMonth,
  };

  if (feature === 'ai_reply') {
    if (
      metrics?.requestedAiFeature &&
      Array.isArray(plan.aiLimits.allowedFeatures) &&
      plan.aiLimits.allowedFeatures.length > 0 &&
      !plan.aiLimits.allowedFeatures.includes(metrics.requestedAiFeature)
    ) {
      return {
        allowed: false,
        httpStatus: 403,
        reasonCode: 'PLAN_FEATURE_NOT_INCLUDED',
        errorMessage: `Your "${plan.name}" plan does not include "${metrics.requestedAiFeature}". Upgrade your subscription to unlock it.`,
        planName: plan.name,
        limits: plan.aiLimits,
        usage,
      };
    }

    if (
      !metrics?.skipAiQuotaGate &&
      plan.aiLimits.dailyUsageLimit > 0 &&
      dailyUsed >= plan.aiLimits.dailyUsageLimit
    ) {
      return {
        allowed: false,
        httpStatus: 429,
        reasonCode: 'PLAN_DAILY_LIMIT_REACHED',
        errorMessage: `Your "${plan.name}" plan daily AI message limit (${plan.aiLimits.dailyUsageLimit}/day) has been reached. Manual replies remain available.`,
        planName: plan.name,
        limits: plan.aiLimits,
        usage,
      };
    }

    if (
      !metrics?.skipAiQuotaGate &&
      plan.aiLimits.messagesPerMonth > 0 &&
      monthlyUsed >= plan.aiLimits.messagesPerMonth
    ) {
      return {
        allowed: false,
        httpStatus: 429,
        reasonCode: 'PLAN_MONTHLY_LIMIT_REACHED',
        errorMessage: `Your "${plan.name}" plan monthly AI quota (${plan.aiLimits.messagesPerMonth} msgs/mo) is exhausted. Upgrade your plan or wait until next month.`,
        planName: plan.name,
        limits: plan.aiLimits,
        usage,
      };
    }

    if (
      typeof metrics?.activeConversationsCount === 'number' &&
      plan.aiLimits.maxActiveConversations > -1 &&
      metrics.activeConversationsCount >= plan.aiLimits.maxActiveConversations
    ) {
      return {
        allowed: false,
        httpStatus: 402,
        reasonCode: 'PLAN_CONVERSATION_LIMIT_REACHED',
        errorMessage: `Your "${plan.name}" plan limit of ${plan.aiLimits.maxActiveConversations} active conversations has been reached.`,
        planName: plan.name,
        limits: plan.aiLimits,
        usage,
      };
    }
  }

  if (
    feature === 'add_product' &&
    plan.productLimit > -1 &&
    (metrics?.currentProductCount ?? 0) >= plan.productLimit
  ) {
    return {
      allowed: false,
      httpStatus: 402,
      reasonCode: 'PLAN_PRODUCT_LIMIT_REACHED',
      errorMessage: `Your "${plan.name}" plan allows up to ${plan.productLimit} products. Upgrade your plan to add more products.`,
      planName: plan.name,
      limits: plan.aiLimits,
      usage,
    };
  }

  if (
    feature === 'add_team_member' &&
    plan.teamMemberLimit > -1 &&
    (metrics?.currentTeamCount ?? 0) >= plan.teamMemberLimit
  ) {
    return {
      allowed: false,
      httpStatus: 402,
      reasonCode: 'PLAN_TEAM_LIMIT_REACHED',
      errorMessage: `Your "${plan.name}" plan allows up to ${plan.teamMemberLimit} team member(s). Upgrade your plan to invite more teammates.`,
      planName: plan.name,
      limits: plan.aiLimits,
      usage,
    };
  }

  if (
    feature === 'channel_connect' &&
    plan.channelLimit > 0 &&
    (metrics?.currentChannelCount ?? 0) >= plan.channelLimit
  ) {
    return {
      allowed: false,
      httpStatus: 402,
      reasonCode: 'PLAN_CHANNEL_LIMIT_REACHED',
      errorMessage: `Your "${plan.name}" plan allows ${plan.channelLimit} connected channel(s). Upgrade your plan to connect more channels.`,
      planName: plan.name,
      limits: plan.aiLimits,
      usage,
    };
  }

  if (
    feature === 'active_conversation' &&
    plan.aiLimits.maxActiveConversations > -1 &&
    (metrics?.activeConversationsCount ?? 0) >= plan.aiLimits.maxActiveConversations
  ) {
    return {
      allowed: false,
      httpStatus: 402,
      reasonCode: 'PLAN_CONVERSATION_LIMIT_REACHED',
      errorMessage: `Your "${plan.name}" plan allows ${plan.aiLimits.maxActiveConversations} active conversations.`,
      planName: plan.name,
      limits: plan.aiLimits,
      usage,
    };
  }

  return {
    allowed: true,
    planName: plan.name,
    limits: plan.aiLimits,
    usage,
  };
}
