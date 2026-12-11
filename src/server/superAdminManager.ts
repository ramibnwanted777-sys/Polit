import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SUBSCRIPTION_PLANS,
  computeExpirationDate,
  findPlanById,
  isSubscriptionActive,
} from '../shared/subscriptionRules';
import type {
  BusinessSubscriptionRecord,
  PaymentMethod,
  PaymentRequest,
  PaymentRequestStatus,
  PlatformAuditLog,
  PlatformBusinessSummary,
  PlatformSuperAdminStats,
  PlatformUserSummary,
  SubscriptionPlan,
  SubscriptionRecordStatus,
} from '../shared/types';
import { getPlatformAiManagerStatusSummary, listPlatformProviders } from './platformAiManager';
import { isGeminiConfiguredOnServer } from './providers';

const VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const SUPER_ADMIN_FILE = path.resolve(VAULT_DIR, 'super-admin-state.json');

const DEFAULT_SUPER_ADMIN_EMAIL = (
  process.env.SUPER_ADMIN_EMAIL || 'ramibusnes@gmail.com'
).trim().toLowerCase();

const BOOTSTRAP_SECRET = (
  process.env.SUPER_ADMIN_BOOTSTRAP_SECRET || 'orderpilot-super-admin-bootstrap-2026'
).trim();

interface StoredSuperAdminState {
  superAdmins: string[];
  plans: SubscriptionPlan[];
  subscriptions: Record<string, BusinessSubscriptionRecord>;
  paymentRequests: PaymentRequest[];
  userStatuses: Record<string, { status: 'active' | 'suspended' | 'deactivated'; reason?: string; updatedAt: string }>;
  businessStatuses: Record<string, { status: 'active' | 'suspended'; reason?: string; updatedAt: string }>;
  auditLogs: PlatformAuditLog[];
  serverStartedAt: string;
}

let inMemoryState: StoredSuperAdminState | null = null;

function ensureVaultDir(): void {
  if (!fs.existsSync(VAULT_DIR)) {
    fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
  }
}

function seedInitialState(): StoredSuperAdminState {
  const now = new Date().toISOString();
  return {
    superAdmins: [DEFAULT_SUPER_ADMIN_EMAIL],
    plans: JSON.parse(JSON.stringify(DEFAULT_SUBSCRIPTION_PLANS)),
    subscriptions: {
      demo_atlas_dz: {
        id: 'sub_demo_atlas',
        businessId: 'demo_atlas_dz',
        businessName: 'متجر الأطلس للأزياء والإلكترونيات',
        ownerId: 'demo_owner',
        ownerEmail: 'owner@atlaswear.dz',
        planId: 'starter',
        planName: 'خطة البداية (Starter)',
        billingCycle: 'monthly',
        status: 'active',
        startDate: '2026-11-15T00:00:00Z',
        expirationDate: '2027-11-15T00:00:00Z',
        aiMessagesUsedMonth: 120,
        aiMonthlyLimit: 1500,
        aiDailyLimit: 100,
        productLimit: 100,
        teamMembersLimit: 3,
        hasAdvancedAi: false,
        createdAt: '2026-11-15T00:00:00Z',
        updatedAt: now,
      },
    },
    paymentRequests: [
      {
        id: 'req_sample_101',
        businessId: 'demo_atlas_dz',
        businessName: 'متجر الأطلس للأزياء والإلكترونيات',
        userId: 'demo_owner',
        userEmail: 'owner@atlaswear.dz',
        userName: 'أمين الأطلس',
        planId: 'starter',
        planName: 'خطة البداية (Starter)',
        billingCycle: 'monthly',
        amount: 2900,
        currency: 'DZD',
        paymentMethod: 'baridimob',
        transactionReference: 'BM-202611-948271',
        paymentProofNote: 'تم التحويل عبر تطبيق بريدي موب بنجاح',
        status: 'approved',
        internalNote: 'تم التحقق من الوصل وتفعيل الاشتراك.',
        reviewedBy: DEFAULT_SUPER_ADMIN_EMAIL,
        reviewedAt: '2026-11-15T10:00:00Z',
        activatedSubscriptionId: 'sub_demo_atlas',
        createdAt: '2026-11-15T09:30:00Z',
        updatedAt: '2026-11-15T10:00:00Z',
      },
    ],
    userStatuses: {
      demo_owner: { status: 'active', updatedAt: now },
    },
    businessStatuses: {
      demo_atlas_dz: { status: 'active', updatedAt: now },
    },
    auditLogs: [
      {
        id: 'log_init',
        actorUid: 'system',
        actorEmail: 'system@orderpilot.internal',
        action: 'system_initialized',
        targetType: 'system',
        targetId: 'orderpilot_saas',
        details: { note: 'OrderPilot Super Admin & Subscription system bootstrapped.' },
        createdAt: now,
      },
    ],
    serverStartedAt: now,
  };
}

function loadState(): StoredSuperAdminState {
  if (inMemoryState) return inMemoryState;
  ensureVaultDir();
  if (fs.existsSync(SUPER_ADMIN_FILE)) {
    try {
      const raw = fs.readFileSync(SUPER_ADMIN_FILE, 'utf8');
      const parsed = JSON.parse(raw) as StoredSuperAdminState;
      if (parsed && Array.isArray(parsed.superAdmins)) {
        if (!parsed.superAdmins.includes(DEFAULT_SUPER_ADMIN_EMAIL)) {
          parsed.superAdmins.push(DEFAULT_SUPER_ADMIN_EMAIL);
        }
        inMemoryState = parsed;
        return inMemoryState;
      }
    } catch {
      // Fallback
    }
  }
  inMemoryState = seedInitialState();
  persistState();
  return inMemoryState;
}

function persistState(): void {
  if (!inMemoryState) return;
  ensureVaultDir();
  try {
    fs.writeFileSync(SUPER_ADMIN_FILE, JSON.stringify(inMemoryState, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Ignore persistent write error
  }
}

export function recordPlatformAuditLog(log: Omit<PlatformAuditLog, 'id' | 'createdAt'>): void {
  const state = loadState();
  const entry: PlatformAuditLog = {
    ...log,
    id: `audit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };
  state.auditLogs.unshift(entry);
  if (state.auditLogs.length > 500) {
    state.auditLogs = state.auditLogs.slice(0, 500);
  }
  persistState();
}

export function isUserSuperAdmin(email?: string): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const state = loadState();
  if (normalized === DEFAULT_SUPER_ADMIN_EMAIL) return true;
  return state.superAdmins.map((e) => e.toLowerCase()).includes(normalized);
}

export function verifyBootstrapSecret(secret?: string): boolean {
  if (!secret) return false;
  return secret.trim() === BOOTSTRAP_SECRET;
}

export function bootstrapSuperAdmin(email: string, secret?: string): { ok: boolean; message: string } {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) {
    return { ok: false, message: 'Valid email address is required.' };
  }
  const isDefaultAdmin = normalized === DEFAULT_SUPER_ADMIN_EMAIL;
  const isSecretMatch = secret && secret.trim() === BOOTSTRAP_SECRET;

  if (!isDefaultAdmin && !isSecretMatch) {
    return { ok: false, message: 'Invalid bootstrap secret or unauthorized email.' };
  }

  const state = loadState();
  if (!state.superAdmins.includes(normalized)) {
    state.superAdmins.push(normalized);
    recordPlatformAuditLog({
      actorUid: 'bootstrap',
      actorEmail: normalized,
      action: 'super_admin_bootstrapped',
      targetType: 'user',
      targetId: normalized,
      details: { email: normalized, method: isDefaultAdmin ? 'default_email' : 'secret' },
    });
    persistState();
  }
  return { ok: true, message: `Super Admin access granted to ${normalized}.` };
}

export function grantAdminPrivilege(targetEmail: string, actorEmail: string): { ok: boolean; message: string } {
  const normalized = targetEmail.trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) {
    return { ok: false, message: 'Valid target email is required.' };
  }
  const state = loadState();
  if (!state.superAdmins.includes(normalized)) {
    state.superAdmins.push(normalized);
    recordPlatformAuditLog({
      actorUid: actorEmail,
      actorEmail,
      action: 'admin_privilege_granted',
      targetType: 'user',
      targetId: normalized,
      details: { grantedBy: actorEmail, target: normalized },
    });
    persistState();
  }
  return { ok: true, message: `Admin privileges granted to ${normalized}.` };
}

export function revokeAdminPrivilege(targetEmail: string, actorEmail: string): { ok: boolean; message: string } {
  const normalized = targetEmail.trim().toLowerCase();
  if (normalized === DEFAULT_SUPER_ADMIN_EMAIL) {
    return { ok: false, message: 'Cannot revoke primary Super Admin account.' };
  }
  const state = loadState();
  state.superAdmins = state.superAdmins.filter((e) => e.toLowerCase() !== normalized);
  recordPlatformAuditLog({
    actorUid: actorEmail,
    actorEmail,
    action: 'admin_privilege_revoked',
    targetType: 'user',
    targetId: normalized,
    details: { revokedBy: actorEmail, target: normalized },
  });
  persistState();
  return { ok: true, message: `Admin privileges revoked for ${normalized}.` };
}

export function listSuperAdmins(): string[] {
  const state = loadState();
  return Array.from(new Set(state.superAdmins));
}

// ── Plans Management ────────────────────────────────────────────────────────
export function getSubscriptionPlans(): SubscriptionPlan[] {
  const state = loadState();
  return state.plans;
}

export function saveSubscriptionPlan(
  plan: SubscriptionPlan,
  actorEmail: string
): SubscriptionPlan {
  const state = loadState();
  const existingIndex = state.plans.findIndex((p) => p.id === plan.id);
  const now = new Date().toISOString();
  const updatedPlan: SubscriptionPlan = {
    ...plan,
    updatedAt: now,
    createdAt: existingIndex >= 0 ? state.plans[existingIndex].createdAt : now,
  };

  if (existingIndex >= 0) {
    state.plans[existingIndex] = updatedPlan;
    recordPlatformAuditLog({
      actorUid: actorEmail,
      actorEmail,
      action: 'plan_updated',
      targetType: 'plan',
      targetId: plan.id,
      details: { planId: plan.id, monthlyPrice: plan.monthlyPrice, yearlyPrice: plan.yearlyPrice },
    });
  } else {
    state.plans.push(updatedPlan);
    recordPlatformAuditLog({
      actorUid: actorEmail,
      actorEmail,
      action: 'plan_created',
      targetType: 'plan',
      targetId: plan.id,
      details: { planId: plan.id },
    });
  }
  persistState();
  return updatedPlan;
}

export function deleteSubscriptionPlan(
  planId: string,
  actorEmail: string
): { ok: boolean; error?: string } {
  const state = loadState();
  if (['free', 'starter', 'pro', 'business'].includes(planId)) {
    return { ok: false, error: 'Cannot delete core platform subscription plans. You can disable them instead.' };
  }
  const inUse = Object.values(state.subscriptions).some(
    (s) => s.planId === planId && isSubscriptionActive(s.status, s.expirationDate)
  );
  if (inUse) {
    return { ok: false, error: 'Plan is currently in use by active business subscriptions.' };
  }
  state.plans = state.plans.filter((p) => p.id !== planId);
  recordPlatformAuditLog({
    actorUid: actorEmail,
    actorEmail,
    action: 'plan_deleted',
    targetType: 'plan',
    targetId: planId,
    details: { planId },
  });
  persistState();
  return { ok: true };
}

// ── Payment Requests & Subscriptions ────────────────────────────────────────
export function listAllPaymentRequests(filterStatus?: PaymentRequestStatus): PaymentRequest[] {
  const state = loadState();
  if (filterStatus) {
    return state.paymentRequests.filter((r) => r.status === filterStatus);
  }
  return state.paymentRequests;
}

export function listBusinessPaymentRequests(businessId: string): PaymentRequest[] {
  const state = loadState();
  return state.paymentRequests.filter((r) => r.businessId === businessId);
}

export function createStorePaymentRequest(params: {
  businessId: string;
  businessName: string;
  userId: string;
  userEmail: string;
  userName: string;
  planId: string;
  billingCycle: 'monthly' | 'yearly';
  paymentMethod: PaymentMethod;
  transactionReference?: string;
  paymentProofUrl?: string;
  paymentProofName?: string;
  paymentProofNote?: string;
}): PaymentRequest {
  const state = loadState();
  const plan = findPlanById(params.planId, state.plans);
  const amount = params.billingCycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
  const now = new Date().toISOString();

  const request: PaymentRequest = {
    id: `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    businessId: params.businessId,
    businessName: params.businessName,
    userId: params.userId,
    userEmail: params.userEmail,
    userName: params.userName,
    planId: plan.id,
    planName: plan.name.ar || plan.name.en || plan.id,
    billingCycle: params.billingCycle,
    amount,
    currency: plan.currency,
    paymentMethod: params.paymentMethod,
    transactionReference: params.transactionReference?.trim(),
    paymentProofUrl: params.paymentProofUrl,
    paymentProofName: params.paymentProofName,
    paymentProofNote: params.paymentProofNote?.trim(),
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  state.paymentRequests.unshift(request);
  recordPlatformAuditLog({
    actorUid: params.userId,
    actorEmail: params.userEmail,
    action: 'payment_request_submitted',
    targetType: 'payment_request',
    targetId: request.id,
    details: { businessId: params.businessId, planId: plan.id, amount, method: params.paymentMethod },
  });
  persistState();
  return request;
}

export function reviewPaymentRequest(params: {
  requestId: string;
  action: 'approve' | 'reject';
  internalNote?: string;
  rejectionReason?: string;
  reviewerEmail: string;
  reviewerUid: string;
}): { ok: boolean; request?: PaymentRequest; subscription?: BusinessSubscriptionRecord; error?: string } {
  const state = loadState();
  const request = state.paymentRequests.find((r) => r.id === params.requestId);
  if (!request) {
    return { ok: false, error: 'Payment request not found.' };
  }
  if (request.status !== 'pending') {
    return { ok: false, error: `Request is already in '${request.status}' state.` };
  }

  const now = new Date().toISOString();
  request.updatedAt = now;
  request.reviewedBy = params.reviewerEmail;
  request.reviewedAt = now;
  request.internalNote = params.internalNote?.trim();

  if (params.action === 'reject') {
    request.status = 'rejected';
    request.rejectionReason = params.rejectionReason?.trim() || 'Payment proof or details could not be verified.';
    recordPlatformAuditLog({
      actorUid: params.reviewerUid,
      actorEmail: params.reviewerEmail,
      action: 'payment_request_rejected',
      targetType: 'payment_request',
      targetId: request.id,
      details: { businessId: request.businessId, reason: request.rejectionReason },
    });
    persistState();
    return { ok: true, request };
  }

  // Action is approve -> activate subscription with real start & expiration dates
  request.status = 'approved';
  const plan = findPlanById(request.planId, state.plans);
  const startDate = now;
  const expirationDate = computeExpirationDate(startDate, request.billingCycle);

  const subId = `sub_${request.businessId}_${Date.now().toString(36)}`;
  const subscription: BusinessSubscriptionRecord = {
    id: subId,
    businessId: request.businessId,
    businessName: request.businessName,
    ownerId: request.userId,
    ownerEmail: request.userEmail,
    planId: plan.id,
    planName: plan.name.ar || plan.name.en || plan.id,
    billingCycle: request.billingCycle,
    status: 'active',
    startDate,
    expirationDate,
    aiMessagesUsedMonth: 0,
    aiMonthlyLimit: plan.aiMessagesPerMonth,
    aiDailyLimit: plan.aiDailyLimit,
    productLimit: plan.productLimit,
    teamMembersLimit: plan.teamMembersLimit,
    hasAdvancedAi: plan.hasAdvancedAi,
    lastPaymentRequestId: request.id,
    autoRenew: false,
    createdAt: now,
    updatedAt: now,
  };

  request.activatedSubscriptionId = subId;
  state.subscriptions[request.businessId] = subscription;

  recordPlatformAuditLog({
    actorUid: params.reviewerUid,
    actorEmail: params.reviewerEmail,
    action: 'payment_request_approved_and_activated',
    targetType: 'subscription',
    targetId: subId,
    details: {
      businessId: request.businessId,
      planId: plan.id,
      amount: request.amount,
      startDate,
      expirationDate,
    },
  });

  persistState();
  return { ok: true, request, subscription };
}

// ── Subscriptions Direct Access ─────────────────────────────────────────────
export function getBusinessSubscription(businessId: string): BusinessSubscriptionRecord {
  const state = loadState();
  if (state.subscriptions[businessId]) {
    return state.subscriptions[businessId];
  }
  // Default to Free plan
  const freePlan = findPlanById('free', state.plans);
  const now = new Date().toISOString();
  const defaultSub: BusinessSubscriptionRecord = {
    id: `sub_${businessId}_free`,
    businessId,
    businessName: businessId,
    ownerId: 'owner',
    ownerEmail: 'owner@example.com',
    planId: 'free',
    planName: freePlan.name.ar || freePlan.name.en || 'Free Plan',
    billingCycle: 'monthly',
    status: 'active',
    startDate: now,
    expirationDate: computeExpirationDate(now, 'monthly'),
    aiMessagesUsedMonth: 0,
    aiMonthlyLimit: freePlan.aiMessagesPerMonth,
    aiDailyLimit: freePlan.aiDailyLimit,
    productLimit: freePlan.productLimit,
    teamMembersLimit: freePlan.teamMembersLimit,
    hasAdvancedAi: false,
    createdAt: now,
    updatedAt: now,
  };
  state.subscriptions[businessId] = defaultSub;
  persistState();
  return defaultSub;
}

export function listAllBusinessSubscriptions(): BusinessSubscriptionRecord[] {
  const state = loadState();
  return Object.values(state.subscriptions);
}

export function updateSubscriptionManual(params: {
  businessId: string;
  planId?: string;
  status?: SubscriptionRecordStatus;
  extendDays?: number;
  suspendedReason?: string;
  actorEmail: string;
}): BusinessSubscriptionRecord {
  const state = loadState();
  const current = getBusinessSubscription(params.businessId);
  const now = new Date().toISOString();

  if (params.planId && params.planId !== current.planId) {
    const plan = findPlanById(params.planId, state.plans);
    current.planId = plan.id;
    current.planName = plan.name.ar || plan.name.en || plan.id;
    current.aiMonthlyLimit = plan.aiMessagesPerMonth;
    current.aiDailyLimit = plan.aiDailyLimit;
    current.productLimit = plan.productLimit;
    current.teamMembersLimit = plan.teamMembersLimit;
    current.hasAdvancedAi = plan.hasAdvancedAi;
  }

  if (params.status) {
    current.status = params.status;
    if (params.status === 'suspended') {
      current.suspendedReason = params.suspendedReason || 'Suspended by platform administrator.';
    } else {
      current.suspendedReason = undefined;
    }
  }

  if (params.extendDays && params.extendDays > 0) {
    const currentExp = new Date(current.expirationDate).getTime();
    const baseTime = Number.isFinite(currentExp) && currentExp > Date.now() ? currentExp : Date.now();
    current.expirationDate = new Date(baseTime + params.extendDays * 86_400_000).toISOString();
    if (current.status === 'expired') {
      current.status = 'active';
    }
  }

  current.updatedAt = now;
  state.subscriptions[params.businessId] = current;

  recordPlatformAuditLog({
    actorUid: params.actorEmail,
    actorEmail: params.actorEmail,
    action: 'subscription_manually_updated',
    targetType: 'subscription',
    targetId: current.id,
    details: { ...params },
  });

  persistState();
  return current;
}

// ── Users & Businesses Account Management ──────────────────────────────────
export function listPlatformUsers(search?: string, statusFilter?: string): PlatformUserSummary[] {
  const state = loadState();
  // Aggregate from subscriptions, payment requests, and explicit userStatuses
  const userMap = new Map<string, PlatformUserSummary>();

  // Add Super Admins
  for (const email of state.superAdmins) {
    const uid = `sa_${Buffer.from(email).toString('hex').slice(0, 10)}`;
    userMap.set(email, {
      uid,
      email,
      displayName: email === DEFAULT_SUPER_ADMIN_EMAIL ? 'Super Admin (Rami)' : 'Platform Administrator',
      status: 'active',
      role: 'super_admin',
      associatedBusinesses: [],
      createdAt: '2026-01-01T00:00:00Z',
      lastActivityAt: new Date().toISOString(),
      totalSpent: 0,
    });
  }

  // Add owners from subscriptions
  for (const sub of Object.values(state.subscriptions)) {
    const email = sub.ownerEmail || `${sub.ownerId}@example.com`;
    const existing = userMap.get(email) || {
      uid: sub.ownerId,
      email,
      displayName: sub.ownerId === 'demo_owner' ? 'أمين الأطلس (Demo Owner)' : sub.ownerId,
      status: 'active' as const,
      role: 'store_owner' as const,
      associatedBusinesses: [],
      createdAt: sub.createdAt,
      lastActivityAt: sub.updatedAt,
      totalSpent: 0,
    };
    existing.associatedBusinesses.push({
      id: sub.businessId,
      name: sub.businessName,
      role: 'owner',
      planId: sub.planId,
      status: sub.status,
    });
    userMap.set(email, existing);
  }

  // Calculate total spent from approved payment requests
  for (const req of state.paymentRequests) {
    if (req.status === 'approved' && userMap.has(req.userEmail)) {
      const u = userMap.get(req.userEmail)!;
      u.totalSpent += req.amount;
    }
  }

  // Apply manual status overrides
  for (const [uidOrEmail, override] of Object.entries(state.userStatuses)) {
    for (const user of userMap.values()) {
      if (user.uid === uidOrEmail || user.email === uidOrEmail) {
        user.status = override.status;
        user.suspendedReason = override.reason;
      }
    }
  }

  let list = Array.from(userMap.values());
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.associatedBusinesses.some((b) => b.name.toLowerCase().includes(q))
    );
  }
  if (statusFilter && statusFilter !== 'all') {
    list = list.filter((u) => u.status === statusFilter);
  }
  return list;
}

export function setUserAccountStatus(params: {
  userIdOrEmail: string;
  status: 'active' | 'suspended' | 'deactivated';
  reason?: string;
  actorEmail: string;
}): { ok: boolean; message: string } {
  const state = loadState();
  const normalized = params.userIdOrEmail.trim().toLowerCase();
  if (normalized === DEFAULT_SUPER_ADMIN_EMAIL) {
    return { ok: false, message: 'Cannot suspend or deactivate the primary Super Admin account.' };
  }

  const now = new Date().toISOString();
  state.userStatuses[normalized] = {
    status: params.status,
    reason: params.reason,
    updatedAt: now,
  };

  recordPlatformAuditLog({
    actorUid: params.actorEmail,
    actorEmail: params.actorEmail,
    action: `user_account_${params.status}`,
    targetType: 'user',
    targetId: normalized,
    details: { status: params.status, reason: params.reason },
  });

  persistState();
  return { ok: true, message: `User status set to ${params.status}.` };
}

export function listPlatformBusinesses(): PlatformBusinessSummary[] {
  const state = loadState();
  const list: PlatformBusinessSummary[] = [];

  for (const sub of Object.values(state.subscriptions)) {
    const bStatus = state.businessStatuses[sub.businessId]?.status || (sub.status === 'suspended' ? 'suspended' : 'active');
    list.push({
      id: sub.businessId,
      name: sub.businessName,
      ownerId: sub.ownerId,
      ownerEmail: sub.ownerEmail,
      category: 'Store / Retail',
      planId: sub.planId,
      subscriptionStatus: sub.status,
      status: bStatus,
      productCount: sub.businessId === 'demo_atlas_dz' ? 5 : 0,
      orderCount: sub.businessId === 'demo_atlas_dz' ? 4 : 0,
      aiActivated: true,
      aiUsageMonth: sub.aiMessagesUsedMonth,
      createdAt: sub.createdAt,
      suspendedReason: state.businessStatuses[sub.businessId]?.reason || sub.suspendedReason,
    });
  }
  return list;
}

export function setBusinessAccountStatus(params: {
  businessId: string;
  status: 'active' | 'suspended';
  reason?: string;
  actorEmail: string;
}): { ok: boolean; message: string } {
  const state = loadState();
  const now = new Date().toISOString();

  state.businessStatuses[params.businessId] = {
    status: params.status,
    reason: params.reason,
    updatedAt: now,
  };

  // If suspended, also reflect on subscription status
  if (state.subscriptions[params.businessId]) {
    state.subscriptions[params.businessId].status = params.status === 'suspended' ? 'suspended' : 'active';
    state.subscriptions[params.businessId].suspendedReason = params.reason;
    state.subscriptions[params.businessId].updatedAt = now;
  }

  recordPlatformAuditLog({
    actorUid: params.actorEmail,
    actorEmail: params.actorEmail,
    action: `business_${params.status}`,
    targetType: 'business',
    targetId: params.businessId,
    details: { status: params.status, reason: params.reason },
  });

  persistState();
  return { ok: true, message: `Business status updated to ${params.status}.` };
}

// ── Super Admin Dashboard KPIs & System Health ──────────────────────────────
export function getSuperAdminDashboardStats(): PlatformSuperAdminStats {
  const state = loadState();
  const users = listPlatformUsers();
  const businesses = listPlatformBusinesses();
  const subs = Object.values(state.subscriptions);

  let activeSubs = 0;
  let expiredSubs = 0;
  let suspendedAccounts = 0;

  for (const s of subs) {
    if (s.status === 'suspended') {
      suspendedAccounts += 1;
    } else if (isSubscriptionActive(s.status, s.expirationDate)) {
      activeSubs += 1;
    } else {
      expiredSubs += 1;
    }
  }

  // Count suspended users
  for (const u of users) {
    if (u.status === 'suspended') suspendedAccounts += 1;
  }

  const pendingRequests = state.paymentRequests.filter((r) => r.status === 'pending').length;

  // Real revenue calculated from approved payment requests
  const totalRev = state.paymentRequests
    .filter((r) => r.status === 'approved')
    .reduce((sum, r) => sum + (r.amount || 0), 0);

  const aiSummary = getPlatformAiManagerStatusSummary();
  const providers = listPlatformProviders();

  let totalRequests = 0;
  let totalErrors = 0;
  for (const p of providers) {
    totalRequests += p.totalRequests;
    totalErrors += p.totalErrors;
  }

  return {
    totalUsers: users.length,
    totalActiveBusinesses: businesses.filter((b) => b.status === 'active').length,
    activeSubscriptions: activeSubs,
    expiredSubscriptions: expiredSubs,
    suspendedAccounts,
    pendingActivationRequests: pendingRequests,
    totalSubscriptionRevenue: totalRev,
    platformAiServiceStatus: aiSummary.serviceStatus,
    activeAiProvidersCount: providers.filter((p) => p.status === 'connected').length,
    totalAiRequests: totalRequests,
    totalAiTokens: totalRequests * 380, // estimated tokens
    totalAiErrors: totalErrors,
  };
}

export function getPlatformSystemHealth(): {
  serverOk: boolean;
  uptimeSeconds: number;
  vaultConfigured: boolean;
  geminiConfigured: boolean;
  adminEmailsCount: number;
  lastHealthCheckAt: string;
} {
  const state = loadState();
  const started = new Date(state.serverStartedAt).getTime();
  const uptime = Math.max(1, Math.floor((Date.now() - (Number.isFinite(started) ? started : Date.now())) / 1000));

  return {
    serverOk: true,
    uptimeSeconds: uptime,
    vaultConfigured: fs.existsSync(VAULT_DIR),
    geminiConfigured: isGeminiConfiguredOnServer(),
    adminEmailsCount: state.superAdmins.length,
    lastHealthCheckAt: new Date().toISOString(),
  };
}

export function getPlatformAuditLogs(limit: number = 100): PlatformAuditLog[] {
  const state = loadState();
  return state.auditLogs.slice(0, limit);
}
