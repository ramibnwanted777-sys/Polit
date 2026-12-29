import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN_BYPASS_PLAN_ID, selectFreeProviderRoute } from './src/shared/aiRouter';
import { sanitizeCustomerMessage } from './src/shared/security';
import { matchCatalogProductsByVisualAttributes } from './src/shared/visualSearch';
import {
  generateLayeredSvgDraftWithGemini,
  invokeGeminiChatTurn,
  invokeGeminiChatTurnStream,
} from './src/server/geminiChatbot';
import type { ChatTurnPayload } from './src/shared/geminiChat';
import {
  enableInMemoryServerStoreForTest,
  isFirestoreServerConfigured,
} from './src/server/firestoreRest';
import type {
  AiProviderId,
  AiProviderState,
  AiSettings,
  BusinessKnowledge,
  ChannelType,
  Currency,
  DeliveryArea,
  GeminiChatModelId,
  Language,
  Product,
  SubscriptionPlan,
  SubscriptionStatus,
} from './src/shared/types';
import {
  decryptSecret,
  encryptSecret,
  getBusinessProviderKey,
  hasBusinessProviderKey,
  removeBusinessProviderKey,
  saveBusinessProviderKey,
} from './src/server/cryptoVault';
import {
  analyzeProductImageWithGemini,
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
  SERVER_SESSION_COOKIE_NAME,
  SERVER_SESSION_TTL_SECONDS,
  createFirebaseCustomToken,
  createServerSession,
  deleteServerSession,
  getServerSession,
  getUserPreferences,
  saveUserPreferences,
} from './src/server/authSession';
import {
  activateSubscriptionManual,
  bootstrapSuperAdmin,
  cancelBusinessSubscription,
  computeTrialExpiryStatus,
  createPaymentRequest,
  deletePlan,
  enforceBusinessSubscription,
  getAdminAuditLogs,
  getAdminBypassPlan,
  getAdminDashboardStats,
  getAllAdminRoles,
  getAllRegisteredBusinesses,
  getAllPaymentRequests,
  getAllPlans,
  getAllSubscriptions,
  getAllUsersSummary,
  getBusinessSubscription,
  getBusinessSubscriptionHistory,
  getPaymentInstructions,
  getPlanById,
  getPlatformSubscriptionSettings,
  getRegisteredBusiness,
  grantAdminRole,
  listStoreNotifications,
  recordAuditLog,
  registerOrUpdateBusiness,
  registerOrUpdateUser,
  reviewPaymentRequest,
  revokeAdminRole,
  savePaymentInstructions,
  savePlatformSubscriptionSettings,
  setBusinessSuspension,
  setUserAccountStatus,
  updateSubscriptionStatus,
  upsertPlan,
  verifyStoreOwnership,
  listBusinessesByOwner,
} from './src/server/superAdminSystem';
import {
  getAdminSystemHealth,
  runAdminFirestoreLiveProbe,
} from './src/server/systemHealth';
import {
  autoAddAdminProviderFromKey,
  buildGroundedSystemInstruction,
  clearAdminProviderCredentials,
  deleteAdminPlatformProvider,
  discoverAdminProviderModels,
  getAdminAiLatencyStats,
  getBusinessAiUsageCounters,
  getStorePlatformAiStatus,
  listAdminPlatformProviders,
  recordAiLatencyMetric,
  resetBusinessAiQuota,
  runPlatformActivationFlow,
  runPlatformAiChat,
  runPlatformAiChatStream,
  testAdminProviderHealth,
  toggleAdminProviderPause,
  updateAdminProviderPriorities,
  upsertAdminPlatformProvider,
} from './src/server/platformAiManager';
import {
  DATA_DELETION_PAGE_HTML,
  PRIVACY_PAGE_HTML,
  TERMS_PAGE_HTML,
} from './src/shared/legalPagesHtml';
import {
  appendMessengerWebhookDiag,
  classifyMetaApiError,
  disconnectChannelCredentials,
  filterMessengerWebhookDiagForStore,
  findConnectionByPageId,
  getChannelConnectionRecord,
  getMessengerWebhookDiag,
  getPageWebhookSubscription,
  getSanitizedChannelStatus,
  listSanitizedChannelStatuses,
  saveChannelCredentials,
  sendOfficialChannelMessage,
  setChannelAiAutoReply,
  subscribePageToMessengerWebhooks,
  testOfficialChannelConnection,
  verifyMetaWebhookSignature,
  type MessengerWebhookDiagStage,
} from './src/server/channelAdapters';
import {
  completeMetaOAuthCallback,
  connectFacebookPageManually,
  connectPendingMetaAccount,
  fetchMetaPermissionReview,
  getMetaChannelSpec,
  isMetaOAuthChannel,
  platformMetaSetupBlocker,
  sanitizePendingMetaAccounts,
} from './src/server/metaChannelOAuth';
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
  getStoreContext,
  markMessengerConversationRead,
  processMetaChannelWebhookPayload,
  processMetaMessengerWebhookPayload,
  recordAndSendMessengerReply,
  retryMessengerAiReply,
  setMessengerConversationAiPaused,
  upsertStoreContext,
} from './src/server/messengerService';
import {
  deleteBusinessAiAssignment,
  isBusinessAiProviderId,
  listBusinessAiAssignments,
  runAssignedBusinessAiChat,
  saveBusinessAiAssignment,
} from './src/server/businessAiAssignment';
import {
  getEffectiveMetaCredentials,
  getSanitizedMetaConfig,
  listConfiguredMetaAppSecrets,
  listConfiguredMetaWebhookVerifyTokens,
  saveMetaPlatformConfig,
  testMetaPlatformConnection,
} from './src/server/metaConfigManager';
import {
  listMessengerStoreSummaries,
  runMetaFullDiagnostics,
  runMessengerDiagnostics,
} from './src/server/metaDiagnostics';
import {
  getAdminActivationRequests,
  isSupabaseAdminConfigured,
  reviewStoreActivation,
} from './src/server/supabaseAdmin';
import {
  appendAdminSupportReply,
  appendUserSupportMessage,
  createSupportConversation,
  getAdminSupportConversation,
  getSupportConversationForUser,
  listAdminSupportConversations,
  listSupportMessages,
  listUserSupportConversations,
  markSupportConversationReadByUser,
  updateSupportTicketStatus,
} from './src/server/supportService';
import { synthesizeSpeech, transcribeVoiceAudio } from './src/server/voiceService';
import { getLogmothTracer, traceModelCall } from './src/server/logmothTrace';
import {
  AgentMailWebhookError,
  formatAgentMailError,
  handleAgentMailWebhook,
} from './src/server/agentMail';
import {
  createAiFeedback,
  getAdminAiUsageSummary,
  listBusinessAiFeedback,
  listBusinessAiUsage,
  recordAiUsageEvent,
  updateAiFeedback,
} from './src/server/merchantAiInsights';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
// CRITICAL: Nginx terminates TLS upstream; trust proxy so Secure cookies persist.
app.set('trust proxy', 1);
const PORT =
  process.env.NODE_ENV === 'production' &&
  process.env.PORT &&
  process.env.PORT !== process.env.NGINX_PORT
    ? Number(process.env.PORT) || 3000
    : Number(process.env.DEFAULT_APP_PORT) || 3000;

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  next();
});

// Simple per-IP sliding window rate limiter for /api routes.
// Auth / OAuth endpoints use a tighter bucket (60/min) than normal API calls (120/min).
const rateHits = new Map<string, { count: number; resetAt: number }>();
const authRateHits = new Map<string, { count: number; resetAt: number }>();
function hitRateBucket(
  bucket: Map<string, { count: number; resetAt: number }>,
  key: string,
  limit: number
): boolean {
  const now = Date.now();
  const entry = bucket.get(key);
  if (!entry || now > entry.resetAt) {
    bucket.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}
function apiRateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || 'local';
  const isSensitive =
    req.path.startsWith('/api/auth/') ||
    req.path.startsWith('/api/integrations/meta/oauth') ||
    req.path.includes('/oauth/');
  const allowed = isSensitive
    ? hitRateBucket(authRateHits, ip, 60)
    : hitRateBucket(rateHits, ip, 120);
  if (!allowed) {
    return res.status(429).json({
      error: isSensitive
        ? 'Too many authentication attempts. Try again shortly.'
        : 'Rate limit exceeded. Try again shortly.',
    });
  }
  return next();
}

app.use('/api', apiRateLimit);
app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

function isSupportedIntegrationChannel(channel: string): channel is ChannelType {
  return channel === 'messenger' || channel === 'instagram' || channel === 'whatsapp';
}

async function sendExpressSse(
  res: Response,
  generatorFactory: () => AsyncGenerator<unknown>
): Promise<void> {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  let closed = false;
  let iterator: AsyncGenerator<unknown> | null = null;
  res.on('close', () => {
    closed = true;
    void iterator?.return?.(undefined);
  });
  try {
    iterator = generatorFactory();
    for await (const evt of iterator) {
      if (closed) break;
      res.write(`data: ${JSON.stringify(evt)}\n\n`);
    }
  } catch (err) {
    if (!closed) {
      const message = err instanceof Error ? err.message : 'Streaming failed';
      res.write(`data: ${JSON.stringify({ type: 'error', error: message })}\n\n`);
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
}

const userAiRateHits = new Map<string, { count: number; resetAt: number }>();
function requireUserAiRateLimit(req: Request, res: Response, next: NextFunction): void {
  const authUser = (req as Request & { authUser?: AuthenticatedUserContext }).authUser;
  if (!authUser) {
    next();
    return;
  }
  const now = Date.now();
  const entry = userAiRateHits.get(authUser.uid);
  if (!entry || now > entry.resetAt) {
    userAiRateHits.set(authUser.uid, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  entry.count += 1;
  if (entry.count > 30) {
    res.status(429).json({
      ok: false,
      error: 'AI request rate limit exceeded for your account. Please wait a minute.',
    });
    return;
  }
  next();
}

// ── Health & Provider Status ────────────────────────────────────────────────
app.get('/api/health', async (_req, res) => {
  try {
    const status = await getStorePlatformAiStatus('health');
    res.json({
      ok: true,
      platformAiAvailable: status.aiAvailable,
      geminiServerConfigured: isGeminiConfiguredOnServer(),
      firestoreServerConfigured: isFirestoreServerConfigured(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.json({
      ok: true,
      platformAiAvailable: isGeminiConfiguredOnServer(),
      geminiServerConfigured: isGeminiConfiguredOnServer(),
      firestoreServerConfigured: isFirestoreServerConfigured(),
      warning: err instanceof Error ? err.message : 'Health status degraded',
      timestamp: new Date().toISOString(),
    });
  }
});

app.get('/api/diagnostics/firebase', requirePlatformAdmin, (req, res) => {
  res.json({
    ok: true,
    hostname: req.hostname,
    ...getBackendFirebaseDiagnostics(),
    timestamp: new Date().toISOString(),
  });
});

// ── Zero-Config Platform AI Service Status & One-Click Activation ───────────
// Never returns API keys, credentials, endpoints, tokens, or admin provider lists.
app.get('/api/ai/service-status/:businessId', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(req, res, req.params.businessId);
  if (!verified) return;
  const summary = await getStorePlatformAiStatus(verified.businessId);
  const [orKey, groqKey, deepseekKey] = await Promise.all([
    hasBusinessProviderKey(verified.businessId, 'openrouter'),
    hasBusinessProviderKey(verified.businessId, 'groq'),
    hasBusinessProviderKey(verified.businessId, 'deepseek'),
  ]);
  const hasCustomStoreKeys = orKey.hasKey || groqKey.hasKey || deepseekKey.hasKey;
  return res.json({
    ...summary,
    hasCustomStoreKeys,
  });
});

app.post('/api/ai/activate', requireAuthenticatedUser, async (req, res) => {
  const { businessId, language, products, knowledge, aiSettings, deliveryAreas, skipTestConversations } = req.body as {
    businessId?: string;
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
    skipTestConversations?: boolean;
  };

  if (!businessId || !knowledge) {
    return res.status(400).json({ error: 'businessId and business knowledge are required.' });
  }
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;

  const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
  if (!enforcement.allowed) {
    return res.status(enforcement.httpStatus || 403).json({
      ok: false,
      autoRepliesPaused: true,
      reasonCode: enforcement.reasonCode,
      error: enforcement.errorMessage,
    });
  }

  const result = await runPlatformActivationFlow({
    businessId: verified.businessId,
    language: language || aiSettings?.defaultLanguage || 'ar',
    products: products ?? [],
    knowledge,
    aiSettings,
    deliveryAreas,
    skipTestConversations: skipTestConversations === true,
  });

  return res.status(result.ok ? 200 : 503).json(result);
});

// ── Optional Advanced Store-Owner Custom AI Provider Vault ──────────────────
app.post('/api/ai/providers/key', requireAuthenticatedUser, async (req, res) => {
  const { businessId, providerId, apiKey } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
    apiKey?: string;
  };
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;
  if (!providerId || !apiKey || apiKey.trim().length < 8) {
    return res.status(400).json({ error: 'Valid businessId, providerId, and API key are required.' });
  }
  if (providerId === 'gemini') {
    return res.status(400).json({ error: 'Gemini Free Tier uses server-managed environment credentials.' });
  }
  const { masked } = await saveBusinessProviderKey(verified.businessId, providerId, apiKey);
  return res.json({ ok: true, hasApiKey: true, maskedKey: masked });
});

app.delete('/api/ai/providers/key', requireAuthenticatedUser, async (req, res) => {
  const { businessId, providerId } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
  };
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;
  if (!providerId) {
    return res.status(400).json({ error: 'businessId and providerId are required.' });
  }
  await removeBusinessProviderKey(verified.businessId, providerId);
  return res.json({ ok: true, hasApiKey: false });
});

app.post('/api/ai/providers/models', requireAuthenticatedUser, async (req, res) => {
  const { businessId, providerId, ollamaEndpoint } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
    ollamaEndpoint?: string;
  };
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;
  if (!providerId) {
    return res.status(400).json({ error: 'businessId and providerId are required.' });
  }
  const discovery = await discoverFreeModels(verified.businessId, providerId, ollamaEndpoint);
  return res.json(discovery);
});

app.post('/api/ai/providers/test', requireAuthenticatedUser, async (req, res) => {
  const { businessId, providerId, model, ollamaEndpoint } = req.body as {
    businessId?: string;
    providerId?: AiProviderId;
    model?: string;
    ollamaEndpoint?: string;
  };
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;
  if (!providerId || !model) {
    return res.status(400).json({ error: 'businessId, providerId, and model are required.' });
  }
  const startedAt = Date.now();
  const result = await invokeProviderChat({
    businessId: verified.businessId,
    providerId,
    model,
    systemInstruction: 'Reply with a single short confirmation word: OK.',
    userPrompt: 'Connection health check.',
    ollamaEndpoint,
  });
  await recordAiUsageEvent({
    businessId: verified.businessId,
    providerId,
    model: result.model || model,
    requestType: 'test_panel',
    success: result.ok,
    rateLimited: result.errorClass === 'RATE_LIMIT_OR_QUOTA',
    totalTokens: result.totalTokens,
    latencyMs: Date.now() - startedAt,
    errorCode: result.errorClass,
    source: 'merchant_provider_test',
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.get('/api/ai/providers/status/:businessId', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(req, res, req.params.businessId);
  if (!verified) return;
  const [openrouter, groq, deepseek] = await Promise.all([
    hasBusinessProviderKey(verified.businessId, 'openrouter'),
    hasBusinessProviderKey(verified.businessId, 'groq'),
    hasBusinessProviderKey(verified.businessId, 'deepseek'),
  ]);
  return res.json({
    gemini: { hasKey: isGeminiConfiguredOnServer(), managedByServer: true },
    openrouter,
    groq,
    deepseek,
  });
});

// ── Merchant AI Usage & Correction Feedback ─────────────────────────────────
app.get('/api/ai/usage', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(
    req,
    res,
    typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
  );
  if (!verified) return;
  const limit = Number(req.query['limit']) || 100;
  return res.json({ ok: true, summary: await listBusinessAiUsage(verified.businessId, limit) });
});

app.get('/api/ai/feedback', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(
    req,
    res,
    typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
  );
  if (!verified) return;
  return res.json({
    ok: true,
    feedback: await listBusinessAiFeedback(verified.businessId),
  });
});

app.post('/api/ai/feedback', requireAuthenticatedUser, async (req, res) => {
  const body = req.body as {
    businessId?: string;
    customerMessage?: string;
    aiReply?: string;
    correctedReply?: string;
    category?: string;
    conversationId?: string;
    conversationMessageId?: string;
    providerId?: string;
    model?: string;
    source?: string;
    applyToKnowledge?: boolean;
  };
  const verified = await assertOwnedBusinessFromRequest(req, res, body.businessId);
  if (!verified) return;
  const created = await createAiFeedback({
    businessId: verified.businessId,
    customerMessage: body.customerMessage || '',
    aiReply: body.aiReply || '',
    correctedReply: body.correctedReply || '',
    category: body.category,
    conversationId: body.conversationId,
    conversationMessageId: body.conversationMessageId,
    providerId: body.providerId,
    model: body.model,
    source: body.source || 'merchant_panel',
    applyToKnowledge: body.applyToKnowledge,
    createdBy: verified.authUser.uid,
  });
  return res.status(created.ok ? 201 : 400).json(created);
});

app.patch('/api/ai/feedback/:id', requireAuthenticatedUser, async (req, res) => {
  const body = req.body as {
    businessId?: string;
    correctedReply?: string;
    category?: string;
    status?: 'open' | 'resolved' | 'dismissed';
    applyToKnowledge?: boolean;
  };
  const verified = await assertOwnedBusinessFromRequest(req, res, body.businessId);
  if (!verified) return;
  const updated = await updateAiFeedback({
    businessId: verified.businessId,
    id: req.params.id,
    correctedReply: body.correctedReply,
    category: body.category,
    status: body.status,
    applyToKnowledge: body.applyToKnowledge,
    resolvedBy: verified.authUser.uid,
  });
  return res.status(updated.ok ? 200 : updated.error?.includes('not found') ? 404 : 400).json(updated);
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

app.get('/api/admin/ai/usage', requirePlatformAdmin, async (_req, res) => {
  return res.json({ ok: true, summary: await getAdminAiUsageSummary() });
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
    capabilities?: import('./src/shared/types').AiProviderCapability[];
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
    capabilities: body.capabilities,
    enabled: body.enabled,
    paused: body.paused,
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/admin/ai/providers/auto-add', requirePlatformAdmin, async (req, res) => {
  const body = req.body as { apiKey?: string; providerId?: string; name?: string };
  const result = await autoAddAdminProviderFromKey({
    apiKey: body.apiKey || '',
    providerId: body.providerId,
    name: body.name,
  });
  return res
    .status(result.ok ? 200 : result.status === 'needs_choice' ? 409 : 400)
    .json(result);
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

app.get('/api/admin/ai/business-assignments', requirePlatformAdmin, async (_req, res) => {
  return res.json({ ok: true, assignments: await listBusinessAiAssignments() });
});

app.post('/api/admin/ai/business-assignments', requirePlatformAdmin, async (req, res) => {
  const body = (req.body || {}) as {
    businessId?: string;
    providerId?: string;
    model?: string;
    endpointUrl?: string;
    apiKey?: string;
    enabled?: boolean;
  };
  if (!body.businessId?.trim()) {
    return res.status(400).json({ ok: false, error: 'businessId is required.' });
  }
  if (!isBusinessAiProviderId(body.providerId)) {
    return res.status(400).json({
      ok: false,
      error: 'Provider must be openrouter, groq, deepseek, nvidia, or custom.',
    });
  }
  const result = await saveBusinessAiAssignment({
    businessId: body.businessId,
    providerId: body.providerId,
    model: body.model,
    endpointUrl: body.endpointUrl,
    apiKey: body.apiKey,
    enabled: body.enabled,
  });
  return res.status(result.ok ? 200 : 400).json(result);
});

app.delete('/api/admin/ai/business-assignments/:businessId', requirePlatformAdmin, async (req, res) => {
  const deleted = await deleteBusinessAiAssignment(req.params.businessId);
  return res.status(deleted ? 200 : 404).json({ ok: deleted });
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

app.get('/api/admin/businesses', requirePlatformAdmin, async (_req, res) => {
  const businesses = await getAllRegisteredBusinesses();
  return res.json({ ok: true, businesses });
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

// ── Persistent server session (cookie) & saved user preferences ─────────────
function serverSessionCookieOptions(req: Request) {
  const oauthOptions = getOAuthCookieOptions(req, '/');
  return {
    httpOnly: true,
    secure: oauthOptions.secure,
    sameSite: 'lax' as const,
    path: '/',
  };
}

app.post('/api/auth/session', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as Request & { authUser: AuthenticatedUserContext }).authUser;
  const { displayName } = (req.body || {}) as { displayName?: string };
  const session = await createServerSession({
    uid: authUser.uid,
    email: authUser.email,
    displayName,
  });
  res.cookie(SERVER_SESSION_COOKIE_NAME, session.sessionId, {
    ...serverSessionCookieOptions(req),
    maxAge: SERVER_SESSION_TTL_SECONDS * 1000,
  });
  return res.json({ ok: true, expiresAt: session.expiresAt });
});

app.get('/api/auth/session', async (req, res) => {
  const cookies = parseCookieHeader(req.header('cookie'));
  const sid = cookies[SERVER_SESSION_COOKIE_NAME];
  const session = await getServerSession(sid);
  if (!session) {
    if (sid) res.clearCookie(SERVER_SESSION_COOKIE_NAME, serverSessionCookieOptions(req));
    return res.json({ ok: true, authenticated: false });
  }
  const firebaseCustomToken = await createFirebaseCustomToken(session.uid);
  return res.json({
    ok: true,
    authenticated: true,
    user: {
      uid: session.uid,
      email: session.email,
      ...(session.displayName ? { displayName: session.displayName } : {}),
    },
    firebaseCustomToken,
    expiresAt: session.expiresAt,
  });
});

app.delete('/api/auth/session', async (req, res) => {
  const cookies = parseCookieHeader(req.header('cookie'));
  await deleteServerSession(cookies[SERVER_SESSION_COOKIE_NAME]);
  res.clearCookie(SERVER_SESSION_COOKIE_NAME, serverSessionCookieOptions(req));
  return res.json({ ok: true });
});

app.get('/api/user/preferences', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as Request & { authUser: AuthenticatedUserContext }).authUser;
  const preferences = await getUserPreferences(authUser.uid);
  return res.json({ ok: true, preferences });
});

app.put('/api/user/preferences', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as Request & { authUser: AuthenticatedUserContext }).authUser;
  const { language, theme } = (req.body || {}) as { language?: unknown; theme?: unknown };
  const preferences = await saveUserPreferences(authUser.uid, { language, theme });
  return res.json({ ok: true, preferences });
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

app.get('/api/admin/ai/latency', requirePlatformAdmin, async (_req, res) => {
  return res.json({ ok: true, ...(await getAdminAiLatencyStats()) });
});

app.post('/api/admin/businesses/:id/reset-quota', requirePlatformAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const businessId = req.params.id;
  const result = await resetBusinessAiQuota(businessId);
  await recordAuditLog({
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
    action: 'RESET_BUSINESS_AI_QUOTA',
    targetType: 'business',
    targetId: businessId,
    details: `Reset daily AI quota for business ${businessId} (${result.dayKey})`,
  });
  return res.json(result);
});

// ── Platform Subscription Settings (Trial Duration, etc.) ───────────────────
app.get('/api/subscription-settings', async (_req, res) => {
  const settings = await getPlatformSubscriptionSettings();
  return res.json({ ok: true, settings });
});

app.post('/api/admin/subscription-settings', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { trialDurationDays, allowFreeTrial } = req.body as {
    trialDurationDays?: number;
    allowFreeTrial?: boolean;
  };
  const saved = await savePlatformSubscriptionSettings(
    { trialDurationDays, allowFreeTrial },
    admin?.email || 'admin',
    admin?.uid || 'admin'
  );
  return res.json({ ok: true, settings: saved });
});

// ── Business Subscriptions Management ───────────────────────────────────────
app.get('/api/subscriptions/:businessId', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(req, res, req.params.businessId);
  if (!verified) return;
  const [sub, allPlans, usageCounters, history, trialSettings, notifications] = await Promise.all([
    getBusinessSubscription(verified.businessId, {
      ownerId: verified.authUser.uid,
      ownerEmail: verified.authUser.email,
    }),
    getAllPlans(),
    getBusinessAiUsageCounters(verified.businessId),
    getBusinessSubscriptionHistory(verified.businessId),
    getPlatformSubscriptionSettings(),
    listStoreNotifications(verified.businessId),
  ]);
  const plan =
    allPlans.find((p) => p.id === sub.planId) ||
    (sub.planId === ADMIN_BYPASS_PLAN_ID ? getAdminBypassPlan() : allPlans[0]);
  const expiryMeta = computeTrialExpiryStatus(sub);

  return res.json({
    ok: true,
    subscription: sub,
    plan,
    daysRemaining: expiryMeta.daysRemaining,
    hoursRemaining: expiryMeta.hoursRemaining,
    trialExpiringSoon: expiryMeta.trialExpiringSoon,
    isExpired: expiryMeta.isExpired,
    isSuspended: sub.status === 'suspended',
    usage: {
      dailyUsed: usageCounters.dailyUsed,
      dailyLimit: plan.aiLimits.dailyUsageLimit,
      monthlyUsed: usageCounters.monthlyUsed,
      monthlyLimit: plan.aiLimits.messagesPerMonth,
    },
    history,
    trialSettings,
    notifications,
  });
});

app.get('/api/subscriptions/:businessId/history', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(req, res, req.params.businessId);
  if (!verified) return;
  return res.json({
    ok: true,
    history: await getBusinessSubscriptionHistory(verified.businessId),
  });
});

app.post('/api/subscriptions/:businessId/cancel', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(req, res, req.params.businessId);
  if (!verified) return;
  const { reason } = (req.body || {}) as { reason?: string };
  const sub = await cancelBusinessSubscription({
    businessId: verified.businessId,
    actorEmail: verified.authUser.email,
    actorUid: verified.authUser.uid,
    reason,
  });
  return res.json({ ok: true, subscription: sub });
});

app.post('/api/subscriptions/:businessId/check-quota', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(req, res, req.params.businessId);
  if (!verified) return;
  const {
    feature,
    currentProductCount,
    currentTeamCount,
    currentChannelCount,
    activeConversationsCount,
    requestedAiFeature,
  } = (req.body || {}) as {
    feature?: 'ai_reply' | 'add_product' | 'add_team_member' | 'channel_connect' | 'active_conversation';
    currentProductCount?: number;
    currentTeamCount?: number;
    currentChannelCount?: number;
    activeConversationsCount?: number;
    requestedAiFeature?: string;
  };
  if (!feature) {
    return res.status(400).json({ ok: false, error: 'feature is required.' });
  }
  const result = await enforceBusinessSubscription(verified.businessId, feature, {
    currentProductCount,
    currentTeamCount,
    currentChannelCount,
    activeConversationsCount,
    requestedAiFeature,
  });
  return res.status(result.allowed ? 200 : result.httpStatus || 402).json({
    ok: result.allowed,
    ...result,
  });
});

app.get('/api/admin/subscriptions', requirePlatformAdmin, async (_req, res) => {
  const subscriptions = await getAllSubscriptions();
  return res.json({ ok: true, subscriptions });
});

app.post('/api/admin/subscriptions/assign', requireSuperAdmin, async (req, res) => {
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

app.post('/api/admin/subscriptions/status', requireSuperAdmin, async (req, res) => {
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

// ── Payment Instructions & Payment Requests Management ──────────────────────
app.get('/api/payment-instructions', requireAuthenticatedUser, async (_req, res) => {
  const instructions = await getPaymentInstructions();
  return res.json({ ok: true, instructions });
});

app.post('/api/admin/payment-instructions', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const saved = await savePaymentInstructions(
    (req.body || {}) as Record<string, unknown>,
    admin?.email || 'admin',
    admin?.uid || 'admin'
  );
  return res.json({ ok: true, instructions: saved });
});

app.post('/api/payment-requests', requireAuthenticatedUser, async (req, res) => {
  const {
    businessId,
    businessName,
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
    ownerEmail?: string;
    planId?: string;
    billingCycle?: 'monthly' | 'yearly';
    proofData?: string;
    proofFileName?: string;
    referenceNumber?: string;
    customerNotes?: string;
  };

  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;
  if (!planId) {
    return res.status(400).json({ ok: false, error: 'planId is required.' });
  }

  try {
    const created = await createPaymentRequest({
      businessId: verified.businessId,
      businessName: businessName || `Store #${verified.businessId.slice(0, 8)}`,
      ownerId: verified.authUser.uid,
      ownerEmail: ownerEmail || verified.authUser.email,
      planId,
      billingCycle: billingCycle || 'monthly',
      proofData,
      proofFileName,
      referenceNumber,
      customerNotes,
    });

    return res.json({ ok: true, request: created });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid payment request.',
    });
  }
});

app.get('/api/payment-requests/:businessId', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(req, res, req.params.businessId);
  if (!verified) return;
  const all = await getAllPaymentRequests();
  const businessRequests = all.filter((r) => r.businessId === verified.businessId);
  return res.json({ ok: true, requests: businessRequests });
});

app.get('/api/admin/payment-requests', requirePlatformAdmin, async (_req, res) => {
  const requests = await getAllPaymentRequests();
  return res.json({ ok: true, requests });
});

app.post('/api/admin/payment-requests/:id/review', requireSuperAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { status, adminNotes, durationDays } = req.body as {
    status?: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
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

// ── Support Tickets & Direct Admin Messaging (Pre & Post Activation) ─────────
app.get('/api/support/conversations', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as unknown as { authUser: AuthenticatedUserContext }).authUser;
  const conversations = await listUserSupportConversations(authUser.uid);
  return res.json({ ok: true, conversations });
});

app.post('/api/support/conversations', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as unknown as { authUser: AuthenticatedUserContext }).authUser;
  const { businessId, businessName, subject, message, category } = req.body as {
    businessId?: string;
    businessName?: string;
    subject?: string;
    message?: string;
    category?: 'activation' | 'payment' | 'billing' | 'technical' | 'general';
  };
  if (!subject?.trim() || !message?.trim()) {
    return res.status(400).json({ ok: false, error: 'subject and message are required.' });
  }
  if (businessId) {
    const owned = await verifyStoreOwnership({
      businessId,
      uid: authUser.uid,
      email: authUser.email,
      idToken: authUser.idToken,
    });
    if (!owned.ok) {
      return res.status(403).json({ ok: false, error: owned.error });
    }
  }
  const created = await createSupportConversation({
    userId: authUser.uid,
    userEmail: authUser.email,
    businessId,
    businessName,
    subject,
    message,
    category,
  });
  return res.json({ ok: true, ...created });
});

app.get('/api/support/conversations/:id/messages', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as unknown as { authUser: AuthenticatedUserContext }).authUser;
  const convId = req.params.id;
  const conv = await getSupportConversationForUser(convId, authUser.uid);
  if (!conv) {
    return res.status(404).json({ ok: false, error: 'Support conversation not found.' });
  }
  const messages = await listSupportMessages(convId);
  return res.json({ ok: true, conversation: conv, messages });
});

app.post('/api/support/conversations/:id/messages', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as unknown as { authUser: AuthenticatedUserContext }).authUser;
  const { text } = req.body as { text?: string };
  if (!text?.trim()) {
    return res.status(400).json({ ok: false, error: 'Message text is required.' });
  }
  const result = await appendUserSupportMessage({
    conversationId: req.params.id,
    userId: authUser.uid,
    userEmail: authUser.email,
    text,
  });
  if (!result.ok) {
    return res.status(result.status).json({ ok: false, error: result.error });
  }
  return res.json({ ok: true, conversation: result.conversation, message: result.message });
});

app.post('/api/support/conversations/:id/read', requireAuthenticatedUser, async (req, res) => {
  const authUser = (req as unknown as { authUser: AuthenticatedUserContext }).authUser;
  const conv = await markSupportConversationReadByUser(req.params.id, authUser.uid);
  if (!conv) {
    return res.status(404).json({ ok: false, error: 'Support conversation not found.' });
  }
  return res.json({ ok: true, conversation: conv });
});

app.get('/api/admin/support/conversations', requirePlatformAdmin, async (_req, res) => {
  const conversations = await listAdminSupportConversations();
  return res.json({ ok: true, conversations });
});

app.get('/api/admin/support/conversations/:id', requirePlatformAdmin, async (req, res) => {
  const convId = req.params.id;
  const conv = await getAdminSupportConversation(convId);
  if (!conv) {
    return res.status(404).json({ ok: false, error: 'Support conversation not found.' });
  }
  const messages = await listSupportMessages(convId);
  return res.json({ ok: true, conversation: conv, messages });
});

const VALID_SUPPORT_STATUSES = new Set([
  'open',
  'waiting_admin',
  'waiting_user',
  'resolved',
  'closed',
  'pending_admin',
  'replied',
]);

app.post('/api/admin/support/conversations/:id/reply', requirePlatformAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { text, status } = req.body as {
    text?: string;
    status?: 'open' | 'waiting_admin' | 'waiting_user' | 'resolved' | 'closed' | 'pending_admin' | 'replied';
  };
  if (!text?.trim()) {
    return res.status(400).json({ ok: false, error: 'Reply text is required.' });
  }
  if (status && !VALID_SUPPORT_STATUSES.has(status)) {
    return res.status(400).json({ ok: false, error: 'Invalid support ticket status.' });
  }
  const convId = req.params.id;
  const result = await appendAdminSupportReply({
    conversationId: convId,
    adminUid: admin?.uid || 'admin',
    adminEmail: admin?.email || 'admin',
    text,
    status,
  });
  if (!result) {
    return res.status(404).json({ ok: false, error: 'Support conversation not found.' });
  }
  await recordAuditLog({
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
    action: 'ADMIN_SUPPORT_REPLY',
    targetType: 'system',
    targetId: convId,
    targetName: result.conversation.userEmail,
    details: `Replied to support ticket ${convId} for ${result.conversation.userEmail}`,
  });
  return res.json({ ok: true, conversation: result.conversation, message: result.message });
});

app.post('/api/admin/support/conversations/:id/status', requirePlatformAdmin, async (req, res) => {
  const admin = (req as Request & { adminUser?: VerifiedAdminContext }).adminUser;
  const { status } = req.body as {
    status?: 'open' | 'waiting_admin' | 'waiting_user' | 'resolved' | 'closed' | 'pending_admin' | 'replied';
  };
  if (!status || !VALID_SUPPORT_STATUSES.has(status)) {
    return res.status(400).json({ ok: false, error: 'Valid status is required.' });
  }
  const convId = req.params.id;
  const conv = await updateSupportTicketStatus(convId, status);
  if (!conv) {
    return res.status(404).json({ ok: false, error: 'Support conversation not found.' });
  }
  await recordAuditLog({
    adminEmail: admin?.email || 'admin',
    adminUid: admin?.uid || 'admin',
    action: 'ADMIN_SUPPORT_STATUS',
    targetType: 'system',
    targetId: convId,
    details: `Updated support ticket ${convId} status to ${status}`,
  });
  return res.json({ ok: true, conversation: conv });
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
app.get('/api/meta/diagnostics', requirePlatformAdmin, async (req, res) => {
  const businessId = typeof req.query.businessId === 'string' ? req.query.businessId.trim() : undefined;
  const report = await runMetaFullDiagnostics(businessId || undefined);
  return res.json(report);
});

app.get('/api/admin/meta/diagnostics', requirePlatformAdmin, async (req, res) => {
  const businessId = typeof req.query.businessId === 'string' ? req.query.businessId.trim() : undefined;
  const report = await runMetaFullDiagnostics(businessId);
  return res.json(report);
});

app.get('/api/admin/system-health', requirePlatformAdmin, async (req, res) => {
  const protocol = req.protocol || 'http';
  const host = req.get('host') || 'localhost:3000';
  const report = await getAdminSystemHealth({
    runtime: 'express-node',
    requestUrl: `${protocol}://${host}${req.originalUrl}`,
  });
  return res.json(report);
});

app.post('/api/admin/system-health/firestore-test', requirePlatformAdmin, async (_req, res) => {
  const probe = await runAdminFirestoreLiveProbe();
  return res.status(probe.ok ? 200 : probe.configured ? 502 : 503).json(probe);
});

// ── Supabase Configuration Status & Guided Setup ─────────────────────────────
app.get('/api/config/supabase-status', requirePlatformAdmin, (_req, res) => {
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


// ── Server-Side Free AI Router, Streaming & Voice Endpoints ─────────────────
app.post('/api/ai/visual-search', requireAuthenticatedUser, requireUserAiRateLimit, async (req, res) => {
  const { businessId, imageBase64, mimeType, products, aiSettings } = req.body as {
    businessId?: string;
    imageBase64?: string;
    mimeType?: string;
    products?: Product[];
    aiSettings?: AiSettings;
  };
  if (!businessId || !imageBase64 || !mimeType) {
    return res.status(400).json({ ok: false, error: 'businessId, imageBase64, and mimeType are required.' });
  }
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;

  const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
  if (!enforcement.allowed) {
    return res.status(enforcement.httpStatus || 403).json({
      ok: false,
      reasonCode: enforcement.reasonCode,
      error: enforcement.errorMessage,
    });
  }

  const catalog = Array.isArray(products) ? products : [];
  const categories = Array.from(new Set(catalog.map((p) => p.category).filter(Boolean)));
  const vision = await analyzeProductImageWithGemini({
    imageBase64,
    mimeType,
    catalogCategories: categories,
  });
  if (!vision.ok || !vision.attributes) {
    return res.status(vision.status).json({
      ok: false,
      error: vision.error || 'Visual analysis failed.',
    });
  }

  const matchResult = matchCatalogProductsByVisualAttributes(catalog, vision.attributes, {
    maxResults: aiSettings?.maxRecommendations ?? 3,
    hideOutOfStock: aiSettings?.hideOutOfStockRecommendations !== false,
    showPrices: aiSettings?.showProductPrices !== false,
  });

  return res.json({
    ok: true,
    model: vision.model,
    attributes: matchResult.attributes,
    matches: matchResult.matches,
    lowConfidence: matchResult.lowConfidence,
    promptContext: matchResult.promptContext,
  });
});

app.post('/api/ai/reply', requireAuthenticatedUser, async (req, res) => {
  const {
    businessId,
    customerMessage,
    conversationHistory,
    language,
    products,
    knowledge,
    aiSettings,
    providers,
    deliveryAreas,
    useCustomStoreProvider,
    requestType,
    imageBase64,
    imageMimeType,
  } = req.body as {
    businessId?: string;
    customerMessage?: string;
    conversationHistory?: { role: 'user' | 'model'; text: string }[];
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    providers?: AiProviderState[];
    deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
    useCustomStoreProvider?: boolean;
    requestType?: 'auto_reply' | 'suggested_reply' | 'test_panel' | 'order_extraction' | 'activation_test';
    imageBase64?: string;
    imageMimeType?: string;
  };

  if (!businessId || !customerMessage || !knowledge) {
    return res.status(400).json({ error: 'Missing required fields for AI generation.' });
  }
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;

  const enforcement = await enforceBusinessSubscription(
    verified.businessId,
    'ai_reply',
    requestType === 'activation_test' || requestType === 'test_panel'
      ? { skipAiQuotaGate: true }
      : undefined
  );
  if (!enforcement.allowed) {
    return res.status(enforcement.httpStatus || 403).json({
      ok: false,
      autoRepliesPaused: true,
      reasonCode: enforcement.reasonCode,
      error: enforcement.errorMessage,
    });
  }

  let visualSearchContext: string | undefined;
  if (imageBase64 && imageMimeType) {
    const catalog = products ?? [];
    const vision = await analyzeProductImageWithGemini({
      imageBase64,
      mimeType: imageMimeType,
      catalogCategories: Array.from(new Set(catalog.map((p) => p.category).filter(Boolean))),
    });
    if (vision.ok && vision.attributes) {
      visualSearchContext = matchCatalogProductsByVisualAttributes(catalog, vision.attributes, {
        maxResults: aiSettings?.maxRecommendations ?? 3,
        hideOutOfStock: aiSettings?.hideOutOfStockRecommendations !== false,
        showPrices: aiSettings?.showProductPrices !== false,
      }).promptContext;
    } else {
      visualSearchContext =
        'Visual Product Search: Customer attached an image, but automatic visual analysis is unavailable. Ask politely for product details rather than guessing.';
    }
  }

  const sanitizedMsg = sanitizeCustomerMessage(customerMessage);
  const systemInstruction = buildGroundedSystemInstruction({
    language: language || aiSettings?.defaultLanguage || 'ar',
    products: products ?? [],
    knowledge,
    aiSettings,
    deliveryAreas,
    customerMessage: sanitizedMsg,
    visualSearchContext,
  });

  if (useCustomStoreProvider) {
    const hydratedProviders: AiProviderState[] = await Promise.all(
      (providers ?? []).map(async (p) => {
        if (p.providerId === 'gemini') {
          return { ...p, hasApiKey: isGeminiConfiguredOnServer() };
        }
        if (
          p.providerId === 'openrouter' ||
          p.providerId === 'groq' ||
          p.providerId === 'deepseek'
        ) {
          const stored = await getBusinessProviderKey(verified.businessId, p.providerId);
          return { ...p, hasApiKey: Boolean(stored) };
        }
        return p;
      })
    );

    const customDecision = selectFreeProviderRoute(hydratedProviders);
    if (customDecision.eligible.length > 0) {
      for (const candidate of customDecision.eligible) {
        const providerConfig = hydratedProviders.find((p) => p.providerId === candidate.providerId);
        const startedAt = Date.now();
        const result = await invokeProviderChat({
          businessId: verified.businessId,
          providerId: candidate.providerId,
          model: candidate.model,
          systemInstruction,
          userPrompt: sanitizedMsg,
          conversationHistory,
          ollamaEndpoint: providerConfig?.endpointUrl,
        });
        const latencyMs = Date.now() - startedAt;
        await recordAiUsageEvent({
          businessId: verified.businessId,
          providerId: candidate.providerId,
          model: result.model || candidate.model,
          requestType: requestType || 'auto_reply',
          success: Boolean(result.ok && result.text),
          rateLimited: result.errorClass === 'RATE_LIMIT_OR_QUOTA',
          totalTokens: result.totalTokens,
          latencyMs,
          errorCode: result.errorClass,
          source: 'custom_provider_route',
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

  const platformReply = await traceModelCall(
    getLogmothTracer(),
    {
      operation: 'ai_reply',
      model: 'platform-managed',
      resolveModel: (reply) => reply.model || 'platform-managed',
      resolveStatus: (reply) => (reply.ok && reply.text ? 'ok' : 'error'),
      summary: 'Platform AI reply generated',
    },
    () =>
      runPlatformAiChat({
        businessId: verified.businessId,
        systemInstruction,
        userPrompt: sanitizedMsg,
        conversationHistory,
        requestType: requestType || 'auto_reply',
        source: 'platform_ai_route',
      })
  );

  if (platformReply.ok && platformReply.text) {
    return res.json({
      ok: true,
      simulated: false,
      text: platformReply.text,
      providerId: 'platform_ai',
      model: platformReply.model || 'platform-managed',
      latencyMs: platformReply.latencyMs,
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

app.post('/api/ai/reply/stream', requireAuthenticatedUser, async (req, res) => {
  const {
    businessId,
    customerMessage,
    conversationHistory,
    language,
    products,
    knowledge,
    aiSettings,
    deliveryAreas,
    requestType,
    imageBase64,
    imageMimeType,
  } = req.body as {
    businessId?: string;
    customerMessage?: string;
    conversationHistory?: { role: 'user' | 'model'; text: string }[];
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
    requestType?: 'auto_reply' | 'suggested_reply' | 'test_panel' | 'order_extraction' | 'activation_test';
    imageBase64?: string;
    imageMimeType?: string;
  };

  if (!businessId || !customerMessage || !knowledge) {
    return res.status(400).json({ ok: false, error: 'Missing required fields for AI streaming.' });
  }
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;

  const enforcement = await enforceBusinessSubscription(
    verified.businessId,
    'ai_reply',
    requestType === 'activation_test' || requestType === 'test_panel'
      ? { skipAiQuotaGate: true }
      : undefined
  );
  if (!enforcement.allowed) {
    return res.status(enforcement.httpStatus || 403).json({
      ok: false,
      autoRepliesPaused: true,
      reasonCode: enforcement.reasonCode,
      error: enforcement.errorMessage,
    });
  }

  let visualSearchContext: string | undefined;
  if (imageBase64 && imageMimeType) {
    const catalog = products ?? [];
    const vision = await analyzeProductImageWithGemini({
      imageBase64,
      mimeType: imageMimeType,
      catalogCategories: Array.from(new Set(catalog.map((p) => p.category).filter(Boolean))),
    });
    if (vision.ok && vision.attributes) {
      visualSearchContext = matchCatalogProductsByVisualAttributes(catalog, vision.attributes, {
        maxResults: aiSettings?.maxRecommendations ?? 3,
        hideOutOfStock: aiSettings?.hideOutOfStockRecommendations !== false,
        showPrices: aiSettings?.showProductPrices !== false,
      }).promptContext;
    } else {
      visualSearchContext =
        'Visual Product Search: Customer attached an image, but automatic visual analysis is unavailable. Ask politely for product details rather than guessing.';
    }
  }

  const sanitizedMsg = sanitizeCustomerMessage(customerMessage);
  const systemInstruction = buildGroundedSystemInstruction({
    language: language || aiSettings?.defaultLanguage || 'ar',
    products: products ?? [],
    knowledge,
    aiSettings,
    deliveryAreas,
    customerMessage: sanitizedMsg,
    visualSearchContext,
  });

  await sendExpressSse(res, () =>
          runPlatformAiChatStream({
        businessId: verified.businessId,
        systemInstruction,
        userPrompt: sanitizedMsg,
        conversationHistory,
        requestType: requestType || 'auto_reply',
        source: 'platform_ai_stream_route',
      })
  );
});

app.post('/api/gemini/chat', requireAuthenticatedUser, requireUserAiRateLimit, async (req, res) => {
  const { businessId, model, systemInstruction, history, message } = req.body as {
    businessId?: string;
    model?: GeminiChatModelId;
    systemInstruction?: string;
    history?: ChatTurnPayload[];
    message?: string;
  };
  const subCheck = await assertAiSubscriptionAllowedFromRequest(req, res, businessId);
  if (!subCheck) return;

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ ok: false, error: 'message is required.' });
  }
  const startedAt = Date.now();
  const outcome = await invokeGeminiChatTurn({
    model: model || 'gemini-2.5-flash',
    systemInstruction,
    history,
    message,
  });
  await recordAiLatencyMetric({
    providerId: 'gemini',
    model: outcome.model,
    endpoint: 'chatbot',
    latencyMs: Date.now() - startedAt,
    success: outcome.ok,
    businessId: subCheck.businessId,
  });
  return res.status(outcome.status).json(outcome);
});

app.post('/api/gemini/chat/stream', requireAuthenticatedUser, requireUserAiRateLimit, async (req, res) => {
  const { businessId, model, systemInstruction, history, message } = req.body as {
    businessId?: string;
    model?: GeminiChatModelId;
    systemInstruction?: string;
    history?: ChatTurnPayload[];
    message?: string;
  };
  const subCheck = await assertAiSubscriptionAllowedFromRequest(req, res, businessId);
  if (!subCheck) return;

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ ok: false, error: 'message is required.' });
  }
  await sendExpressSse(res, () =>
    invokeGeminiChatTurnStream({
      model: model || 'gemini-2.5-flash',
      systemInstruction,
      history,
      message,
    })
  );
});

app.post('/api/voice/transcribe', requireAuthenticatedUser, requireUserAiRateLimit, async (req, res) => {
  const { businessId, audioBase64, mimeType, languageHint } = req.body as {
    businessId?: string;
    audioBase64?: string;
    mimeType?: string;
    languageHint?: Language;
  };

  const subCheck = await assertAiSubscriptionAllowedFromRequest(req, res, businessId);
  if (!subCheck) return;

  if (!audioBase64 || !mimeType) {
    return res.status(400).json({ ok: false, error: 'audioBase64 and mimeType are required.' });
  }
  const startedAt = Date.now();
  const result = await transcribeVoiceAudio({
    businessId: subCheck.rateKey,
    audioBase64,
    mimeType,
    languageHint,
  });
  await recordAiLatencyMetric({
    providerId: 'gemini',
    model: result.result?.model || 'gemini-3.5-transcribe',
    endpoint: 'voice_stt',
    latencyMs: Date.now() - startedAt,
    success: result.ok,
    businessId: subCheck.businessId,
  });
  if (!result.ok) {
    return res.status(result.status || 400).json({
      ok: false,
      error: result.error || 'Voice transcription failed.',
    });
  }
  return res.json({ ok: true, result: result.result });
});

app.post('/api/voice/tts', requireAuthenticatedUser, requireUserAiRateLimit, async (req, res) => {
  const { text, voiceName, businessId } = req.body as {
    text?: string;
    voiceName?: string;
    businessId?: string;
  };
  const subCheck = await assertAiSubscriptionAllowedFromRequest(req, res, businessId);
  if (!subCheck) return;

  if (!text || !text.trim()) {
    return res.status(400).json({ ok: false, error: 'text is required.' });
  }
  const startedAt = Date.now();
  const tts = await synthesizeSpeech({ text, voiceName });
  await recordAiLatencyMetric({
    providerId: 'gemini',
    model: 'gemini-3.8-flash-lite-tts',
    endpoint: 'voice_tts',
    latencyMs: Date.now() - startedAt,
    success: tts.ok,
    businessId: subCheck.businessId,
  });
  if (!tts.ok || !tts.wavBytes) {
    return res.status(tts.status || 503).json({
      ok: false,
      fallbackClientTts: tts.status === 501,
      error: tts.error || 'Speech synthesis unavailable.',
    });
  }
  res.status(200).setHeader('Content-Type', 'audio/wav');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(Buffer.from(tts.wavBytes));
});

app.post('/api/studio/svg-draft', requireAuthenticatedUser, requireUserAiRateLimit, async (req, res) => {
  const { businessId, prompt, aspectRatio } = req.body as {
    businessId?: string;
    prompt?: string;
    aspectRatio?: string;
  };
  const subCheck = await assertAiSubscriptionAllowedFromRequest(req, res, businessId);
  if (!subCheck) return;

  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return res.status(400).json({ ok: false, error: 'prompt is required.' });
  }
  const outcome = await generateLayeredSvgDraftWithGemini({ prompt, aspectRatio });
  return res.status(outcome.status).json(outcome);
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

async function assertAiSubscriptionAllowedFromRequest(
  req: Request,
  res: Response,
  businessIdInput?: string
): Promise<{ rateKey: string; businessId?: string } | null> {
  const authUser = (req as Request & { authUser?: AuthenticatedUserContext }).authUser;
  if (!authUser) {
    res.status(401).json({ ok: false, error: 'Authentication required.' });
    return null;
  }
  const cleanBusinessId = String(businessIdInput || '').trim();
  if (cleanBusinessId) {
    const verified = await assertOwnedBusinessFromRequest(req, res, cleanBusinessId);
    if (!verified) return null;
    const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
    if (!enforcement.allowed) {
      res.status(enforcement.httpStatus || 402).json({
        ok: false,
        autoRepliesPaused: true,
        reasonCode: enforcement.reasonCode,
        error: enforcement.errorMessage,
      });
      return null;
    }
    return { rateKey: verified.businessId, businessId: verified.businessId };
  }

  const ownedBusinesses = await listBusinessesByOwner(authUser.uid, authUser.email);
  if (ownedBusinesses.length > 0) {
    let firstDenied: Awaited<ReturnType<typeof enforceBusinessSubscription>> | null = null;
    for (const biz of ownedBusinesses) {
      const check = await enforceBusinessSubscription(biz.id, 'ai_reply');
      if (check.allowed) {
        return { rateKey: biz.id, businessId: biz.id };
      }
      if (!firstDenied) firstDenied = check;
    }
    if (firstDenied) {
      res.status(firstDenied.httpStatus || 402).json({
        ok: false,
        autoRepliesPaused: true,
        reasonCode: firstDenied.reasonCode,
        error: firstDenied.errorMessage,
      });
      return null;
    }
  }

  return { rateKey: `user_${authUser.uid}` };
}

// ── Merchant: own Meta App settings for this store ───────────────────────────
app.get('/api/meta/config', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(
    req,
    res,
    typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
  );
  if (!verified) return;
  const baseConfig = await getSanitizedMetaConfig(verified.businessId);
  return res.json({
    ok: true,
    config: {
      ...baseConfig,
      oauthRedirectUri: getRedirectUri('/auth/callback', req),
      webhookCallbackUrl: `${getAppUrl(req)}/api/webhooks/messenger`,
    },
  });
});

app.get('/api/meta/config/verify-token', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(
    req,
    res,
    typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
  );
  if (!verified) return;
  const creds = await getEffectiveMetaCredentials(verified.businessId);
  return res.json({
    ok: true,
    webhookVerifyToken: creds.webhookVerifyToken || '',
  });
});

app.post('/api/meta/config', requireAuthenticatedUser, async (req, res) => {
  const body = (req.body || {}) as {
    businessId?: string;
    appId?: string;
    appSecret?: string;
    webhookVerifyToken?: string;
    graphApiVersion?: string;
    clearAppSecret?: boolean;
    clearWebhookVerifyToken?: boolean;
  };
  const verified = await assertOwnedBusinessFromRequest(req, res, body.businessId);
  if (!verified) return;
  const result = await saveMetaPlatformConfig({
    businessId: verified.businessId,
    appId: body.appId,
    appSecret: body.appSecret,
    webhookVerifyToken: body.webhookVerifyToken,
    graphApiVersion: body.graphApiVersion,
    clearAppSecret: Boolean(body.clearAppSecret),
    clearWebhookVerifyToken: Boolean(body.clearWebhookVerifyToken),
    adminEmail: verified.authUser.email || verified.authUser.uid || 'store_owner',
    adminUid: verified.authUser.uid || 'store_owner',
  });
  if (result.config) {
    result.config.oauthRedirectUri = getRedirectUri('/auth/callback', req);
    result.config.webhookCallbackUrl = `${getAppUrl(req)}/api/webhooks/messenger`;
  }
  return res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/meta/config/test', requireAuthenticatedUser, async (req, res) => {
  const body = (req.body || {}) as { businessId?: string };
  const verified = await assertOwnedBusinessFromRequest(req, res, body.businessId);
  if (!verified) return;
  const result = await testMetaPlatformConnection({
    businessId: verified.businessId,
    adminEmail: verified.authUser.email || verified.authUser.uid || 'store_owner',
    adminUid: verified.authUser.uid || 'store_owner',
  });
  result.config.oauthRedirectUri = getRedirectUri('/auth/callback', req);
  result.config.webhookCallbackUrl = `${getAppUrl(req)}/api/webhooks/messenger`;
  return res.status(result.ok ? 200 : 400).json(result);
});

const buildMetaOAuthUrl = async (req: Request, res: Response) => {
  const verified = await assertOwnedBusinessFromRequest(
    req,
    res,
    typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
  );
  if (!verified) return;
  const requestedChannel =
    typeof req.query['channel'] === 'string' ? req.query['channel'] : 'messenger';
  if (!isMetaOAuthChannel(requestedChannel)) {
    return res.status(400).json({ ok: false, error: 'Unsupported Meta channel.' });
  }
  const channel = requestedChannel;

  const { appId: metaAppId, appSecret: metaAppSecret, graphApiVersion } =
    await getEffectiveMetaCredentials(verified.businessId);
  if (!metaAppId || !metaAppSecret) {
    return res.status(400).json({
      ok: false,
      blockerCode: 'platform_meta_not_configured',
      error: platformMetaSetupBlocker(),
    });
  }

  const spec = getMetaChannelSpec(channel);
  const { state, nonce } = await createOAuthState({
    businessId: verified.businessId,
    ownerUid: verified.authUser.uid,
    channel,
  });

  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...getOAuthCookieOptions(req, '/auth/callback'),
    maxAge: 30 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: metaAppId,
    redirect_uri: getRedirectUri('/auth/callback', req),
    response_type: 'code',
    scope: spec.scopes.join(','),
    state,
  });

  return res.json({
    ok: true,
    channel,
    state,
    scopes: spec.scopes,
    requiredPermissions: spec.requiredPermissions,
    url: `https://www.facebook.com/${graphApiVersion}/dialog/oauth?${params.toString()}`,
  });
};

app.get(['/api/integrations/messenger/oauth/url', '/api/integrations/meta/oauth/url'], requireAuthenticatedUser, (req, res) => {
  void buildMetaOAuthUrl(req, res);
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

  try {
    const result = await completeMetaOAuthCallback({
      code,
      redirectUri: getRedirectUri('/auth/callback', req),
      channel: stateCheck.channel,
      businessId: stateCheck.businessId,
      ownerUid: stateCheck.ownerUid,
      sessionKey: state,
    });
    if (!result.ok) {
      return res.status(400).type('html').send(renderOAuthCallbackHtml(false, result.error));
    }

    res.cookie(OAUTH_SESSION_COOKIE_NAME, result.sessionId, {
      ...getOAuthCookieOptions(req, '/'),
      maxAge: 60 * 60 * 1000,
    });
    return res.type('html').send(renderOAuthCallbackHtml(true, undefined, result.sessionId));
  } catch (err) {
    const safeMsg = err instanceof Error ? err.message : 'Meta OAuth failed';
    console.error('[Meta OAuth] Callback failed:', safeMsg);
    return res.status(400).type('html').send(renderOAuthCallbackHtml(false, safeMsg));
  }
});

app.get(
  ['/api/integrations/messenger/oauth/pages', '/api/integrations/meta/oauth/accounts'],
  requireAuthenticatedUser,
  async (req, res) => {
    const verified = await assertOwnedBusinessFromRequest(
      req,
      res,
      typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
    );
    if (!verified) return;

    const requestedChannel =
      typeof req.query['channel'] === 'string' && isMetaOAuthChannel(req.query['channel'])
        ? req.query['channel']
        : undefined;
    const cookies = parseCookieHeader(req.header('cookie'));
    const sid =
      cookies[OAUTH_SESSION_COOKIE_NAME] ||
      (typeof req.query['sessionId'] === 'string' ? req.query['sessionId'] : undefined) ||
      (typeof req.query['state'] === 'string' ? req.query['state'] : undefined);
    const session = await getPendingPageSession(sid);
    const sessionChannel = session?.channel || 'messenger';
    if (
      !session ||
      session.ownerUid !== verified.authUser.uid ||
      session.businessId !== verified.businessId ||
      (requestedChannel && requestedChannel !== sessionChannel)
    ) {
      return res.status(404).json({
        ok: false,
        error: 'No active Meta account selection session found. Click Connect again to authorize your account.',
      });
    }

    const accounts = sanitizePendingMetaAccounts(session.accounts || session.pages || []);
    // Never expose access tokens to the client.
    return res.json({
      ok: true,
      channel: sessionChannel,
      pages: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        category: a.category || '',
        canMessage: a.canMessage,
      })),
      accounts,
      permissions: session.permissions || [],
      requestedScopes: session.requestedScopes || [],
    });
  }
);

async function selectMetaOAuthAccount(params: {
  req: Request;
  res: Response;
  businessId?: string;
  channel: string;
  accountId?: string;
  sessionId?: string;
}) {
  const { req, res } = params;
  if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, req)) {
    return res.status(403).json({ ok: false, error: 'Forbidden origin.' });
  }
  const verified = await assertOwnedBusinessFromRequest(req, res, params.businessId);
  if (!verified) return;
  if (!isMetaOAuthChannel(params.channel)) {
    return res.status(400).json({ ok: false, error: 'Unsupported Meta channel.' });
  }
  const channel = params.channel;
  if (!params.accountId) {
    return res.status(400).json({ ok: false, error: 'accountId is required.' });
  }

  const cookies = parseCookieHeader(req.header('cookie'));
  const sid = cookies[OAUTH_SESSION_COOKIE_NAME] || params.sessionId;
  const session = await getPendingPageSession(sid);
  if (
    !session ||
    session.ownerUid !== verified.authUser.uid ||
    session.businessId !== verified.businessId ||
    (session.channel || 'messenger') !== channel
  ) {
    return res.status(400).json({
      ok: false,
      error: 'Meta account selection session expired or belongs to another channel. Click Connect again.',
    });
  }

  const accounts = session.accounts || session.pages || [];
  const selected = accounts.find((a) => a.id === params.accountId);
  if (!selected) {
    return res.status(404).json({
      ok: false,
      error: 'Selected account was not found in your authorized Meta accounts list.',
    });
  }

  const subCheck = await enforceBusinessSubscription(verified.businessId, 'channel_connect');
  if (!subCheck.allowed) {
    return res.status(subCheck.httpStatus || 403).json({ ok: false, error: subCheck.errorMessage });
  }
  const [subRecord, currentChannels] = await Promise.all([
    getBusinessSubscription(verified.businessId),
    listSanitizedChannelStatuses(verified.businessId),
  ]);
  const activePlan = (await getPlanById(subRecord.planId)) || (await getAllPlans())[0];
  const alreadyConnected = currentChannels.some((ch) => ch.channel === channel && ch.connected);
  const connectedCount = currentChannels.filter((ch) => ch.connected).length;
  if (
    activePlan &&
    activePlan.channelLimit > 0 &&
    !alreadyConnected &&
    connectedCount >= activePlan.channelLimit
  ) {
    return res.status(402).json({
      ok: false,
      error: `Your "${activePlan.name}" plan allows ${activePlan.channelLimit} connected channel(s). Upgrade your plan to connect more channels.`,
    });
  }

  // Prevent another store owner from hijacking an already-connected account ID.
  const conflict = await findConnectionByPageId(channel, selected.id);
  if (
    conflict &&
    conflict.businessId !== verified.businessId &&
    conflict.ownerUid &&
    conflict.ownerUid !== verified.authUser.uid
  ) {
    return res.status(409).json({
      ok: false,
      error: 'This Meta account is already connected to another OrderPilot store account.',
    });
  }

  const result = await connectPendingMetaAccount({
    businessId: verified.businessId,
    ownerUid: verified.authUser.uid,
    channel,
    account: selected,
  });
  if (!result.ok) {
    return res.status(400).json({
      ok: false,
      error: result.error || 'Meta could not activate this connection.',
      integration: result.integration,
    });
  }

  await deletePendingPageSession(sid);
  res.clearCookie(OAUTH_SESSION_COOKIE_NAME, getOAuthCookieOptions(req, '/'));
  return res.json({ ok: true, integration: result.integration });
}

app.post('/api/integrations/messenger/oauth/select-page', requireAuthenticatedUser, async (req, res) => {
  const { businessId, pageId, sessionId } = req.body as {
    businessId?: string;
    pageId?: string;
    sessionId?: string;
  };
  return selectMetaOAuthAccount({
    req,
    res,
    businessId,
    channel: 'messenger',
    accountId: pageId,
    sessionId,
  });
});

app.post('/api/integrations/meta/oauth/select-account', requireAuthenticatedUser, async (req, res) => {
  const { businessId, channel, accountId, sessionId } = req.body as {
    businessId?: string;
    channel?: string;
    accountId?: string;
    sessionId?: string;
  };
  return selectMetaOAuthAccount({
    req,
    res,
    businessId,
    channel: channel || '',
    accountId,
    sessionId,
  });
});

app.get('/api/integrations/channels/:businessId', requireAuthenticatedUser, async (req, res) => {
  const verified = await assertOwnedBusinessFromRequest(req, res, req.params.businessId);
  if (!verified) return;
  return res.json({
    ok: true,
    channels: await listSanitizedChannelStatuses(verified.businessId),
  });
});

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
    if (enabled) {
      const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
      if (!enforcement.allowed) {
        return res.status(enforcement.httpStatus || 402).json({
          ok: false,
          autoRepliesPaused: true,
          reasonCode: enforcement.reasonCode,
          error: enforcement.errorMessage,
        });
      }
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
  '/api/integrations/messenger/ai-readiness',
  requireAuthenticatedUser,
  async (req, res) => {
    const verified = await assertOwnedBusinessFromRequest(
      req,
      res,
      typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
    );
    if (!verified) return;
    const businessId = verified.businessId;
    const [conn, storeCtx, inbox, enforcement, platformAi] = await Promise.all([
      getChannelConnectionRecord(businessId, 'messenger'),
      getStoreContext(businessId),
      getBusinessMessengerInbox(businessId),
      enforceBusinessSubscription(businessId, 'ai_reply'),
      getStorePlatformAiStatus(businessId),
    ]);
    const lastConv = [...inbox.conversations].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )[0];
    const lastCustomerMessage = lastConv
      ? [...(lastConv.messages || [])].reverse().find((m) => m.senderType === 'customer')
      : undefined;
    return res.json({
      ok: true,
      channelConnected: Boolean(conn),
      channelAiEnabled: conn ? conn.aiAutoReplyEnabled !== false : false,
      aiEmployeeEnabled: conn
        ? conn.aiAutoReplyEnabled !== false
        : storeCtx?.aiSettings
        ? storeCtx.aiSettings.enabled !== false
        : true,
      subscription: {
        allowed: enforcement.allowed,
        message: enforcement.errorMessage,
      },
      platformAi: {
        aiAvailable: platformAi.aiAvailable,
        businessDailyUsed: platformAi.businessDailyUsed,
        businessDailyLimit: platformAi.businessDailyLimit,
        interruptionReason: platformAi.interruptionReason,
      },
      lastConversation: lastConv
        ? {
            aiPaused: Boolean(lastConv.aiPaused),
            lastError: lastConv.lastError,
            lastCustomerText: lastCustomerMessage?.text,
          }
        : null,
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

app.get(
  '/api/integrations/messenger/webhook-diagnostics',
  requireAuthenticatedUser,
  async (req, res) => {
    const verified = await assertOwnedBusinessFromRequest(
      req,
      res,
      typeof req.query['businessId'] === 'string' ? req.query['businessId'] : undefined
    );
    if (!verified) return;

    const conn = await getChannelConnectionRecord(verified.businessId, 'messenger');
    const pageId = conn?.pageOrPhoneId || '';
    const all = await getMessengerWebhookDiag();
    // Only show this store's own deliveries plus app-level verify/signature and
    // unmapped-Page events. An event for a Page linked to another store must not
    // appear here as a mismatch for this store.
    const events = filterMessengerWebhookDiagForStore(all, verified.businessId, pageId).map((e) => ({
      ...e,
      matchesStorePage:
        e.stage === 'verify_ok' || e.stage === 'verify_failed'
          ? true
          : pageId
          ? Array.isArray(e.pageIds) && e.pageIds.includes(pageId)
          : false,
    }));
    return res.json({ ok: true, pageId, events });
  }
);

// Checks (and optionally repairs) the live Page→App webhook subscription in Meta.
app.post(
  '/api/integrations/messenger/subscription-check',
  requireAuthenticatedUser,
  async (req, res) => {
    const { businessId, resubscribe } = req.body as {
      businessId?: string;
      resubscribe?: boolean;
    };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;
    const conn = await getChannelConnectionRecord(verified.businessId, 'messenger');
    if (!conn) {
      return res.status(404).json({ ok: false, error: 'Connect a Facebook Page first.' });
    }
    let token = '';
    try {
      token = await decryptSecret(conn.encryptedAccessToken);
    } catch {
      return res.status(400).json({
        ok: false,
        error: 'Stored Page token cannot be read. Reconnect the Page.',
      });
    }
    let resubscribed = false;
    if (resubscribe === true) {
      const sub = await subscribePageToMessengerWebhooks({
        pageId: conn.pageOrPhoneId,
        pageAccessToken: token,
      });
      if (!sub.ok) {
        return res.status(400).json({
          ok: false,
          pageId: conn.pageOrPhoneId,
          error: sub.error || 'Meta refused the Page webhook subscription.',
        });
      }
      resubscribed = true;
      await saveChannelCredentials(verified.businessId, 'messenger', {
        ownerUid: conn.ownerUid,
        pageOrPhoneId: conn.pageOrPhoneId,
        accountName: conn.accountName,
        accessToken: token,
        tokenStatus: 'valid',
        webhookVerified: true,
        webhookSubscribedFields: ['messages', 'messaging_postbacks'],
      });
    }
    const subscription = await getPageWebhookSubscription({
      pageId: conn.pageOrPhoneId,
      pageAccessToken: token,
    });
    if (!subscription.ok) {
      return res.status(400).json({
        ok: false,
        pageId: conn.pageOrPhoneId,
        resubscribed,
        error: subscription.error || 'Could not read the Page webhook subscription.',
      });
    }
    const hasMessagesField = subscription.apps.some((a) =>
      a.subscribedFields.includes('messages')
    );
    return res.json({
      ok: true,
      pageId: conn.pageOrPhoneId,
      resubscribed,
      apps: subscription.apps,
      hasMessagesField,
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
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
  '/api/integrations/messenger/conversations/:convId/retry-ai',
  requireAuthenticatedUser,
  async (req, res) => {
    const { businessId } = req.body as { businessId?: string };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;
    const result = await retryMessengerAiReply({
      businessId: verified.businessId,
      conversationId: req.params.convId,
    });
    return res
      .status(result.ok ? 200 : result.error === 'Conversation not found.' ? 404 : 400)
      .json(result);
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

app.post('/api/integrations/messenger/diagnostics', requireAuthenticatedUser, async (req, res) => {
  const { businessId } = req.body as { businessId?: string };
  const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
  if (!verified) return;
  const report = await runMessengerDiagnostics({ businessId: verified.businessId });
  return res.json({
    ok: true,
    report,
    integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
  });
});

app.post('/api/admin/meta/messenger-diagnostics', requireSuperAdmin, async (req, res) => {
  const { businessId } = req.body as { businessId?: string };
  const stores = await listMessengerStoreSummaries();
  const targetBusinessId =
    (typeof businessId === 'string' && businessId.trim()) || stores[0]?.businessId || undefined;
  const report = await runMessengerDiagnostics({ businessId: targetBusinessId });
  return res.json({ ok: true, stores, report });
});

// ── Official Channel Integrations & Webhooks ────────────────────────────────
app.post(
  '/api/integrations/:channel/ai-toggle',
  requireAuthenticatedUser,
  async (req, res) => {
    const channel = req.params.channel;
    if (!isSupportedIntegrationChannel(channel)) {
      return res.status(400).json({ ok: false, error: 'Unsupported channel.' });
    }
    if (channel === 'messenger') {
      const { businessId, enabled } = req.body as { businessId?: string; enabled?: boolean };
      const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
      if (!verified) return;
      if (typeof enabled !== 'boolean') {
        return res.status(400).json({ ok: false, error: 'enabled boolean is required.' });
      }
      if (enabled) {
        const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
        if (!enforcement.allowed) {
          return res.status(enforcement.httpStatus || 402).json({
            ok: false,
            autoRepliesPaused: true,
            reasonCode: enforcement.reasonCode,
            error: enforcement.errorMessage,
          });
        }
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
    const { businessId, enabled } = req.body as { businessId?: string; enabled?: boolean };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'enabled boolean is required.' });
    }
    if (enabled) {
      const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
      if (!enforcement.allowed) {
        return res.status(enforcement.httpStatus || 402).json({
          ok: false,
          autoRepliesPaused: true,
          reasonCode: enforcement.reasonCode,
          error: enforcement.errorMessage,
        });
      }
    }
    const updated = await setChannelAiAutoReply(verified.businessId, channel, enabled);
    if (!updated) {
      return res.status(404).json({
        ok: false,
        error: `Connect ${channel} before configuring AI replies.`,
      });
    }
    return res.json({
      ok: true,
      integration: await getSanitizedChannelStatus(verified.businessId, channel),
    });
  }
);

app.post(
  '/api/integrations/:channel/connect',
  requireAuthenticatedUser,
  async (req, res) => {
    const channel = req.params.channel;
    if (channel !== 'messenger') {
      return res.status(410).json({
        ok: false,
        error:
          'Manual token connection is available only for Facebook Pages. Use the official Meta OAuth button for Instagram and WhatsApp.',
      });
    }
    const { businessId, accessToken, pageOrPhoneId, pageId, pageName, accountName } = req.body as {
      businessId?: string;
      accessToken?: string;
      pageOrPhoneId?: string;
      pageId?: string;
      pageName?: string;
      accountName?: string;
    };
    const verified = await assertOwnedBusinessFromRequest(req, res, businessId);
    if (!verified) return;

    const subCheck = await enforceBusinessSubscription(verified.businessId, 'channel_connect');
    if (!subCheck.allowed) {
      return res.status(subCheck.httpStatus || 403).json({
        ok: false,
        error: subCheck.errorMessage,
      });
    }

    const [subRecord, currentChannels] = await Promise.all([
      getBusinessSubscription(verified.businessId),
      listSanitizedChannelStatuses(verified.businessId),
    ]);
    const activePlan = (await getPlanById(subRecord.planId)) || (await getAllPlans())[0];
    const alreadyConnected = currentChannels.some(
      (ch) => ch.channel === 'messenger' && ch.connected
    );
    const connectedCount = currentChannels.filter((ch) => ch.connected).length;
    if (
      activePlan &&
      activePlan.channelLimit > 0 &&
      !alreadyConnected &&
      connectedCount >= activePlan.channelLimit
    ) {
      return res.status(402).json({
        ok: false,
        error: `Your "${activePlan.name}" plan allows ${activePlan.channelLimit} connected channel(s). Upgrade your plan to connect more channels.`,
      });
    }

    const result = await connectFacebookPageManually({
      businessId: verified.businessId,
      ownerUid: verified.authUser.uid,
      pageId: pageId || pageOrPhoneId || '',
      accessToken: accessToken || '',
      accountName: pageName || accountName,
    });
    return res.status(result.status).json({
      ok: result.ok,
      error: result.error,
      integration: result.integration,
    });
  }
);

app.post(
  '/api/integrations/:channel/test',
  requireAuthenticatedUser,
  async (req, res) => {
    const channel = req.params.channel;
    if (!isSupportedIntegrationChannel(channel)) {
      return res.status(400).json({
        ok: false,
        error: 'Unsupported channel.',
      });
    }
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
    const channel = req.params.channel;
    if (!isSupportedIntegrationChannel(channel)) {
      return res.status(400).json({
        ok: false,
        error: 'Unsupported channel.',
      });
    }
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
    const channel = req.params.channel;
    if (!isSupportedIntegrationChannel(channel)) {
      return res.status(400).json({
        ok: false,
        error: 'Unsupported channel.',
      });
    }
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
    if (senderType === 'ai') {
      const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
      if (!enforcement.allowed) {
        return res.status(enforcement.httpStatus || 402).json({
          ok: false,
          autoRepliesPaused: true,
          reasonCode: enforcement.reasonCode,
          error: enforcement.errorMessage,
        });
      }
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

// Public product image endpoint so Meta can fetch product photos (including device-imported data URLs).
app.get('/api/media/product-image/:businessId/:productId', async (req, res) => {
  const businessId = typeof req.params['businessId'] === 'string' ? req.params['businessId'].trim() : '';
  const productId = typeof req.params['productId'] === 'string' ? req.params['productId'].trim() : '';
  if (!businessId || !productId) {
    return res.status(404).json({ ok: false, error: 'Image not found.' });
  }
  try {
    const ctx = await getStoreContext(businessId);
    const product = ctx?.products?.find((p) => p.id === productId);
    const raw = (product?.imageUrl || product?.images?.[0] || '').trim();
    if (raw && /^https:\/\//i.test(raw)) {
      return res.redirect(302, raw);
    }
    const match = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(raw);
    if (!match) {
      return res.status(404).json({ ok: false, error: 'Image not found.' });
    }
    const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    res.set('Content-Type', mime);
    res.set('Cache-Control', 'public, max-age=86400');
    return res.send(Buffer.from(match[2], 'base64'));
  } catch {
    return res.status(404).json({ ok: false, error: 'Image not available.' });
  }
});

// AgentMail Webhook Receiver (Svix signature verification on the raw body)
app.post('/api/webhooks/agentmail', async (req: Request & { rawBody?: Buffer }, res: Response) => {
  const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
  try {
    const result = await handleAgentMailWebhook({ rawBody, headers: req.headers });
    return res.status(result.httpStatus).json(result);
  } catch (err) {
    const status = err instanceof AgentMailWebhookError ? err.statusCode : 500;
    return res.status(status).json({ ok: false, error: formatAgentMailError(err) });
  }
});

// Meta Webhook Verification Handshake
app.get('/api/webhooks/:channel', async (req, res) => {
  const channel = req.params.channel;
  if (!isSupportedIntegrationChannel(channel)) {
    return res.status(404).json({ ok: false, error: 'Unsupported webhook channel.' });
  }
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const configuredTokens = await listConfiguredMetaWebhookVerifyTokens();
  const tokenMatched = Boolean(
    mode === 'subscribe' && typeof token === 'string' && configuredTokens.includes(token)
  );
  if (channel === 'messenger') {
    await appendMessengerWebhookDiag({
      stage: tokenMatched ? 'verify_ok' : 'verify_failed',
      signatureValid: false,
      pageIds: [],
    });
  }
  if (tokenMatched) {
    return res.status(200).send(String(challenge ?? ''));
  }
  return res.status(403).json({ error: 'Webhook verification failed.' });
});

// Meta Webhook Receiver with Signature Validation, Idempotency & AI Reply Dispatch
app.post('/api/webhooks/:channel', async (req: Request & { rawBody?: Buffer }, res: Response) => {
  const channel = req.params.channel;
  if (!isSupportedIntegrationChannel(channel)) {
    return res.status(404).json({ ok: false, error: 'Unsupported webhook channel.' });
  }
  const signature = req.header('x-hub-signature-256');
  const appSecrets = await listConfiguredMetaAppSecrets();
  const rawBody = req.rawBody ?? JSON.stringify(req.body);
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    object?: string;
    entry?: { id?: string; time?: number; messaging?: unknown[] }[];
  };
  const pageIds = Array.isArray(body.entry)
    ? Array.from(new Set(body.entry.map((e) => String(e?.id || '').trim()).filter(Boolean)))
    : [];
  const eventCount = Array.isArray(body.entry)
    ? body.entry.reduce(
        (sum, e) => sum + (Array.isArray(e?.messaging) ? e!.messaging!.length : 0),
        0
      )
    : 0;

  if (appSecrets.length === 0) {
    if (channel === 'messenger') {
      await appendMessengerWebhookDiag({
        stage: 'app_secret_missing',
        signatureValid: false,
        pageIds,
        events: eventCount,
      });
    }
    return res.status(500).json({ error: 'Meta App Secret is not configured on the server.' });
  }
  let signatureValid = false;
  for (const secret of appSecrets) {
    if (await verifyMetaWebhookSignature(rawBody, signature, secret)) {
      signatureValid = true;
      break;
    }
  }
  if (!signatureValid) {
    if (channel === 'messenger') {
      await appendMessengerWebhookDiag({
        stage: 'invalid_signature',
        signatureValid: false,
        pageIds,
        events: eventCount,
      });
    }
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  if (channel === 'messenger') {
    try {
      const summary = await processMetaMessengerWebhookPayload(body);
      let stage: MessengerWebhookDiagStage = 'ignored_no_message';
      if (summary.processedMessages > 0) {
        if (summary.aiRepliesSent > 0) stage = 'message_stored_and_replied';
        else if (summary.errors.length > 0) stage = 'message_stored_error';
        else stage = 'message_stored_ai_skipped';
      } else if (summary.unmappedPages.length > 0) stage = 'unmapped_page';
      else if (summary.deduplicatedEvents > 0) stage = 'duplicate_event';
      await appendMessengerWebhookDiag({
        stage,
        signatureValid: true,
        pageIds: pageIds.length > 0 ? pageIds : summary.unmappedPages,
        businessIds: summary.businessIds,
        events: eventCount,
        processedMessages: summary.processedMessages,
        aiRepliesSent: summary.aiRepliesSent,
        aiRepliesSkipped: summary.aiRepliesSkipped,
        error: summary.errors[0] || summary.skipReason,
      });
      return res.status(200).json({
        ok: true,
        processed: true,
        ...summary,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Webhook processing failed.';
      await appendMessengerWebhookDiag({
        stage: 'processing_exception',
        signatureValid: true,
        pageIds,
        events: eventCount,
        error: message,
      });
      return res.status(500).json({ ok: false, error: message });
    }
  }

  const result = await processMetaChannelWebhookPayload(channel, body);
  return res.status(200).json(result);
});

app.get(['/privacy', '/privacy-policy', '/privacy-policy.html'], (_req, res) => {
  res.type('html').send(PRIVACY_PAGE_HTML);
});
app.get(['/terms', '/terms-of-use', '/terms-of-use.html'], (_req, res) => {
  res.type('html').send(TERMS_PAGE_HTML);
});
app.get(['/data-deletion', '/data-deletion.html'], (_req, res) => {
  res.type('html').send(DATA_DELETION_PAGE_HTML);
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : 'Internal server error';
  if (!res.headersSent) {
    res.status(500).json({ ok: false, error: message });
  }
});

process.on('unhandledRejection', (reason) => {
  console.error('[server] Unhandled rejection:', reason);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production' && !isFirestoreServerConfigured()) {
    enableInMemoryServerStoreForTest(true);
    console.warn(
      '[dev] Firestore server credentials not configured; using ephemeral local dev memory store.'
    );
  }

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
