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
  getBackendFirebaseDiagnostics,
  verifyAdminBearerToken,
  type AuthenticatedUserContext,
  type VerifiedAdminContext,
} from './src/server/adminAuth';
import {
  requireAuthenticatedUser,
  requirePlatformAdmin,
  requireSuperAdmin,
} from './src/server/expressAuth';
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
  getSanitizedChannelStatus,
  registerWebhookEventId,
  saveChannelCredentials,
  sendOfficialChannelMessage,
  setChannelAiAutoReply,
  subscribePageToMessengerWebhooks,
  testOfficialChannelConnection,
  verifyMetaWebhookSignature,
} from './src/server/channelAdapters';
import {
  OAUTH_SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  createPendingPageSession,
  deletePendingPageSession,
  getAppUrl,
  getOAuthCookieOptions,
  getPendingPageSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  parseCookieHeader,
  renderOAuthCallbackHtml,
  type PendingMetaPage,
} from './src/server/metaOAuth';
import {
  getBusinessMessengerInbox,
  markMessengerConversationRead,
  processMetaMessengerWebhookPayload,
  recordAndSendMessengerReply,
  setMessengerConversationAiPaused,
  upsertStoreContext,
} from './src/server/messengerService';
import {
  getEffectiveMetaCredentials,
  getSanitizedMetaConfig,
  saveMetaPlatformConfig,
  testMetaPlatformConnection,
} from './src/server/metaConfigManager';
import { runMetaFullDiagnostics } from './src/server/metaDiagnostics';
import {
  getAdminActivationRequests,
  isSupabaseAdminConfigured,
  reviewStoreActivation,
} from './src/server/supabaseAdmin';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
// CRITICAL: Nginx terminates TLS upstream; trust proxy so Secure cookies persist.
app.set('trust proxy', 1);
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
app.get('/api/health', async (_req, res) => {
  const status = await getStorePlatformAiStatus('health');
  res.json({
    ok: true,
    platformAiAvailable: status.aiAvailable,
    geminiServerConfigured: isGeminiConfiguredOnServer(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/diagnostics/firebase', (req, res) => {
  res.json({
    ok: true,
    hostname: req.hostname,
    ...getBackendFirebaseDiagnostics(),
    timestamp: new Date().toISOString(),
  });
});

// ── Zero-Config Platform AI Service Status & One-Click Activation ───────────
// Never returns API keys, credentials, endpoints, tokens, or admin provider lists.
app.get('/api/ai/service-status/:businessId', async (req, res) => {
  const { businessId } = req.params;
  if (!businessId || businessId.length > 128) {
    return res.status(400).json({ error: 'Valid businessId is required.' });
  }
  const summary = await getStorePlatformAiStatus(businessId);
  const [orKey, groqKey] = await Promise.all([
    hasBusinessProviderKey(businessId, 'openrouter'),
    hasBusinessProviderKey(businessId, 'groq'),
  ]);
  const hasCustomStoreKeys = orKey.hasKey || groqKey.hasKey;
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
app.post('/api/ai/providers/key', async (req, res) => {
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
  const { masked } = await saveBusinessProviderKey(businessId, providerId, apiKey);
  return res.json({ ok: true, hasApiKey: true, maskedKey: masked });
});

app.delete('/api/ai/providers/key', async (req, res) => {
  const { businessId, providerId } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
  };
  if (!businessId || !providerId) {
    return res.status(400).json({ error: 'businessId and providerId are required.' });
  }
  await removeBusinessProviderKey(businessId, providerId);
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

app.get('/api/ai/providers/status/:businessId', async (req, res) => {
  const { businessId } = req.params;
  const [openrouter, groq] = await Promise.all([
    hasBusinessProviderKey(businessId, 'openrouter'),
    hasBusinessProviderKey(businessId, 'groq'),
  ]);
  return res.json({
    gemini: { hasKey: isGeminiConfiguredOnServer(), managedByServer: true },
    openrouter,
    groq,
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

  const bootstrapRes = await bootstrapSuperAdmin({
    email: result.admin.email,
    uid: result.admin.uid,
    bootstrapSecret,
  });

  return res.status(bootstrapRes.ok ? 200 : 403).json(bootstrapRes);
});

app.get('/api/admin/ai/providers', requirePlatformAdmin, async (_req, res) => {
  return res.json({ ok: true, ...(await listAdminPlatformProviders()) });
});

app.post('/api/admin/ai/providers', requirePlatformAdmin, async (req, res) => {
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
  const result = await upsertAdminPlatformProvider({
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

app.delete('/api/admin/ai/providers/:id', requirePlatformAdmin, async (req, res) => {
  const deleted = await deleteAdminPlatformProvider(req.params.id);
  return res.status(deleted ? 200 : 404).json({ ok: deleted });
});

app.delete('/api/admin/ai/providers/:id/key', requirePlatformAdmin, async (req, res) => {
  const cleared = await clearAdminProviderCredentials(req.params.id);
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

app.post('/api/admin/ai/providers/:id/pause', requirePlatformAdmin, async (req, res) => {
  const paused = Boolean((req.body as { paused?: boolean })?.paused);
  const updated = await toggleAdminProviderPause(req.params.id, paused);
  if (!updated) {
    return res.status(404).json({ ok: false, error: 'Provider not found.' });
  }
  return res.json({ ok: true, provider: updated });
});

app.post('/api/admin/ai/providers/priority', requirePlatformAdmin, async (req, res) => {
  const orderedIds = (req.body as { orderedIds?: string[] })?.orderedIds;
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return res.status(400).json({ ok: false, error: 'orderedIds array is required.' });
  }
  const providers = await updateAdminProviderPriorities(orderedIds);
  return res.json({ ok: true, providers });
});

// ── Super Admin Dashboard Stats ─────────────────────────────────────────────
app.get('/api/admin/stats', requirePlatformAdmin, async (_req, res) => {
  const stats = await getAdminDashboardStats();
  return res.json({ ok: true, stats });
});

// ── Super Admin User & Account Management ───────────────────────────────────
app.get('/api/admin/users', requirePlatformAdmin, async (_req, res) => {
  const users = await getAllUsersSummary();
  return res.json({ ok: true, users });
});

app.post('/api/admin/users/status', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { uid, status, reason } = req.body as {
    uid?: string;
    status?: 'active' | 'suspended' | 'deactivated';
    reason?: string;
  };
  if (!uid || !status) {
    return res.status(400).json({ ok: false, error: 'uid and status are required.' });
  }
  const result = await setUserAccountStatus({
    uid,
    status,
    reason,
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/businesses/status', requirePlatformAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { businessId, suspended, reason } = req.body as {
    businessId?: string;
    suspended?: boolean;
    reason?: string;
  };
  if (!businessId || typeof suspended !== 'boolean') {
    return res.status(400).json({ ok: false, error: 'businessId and suspended are required.' });
  }
  const result = await setBusinessSuspension({
    businessId,
    suspended,
    reason,
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

// ── Registry Synchronization (User & Store Creation) ───────────────────────
app.post('/api/sync/user', requireAuthenticatedUser, async (req, res) => {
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
  await registerOrUpdateUser({
    uid: authUser.uid,
    email: email || authUser.email,
    displayName,
    preferredLanguage,
  });
  return res.json({ ok: true });
});

app.post('/api/sync/business', requireAuthenticatedUser, async (req, res) => {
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
  const existing = await getRegisteredBusiness(id);
  if (existing && existing.ownerId !== authUser.uid) {
    return res.status(403).json({ ok: false, error: 'Forbidden: Store belongs to another owner.' });
  }
  await registerOrUpdateBusiness({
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

  await upsertStoreContext({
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
app.get('/api/plans', async (_req, res) => {
  const plans = (await getAllPlans()).filter((p) => p.enabled);
  return res.json({ ok: true, plans });
});

app.get('/api/admin/plans', requirePlatformAdmin, async (_req, res) => {
  const plans = await getAllPlans();
  return res.json({ ok: true, plans });
});

app.post('/api/admin/plans', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const plan = req.body as SubscriptionPlan;
  if (!plan?.id || !plan?.name || typeof plan?.priceMonthly !== 'number') {
    return res.status(400).json({ ok: false, error: 'Valid plan object with id, name, and priceMonthly required.' });
  }
  const saved = await upsertPlan(plan, admin?.email || 'admin', admin?.uid || 'admin');
  return res.json({ ok: true, plan: saved });
});

app.delete('/api/admin/plans/:id', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const result = await deletePlan(req.params.id, admin?.email || 'admin', admin?.uid || 'admin');
  return res.status(result.ok ? 200 : 400).json(result);
});

// ── Business Subscriptions Management ───────────────────────────────────────
app.get('/api/subscriptions/:businessId', async (req, res) => {
  const { businessId } = req.params;
  if (!businessId) {
    return res.status(400).json({ error: 'businessId required.' });
  }
  const sub = await getBusinessSubscription(businessId);
  const allPlans = await getAllPlans();
  const plan = (await getPlanById(sub.planId)) || allPlans[0];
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

app.get('/api/admin/subscriptions', requirePlatformAdmin, async (_req, res) => {
  const subscriptions = await getAllSubscriptions();
  return res.json({ ok: true, subscriptions });
});

app.post('/api/admin/subscriptions/assign', requirePlatformAdmin, async (req, res) => {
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
  const sub = await activateSubscriptionManual({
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

app.post('/api/admin/subscriptions/status', requirePlatformAdmin, async (req, res) => {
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
  const sub = await updateSubscriptionStatus({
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
app.post('/api/payment-requests', async (req, res) => {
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

  const created = await createPaymentRequest({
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

app.get('/api/payment-requests/:businessId', async (req, res) => {
  const { businessId } = req.params;
  const all = await getAllPaymentRequests();
  const businessRequests = all.filter((r) => r.businessId === businessId);
  return res.json({ ok: true, requests: businessRequests });
});

app.get('/api/admin/payment-requests', requirePlatformAdmin, async (_req, res) => {
  const requests = await getAllPaymentRequests();
  return res.json({ ok: true, requests });
});

app.post('/api/admin/payment-requests/:id/review', requirePlatformAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { status, adminNotes, durationDays } = req.body as {
    status?: 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
    adminNotes?: string;
    durationDays?: number;
  };
  if (!status) {
    return res.status(400).json({ ok: false, error: 'status is required.' });
  }
  const result = await reviewPaymentRequest({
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
app.get('/api/admin/roles', requireSuperAdmin, async (_req, res) => {
  const roles = await getAllAdminRoles();
  return res.json({ ok: true, roles });
});

app.post('/api/admin/roles/grant', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { email, role } = req.body as {
    email?: string;
    role?: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  };
  if (!email || !role) {
    return res.status(400).json({ ok: false, error: 'email and role are required.' });
  }
  const result = await grantAdminRole({
    email,
    role,
    grantedByEmail: admin?.email || 'super_admin',
    grantedByUid: admin?.uid || 'super_admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/roles/revoke', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { email } = req.body as { email?: string };
  if (!email) {
    return res.status(400).json({ ok: false, error: 'email is required.' });
  }
  const result = await revokeAdminRole({
    email,
    adminEmail: admin?.email || 'super_admin',
    adminUid: admin?.uid || 'super_admin',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

// ── Admin Audit Logs ────────────────────────────────────────────────────────
app.get('/api/admin/audit-logs', requirePlatformAdmin, async (_req, res) => {
  const logs = await getAdminAuditLogs(200);
  return res.json({ ok: true, logs });
});

// ── Super Admin: Meta & Facebook API Settings ───────────────────────────────
app.get('/api/admin/meta/config', requireSuperAdmin, async (req, res) => {
  const baseConfig = await getSanitizedMetaConfig();
  return res.json({
    ok: true,
    config: {
      ...baseConfig,
      oauthRedirectUri: getRedirectUri('/auth/callback', req),
      webhookCallbackUrl: `${getAppUrl(req)}/api/webhooks/messenger`,
    },
  });
});

app.post('/api/admin/meta/config', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const body = req.body as {
    appId?: string;
    appSecret?: string;
    webhookVerifyToken?: string;
    graphApiVersion?: string;
    clearAppSecret?: boolean;
    clearWebhookVerifyToken?: boolean;
  };
  const result = await saveMetaPlatformConfig({
    appId: body?.appId,
    appSecret: body?.appSecret,
    webhookVerifyToken: body?.webhookVerifyToken,
    graphApiVersion: body?.graphApiVersion,
    clearAppSecret: Boolean(body?.clearAppSecret),
    clearWebhookVerifyToken: Boolean(body?.clearWebhookVerifyToken),
    adminEmail: admin?.email || 'super_admin',
    adminUid: admin?.uid || 'super_admin',
  });
  if (result.config) {
    result.config.oauthRedirectUri = getRedirectUri('/auth/callback', req);
    result.config.webhookCallbackUrl = `${getAppUrl(req)}/api/webhooks/messenger`;
  }
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/meta/test', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const result = await testMetaPlatformConnection({
    adminEmail: admin?.email || 'super_admin',
    adminUid: admin?.uid || 'super_admin',
  });
  result.config.oauthRedirectUri = getRedirectUri('/auth/callback', req);
  result.config.webhookCallbackUrl = `${getAppUrl(req)}/api/webhooks/messenger`;
  return res.status(result.ok ? 200 : 400).json(result);
});

// ── Meta Graph API 7-Check Comprehensive Diagnostic Service ─────────────────
app.get('/api/meta/diagnostics', async (req, res) => {
  const businessId = typeof req.query.businessId === 'string' ? req.query.businessId : undefined;
  const report = await runMetaFullDiagnostics(businessId);
  return res.json(report);
});

// ── Supabase Configuration Status & Guided Setup ─────────────────────────────
app.get('/api/config/supabase-status', (_req, res) => {
  const configured = isSupabaseAdminConfigured();
  return res.json({
    ok: true,
    configured,
    url: configured ? (process.env.SUPABASE_URL || null) : null,
    hasServiceKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    instructions: {
      dashboardUrl: 'https://supabase.com/dashboard',
      steps: [
        'Sign in to your Supabase Dashboard at https://supabase.com/dashboard',
        'Select your project (or create a new project)',
        'Navigate to Project Settings > API',
        'Copy the Project URL and anon public API key',
        'Copy the service_role secret key for server-side operations',
        'Set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in your .env file',
        'Run the schema script in supabase/schema.sql inside the Supabase SQL Editor',
      ],
    },
  });
});

// ── Store Activation Requests (Manual Store Approval Workflow) ─────────────
app.get('/api/admin/activation-requests', requirePlatformAdmin, async (_req, res) => {
  const result = await getAdminActivationRequests();
  return res.status(result.ok ? 200 : 500).json(result);
});

app.post('/api/admin/activation-requests/:id/review', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { status, adminNotes, assignPlanId, expirationDays } = req.body as {
    status?: 'APPROVED' | 'REJECTED' | 'CONFIGURATION_REQUIRED' | 'SUSPENDED';
    adminNotes?: string;
    assignPlanId?: string;
    expirationDays?: number;
  };
  if (!status) {
    return res.status(400).json({ ok: false, error: 'Status is required.' });
  }
  const result = await reviewStoreActivation({
    requestId: req.params.id,
    status,
    adminNotes,
    adminId: admin?.uid || 'admin',
    adminEmail: admin?.email || 'admin',
    assignPlanId,
    expirationDays,
  });
  return res.status(result.ok ? 200 : 400).json(result);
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
  const enforcement = await enforceBusinessSubscription(businessId, 'ai_reply');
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
    const hydratedProviders: AiProviderState[] = await Promise.all(
      (providers ?? []).map(async (p) => {
        if (p.providerId === 'gemini') {
          return { ...p, hasApiKey: isGeminiConfiguredOnServer() };
        }
        if (p.providerId === 'openrouter' || p.providerId === 'groq') {
          const stored = await getBusinessProviderKey(businessId, p.providerId);
          return { ...p, hasApiKey: Boolean(stored) };
        }
        return p;
      })
    );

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
      await getEffectiveMetaCredentials();
    if (!metaAppId || !metaAppSecret) {
      return res.status(400).json({
        ok: false,
        error:
          'Meta OAuth is not configured yet. Ask the Super Admin to configure Meta App ID and Meta App Secret in Super Admin > Meta & Facebook API Settings.',
      });
    }

    const { state, nonce } = await createOAuthState({
      businessId: verified.businessId,
      ownerUid: verified.authUser.uid,
    });

    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...getOAuthCookieOptions(req, '/auth/callback'),
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: metaAppId,
      redirect_uri: getRedirectUri('/auth/callback', req),
      response_type: 'code',
      scope: 'pages_show_list,pages_messaging,pages_manage_metadata',
      state,
    });

    return res.json({
      ok: true,
      url: `https://www.facebook.com/${graphApiVersion}/dialog/oauth?${params.toString()}`,
    });
  }
);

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

  res.clearCookie(STATE_COOKIE_NAME, getOAuthCookieOptions(req, '/auth/callback'));

  if (error || !code) {
    return res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, errorDescription || error || 'Authorization cancelled or denied.'));
  }

  const stateCheck = await consumeOAuthState(state, stateNonce);
  if (!stateCheck.valid) {
    return res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Invalid or expired OAuth state. Please try connecting again.'));
  }

  const { appId: metaAppId, appSecret: metaAppSecret, graphApiVersion } =
    await getEffectiveMetaCredentials();
  if (!metaAppId || !metaAppSecret) {
    return res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Meta App ID or Meta App Secret is not configured on the platform.'));
  }

  try {
    // 1. Exchange authorization code for User Access Token
    const tokenUrl = new URL(`https://graph.facebook.com/${graphApiVersion}/oauth/access_token`);
    tokenUrl.searchParams.set('client_id', metaAppId);
    tokenUrl.searchParams.set('client_secret', metaAppSecret);
    tokenUrl.searchParams.set('redirect_uri', getRedirectUri('/auth/callback', req));
    tokenUrl.searchParams.set('code', code);

    const tokenResp = await fetch(tokenUrl.toString());
    const tokenData = (await tokenResp.json().catch(() => ({}))) as {
      access_token?: string;
      error?: { message?: string; code?: number };
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      const classified = classifyMetaApiError(tokenResp.status, tokenData);
      throw new Error(classified.message);
    }

    let userAccessToken = tokenData.access_token;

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
        userAccessToken = longData.access_token;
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
      const classified = classifyMetaApiError(pagesResp.status, pagesData);
      throw new Error(classified.message);
    }

    const encryptedPages: PendingMetaPage[] = await Promise.all(
      pagesData.data
        .filter((p) => Boolean(p?.id && p?.name && p?.access_token))
        .map(async (p) => ({
          id: String(p.id),
          name: String(p.name),
          category: p.category ? String(p.category) : undefined,
          tasks: Array.isArray(p.tasks) ? p.tasks : undefined,
          encryptedAccessToken: await encryptSecret(String(p.access_token)),
        }))
    );

    if (encryptedPages.length === 0) {
      throw new Error(
        'No manageable Facebook Pages with access tokens were returned for this account.'
      );
    }

    const sessionId = await createPendingPageSession({
      businessId: stateCheck.businessId,
      ownerUid: stateCheck.ownerUid,
      pages: encryptedPages,
    });

    res.cookie(OAUTH_SESSION_COOKIE_NAME, sessionId, {
      ...getOAuthCookieOptions(req, '/'),
      maxAge: 15 * 60 * 1000,
    });

    return res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    const safeMsg = err instanceof Error ? err.message : 'Meta OAuth failed';
    console.error('[Meta OAuth] Callback failed:', safeMsg);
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
    const sid = cookies[OAUTH_SESSION_COOKIE_NAME];
    const session = await getPendingPageSession(sid);
    if (
      !session ||
      session.ownerUid !== verified.authUser.uid ||
      session.businessId !== verified.businessId
    ) {
      return res.status(404).json({
        ok: false,
        error: 'No active Facebook Page selection session found. Please click Connect Facebook Page again.',
      });
    }

    // Never expose Page access tokens to the client
    return res.json({
      ok: true,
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
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin.' });
    }

    const { businessId, pageId } = req.body as { businessId?: string; pageId?: string };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;

    if (!pageId) {
      return res.status(400).json({ ok: false, error: 'pageId is required.' });
    }

    const cookies = parseCookieHeader(req.header('cookie'));
    const sid = cookies[OAUTH_SESSION_COOKIE_NAME];
    const session = await getPendingPageSession(sid);
    if (
      !session ||
      session.ownerUid !== verified.authUser.uid ||
      session.businessId !== verified.businessId
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Page selection session expired. Please reconnect your Facebook Page.',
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
    const conflict = await findConnectionByPageId('messenger', selected.id);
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
      pageAccessToken = await decryptSecret(selected.encryptedAccessToken);
    } catch {
      return res.status(500).json({ ok: false, error: 'Failed to read encrypted Page session.' });
    }

    // Subscribe Page to Messenger webhook fields (messages, messaging_postbacks)
    const subRes = await subscribePageToMessengerWebhooks({
      pageId: selected.id,
      pageAccessToken,
    });

    if (!subRes.ok && subRes.tokenStatus === 'expired') {
      return res.status(400).json({
        ok: false,
        error: subRes.error || 'Facebook Page token expired. Please reconnect.',
      });
    }

    await saveChannelCredentials(verified.businessId, 'messenger', {
      ownerUid: verified.authUser.uid,
      pageOrPhoneId: selected.id,
      accountName: selected.name,
      accessToken: pageAccessToken,
      tokenStatus: subRes.ok ? 'valid' : subRes.tokenStatus,
      webhookVerified: subRes.ok,
      webhookSubscribedFields: subRes.ok ? ['messages', 'messaging_postbacks'] : [],
      lastError: subRes.ok ? undefined : subRes.error,
    });

    await deletePendingPageSession(sid);
    res.clearCookie(OAUTH_SESSION_COOKIE_NAME, getOAuthCookieOptions(req, '/'));

    return res.json({
      ok: true,
      warning: subRes.ok ? undefined : subRes.error,
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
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
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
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
    const updated = await setChannelAiAutoReply(verified.businessId, 'messenger', enabled);
    if (!updated) {
      return res.status(404).json({
        ok: false,
        error: 'Connect a Facebook Page before configuring Messenger AI replies.',
      });
    }
    return res.json({
      ok: true,
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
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

    const inbox = await getBusinessMessengerInbox(verified.businessId);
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
    const conv = await setMessengerConversationAiPaused({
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
    const conv = await markMessengerConversationRead({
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
      return res.status(400).json({ error: 'accessToken and pageOrPhoneId are required.' });
    }
    await saveChannelCredentials(verified.businessId, channel, {
      ownerUid: verified.authUser.uid,
      accessToken,
      pageOrPhoneId,
      appSecret,
    });
    const testResult = await testOfficialChannelConnection(verified.businessId, channel);
    if (!testResult.ok) {
      await disconnectChannelCredentials(verified.businessId, channel);
      return res.status(400).json(testResult);
    }
    return res.json({
      ...testResult,
      integration: await getSanitizedChannelStatus(verified.businessId, channel),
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
      integration: await getSanitizedChannelStatus(verified.businessId, channel),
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

    await disconnectChannelCredentials(verified.businessId, channel);
    return res.json({
      ok: true,
      status: 'disconnected',
      integration: await getSanitizedChannelStatus(verified.businessId, channel),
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
        integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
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
app.get('/api/webhooks/:channel', async (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = (await getEffectiveMetaCredentials()).webhookVerifyToken;
  if (mode === 'subscribe' && expectedToken && token === expectedToken) {
    return res.status(200).send(String(challenge ?? ''));
  }
  return res.status(403).json({ error: 'Webhook verification failed.' });
});

// Meta Webhook Receiver with Signature Validation, Idempotency & AI Reply Dispatch
app.post('/api/webhooks/:channel', async (req: Request & { rawBody?: Buffer }, res: Response) => {
  const signature = req.header('x-hub-signature-256');
  const appSecret = (await getEffectiveMetaCredentials()).appSecret;
  if (!appSecret) {
    return res.status(500).json({ error: 'Meta App Secret is not configured on the server.' });
  }
  if (!(await verifyMetaWebhookSignature(req.rawBody ?? JSON.stringify(req.body), signature, appSecret))) {
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  if (req.params.channel === 'messenger') {
    const summary = await processMetaMessengerWebhookPayload(req.body);
    return res.status(200).json({
      ok: true,
      processed: true,
      ...summary,
    });
  }

  const eventId = req.body?.entry?.[0]?.id
    ? `${req.params.channel}:${req.body.entry[0].id}:${req.body.entry[0].time ?? ''}`
    : '';
  if (eventId && !(await registerWebhookEventId(eventId))) {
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
