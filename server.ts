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
  Language,
  Product,
  SubscriptionPlan,
  SubscriptionStatus,
} from './src/shared/types';
import {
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
  requirePlatformAdmin,
  requireSuperAdmin,
  verifyAdminBearerToken,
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
  grantAdminRole,
  recordAuditLog,
  registerOrUpdateBusiness,
  registerOrUpdateUser,
  reviewPaymentRequest,
  revokeAdminRole,
  setBusinessSuspension,
  setUserAccountStatus,
  updateSubscriptionRecord,
  updateSubscriptionStatus,
  upsertPlan,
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
  disconnectChannelCredentials,
  registerWebhookEventId,
  saveChannelCredentials,
  sendOfficialChannelMessage,
  testOfficialChannelConnection,
  verifyMetaWebhookSignature,
} from './src/server/channelAdapters';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Simple per-IP sliding window rate limiter for /api routes
const rateHits = new Map<string, { count: number; resetAt: number }>();
function apiRateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || 'local';
  const now = Date.now();
  const entry = rateHits.get(ip);
  if (!entry || now > entry.resetAt) {
    rateHits.set(ip, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  entry.count += 1;
  if (entry.count > 120) {
    return res.status(429).json({ error: 'Rate limit exceeded. Try again shortly.' });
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

function buildSimulatedDemoReply(params: {
  customerMessage: string;
  language: Language;
  products: Product[];
  knowledge: BusinessKnowledge;
  deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
}): { text: string; explanation: string; extractedOrderIntent: boolean; escalated?: boolean } {
  const msg = params.customerMessage.toLowerCase();
  const matchedProduct =
    params.products.find(
      (p) =>
        msg.includes(p.name.toLowerCase()) ||
        msg.includes(p.sku.toLowerCase()) ||
        msg.includes('سترة') ||
        msg.includes('حذاء') ||
        msg.includes('jacket') ||
        msg.includes('ساعة') ||
        msg.includes('watch') ||
        msg.includes('هودي') ||
        msg.includes('hoodie') ||
        msg.includes('عطر') ||
        msg.includes('سعر') ||
        msg.includes('شحال') ||
        msg.includes('prix') ||
        msg.includes('price')
    ) || params.products[0];

  const isComplaint =
    msg.includes('شكوى') ||
    msg.includes('مشكلة') ||
    msg.includes('تأخر') ||
    msg.includes('استرجاع') ||
    msg.includes('المسؤول') ||
    msg.includes('réclamation') ||
    msg.includes('problème') ||
    msg.includes('complaint') ||
    msg.includes('refund') ||
    msg.includes('manager');

  const isMissingInfo =
    msg.includes('باريس') ||
    msg.includes('tokyo') ||
    msg.includes('70%') ||
    msg.includes('خصم سري') ||
    msg.includes('remise cachée') ||
    msg.includes('unlisted');

  const isDeliveryQuestion =
    msg.includes('توصيل') ||
    msg.includes('شحن') ||
    msg.includes('livraison') ||
    msg.includes('delivery') ||
    msg.includes('wilaya');

  const isOrderIntent =
    msg.includes('طلب') ||
    msg.includes('نحب') ||
    msg.includes('بغيت') ||
    msg.includes('شري') ||
    msg.includes('commande') ||
    msg.includes('order') ||
    msg.includes('buy') ||
    /0[567]\d{8}/.test(msg);

  const productPrice = matchedProduct
    ? `${matchedProduct.salePrice && matchedProduct.salePrice > 0 ? matchedProduct.salePrice : matchedProduct.price}`
    : '';

  const areaSummary =
    params.deliveryAreas && params.deliveryAreas.length > 0
      ? params.deliveryAreas.map((a) => `${a.name}: ${a.fee}`).join(' | ')
      : '';

  if (isComplaint) {
    return {
      text:
        params.language === 'fr'
          ? `[Escalade Humaine] Je suis désolé pour ce désagrément. Votre réclamation est transmise immédiatement au responsable de ${params.knowledge.businessName} qui prendra le relais.`
          : params.language === 'en'
          ? `[Escalated to Owner] I am sorry for the inconvenience. I have paused automatic replies and escalated your complaint directly to the ${params.knowledge.businessName} manager.`
          : `[تصعيد للمالك] نعتذر بشدة عن هذا الإزعاج. تم إيقاف الرد التلقائي وتحويل شكواك فوراً لمسؤول ${params.knowledge.businessName} للمتابعة الشخصية.`,
      explanation:
        params.language === 'ar'
          ? 'تم رصد شكوى أو طلب استرجاع وتفعيل قاعدة التصعيد للموظف البشري.'
          : 'Complaint / refund detected and human escalation rule triggered.',
      extractedOrderIntent: false,
      escalated: true,
    };
  }

  if (isMissingInfo) {
    return {
      text:
        params.language === 'fr'
          ? `[Vérification Honnête] Cette information n'est pas confirmée dans notre catalogue ou base de connaissances chez ${params.knowledge.businessName}. Je vérifie avec le responsable sans rien inventer.`
          : params.language === 'en'
          ? `[Honesty Guardrail] That detail is not confirmed in ${params.knowledge.businessName}'s catalog or store policies. Let me confirm with the store owner so we never give inaccurate info.`
          : `[التزام الصدق] هذه المعلومة غير مسجلة في كتالوج أو سياسات ${params.knowledge.businessName}. سأتحقق مع مالك المتجر مباشرة ولن أقدّم أي وعود غير مؤكدة.`,
      explanation:
        params.language === 'ar'
          ? 'المعلومة غير موجودة في قاعدة المعرفة — امتنع الموظف الذكي عن الاختلاق.'
          : 'Missing info check: AI refused to invent unverified facts.',
      extractedOrderIntent: false,
    };
  }

  if (params.language === 'fr') {
    if (isOrderIntent && matchedProduct) {
      return {
        text: `[Assistant Démo] Parfait ! "${matchedProduct.name}" est disponible à ${productPrice} (Stock: ${matchedProduct.stockQuantity}). Pour créer votre brouillon de commande, merci de confirmer : nom complet, téléphone, wilaya et adresse.`,
        explanation: 'Intention d’achat détectée et prix vérifié depuis le catalogue réel.',
        extractedOrderIntent: true,
      };
    }
    if (isDeliveryQuestion) {
      return {
        text: `[Assistant Démo] ${params.knowledge.deliveryPolicy}${areaSummary ? ` Tarifs enregistrés : ${areaSummary}.` : ''}`,
        explanation: 'Réponse basée uniquement sur les zones et tarifs de livraison enregistrés.',
        extractedOrderIntent: false,
      };
    }
    return {
      text: matchedProduct
        ? `[Assistant Démo] Bonjour ! Chez ${params.knowledge.businessName}, "${matchedProduct.name}" est à ${productPrice} (${matchedProduct.available ? `${matchedProduct.stockQuantity} en stock` : 'Rupture de stock'}).`
        : `[Assistant Démo] Bonjour ! Bienvenue chez ${params.knowledge.businessName}. Comment puis-je vous aider aujourd'hui ?`,
      explanation: 'Réponse basée sur la base de connaissances et le stock du magasin.',
      extractedOrderIntent: false,
    };
  }

  if (params.language === 'en') {
    if (isOrderIntent && matchedProduct) {
      return {
        text: `[Demo Assistant] Great! "${matchedProduct.name}" is in stock (${matchedProduct.stockQuantity} units) at ${productPrice}. To create your order draft for owner review, please share your full name, phone number, city/area, and delivery address.`,
        explanation: 'Purchase intent detected with verified inventory facts.',
        extractedOrderIntent: true,
      };
    }
    if (isDeliveryQuestion) {
      return {
        text: `[Demo Assistant] ${params.knowledge.deliveryPolicy}${areaSummary ? ` Recorded rates: ${areaSummary}.` : ''}`,
        explanation: 'Response grounded strictly in configured store delivery policy and rates.',
        extractedOrderIntent: false,
      };
    }
    return {
      text: matchedProduct
        ? `[Demo Assistant] Hello! At ${params.knowledge.businessName}, "${matchedProduct.name}" is priced at ${productPrice} (${matchedProduct.available ? `${matchedProduct.stockQuantity} in stock` : 'Out of stock'}).`
        : `[Demo Assistant] Welcome to ${params.knowledge.businessName}! How can I help you today?`,
      explanation: 'Grounded in real store catalog and delivery policy.',
      extractedOrderIntent: false,
    };
  }

  // Arabic (default)
  if (isOrderIntent && matchedProduct) {
    return {
      text: `[مساعد تجريبي] أهلاً بك في ${params.knowledge.businessName}! المنتج "${matchedProduct.name}" متوفر بسعر ${productPrice} (الكمية المتاحة: ${matchedProduct.stockQuantity}). لإعداد مسودة الطلب للمراجعة، يرجى تزويدنا بالاسم الكامل، رقم الهاتف، الولاية، والعنوان.`,
      explanation: 'تم رصد نية شراء والتحقق من السعر والمخزون الفعلي.',
      extractedOrderIntent: true,
    };
  }

  if (isDeliveryQuestion) {
    return {
      text: `[مساعد تجريبي] ${params.knowledge.deliveryPolicy}${areaSummary ? ` الأسعار المسجلة: ${areaSummary}.` : ''}`,
      explanation: 'إجابة مستندة إلى سياسة وأسعار التوصيل الحقيقية للمتجر.',
      extractedOrderIntent: false,
    };
  }

  return {
    text: matchedProduct
      ? `[مساعد تجريبي] مرحباً بك في ${params.knowledge.businessName}! سعر "${matchedProduct.name}" هو ${productPrice} (${matchedProduct.available ? `متوفر ${matchedProduct.stockQuantity} قطعة` : 'غير متوفر حالياً'}).`
      : `[مساعد تجريبي] مرحباً بك في ${params.knowledge.businessName}! كيف يمكنني مساعدتك اليوم؟`,
    explanation: 'إجابة مستندة إلى قاعدة المعرفة والمنتجات الحقيقية للمتجر.',
    extractedOrderIntent: false,
  };
}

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
app.post('/api/sync/user', (req, res) => {
  const { uid, email, displayName, preferredLanguage } = req.body as {
    uid?: string;
    email?: string;
    displayName?: string;
    preferredLanguage?: 'ar' | 'fr' | 'en';
  };
  if (!uid || !email) {
    return res.status(400).json({ ok: false, error: 'uid and email are required.' });
  }
  registerOrUpdateUser({ uid, email, displayName, preferredLanguage });
  return res.json({ ok: true });
});

app.post('/api/sync/business', (req, res) => {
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
  if (!id || !ownerId || !name) {
    return res.status(400).json({ ok: false, error: 'id, ownerId, and name are required.' });
  }
  registerOrUpdateBusiness({
    id,
    ownerId,
    ownerEmail,
    name,
    category: category || 'General Store',
    description,
    language: language || 'ar',
    currency: currency || 'DZD',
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

// ── Server-Side Free AI Router & Employee Inference ─────────────────────────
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
    allowDemoFallback,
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
    allowDemoFallback?: boolean;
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

  if (allowDemoFallback) {
    const sim = buildSimulatedDemoReply({
      customerMessage: sanitizedMsg,
      language: language || aiSettings?.defaultLanguage || 'ar',
      products: products ?? [],
      knowledge,
      deliveryAreas,
    });
    return res.json({
      ok: true,
      simulated: true,
      providerId: 'demo_simulator',
      model: 'scripted-demo-assistant',
      serviceStatus: platformReply.serviceStatus,
      ...sim,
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

// ── Official Channel Integrations & Webhooks ────────────────────────────────
app.post('/api/integrations/:channel/connect', async (req, res) => {
  const channel = req.params.channel as ChannelType;
  const { businessId, accessToken, pageOrPhoneId, appSecret } = req.body as {
    businessId?: string;
    accessToken?: string;
    pageOrPhoneId?: string;
    appSecret?: string;
  };
  if (!businessId || !accessToken || !pageOrPhoneId) {
    return res.status(400).json({ error: 'businessId, accessToken, and pageOrPhoneId are required.' });
  }
  saveChannelCredentials(businessId, channel, { accessToken, pageOrPhoneId, appSecret });
  const testResult = await testOfficialChannelConnection(businessId, channel);
  if (!testResult.ok) {
    disconnectChannelCredentials(businessId, channel);
    return res.status(400).json(testResult);
  }
  return res.json(testResult);
});

app.post('/api/integrations/:channel/test', async (req, res) => {
  const channel = req.params.channel as ChannelType;
  const { businessId } = req.body as { businessId?: string };
  if (!businessId) {
    return res.status(400).json({ error: 'businessId is required.' });
  }
  const result = await testOfficialChannelConnection(businessId, channel);
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/integrations/:channel/disconnect', (req, res) => {
  const channel = req.params.channel as ChannelType;
  const { businessId } = req.body as { businessId?: string };
  if (!businessId) {
    return res.status(400).json({ error: 'businessId is required.' });
  }
  disconnectChannelCredentials(businessId, channel);
  return res.json({ ok: true, status: 'disconnected' });
});

app.post('/api/integrations/:channel/send', async (req, res) => {
  const channel = req.params.channel as ChannelType;
  const { businessId, recipientId, text } = req.body as {
    businessId?: string;
    recipientId?: string;
    text?: string;
  };
  if (!businessId || !recipientId || !text) {
    return res.status(400).json({ error: 'businessId, recipientId, and text are required.' });
  }
  const result = await sendOfficialChannelMessage({
    businessId,
    channel,
    recipientId,
    text,
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

// Meta Webhook Verification Handshake
app.get('/api/webhooks/:channel', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN;
  if (mode === 'subscribe' && expectedToken && token === expectedToken) {
    return res.status(200).send(String(challenge ?? ''));
  }
  return res.status(403).json({ error: 'Webhook verification failed.' });
});

// Meta Webhook Receiver with Signature Validation & Idempotency
app.post('/api/webhooks/:channel', (req: Request & { rawBody?: Buffer }, res: Response) => {
  const signature = req.header('x-hub-signature-256');
  const appSecret = process.env.META_APP_SECRET;
  if (!appSecret) {
    return res.status(503).json({ error: 'META_APP_SECRET is not configured on the server.' });
  }
  if (!verifyMetaWebhookSignature(req.rawBody ?? JSON.stringify(req.body), signature, appSecret)) {
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }
  const eventId = req.body?.entry?.[0]?.id ? `${req.params.channel}:${req.body.entry[0].id}:${req.body.entry[0].time ?? ''}` : '';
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
