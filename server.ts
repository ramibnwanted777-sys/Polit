import crypto from 'node:crypto';
import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectFreeProviderRoute } from './src/shared/aiRouter';
import { sanitizeCustomerMessage } from './src/shared/security';
import type {
  AiProviderId,
  AiProviderState,
  AiSettings,
  BusinessKnowledge,
  ChannelType,
  Currency,
  DeliveryArea,
  Language,
  Product,
  SubscriptionPlan,
  SubscriptionStatus,
} from './src/shared/types';
import {
  encryptSecret,
  getBusinessProviderKey,
  hasBusinessProviderKey,
  removeBusinessProviderKey,
  saveBusinessProviderKey,
} from './src/server/cryptoVault';
import {
  discoverFreeModels,
  invokeProviderChat,
  isGeminiConfiguredOnServer,
} from './src/server/providers';
import {
  getAuthorizedAdminEmails,
  requireAuthenticatedUser,
  requirePlatformAdmin,
  requireSuperAdmin,
  verifyAdminBearerToken,
  type AuthenticatedUserContext,
  type VerifiedAdminContext,
} from './src/server/adminAuth';
import {
  activateSubscriptionManual,
  bootstrapSuperAdmin,
  createPaymentRequest,
  deletePlan,
  enforceBusinessSubscription,
  getAdminAuditLogs,
  getAdminDashboardStats,
  getAllAdminRoles,
  getAllPaymentRequests,
  getAllPlans,
  getAllSubscriptions,
  getAllUsersSummary,
  getBusinessSubscription,
  getPlanById,
  getRegisteredBusiness,
  grantAdminRole,
  registerOrUpdateBusiness,
  registerOrUpdateUser,
  reviewPaymentRequest,
  revokeAdminRole,
  setBusinessSuspension,
  setUserAccountStatus,
  updateSubscriptionRecord,
  updateSubscriptionStatus,
  upsertPlan,
  verifyStoreOwnership,
} from './src/server/superAdminSystem';
import {
  buildGroundedSystemInstruction,
  clearAdminProviderCredentials,
  deleteAdminPlatformProvider,
  discoverAdminProviderModels,
  getStorePlatformAiStatus,
  listAdminPlatformProviders,
  runPlatformActivationFlow,
  runPlatformAiChat,
  testAdminProviderHealth,
  toggleAdminProviderPause,
  updateAdminProviderPriorities,
  upsertAdminPlatformProvider,
} from './src/server/platformAiManager';
import {
  classifyMetaApiError,
  disconnectChannelCredentials,
  findConnectionByPageId,
  getChannelCredentials,
  getSanitizedChannelStatus,
  normalizeMetaAccessToken,
  registerWebhookEventId,
  saveChannelCredentials,
  sendOfficialChannelMessage,
  setChannelAiAutoReply,
  subscribePageToMessengerWebhooks,
  testOfficialChannelConnection,
  validateManualMetaTokenFormat,
  verifyMetaWebhookSignature,
} from './src/server/channelAdapters';
import {
  OAUTH_SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthLaunchToken,
  consumeOAuthState,
  consumeRecentOAuthError,
  createOAuthLaunchToken,
  createOAuthState,
  createPendingPageSession,
  deletePendingPageSession,
  findPendingPageSessionForOwner,
  getAppUrl,
  getPendingPageSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  parseCookieHeader,
  recordRecentOAuthError,
  renderOAuthCallbackHtml,
  type PendingMetaPage,
} from './src/server/metaOAuth';
import {
  getBusinessMessengerInbox,
  markMessengerConversationRead,
  processMetaMessengerWebhookPayload,
  recordAndSendMessengerReply,
  setMessengerConversationAiPaused,
  updateStoreAiAutoReply,
  upsertStoreContext,
} from './src/server/messengerService';
import {
  findBusinessIdsByVerifyToken,
  getEffectiveMetaCredentials,
  getSanitizedMetaConfig,
  recordMetaWebhookEvent,
  recordMetaWebhookVerify,
  saveMetaBusinessConfig,
  testMetaBusinessConnection,
} from './src/server/metaConfigManager';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
// CRITICAL: Nginx terminates TLS upstream; trust proxy so Secure cookies persist.
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3000;

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

function getClientIp(req: Request): string {
  const cfIp = req.header('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const xff = req.header('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0].trim();
    if (first) return first;
  }
  return req.ip || req.socket.remoteAddress || 'local';
}

// Sliding window rate limiter for /api routes (isolated by auth token hash when present)
const rateHits = new Map<string, { count: number; resetAt: number }>();
function apiRateLimit(req: Request, res: Response, next: NextFunction) {
  // Never rate-limit health checks or incoming Meta webhooks
  if (req.path === '/health' || req.path.startsWith('/webhooks')) {
    return next();
  }

  const ip = getClientIp(req);
  const authHeader = req.header('authorization') || '';
  const rateKey = authHeader.startsWith('Bearer ') && authHeader.length > 20
    ? `usr:${crypto.createHash('sha256').update(authHeader).digest('hex').slice(0, 16)}`
    : `ip:${ip}`;

  const now = Date.now();
  const entry = rateHits.get(rateKey);
  if (!entry || now > entry.resetAt) {
    rateHits.set(rateKey, { count: 1, resetAt: now + 60_000 });
    if (rateHits.size > 5000) {
      for (const [key, val] of rateHits.entries()) {
        if (now > val.resetAt) rateHits.delete(key);
      }
    }
    return next();
  }
  entry.count += 1;

  // Dedicated limits: generous for admin dashboards (3,000/min) and normal tenant usage (1,200/min)
  const maxAllowed = req.path.startsWith('/admin') ? 3000 : 1200;
  if (entry.count > maxAllowed) {
    return res.status(429).json({
      ok: false,
      error: 'Rate limit exceeded. Try again shortly.',
      errorAr: 'تم تجاوز الحد المسموح من الطلبات مؤقتاً، يرجى الانتظار بضع ثوانٍ ثم إعادة المحاولة.',
      retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000),
    });
  }
  return next();
}

app.use('/api', apiRateLimit);
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

// ── Health & Provider Status ────────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
  const status = getStorePlatformAiStatus('health');
  res.json({
    ok: true,
    platformAiAvailable: status.aiAvailable,
    geminiServerConfigured: isGeminiConfiguredOnServer(),
    timestamp: new Date().toISOString(),
  });
});

// ── Zero-Config Platform AI Service Status & One-Click Activation ───────────
// Never returns API keys, credentials, endpoints, tokens, or admin provider lists.
app.get('/api/ai/service-status/:businessId', (req, res) => {
  const { businessId } = req.params;
  if (!businessId || businessId.length > 128) {
    return res.status(400).json({ error: 'Valid businessId is required.' });
  }
  const summary = getStorePlatformAiStatus(businessId);
  const hasCustomStoreKeys =
    hasBusinessProviderKey(businessId, 'openrouter') || hasBusinessProviderKey(businessId, 'groq');
  return res.json({
    ...summary,
    hasCustomStoreKeys,
  });
});

app.post('/api/ai/activate', async (req, res) => {
  const { businessId, language, products, knowledge, aiSettings, deliveryAreas } = req.body as {
    businessId?: string;
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
  };

  if (!businessId || !knowledge) {
    return res.status(400).json({ error: 'businessId and business knowledge are required.' });
  }

  const result = await runPlatformActivationFlow({
    businessId,
    language: language || aiSettings?.defaultLanguage || 'ar',
    products: products ?? [],
    knowledge,
    aiSettings,
    deliveryAreas,
  });

  return res.status(result.ok ? 200 : 503).json(result);
});

// ── Optional Advanced Store-Owner Custom AI Provider Vault ──────────────────
app.post('/api/ai/providers/key', (req, res) => {
  const { businessId, providerId, apiKey } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
    apiKey?: string;
  };
  if (!businessId || !providerId || !apiKey || apiKey.trim().length < 8) {
    return res.status(400).json({ error: 'Valid businessId, providerId, and API key are required.' });
  }
  if (providerId === 'gemini') {
    return res.status(400).json({ error: 'Gemini Free Tier uses server-managed environment credentials.' });
  }
  const { masked } = saveBusinessProviderKey(businessId, providerId, apiKey);
  return res.json({ ok: true, hasApiKey: true, maskedKey: masked });
});

app.delete('/api/ai/providers/key', (req, res) => {
  const { businessId, providerId } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
  };
  if (!businessId || !providerId) {
    return res.status(400).json({ error: 'businessId and providerId are required.' });
  }
  removeBusinessProviderKey(businessId, providerId);
  return res.json({ ok: true, hasApiKey: false });
});

app.post('/api/ai/providers/models', async (req, res) => {
  const { businessId, providerId, ollamaEndpoint } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
    ollamaEndpoint?: string;
  };
  if (!businessId || !providerId) {
    return res.status(400).json({ error: 'businessId and providerId are required.' });
  }
  const discovery = await discoverFreeModels(businessId, providerId, ollamaEndpoint);
  return res.json(discovery);
});

app.post('/api/ai/providers/test', async (req, res) => {
  const { businessId, providerId, model, ollamaEndpoint } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
    model?: string;
    ollamaEndpoint?: string;
  };
  if (!businessId || !providerId || !model) {
    return res.status(400).json({ error: 'businessId, providerId, and model are required.' });
  }
  const result = await invokeProviderChat({
    businessId,
    providerId,
    model,
    systemInstruction: 'Reply with a single short confirmation word: OK.',
    userPrompt: 'Connection health check.',
    ollamaEndpoint,
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.get('/api/ai/providers/status/:businessId', (req, res) => {
  const { businessId } = req.params;
  return res.json({
    gemini: { hasKey: isGeminiConfiguredOnServer(), managedByServer: true },
    openrouter: hasBusinessProviderKey(businessId, 'openrouter'),
    groq: hasBusinessProviderKey(businessId, 'groq'),
  });
});

// ── Admin & Super Admin Session / Bootstrap ─────────────────────────────────
app.get('/api/admin/ai/session', requirePlatformAdmin, (req, res) => {
  const adminUser = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  return res.json({
    ok: true,
    isAdmin: true,
    isSuperAdmin: Boolean(adminUser?.isSuperAdmin),
    role: adminUser?.role || 'platform_admin',
    email: adminUser?.email || '',
  });
});

app.post('/api/admin/bootstrap', async (req, res) => {
  const { idToken, bootstrapSecret } = req.body as { idToken?: string; bootstrapSecret?: string };
  const authHeader = req.header('authorization') || (idToken ? `Bearer ${idToken}` : '');
  const result = await verifyAdminBearerToken(authHeader);
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }

  const bootstrapRes = bootstrapSuperAdmin({
    email: result.admin.email,
    uid: result.admin.uid,
    bootstrapSecret,
  });

  return res.status(bootstrapRes.ok ? 200 : 403).json(bootstrapRes);
});

app.get('/api/admin/ai/providers', requirePlatformAdmin, (_req, res) => {
  return res.json({ ok: true, ...listAdminPlatformProviders() });
});

app.post('/api/admin/ai/providers', requirePlatformAdmin, (req, res) => {
  const body = req.body as {
    id?: string;
    providerId?: AiProviderId;
    name?: string;
    priority?: number;
    selectedModel?: string;
    apiKey?: string;
    endpointUrl?: string;
    enabled?: boolean;
    paused?: boolean;
  };
  if (!body.providerId) {
    return res.status(400).json({ ok: false, error: 'providerId is required.' });
  }
  const result = upsertAdminPlatformProvider({
    id: body.id,
    providerId: body.providerId,
    name: body.name || `Platform ${body.providerId} Free`,
    priority: body.priority,
    selectedModel: body.selectedModel,
    apiKey: body.apiKey,
    endpointUrl: body.endpointUrl,
    enabled: body.enabled,
    paused: body.paused,
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.delete('/api/admin/ai/providers/:id', requirePlatformAdmin, (req, res) => {
  const deleted = deleteAdminPlatformProvider(req.params.id);
  return res.status(deleted ? 200 : 404).json({ ok: deleted });
});

app.delete('/api/admin/ai/providers/:id/key', requirePlatformAdmin, (req, res) => {
  const cleared = clearAdminProviderCredentials(req.params.id);
  return res.status(cleared ? 200 : 404).json({ ok: cleared });
});

app.post('/api/admin/ai/providers/:id/discover', requirePlatformAdmin, async (req, res) => {
  const result = await discoverAdminProviderModels(req.params.id);
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/ai/providers/:id/test', requirePlatformAdmin, async (req, res) => {
  const result = await testAdminProviderHealth(req.params.id);
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/ai/providers/:id/pause', requirePlatformAdmin, (req, res) => {
  const paused = Boolean((req.body as { paused?: boolean })?.paused);
  const updated = toggleAdminProviderPause(req.params.id, paused);
  if (!updated) {
    return res.status(404).json({ ok: false, error: 'Provider not found.' });
  }
  return res.json({ ok: true, provider: updated });
});

app.post('/api/admin/ai/providers/priority', requirePlatformAdmin, (req, res) => {
  const orderedIds = (req.body as { orderedIds?: string[] })?.orderedIds;
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return res.status(400).json({ ok: false, error: 'orderedIds array is required.' });
  }
  const providers = updateAdminProviderPriorities(orderedIds);
  return res.json({ ok: true, providers });
});

// ── Super Admin Dashboard Stats ─────────────────────────────────────────────
app.get('/api/admin/stats', requirePlatformAdmin, (_req, res) => {
  const stats = getAdminDashboardStats();
  return res.json({ ok: true, stats });
});

// ── Super Admin User & Account Management ───────────────────────────────────
app.get('/api/admin/users', requirePlatformAdmin, (_req, res) => {
  const users = getAllUsersSummary();
  return res.json({ ok: true, users });
});

app.post('/api/admin/users/status', requireSuperAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { uid, status, reason } = req.body as {
    uid?: string;
    status?: 'active' | 'suspended' | 'deactivated';
    reason?: string;
  };
  if (!uid || !status) {
    return res.status(400).json({ ok: false, error: 'uid and status are required.' });
  }
  const result = setUserAccountStatus({
    uid,
    status,
    reason,
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/businesses/status', requirePlatformAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { businessId, suspended, reason } = req.body as {
    businessId?: string;
    suspended?: boolean;
    reason?: string;
  };
  if (!businessId || typeof suspended !== 'boolean') {
    return res.status(400).json({ ok: false, error: 'businessId and suspended are required.' });
  }
  const result = setBusinessSuspension({
    businessId,
    suspended,
    reason,
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

// ── Registry Synchronization (User & Store Creation) ───────────────────────
app.post('/api/sync/user', requireAuthenticatedUser, (req, res) => {
  const authUser = (req as Request & { authUser: AuthenticatedUserContext }).authUser;
  const { uid, email, displayName, preferredLanguage } = req.body as {
    uid?: string;
    email?: string;
    displayName?: string;
    preferredLanguage?: 'ar' | 'fr' | 'en';
  };
  if (uid && uid !== authUser.uid) {
    return res.status(403).json({ ok: false, error: 'Forbidden: UID mismatch.' });
  }
  registerOrUpdateUser({
    uid: authUser.uid,
    email: email || authUser.email,
    displayName,
    preferredLanguage,
  });
  return res.json({ ok: true });
});

app.post('/api/sync/business', requireAuthenticatedUser, (req, res) => {
  const authUser = (req as Request & { authUser: AuthenticatedUserContext }).authUser;
  const { id, ownerId, ownerEmail, name, category, description, language, currency } = req.body as {
    id?: string;
    ownerId?: string;
    ownerEmail?: string;
    name?: string;
    category?: string;
    description?: string;
    language?: string;
    currency?: Currency;
  };
  if (!id || !name) {
    return res.status(400).json({ ok: false, error: 'id and name are required.' });
  }
  if (ownerId && ownerId !== authUser.uid) {
    return res.status(403).json({ ok: false, error: 'Forbidden: Store owner mismatch.' });
  }
  const existing = getRegisteredBusiness(id);
  if (existing && existing.ownerId !== authUser.uid) {
    return res.status(403).json({ ok: false, error: 'Forbidden: Store belongs to another owner.' });
  }
  registerOrUpdateBusiness({
    id,
    ownerId: authUser.uid,
    ownerEmail: ownerEmail || authUser.email,
    name,
    category: category || 'General Store',
    description,
    language: language || 'ar',
    currency: currency || 'DZD',
  });
  return res.json({ ok: true });
});

app.post('/api/sync/store-context', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as Request & { authUser: AuthenticatedUserContext }).authUser;
  const {
    businessId,
    businessName,
    language,
    products,
    knowledge,
    aiSettings,
    deliveryAreas,
  } = req.body as {
    businessId?: string;
    businessName?: string;
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    deliveryAreas?: DeliveryArea[];
  };

  if (!businessId || !knowledge) {
    return res.status(400).json({ ok: false, error: 'businessId and knowledge are required.' });
  }

  const ownership = await verifyStoreOwnership({
    businessId,
    uid: authUser.uid,
    email: authUser.email,
    idToken: authUser.idToken,
  });
  if (!ownership.ok) {
    return res.status(ownership.status || 403).json({ ok: false, error: ownership.error });
  }

  upsertStoreContext({
    businessId,
    ownerUid: authUser.uid,
    businessName: businessName || knowledge.businessName || 'Store',
    language: language || aiSettings?.defaultLanguage || 'ar',
    products: Array.isArray(products) ? products : [],
    knowledge,
    aiSettings,
    deliveryAreas: Array.isArray(deliveryAreas) ? deliveryAreas : [],
    updatedAt: new Date().toISOString(),
  });

  return res.json({ ok: true });
});

// ── Subscription Plans Management ───────────────────────────────────────────
app.get('/api/plans', (_req, res) => {
  const plans = getAllPlans().filter((p) => p.enabled);
  return res.json({ ok: true, plans });
});

app.get('/api/admin/plans', requirePlatformAdmin, (_req, res) => {
  const plans = getAllPlans();
  return res.json({ ok: true, plans });
});

app.post('/api/admin/plans', requireSuperAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const plan = req.body as SubscriptionPlan;
  if (!plan?.id || !plan?.name || typeof plan?.priceMonthly !== 'number') {
    return res.status(400).json({ ok: false, error: 'Valid plan object with id, name, and priceMonthly required.' });
  }
  const saved = upsertPlan(plan, admin?.email || 'admin', admin?.uid || 'admin');
  return res.json({ ok: true, plan: saved });
});

app.delete('/api/admin/plans/:id', requireSuperAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const result = deletePlan(req.params.id, admin?.email || 'admin', admin?.uid || 'admin');
  return res.status(result.ok ? 200 : 400).json(result);
});

// ── Business Subscriptions Management ───────────────────────────────────────
app.get('/api/subscriptions/:businessId', (req, res) => {
  const { businessId } = req.params;
  if (!businessId) {
    return res.status(400).json({ error: 'businessId required.' });
  }
  const sub = getBusinessSubscription(businessId);
  const plan = getPlanById(sub.planId) || getAllPlans()[0];
  const now = Date.now();
  const expiresAtMs = new Date(sub.expiresAt).getTime();
  const daysRemaining = Math.max(0, Math.ceil((expiresAtMs - now) / (1000 * 60 * 60 * 24)));

  return res.json({
    ok: true,
    subscription: sub,
    plan,
    daysRemaining,
    isExpired: now > expiresAtMs || sub.status === 'expired',
    isSuspended: sub.status === 'suspended',
  });
});

app.get('/api/admin/subscriptions', requirePlatformAdmin, (_req, res) => {
  const subscriptions = getAllSubscriptions();
  return res.json({ ok: true, subscriptions });
});

app.post('/api/admin/subscriptions/assign', requirePlatformAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { businessId, businessName, ownerEmail, planId, billingCycle, durationDays, notes } = req.body as {
    businessId?: string;
    businessName?: string;
    ownerEmail?: string;
    planId?: string;
    billingCycle?: 'monthly' | 'yearly';
    durationDays?: number;
    notes?: string;
  };
  if (!businessId || !planId) {
    return res.status(400).json({ ok: false, error: 'businessId and planId are required.' });
  }
  const sub = activateSubscriptionManual({
    businessId,
    businessName,
    ownerEmail,
    planId,
    billingCycle,
    durationDays,
    notes,
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
  });
  return res.json({ ok: true, subscription: sub });
});

app.post('/api/admin/subscriptions/status', requirePlatformAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { businessId, status, reason, extendDays } = req.body as {
    businessId?: string;
    status?: SubscriptionStatus;
    reason?: string;
    extendDays?: number;
  };
  if (!businessId || !status) {
    return res.status(400).json({ ok: false, error: 'businessId and status are required.' });
  }
  const sub = updateSubscriptionStatus({
    businessId,
    status,
    reason,
    extendDays,
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
  });
  return res.json({ ok: true, subscription: sub });
});

// ── Payment Requests Management ────────────────────────────────────────────
app.post('/api/payment-requests', (req, res) => {
  const {
    businessId,
    businessName,
    ownerId,
    ownerEmail,
    planId,
    billingCycle,
    proofData,
    proofFileName,
    referenceNumber,
    customerNotes,
  } = req.body as {
    businessId?: string;
    businessName?: string;
    ownerId?: string;
    ownerEmail?: string;
    planId?: string;
    billingCycle?: 'monthly' | 'yearly';
    proofData?: string;
    proofFileName?: string;
    referenceNumber?: string;
    customerNotes?: string;
  };

  if (!businessId || !planId || !ownerId) {
    return res.status(400).json({ ok: false, error: 'businessId, ownerId, and planId are required.' });
  }

  const created = createPaymentRequest({
    businessId,
    businessName: businessName || `Store #${businessId.slice(0, 8)}`,
    ownerId,
    ownerEmail: ownerEmail || '',
    planId,
    billingCycle: billingCycle || 'monthly',
    proofData,
    proofFileName,
    referenceNumber,
    customerNotes,
  });

  return res.json({ ok: true, request: created });
});

app.get('/api/payment-requests/:businessId', (req, res) => {
  const { businessId } = req.params;
  const all = getAllPaymentRequests();
  const businessRequests = all.filter((r) => r.businessId === businessId);
  return res.json({ ok: true, requests: businessRequests });
});

app.get('/api/admin/payment-requests', requirePlatformAdmin, (_req, res) => {
  const requests = getAllPaymentRequests();
  return res.json({ ok: true, requests });
});

app.post('/api/admin/payment-requests/:id/review', requirePlatformAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { status, adminNotes, durationDays } = req.body as {
    status?: 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
    adminNotes?: string;
    durationDays?: number;
  };
  if (!status) {
    return res.status(400).json({ ok: false, error: 'status is required.' });
  }
  const result = reviewPaymentRequest({
    requestId: req.params.id,
    status,
    adminNotes,
    durationDays,
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

// ── Super Admin Roles & Team ────────────────────────────────────────────────
app.get('/api/admin/roles', requireSuperAdmin, (_req, res) => {
  const roles = getAllAdminRoles();
  return res.json({ ok: true, roles });
});

app.post('/api/admin/roles/grant', requireSuperAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { email, role } = req.body as {
    email?: string;
    role?: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  };
  if (!email || !role) {
    return res.status(400).json({ ok: false, error: 'email and role are required.' });
  }
  const result = grantAdminRole({
    email,
    role,
    grantedByEmail: admin?.email || 'super_admin',
    grantedByUid: admin?.uid || 'super_admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/roles/revoke', requireSuperAdmin, (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { email } = req.body as { email?: string };
  if (!email) {
    return res.status(400).json({ ok: false, error: 'email is required.' });
  }
  const result = revokeAdminRole({
    email,
    adminEmail: admin?.email || 'super_admin',
    adminUid: admin?.uid || 'super_admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

// ── Admin Audit Logs ────────────────────────────────────────────────────────
app.get('/api/admin/audit-logs', requirePlatformAdmin, (_req, res) => {
  const logs = getAdminAuditLogs(200);
  return res.json({ ok: true, logs });
});

// ── Server-Side AI Router & Employee Inference ──────────────────────────────
app.post('/api/ai/reply', async (req, res) => {
  const {
    businessId,
    customerMessage,
    language,
    products,
    knowledge,
    aiSettings,
    providers,
    deliveryAreas,
    useCustomStoreProvider,
  } = req.body as {
    businessId?: string;
    customerMessage?: string;
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    providers?: AiProviderState[];
    deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
    useCustomStoreProvider?: boolean;
  };

  if (!businessId || !customerMessage || !knowledge) {
    return res.status(400).json({ error: 'Missing required fields for AI generation.' });
  }

  // Backend Subscription & Account Status Enforcement
  const enforcement = enforceBusinessSubscription(businessId, 'ai_reply');
  if (!enforcement.allowed) {
    return res.status(enforcement.httpStatus || 403).json({
      ok: false,
      autoRepliesPaused: true,
      reasonCode: enforcement.reasonCode,
      error: enforcement.errorMessage,
    });
  }

  const sanitizedMsg = sanitizeCustomerMessage(customerMessage);
  const systemInstruction = buildGroundedSystemInstruction({
    language: language || aiSettings?.defaultLanguage || 'ar',
    products: products ?? [],
    knowledge,
    aiSettings,
    deliveryAreas,
  });

  // Optional Advanced Mode: Only route to store owner's custom BYOK providers if explicitly enabled
  if (useCustomStoreProvider) {
    const hydratedProviders: AiProviderState[] = (providers ?? []).map((p) => {
      if (p.providerId === 'gemini') {
        return { ...p, hasApiKey: isGeminiConfiguredOnServer() };
      }
      if (p.providerId === 'openrouter' || p.providerId === 'groq') {
        const stored = getBusinessProviderKey(businessId, p.providerId);
        return { ...p, hasApiKey: Boolean(stored) };
      }
      return p;
    });

    const customDecision = selectFreeProviderRoute(hydratedProviders);
    if (customDecision.eligible.length > 0) {
      for (const candidate of customDecision.eligible) {
        const providerConfig = hydratedProviders.find((p) => p.providerId === candidate.providerId);
        const result = await invokeProviderChat({
          businessId,
          providerId: candidate.providerId,
          model: candidate.model,
          systemInstruction,
          userPrompt: sanitizedMsg,
          ollamaEndpoint: providerConfig?.endpointUrl,
        });
        if (result.ok && result.text) {
          return res.json({
            ok: true,
            simulated: false,
            text: result.text,
            providerId: result.providerId,
            model: result.model,
            explanation: 'Live response from your Advanced Custom AI Provider grounded in store catalog.',
          });
        }
      }
    }
  }

  // Default Zero-Config Experience: Platform-Managed AI Pool with automatic free-provider fallback
  const platformReply = await runPlatformAiChat({
    businessId,
    systemInstruction,
    userPrompt: sanitizedMsg,
  });

  if (platformReply.ok && platformReply.text) {
    return res.json({
      ok: true,
      simulated: false,
      text: platformReply.text,
      providerId: 'platform_ai',
      model: 'platform-managed',
      serviceStatus: platformReply.serviceStatus,
      explanation: 'Live AI Employee response grounded strictly in your store catalog and policies.',
    });
  }

  const httpCode =
    platformReply.reasonCode === 'BUSINESS_QUOTA_EXHAUSTED' ||
    platformReply.reasonCode === 'BUSINESS_QUOTA_EXCEEDED' ||
    platformReply.reasonCode === 'FREE_QUOTA_EXHAUSTED'
      ? 429
      : 503;

  return res.status(httpCode).json({
    ok: false,
    autoRepliesPaused: true,
    reasonCode: platformReply.reasonCode,
    serviceStatus: platformReply.serviceStatus,
    error:
      platformReply.error ||
      'Platform AI service is temporarily paused. Incoming messages are preserved and manual replies remain available.',
  });
});

// ── Meta OAuth (Facebook Messenger Page Connection) ─────────────────────────
async function assertOwnedBusinessFromRequest(
  req: Request,
  res: Response,
  businessIdInput?: string
): Promise<{ authUser: AuthenticatedUserContext; businessId: string } | null> {
  const authUser = (req as Request & { authUser?: AuthenticatedUserContext }).authUser;
  if (!authUser) {
    res.status(401).json({ ok: false, error: 'Authentication required.' });
    return null;
  }
  const businessId = String(businessIdInput || '').trim();
  if (!businessId) {
    res.status(400).json({ ok: false, error: 'businessId is required.' });
    return null;
  }
  const ownership = await verifyStoreOwnership({
    businessId,
    uid: authUser.uid,
    email: authUser.email,
    idToken: authUser.idToken,
  });
  if (!ownership.ok) {
    res.status(ownership.status || 403).json({ ok: false, error: ownership.error });
    return null;
  }
  return { authUser, businessId };
}

function resolveOAuthRequestBaseUrl(req: Request): string {
  const host = req.get('host');
  if (host) {
    const hostname = host.split(':')[0].toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.endsWith('.run.app') ||
      hostname.endsWith('.web.app') ||
      hostname.endsWith('.firebaseapp.com') ||
      hostname.endsWith('.workers.dev')
    ) {
      const proto = req.header('x-forwarded-proto')?.split(',')[0].trim() || req.protocol || 'https';
      return `${proto}://${host}`;
    }
  }
  return getAppUrl();
}

// ── Store-Level Meta & Facebook API Settings ────────────────────────────────
app.get('/api/meta/config', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(
    req,
    res,
    typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
  );
  if (!verified) return;
  const originOverride = resolveOAuthRequestBaseUrl(req);
  return res.json({
    ok: true,
    config: getSanitizedMetaConfig(verified.businessId, originOverride),
  });
});

app.post('/api/meta/config', requireAuthenticatedUser, async (req, res) => {
  const body = req.body as {
    businessId?: string;
    appId?: string;
    appSecret?: string;
    webhookVerifyToken?: string;
    graphApiVersion?: string;
    clearAppSecret?: boolean;
    clearWebhookVerifyToken?: boolean;
  };
  const verified = await assertOwnedBusinessFromRequest(req, res, body?.businessId);
  if (!verified) return;

  const result = saveMetaBusinessConfig({
    businessId: verified.businessId,
    appId: body?.appId,
    appSecret: body?.appSecret,
    webhookVerifyToken: body?.webhookVerifyToken,
    graphApiVersion: body?.graphApiVersion,
    clearAppSecret: Boolean(body?.clearAppSecret),
    clearWebhookVerifyToken: Boolean(body?.clearWebhookVerifyToken),
    actorEmail: verified.authUser.email || verified.authUser.uid,
  });
  if (!result.ok) {
    return res.status(400).json(result);
  }
  const originOverride = resolveOAuthRequestBaseUrl(req);
  return res.json({
    ok: true,
    config: getSanitizedMetaConfig(verified.businessId, originOverride),
  });
});

app.post('/api/meta/test', requireAuthenticatedUser, async (req, res) => {
  const body = req.body as { businessId?: string };
  const verified = await assertOwnedBusinessFromRequest(req, res, body?.businessId);
  if (!verified) return;

  const result = await testMetaBusinessConnection({
    businessId: verified.businessId,
    actorEmail: verified.authUser.email || verified.authUser.uid,
  });
  const originOverride = resolveOAuthRequestBaseUrl(req);
  return res.status(result.ok ? 200 : 400).json({
    ...result,
    config: getSanitizedMetaConfig(verified.businessId, originOverride),
  });
});

app.get(
  '/api/integrations/messenger/oauth/url',
  requireAuthenticatedUser,
  async (req, res) => {
    const verified = await assertOwnedBusinessFromRequest(
      req,
      res,
      typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
    );
    if (!verified) return;

    const { appId: metaAppId, appSecret: metaAppSecret, graphApiVersion } =
      getEffectiveMetaCredentials(verified.businessId);
    if (!metaAppId || !metaAppSecret) {
      return res.status(400).json({
        ok: false,
        error:
          'Meta OAuth is not configured for this store yet. Enter and save your Meta App ID and Meta App Secret in Channels & Integrations > Meta & Facebook API Settings.',
        errorAr:
          'إعدادات تطبيق Meta غير مكتملة لهذا المتجر بعد. يرجى إدخال وحفظ Meta App ID و Meta App Secret في صفحة ربط القنوات > إعدادات Meta و Facebook.',
      });
    }

    const requestBaseUrl = resolveOAuthRequestBaseUrl(req);
    const redirectUri = `${requestBaseUrl}/auth/callback`;

    const { state, nonce } = createOAuthState({
      businessId: verified.businessId,
      ownerUid: verified.authUser.uid,
      redirectUri,
    });

    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: metaAppId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'pages_show_list,pages_messaging,pages_manage_metadata',
      state,
    });

    const fbDialogUrl = `https://www.facebook.com/${graphApiVersion}/dialog/oauth?${params.toString()}`;
    const launchToken = createOAuthLaunchToken({ nonce, redirectUrl: fbDialogUrl });

    return res.json({
      ok: true,
      url: `${requestBaseUrl}/api/integrations/messenger/oauth/launch?launch=${encodeURIComponent(launchToken)}`,
    });
  }
);

app.get('/api/integrations/messenger/oauth/launch', (req, res) => {
  const launchToken = typeof req.query['launch'] === 'string' ? req.query['launch'] : undefined;
  const entry = consumeOAuthLaunchToken(launchToken);
  if (!entry) {
    return res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Invalid or expired OAuth launch link. Please try connecting again.'));
  }

  res.cookie(STATE_COOKIE_NAME, entry.nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  return res.redirect(entry.redirectUrl);
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const errorDescription =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const cookies = parseCookieHeader(req.header('cookie'));
  const stateNonce = cookies[STATE_COOKIE_NAME];

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code) {
    return res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, errorDescription || error || 'Authorization cancelled or denied.'));
  }

  const stateCheck = consumeOAuthState(state, stateNonce);
  if (!stateCheck.valid) {
    return res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Invalid or expired OAuth state. Please try connecting again.'));
  }

  const { appId: metaAppId, appSecret: metaAppSecret, graphApiVersion } =
    getEffectiveMetaCredentials(stateCheck.businessId);
  if (!metaAppId || !metaAppSecret) {
    const cfgErr = 'Meta App ID or Meta App Secret is not configured for this store.';
    recordRecentOAuthError(stateCheck.businessId, stateCheck.ownerUid, cfgErr);
    return res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, cfgErr));
  }

  try {
    // 1. Exchange authorization code for User Access Token
    const callbackRedirectUri = stateCheck.redirectUri || getRedirectUri('/auth/callback');
    const tokenUrl = new URL(`https://graph.facebook.com/${graphApiVersion}/oauth/access_token`);
    tokenUrl.searchParams.set('client_id', metaAppId);
    tokenUrl.searchParams.set('client_secret', metaAppSecret);
    tokenUrl.searchParams.set('redirect_uri', callbackRedirectUri);
    tokenUrl.searchParams.set('code', code);

    const tokenResp = await fetch(tokenUrl.toString());
    const tokenData = (await tokenResp.json().catch(() => ({}))) as {
      access_token?: string;
      error?: { message?: string; code?: number };
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      const classified = classifyMetaApiError(tokenResp.status, tokenData, 'messenger');
      throw new Error(classified.message);
    }

    let userAccessToken = normalizeMetaAccessToken(tokenData.access_token);

    // 2. Exchange for long-lived User Access Token so Page tokens returned by /me/accounts do not expire quickly
    try {
      const longUrl = new URL(`https://graph.facebook.com/${graphApiVersion}/oauth/access_token`);
      longUrl.searchParams.set('grant_type', 'fb_exchange_token');
      longUrl.searchParams.set('client_id', metaAppId);
      longUrl.searchParams.set('client_secret', metaAppSecret);
      longUrl.searchParams.set('fb_exchange_token', userAccessToken);

      const longResp = await fetch(longUrl.toString());
      const longData = (await longResp.json().catch(() => ({}))) as { access_token?: string };
      if (longResp.ok && longData.access_token) {
        const cleanLong = normalizeMetaAccessToken(longData.access_token);
        if (cleanLong) userAccessToken = cleanLong;
      }
    } catch {
      // Fall back to initial user token if exchange fails
    }

    // 3. Fetch Facebook Pages administered by this user
    const pagesResp = await fetch(
      `https://graph.facebook.com/${graphApiVersion}/me/accounts?fields=id,name,category,access_token,tasks`,
      {
        headers: { Authorization: `Bearer ${userAccessToken}` },
      }
    );
    const pagesData = (await pagesResp.json().catch(() => ({}))) as {
      data?: {
        id: string;
        name: string;
        category?: string;
        access_token?: string;
        tasks?: string[];
      }[];
      error?: { message?: string; code?: number };
    };

    if (!pagesResp.ok || !Array.isArray(pagesData.data)) {
      const classified = classifyMetaApiError(pagesResp.status, pagesData, 'messenger');
      throw new Error(classified.message);
    }

    const encryptedPages: PendingMetaPage[] = pagesData.data
      .filter((p) => Boolean(p?.id && p?.name && p?.access_token))
      .map((p) => ({
        id: String(p.id),
        name: String(p.name),
        category: p.category ? String(p.category) : undefined,
        tasks: Array.isArray(p.tasks) ? p.tasks : undefined,
        encryptedAccessToken: encryptSecret(normalizeMetaAccessToken(String(p.access_token))),
      }));

    if (encryptedPages.length === 0) {
      throw new Error(
        'No manageable Facebook Pages with access tokens were returned for this account.'
      );
    }

    const sessionId = createPendingPageSession({
      businessId: stateCheck.businessId,
      ownerUid: stateCheck.ownerUid,
      pages: encryptedPages,
    });

    res.cookie(OAUTH_SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 15 * 60 * 1000,
    });

    return res.type('html').send(renderOAuthCallbackHtml(true, undefined, sessionId));
  } catch (err) {
    const safeMsg = err instanceof Error ? err.message : 'Meta OAuth failed';
    console.error('[Meta OAuth] Callback failed:', safeMsg);
    recordRecentOAuthError(stateCheck.businessId, stateCheck.ownerUid, safeMsg);
    // Avoid 502/503/504 (AI Studio Nginx intercepts them with warmup.html)
    return res.status(500).type('html').send(renderOAuthCallbackHtml(false, safeMsg));
  }
});

app.get(
  '/api/integrations/messenger/oauth/pages',
  requireAuthenticatedUser,
  async (req, res) => {
    const verified = await assertOwnedBusinessFromRequest(
      req,
      res,
      typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
    );
    if (!verified) return;

    const cookies = parseCookieHeader(req.header('cookie'));
    let sid =
      (typeof req.query['sessionId'] === 'string' ? req.query['sessionId'] : undefined) ||
      req.header('x-meta-oauth-session') ||
      cookies[OAUTH_SESSION_COOKIE_NAME];
    let session = getPendingPageSession(sid);
    if (!session) {
      const ownerFallback = findPendingPageSessionForOwner(
        verified.businessId,
        verified.authUser.uid
      );
      if (ownerFallback) {
        sid = ownerFallback.sessionId;
        session = ownerFallback.session;
      }
    }
    if (!session) {
      const recentError = consumeRecentOAuthError(verified.businessId, verified.authUser.uid);
      if (recentError) {
        return res.status(400).json({
          ok: false,
          error: recentError,
        });
      }
      return res.status(404).json({
        ok: false,
        error:
          'No active Facebook Page selection session found. Please click Connect Facebook Page again.',
        errorAr:
          'لم يتم العثور على جلسة ربط نشطة لصفحة فيسبوك. يرجى الضغط على "ربط صفحة فيسبوك" والمحاولة مجدداً.',
      });
    }

    const isPlatformAdmin = getAuthorizedAdminEmails().has(verified.authUser.email.toLowerCase());
    if (
      session.businessId !== verified.businessId &&
      session.ownerUid !== verified.authUser.uid &&
      !isPlatformAdmin
    ) {
      return res.status(403).json({
        ok: false,
        error: 'Session belongs to a different store or user.',
        errorAr: 'جلسة الربط لا تخص هذا المتجر أو المستخدم.',
      });
    }

    // Never expose Page access tokens to the client
    return res.json({
      ok: true,
      sessionId: sid,
      pages: session.pages.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category || '',
        canMessage:
          !p.tasks ||
          p.tasks.length === 0 ||
          p.tasks.includes('MESSAGING') ||
          p.tasks.includes('MANAGE') ||
          p.tasks.includes('MODERATE'),
      })),
    });
  }
);

app.post(
  '/api/integrations/messenger/oauth/select-page',
  requireAuthenticatedUser,
  async (req, res) => {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, req.get('host'))) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin.' });
    }

    const { businessId, pageId, sessionId } = req.body as {
      businessId?: string;
      pageId?: string;
      sessionId?: string;
    };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;

    if (!pageId) {
      return res.status(400).json({ ok: false, error: 'pageId is required.' });
    }

    const cookies = parseCookieHeader(req.header('cookie'));
    let sid =
      (typeof sessionId === 'string' ? sessionId : undefined) ||
      req.header('x-meta-oauth-session') ||
      cookies[OAUTH_SESSION_COOKIE_NAME];
    let session = getPendingPageSession(sid);
    if (!session) {
      const ownerFallback = findPendingPageSessionForOwner(
        verified.businessId,
        verified.authUser.uid
      );
      if (ownerFallback) {
        sid = ownerFallback.sessionId;
        session = ownerFallback.session;
      }
    }
    if (!session) {
      return res.status(400).json({
        ok: false,
        error: 'Page selection session expired. Please reconnect your Facebook Page.',
        errorAr:
          'انتهت صلاحية جلسة اختيار الصفحة. يرجى الضغط على "ربط صفحة فيسبوك" واختيار الصفحة مجدداً.',
      });
    }

    const isPlatformAdmin = getAuthorizedAdminEmails().has(verified.authUser.email.toLowerCase());
    if (
      session.businessId !== verified.businessId &&
      session.ownerUid !== verified.authUser.uid &&
      !isPlatformAdmin
    ) {
      return res.status(403).json({
        ok: false,
        error: 'Session belongs to a different store or user.',
        errorAr: 'جلسة الربط لا تخص هذا المتجر أو المستخدم.',
      });
    }

    const selected = session.pages.find((p) => p.id === pageId);
    if (!selected) {
      return res.status(404).json({
        ok: false,
        error: 'Selected Facebook Page was not found in your authorized Pages list.',
      });
    }

    // Prevent another store owner from hijacking an already-connected Page ID
    const conflict = findConnectionByPageId('messenger', selected.id);
    if (
      conflict &&
      conflict.businessId !== verified.businessId &&
      conflict.ownerUid &&
      conflict.ownerUid !== verified.authUser.uid
    ) {
      return res.status(409).json({
        ok: false,
        error: 'This Facebook Page is already connected to another OrderPilot store account.',
      });
    }

    const { decryptSecret } = await import('./src/server/cryptoVault');
    let pageAccessToken = '';
    try {
      pageAccessToken = normalizeMetaAccessToken(decryptSecret(selected.encryptedAccessToken));
    } catch {
      return res.status(500).json({ ok: false, error: 'Failed to read encrypted Page session.' });
    }

    // Subscribe Page to Messenger webhook fields (messages, messaging_postbacks)
    const subRes = await subscribePageToMessengerWebhooks({
      pageId: selected.id,
      pageAccessToken,
      businessId: verified.businessId,
    });

    if (!subRes.ok && subRes.tokenStatus === 'expired') {
      return res.status(400).json({
        ok: false,
        error: subRes.error || 'Facebook Page token expired. Please reconnect.',
      });
    }

    saveChannelCredentials(verified.businessId, 'messenger', {
      ownerUid: verified.authUser.uid,
      pageOrPhoneId: selected.id,
      accountName: selected.name,
      accessToken: pageAccessToken,
      tokenStatus: subRes.ok ? 'valid' : subRes.tokenStatus,
      webhookVerified: subRes.ok,
      webhookSubscribedFields: subRes.ok ? ['messages', 'messaging_postbacks'] : [],
      lastError: subRes.ok ? undefined : subRes.error,
    });

    deletePendingPageSession(sid);
    res.clearCookie(OAUTH_SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);

    return res.json({
      ok: true,
      warning: subRes.ok ? undefined : subRes.error,
      integration: getSanitizedChannelStatus(verified.businessId, 'messenger'),
    });
  }
);

app.get(
  '/api/integrations/messenger/status',
  requireAuthenticatedUser,
  async (req, res) => {
    const verified = await assertOwnedBusinessFromRequest(
      req,
      res,
      typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
    );
    if (!verified) return;
    return res.json({
      ok: true,
      integration: getSanitizedChannelStatus(verified.businessId, 'messenger'),
    });
  }
);

app.post(
  '/api/integrations/messenger/ai-toggle',
  requireAuthenticatedUser,
  async (req, res) => {
    const { businessId, enabled } = req.body as { businessId?: string; enabled?: boolean };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'enabled boolean is required.' });
    }
    const updated = setChannelAiAutoReply(verified.businessId, 'messenger', enabled);
    if (!updated) {
      return res.status(404).json({
        ok: false,
        error: 'Connect a Facebook Page before configuring Messenger AI replies.',
      });
    }
    updateStoreAiAutoReply(verified.businessId, enabled);
    return res.json({
      ok: true,
      integration: getSanitizedChannelStatus(verified.businessId, 'messenger'),
    });
  }
);

app.get(
  '/api/integrations/messenger/conversations',
  requireAuthenticatedUser,
  async (req, res) => {
    const verified = await assertOwnedBusinessFromRequest(
      req,
      res,
      typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
    );
    if (!verified) return;

    const inbox = getBusinessMessengerInbox(verified.businessId);
    return res.json({
      ok: true,
      customers: inbox.customers,
      conversations: inbox.conversations,
      updatedAt: inbox.updatedAt,
    });
  }
);

app.post(
  '/api/integrations/messenger/conversations/:convId/ai-pause',
  requireAuthenticatedUser,
  async (req, res) => {
    const { businessId, aiPaused, status } = req.body as {
      businessId?: string;
      aiPaused?: boolean;
      status?: 'open' | 'pending_human' | 'resolved';
    };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;
    if (typeof aiPaused !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'aiPaused boolean is required.' });
    }
    const conv = setMessengerConversationAiPaused({
      businessId: verified.businessId,
      conversationId: req.params.convId,
      aiPaused,
      status,
    });
    if (!conv) {
      return res.status(404).json({ ok: false, error: 'Conversation not found.' });
    }
    return res.json({ ok: true, conversation: conv });
  }
);

app.post(
  '/api/integrations/messenger/conversations/:convId/read',
  requireAuthenticatedUser,
  async (req, res) => {
    const { businessId } = req.body as { businessId?: string };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;
    const conv = markMessengerConversationRead({
      businessId: verified.businessId,
      conversationId: req.params.convId,
    });
    return res.json({ ok: true, conversation: conv });
  }
);

// ── Official Channel Integrations & Webhooks ────────────────────────────────
app.post(
  '/api/integrations/:channel/connect',
  requireAuthenticatedUser,
  async (req, res) => {
    const channel = req.params.channel as ChannelType;
    const { businessId, accessToken, pageOrPhoneId, appSecret } = req.body as {
      businessId?: string;
      accessToken?: string;
      pageOrPhoneId?: string;
      appSecret?: string;
    };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;

    if (!accessToken || !pageOrPhoneId) {
      return res.status(400).json({
        ok: false,
        error: 'accessToken and pageOrPhoneId are required.',
        errorAr: 'يرجى إدخال معرف الحساب (Page / Phone ID) ورمز الوصول الرسمي.',
      });
    }
    const cleanId = String(pageOrPhoneId).trim();
    if (/^https?:\/\//i.test(cleanId)) {
      return res.status(400).json({
        ok: false,
        error: 'Enter the numeric Page or Phone Number ID, not a URL.',
        errorAr: 'يرجى إدخال المعرف الرقمي (ID) وليس رابط الصفحة.',
      });
    }
    const tokenCheck = validateManualMetaTokenFormat(accessToken, channel);
    if (!tokenCheck.ok) {
      return res.status(400).json({
        ok: false,
        error: tokenCheck.error,
        errorAr: tokenCheck.errorAr,
      });
    }
    saveChannelCredentials(verified.businessId, channel, {
      ownerUid: verified.authUser.uid,
      accessToken: tokenCheck.token,
      pageOrPhoneId: cleanId,
      appSecret,
    });
    const testResult = await testOfficialChannelConnection(verified.businessId, channel);
    if (!testResult.ok) {
      disconnectChannelCredentials(verified.businessId, channel);
      return res.status(400).json(testResult);
    }
    return res.json({
      ...testResult,
      integration: getSanitizedChannelStatus(verified.businessId, channel),
    });
  }
);

app.post(
  '/api/integrations/:channel/test',
  requireAuthenticatedUser,
  async (req, res) => {
    const channel = req.params.channel as ChannelType;
    const { businessId } = req.body as { businessId?: string };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;

    const result = await testOfficialChannelConnection(verified.businessId, channel);
    return res.status(result.ok ? 200 : 400).json({
      ...result,
      integration: getSanitizedChannelStatus(verified.businessId, channel),
    });
  }
);

app.post(
  '/api/integrations/:channel/disconnect',
  requireAuthenticatedUser,
  async (req, res) => {
    const channel = req.params.channel as ChannelType;
    const { businessId } = req.body as { businessId?: string };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;

    disconnectChannelCredentials(verified.businessId, channel);
    return res.json({
      ok: true,
      status: 'disconnected',
      integration: getSanitizedChannelStatus(verified.businessId, channel),
    });
  }
);

app.post(
  '/api/integrations/:channel/send',
  requireAuthenticatedUser,
  async (req, res) => {
    const channel = req.params.channel as ChannelType;
    const { businessId, recipientId, text, conversationId, senderType, providerUsed, explanation } =
      req.body as {
        businessId?: string;
        recipientId?: string;
        text?: string;
        conversationId?: string;
        senderType?: 'human' | 'ai';
        providerUsed?: string;
        explanation?: string;
      };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;

    if (!recipientId || !text) {
      return res.status(400).json({ error: 'recipientId and text are required.' });
    }

    if (channel === 'messenger') {
      const outcome = await recordAndSendMessengerReply({
        businessId: verified.businessId,
        recipientPsid: recipientId,
        conversationId,
        text,
        senderType: senderType === 'ai' ? 'ai' : 'human',
        providerUsed,
        explanation,
      });
      return res.status(outcome.ok ? 200 : 400).json({
        ...outcome,
        integration: getSanitizedChannelStatus(verified.businessId, 'messenger'),
      });
    }

    const result = await sendOfficialChannelMessage({
      businessId: verified.businessId,
      channel,
      recipientId,
      text,
    });
    return res.status(result.ok ? 200 : 400).json(result);
  }
);

// Meta Webhook Verification Handshake
app.get('/api/webhooks/:channel', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'].trim() : '';
  const challenge = req.query['hub.challenge'];
  const queryBiz = typeof req.query['businessId'] === 'string' ? req.query['businessId'].trim() : undefined;

  if (mode === 'subscribe' && token) {
    if (queryBiz) {
      const storeExpected = getEffectiveMetaCredentials(queryBiz).webhookVerifyToken;
      if (storeExpected && token === storeExpected) {
        recordMetaWebhookVerify(queryBiz, true);
        return res.status(200).send(String(challenge ?? ''));
      }
      recordMetaWebhookVerify(queryBiz, false);
      return res.status(403).json({ error: 'Webhook verification failed.' });
    }

    const matchedStoreIds = findBusinessIdsByVerifyToken(token);
    if (matchedStoreIds.length > 0) {
      for (const bizId of matchedStoreIds) {
        recordMetaWebhookVerify(bizId, true);
      }
      return res.status(200).send(String(challenge ?? ''));
    }

    const globalExpected = getEffectiveMetaCredentials().webhookVerifyToken;
    if (globalExpected && token === globalExpected) {
      return res.status(200).send(String(challenge ?? ''));
    }
  }

  if (queryBiz) {
    recordMetaWebhookVerify(queryBiz, false);
  }
  return res.status(403).json({ error: 'Webhook verification failed.' });
});

// Meta Webhook Receiver with Signature Validation, Idempotency & AI Reply Dispatch
app.post('/api/webhooks/:channel', async (req: Request & { rawBody?: Buffer }, res: Response) => {
  const channel = req.params.channel as ChannelType;
  const signature = req.header('x-hub-signature-256');
  const queryBiz = typeof req.query['businessId'] === 'string' ? req.query['businessId'].trim() : '';
  const entryId = req.body?.entry?.[0]?.id ? String(req.body.entry[0].id).trim() : '';
  const routedConn = entryId ? findConnectionByPageId(channel, entryId) : undefined;

  const candidateSecrets = new Set<string>();
  const addSecret = (s?: string) => {
    const clean = s?.trim();
    if (clean) candidateSecrets.add(clean);
  };

  if (queryBiz) {
    addSecret(getEffectiveMetaCredentials(queryBiz).appSecret);
  }
  if (routedConn?.businessId) {
    addSecret(getEffectiveMetaCredentials(routedConn.businessId).appSecret);
    addSecret(getChannelCredentials(routedConn.businessId, channel)?.appSecret);
  }
  addSecret(getEffectiveMetaCredentials().appSecret);

  if (candidateSecrets.size === 0) {
    return res.status(500).json({ error: 'Meta App Secret is not configured for this store.' });
  }

  const rawPayload = req.rawBody ?? JSON.stringify(req.body);
  const signatureValid = Array.from(candidateSecrets).some((secret) =>
    verifyMetaWebhookSignature(rawPayload, signature, secret)
  );

  if (!signatureValid) {
    const diagBiz = queryBiz || routedConn?.businessId;
    if (diagBiz) {
      recordMetaWebhookEvent({
        businessId: diagBiz,
        pageId: entryId || undefined,
        signatureValid: false,
      });
    }
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  if (channel === 'messenger') {
    const summary = await processMetaMessengerWebhookPayload(req.body);
    return res.status(200).json({
      ok: true,
      processed: true,
      ...summary,
    });
  }

  const eventId = req.body?.entry?.[0]?.id
    ? `${channel}:${req.body.entry[0].id}:${req.body.entry[0].time ?? ''}`
    : '';
  if (eventId && !registerWebhookEventId(eventId)) {
    return res.status(200).json({ ok: true, deduplicated: true });
  }
  return res.status(200).json({ ok: true, processed: true });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OrderPilot AI server listening on http://localhost:${PORT}`);
  });
}

startServer();
