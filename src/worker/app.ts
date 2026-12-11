import { Hono, type Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { selectFreeProviderRoute } from '../shared/aiRouter';
import type { ChatTurnPayload } from '../shared/geminiChat';
import { sanitizeCustomerMessage } from '../shared/security';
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
} from '../shared/types';
import {
  getBackendFirebaseDiagnostics,
  verifyAdminBearerToken,
  verifyUniversalToken,
  type AuthenticatedUserContext,
  type VerifiedAdminContext,
} from '../server/adminAuth';
import {
  classifyMetaApiError,
  disconnectChannelCredentials,
  findConnectionByPageId,
  getSanitizedChannelStatus,
  listSanitizedChannelStatuses,
  registerWebhookEventId,
  saveChannelCredentials,
  sendOfficialChannelMessage,
  setChannelAiAutoReply,
  subscribePageToMessengerWebhooks,
  testOfficialChannelConnection,
  verifyMetaWebhookSignature,
} from '../server/channelAdapters';
import {
  decryptSecret,
  encryptSecret,
  getBusinessProviderKey,
  hasBusinessProviderKey,
  removeBusinessProviderKey,
  saveBusinessProviderKey,
} from '../server/cryptoVault';
import { isFirestoreServerConfigured } from '../server/firestoreRest';
import {
  generateLayeredSvgDraftWithGemini,
  invokeGeminiChatTurn,
  invokeGeminiChatTurnStream,
} from '../server/geminiChatbot';
import {
  getBusinessMessengerInbox,
  markMessengerConversationRead,
  processMetaMessengerWebhookPayload,
  recordAndSendMessengerReply,
  setMessengerConversationAiPaused,
  upsertStoreContext,
  type MetaWebhookPayload,
} from '../server/messengerService';
import {
  getEffectiveMetaCredentials,
  getSanitizedMetaConfig,
  saveMetaPlatformConfig,
  testMetaPlatformConnection,
} from '../server/metaConfigManager';
import {
  listMessengerStoreSummaries,
  runMetaFullDiagnostics,
  runMessengerDiagnostics,
} from '../server/metaDiagnostics';
import {
  OAUTH_SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  createPendingPageSession,
  deletePendingPageSession,
  getAppUrl,
  getPendingPageSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  parseCookieHeader,
  renderOAuthCallbackHtml,
  type PendingMetaPage,
} from '../server/metaOAuth';
import {
  buildGroundedSystemInstruction,
  clearAdminProviderCredentials,
  deleteAdminPlatformProvider,
  discoverAdminProviderModels,
  getAdminAiLatencyStats,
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
} from '../server/platformAiManager';
import {
  discoverFreeModels,
  invokeProviderChat,
  isGeminiConfiguredOnServer,
} from '../server/providers';
import { getEnvVar, getFirebaseProjectId, setWorkerEnv, type WorkerEnv } from '../server/runtimeEnv';
import {
  getAdminActivationRequests,
  isSupabaseAdminConfigured,
  reviewStoreActivation,
} from '../server/supabaseAdmin';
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
} from '../server/supportService';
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
  getPaymentInstructions,
  getPlanById,
  getRegisteredBusiness,
  grantAdminRole,
  recordAuditLog,
  registerOrUpdateBusiness,
  registerOrUpdateUser,
  reviewPaymentRequest,
  revokeAdminRole,
  savePaymentInstructions,
  setBusinessSuspension,
  setUserAccountStatus,
  updateSubscriptionStatus,
  upsertPlan,
  verifyStoreOwnership,
} from '../server/superAdminSystem';
import { synthesizeSpeech, transcribeVoiceAudio } from '../server/voiceService';

type Variables = {
  authUser?: AuthenticatedUserContext;
  adminUser?: VerifiedAdminContext;
};

export const workerApp = new Hono<{ Bindings: WorkerEnv; Variables: Variables }>();

const rateHits = new Map<string, { count: number; resetAt: number }>();

function getRequestOrigin(c: Context): string {
  try {
    return new URL(c.req.url).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

function getCookieSettings(c: Context, path: string, maxAgeSeconds?: number) {
  const isHttps =
    c.req.url.startsWith('https://') ||
    c.req.header('x-forwarded-proto') === 'https';
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: (isHttps ? 'None' : 'Lax') as 'None' | 'Lax',
    path,
    ...(typeof maxAgeSeconds === 'number' ? { maxAge: maxAgeSeconds } : {}),
  };
}

// Inject Cloudflare Worker bindings into runtimeEnv per request
workerApp.use('*', async (c, next) => {
  if (c.env) {
    setWorkerEnv(c.env);
  }
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
});

// Sliding window rate limiter for /api routes
workerApp.use('/api/*', async (c, next) => {
  const ip =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local';
  const now = Date.now();
  const entry = rateHits.get(ip);
  if (!entry || now > entry.resetAt) {
    rateHits.set(ip, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  entry.count += 1;
  if (entry.count > 120) {
    return c.json({ error: 'Rate limit exceeded. Try again shortly.' }, 429);
  }
  return next();
});

async function requireAuthUser(c: Context<{ Bindings: WorkerEnv; Variables: Variables }>) {
  const result = await verifyUniversalToken(c.req.header('authorization'));
  if (!result.ok) {
    return { ok: false as const, response: c.json({ ok: false, error: result.error }, result.status as 401 | 503) };
  }
  c.set('authUser', result.user);
  return { ok: true as const, user: result.user };
}

async function requireAdmin(
  c: Context<{ Bindings: WorkerEnv; Variables: Variables }>,
  requireSuper = false
) {
  const result = await verifyAdminBearerToken(c.req.header('authorization'));
  if (!result.ok) {
    return {
      ok: false as const,
      response: c.json({ ok: false, error: result.error }, result.status as 401 | 403 | 503),
    };
  }
  if (requireSuper && !result.admin.isSuperAdmin) {
    return {
      ok: false as const,
      response: c.json(
        {
          ok: false,
          error: 'Forbidden: Only the Super Administrator can execute this sensitive operation.',
        },
        403
      ),
    };
  }
  c.set('adminUser', result.admin);
  return { ok: true as const, admin: result.admin };
}

async function assertOwnedBusiness(
  c: Context<{ Bindings: WorkerEnv; Variables: Variables }>,
  businessIdInput?: string
): Promise<
  | { ok: true; authUser: AuthenticatedUserContext; businessId: string }
  | { ok: false; response: Response }
> {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return { ok: false, response: auth.response };

  const businessId = String(businessIdInput || '').trim();
  if (!businessId) {
    return {
      ok: false,
      response: c.json({ ok: false, error: 'businessId is required.' }, 400),
    };
  }

  const ownership = await verifyStoreOwnership({
    businessId,
    uid: auth.user.uid,
    email: auth.user.email,
    idToken: auth.user.idToken,
  });

  if (!ownership.ok) {
    return {
      ok: false,
      response: c.json({ ok: false, error: ownership.error }, (ownership.status || 403) as 400 | 403),
    };
  }

  return { ok: true, authUser: auth.user, businessId };
}

function isComingSoonChannel(channel: string): boolean {
  return channel === 'instagram' || channel === 'whatsapp';
}

function sseResponse(
  generatorFactory: () => AsyncGenerator<unknown>
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const evt of generatorFactory()) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Streaming failed';
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'error', error: message })}\n\n`)
        );
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}

// ── Health & Provider Status ────────────────────────────────────────────────
workerApp.get('/api/health', async (c) => {
  const status = await getStorePlatformAiStatus('health');
  return c.json({
    ok: true,
    runtime: 'cloudflare-workers-web-standards',
    firebaseProjectId: getFirebaseProjectId(),
    firestoreConfigured: isFirestoreServerConfigured(),
    platformAiAvailable: status.aiAvailable,
    geminiServerConfigured: isGeminiConfiguredOnServer(),
    timestamp: new Date().toISOString(),
  });
});

workerApp.get('/api/diagnostics/firebase', (c) => {
  const url = new URL(c.req.url);
  return c.json({
    ok: true,
    hostname: url.hostname,
    ...getBackendFirebaseDiagnostics(),
    timestamp: new Date().toISOString(),
  });
});

// ── Zero-Config Platform AI Service Status & One-Click Activation ───────────
workerApp.get('/api/ai/service-status/:businessId', async (c) => {
  const check = await assertOwnedBusiness(c, c.req.param('businessId'));
  if (!check.ok) return check.response;
  const summary = await getStorePlatformAiStatus(check.businessId);
  const [orKey, groqKey] = await Promise.all([
    hasBusinessProviderKey(check.businessId, 'openrouter'),
    hasBusinessProviderKey(check.businessId, 'groq'),
  ]);
  return c.json({
    ...summary,
    hasCustomStoreKeys: orKey.hasKey || groqKey.hasKey,
  });
});

workerApp.post('/api/ai/activate', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
  };

  if (!body.businessId || !body.knowledge) {
    return c.json({ error: 'businessId and business knowledge are required.' }, 400);
  }

  const check = await assertOwnedBusiness(c, body.businessId);
  if (!check.ok) return check.response;

  const result = await runPlatformActivationFlow({
    businessId: check.businessId,
    language: body.language || body.aiSettings?.defaultLanguage || 'ar',
    products: body.products ?? [],
    knowledge: body.knowledge,
    aiSettings: body.aiSettings,
    deliveryAreas: body.deliveryAreas,
  });

  return c.json(result, result.ok ? 200 : 503);
});

// ── Store-Owner Custom AI Provider Vault ────────────────────────────────────
workerApp.post('/api/ai/providers/key', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    providerId?: AiProviderId;
    apiKey?: string;
  };
  if (!body.businessId || !body.providerId || !body.apiKey || body.apiKey.trim().length < 8) {
    return c.json({ error: 'Valid businessId, providerId, and API key are required.' }, 400);
  }
  if (body.providerId === 'gemini') {
    return c.json({ error: 'Gemini Free Tier uses server-managed environment credentials.' }, 400);
  }
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  const { masked } = await saveBusinessProviderKey(owned.businessId, body.providerId, body.apiKey);
  return c.json({ ok: true, hasApiKey: true, maskedKey: masked });
});

workerApp.delete('/api/ai/providers/key', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    providerId?: AiProviderId;
  };
  if (!body.businessId || !body.providerId) {
    return c.json({ error: 'businessId and providerId are required.' }, 400);
  }
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  await removeBusinessProviderKey(owned.businessId, body.providerId);
  return c.json({ ok: true, hasApiKey: false });
});

workerApp.post('/api/ai/providers/models', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    providerId?: AiProviderId;
    ollamaEndpoint?: string;
  };
  if (!body.businessId || !body.providerId) {
    return c.json({ error: 'businessId and providerId are required.' }, 400);
  }
  const check = await assertOwnedBusiness(c, body.businessId);
  if (!check.ok) return check.response;

  const discovery = await discoverFreeModels(check.businessId, body.providerId, body.ollamaEndpoint);
  return c.json(discovery);
});

workerApp.post('/api/ai/providers/test', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    providerId?: AiProviderId;
    model?: string;
    ollamaEndpoint?: string;
  };
  if (!body.businessId || !body.providerId || !body.model) {
    return c.json({ error: 'businessId, providerId, and model are required.' }, 400);
  }
  const check = await assertOwnedBusiness(c, body.businessId);
  if (!check.ok) return check.response;

  const result = await invokeProviderChat({
    businessId: check.businessId,
    providerId: body.providerId,
    model: body.model,
    systemInstruction: 'Reply with a single short confirmation word: OK.',
    userPrompt: 'Connection health check.',
    ollamaEndpoint: body.ollamaEndpoint,
    maxRetries: 0,
  });
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.get('/api/ai/providers/status/:businessId', async (c) => {
  const businessId = c.req.param('businessId');
  const check = await assertOwnedBusiness(c, businessId);
  if (!check.ok) return check.response;

  const [openrouter, groq] = await Promise.all([
    hasBusinessProviderKey(check.businessId, 'openrouter'),
    hasBusinessProviderKey(check.businessId, 'groq'),
  ]);
  return c.json({
    gemini: { hasKey: isGeminiConfiguredOnServer(), managedByServer: true },
    openrouter,
    groq,
  });
});

// ── Admin & Super Admin Session / Bootstrap ─────────────────────────────────
workerApp.get('/api/admin/ai/session', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  return c.json({
    ok: true,
    isAdmin: true,
    isSuperAdmin: Boolean(auth.admin.isSuperAdmin),
    role: auth.admin.role || 'platform_admin',
    email: auth.admin.email || '',
  });
});

workerApp.post('/api/admin/bootstrap', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    idToken?: string;
    bootstrapSecret?: string;
  };
  const authHeader = c.req.header('authorization') || (body.idToken ? `Bearer ${body.idToken}` : '');
  const result = await verifyAdminBearerToken(authHeader);
  if (!result.ok) {
    return c.json({ ok: false, error: result.error }, result.status as 401 | 403 | 503);
  }

  const bootstrapRes = await bootstrapSuperAdmin({
    email: result.admin.email,
    uid: result.admin.uid,
    bootstrapSecret: body.bootstrapSecret,
  });
  return c.json(bootstrapRes, bootstrapRes.ok ? 200 : 403);
});

workerApp.get('/api/admin/ai/providers', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  return c.json({ ok: true, ...(await listAdminPlatformProviders()) });
});

workerApp.post('/api/admin/ai/providers', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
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
    return c.json({ ok: false, error: 'providerId is required.' }, 400);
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
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.delete('/api/admin/ai/providers/:id', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const deleted = await deleteAdminPlatformProvider(c.req.param('id'));
  return c.json({ ok: deleted }, deleted ? 200 : 404);
});

workerApp.delete('/api/admin/ai/providers/:id/key', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const cleared = await clearAdminProviderCredentials(c.req.param('id'));
  return c.json({ ok: cleared }, cleared ? 200 : 404);
});

workerApp.post('/api/admin/ai/providers/:id/discover', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const result = await discoverAdminProviderModels(c.req.param('id'));
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.post('/api/admin/ai/providers/:id/test', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const result = await testAdminProviderHealth(c.req.param('id'));
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.post('/api/admin/ai/providers/:id/pause', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as { paused?: boolean };
  const updated = await toggleAdminProviderPause(c.req.param('id'), Boolean(body.paused));
  if (!updated) {
    return c.json({ ok: false, error: 'Provider not found.' }, 404);
  }
  return c.json({ ok: true, provider: updated });
});

workerApp.post('/api/admin/ai/providers/priority', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as { orderedIds?: string[] };
  if (!Array.isArray(body.orderedIds) || body.orderedIds.length === 0) {
    return c.json({ ok: false, error: 'orderedIds array is required.' }, 400);
  }
  const providers = await updateAdminProviderPriorities(body.orderedIds);
  return c.json({ ok: true, providers });
});

// ── Super Admin Dashboard Stats & User/Business Controls ────────────────────
workerApp.get('/api/admin/stats', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const stats = await getAdminDashboardStats();
  return c.json({ ok: true, stats });
});

workerApp.get('/api/admin/users', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const users = await getAllUsersSummary();
  return c.json({ ok: true, users });
});

workerApp.post('/api/admin/users/status', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    uid?: string;
    status?: 'active' | 'suspended' | 'deactivated';
    reason?: string;
  };
  if (!body.uid || !body.status) {
    return c.json({ ok: false, error: 'uid and status are required.' }, 400);
  }
  const result = await setUserAccountStatus({
    uid: body.uid,
    status: body.status,
    reason: body.reason,
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
  });
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.post('/api/admin/businesses/status', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    suspended?: boolean;
    reason?: string;
  };
  if (!body.businessId || typeof body.suspended !== 'boolean') {
    return c.json({ ok: false, error: 'businessId and suspended are required.' }, 400);
  }
  const result = await setBusinessSuspension({
    businessId: body.businessId,
    suspended: body.suspended,
    reason: body.reason,
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
  });
  return c.json(result, result.ok ? 200 : 400);
});

// ── Registry Synchronization ────────────────────────────────────────────────
workerApp.post('/api/sync/user', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;

  const body = (await c.req.json().catch(() => ({}))) as {
    uid?: string;
    email?: string;
    displayName?: string;
    preferredLanguage?: 'ar' | 'fr' | 'en';
  };
  if (body.uid && body.uid !== auth.user.uid) {
    return c.json({ ok: false, error: 'Forbidden: UID mismatch.' }, 403);
  }
  await registerOrUpdateUser({
    uid: auth.user.uid,
    email: body.email || auth.user.email,
    displayName: body.displayName,
    preferredLanguage: body.preferredLanguage,
  });
  return c.json({ ok: true });
});

workerApp.post('/api/sync/business', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;

  const body = (await c.req.json().catch(() => ({}))) as {
    id?: string;
    ownerId?: string;
    ownerEmail?: string;
    name?: string;
    category?: string;
    description?: string;
    language?: string;
    currency?: Currency;
  };
  if (!body.id || !body.name) {
    return c.json({ ok: false, error: 'id and name are required.' }, 400);
  }
  if (body.ownerId && body.ownerId !== auth.user.uid) {
    return c.json({ ok: false, error: 'Forbidden: Store owner mismatch.' }, 403);
  }
  const existing = await getRegisteredBusiness(body.id);
  if (existing && existing.ownerId !== auth.user.uid) {
    return c.json({ ok: false, error: 'Forbidden: Store belongs to another owner.' }, 403);
  }
  await registerOrUpdateBusiness({
    id: body.id,
    ownerId: auth.user.uid,
    ownerEmail: body.ownerEmail || auth.user.email,
    name: body.name,
    category: body.category || 'General Store',
    description: body.description,
    language: body.language || 'ar',
    currency: body.currency || 'DZD',
  });
  return c.json({ ok: true });
});

workerApp.post('/api/sync/store-context', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    businessName?: string;
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    deliveryAreas?: DeliveryArea[];
  };
  if (!body.businessId || !body.knowledge) {
    return c.json({ ok: false, error: 'businessId and knowledge are required.' }, 400);
  }
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  await upsertStoreContext({
    businessId: owned.businessId,
    ownerUid: owned.authUser.uid,
    businessName: body.businessName || body.knowledge.businessName || 'Store',
    language: body.language || body.aiSettings?.defaultLanguage || 'ar',
    products: Array.isArray(body.products) ? body.products : [],
    knowledge: body.knowledge,
    aiSettings: body.aiSettings,
    deliveryAreas: Array.isArray(body.deliveryAreas) ? body.deliveryAreas : [],
    updatedAt: new Date().toISOString(),
  });

  return c.json({ ok: true });
});

// ── Subscription Plans & Billing Management ─────────────────────────────────
workerApp.get('/api/plans', async (c) => {
  const plans = (await getAllPlans()).filter((p) => p.enabled);
  return c.json({ ok: true, plans });
});

workerApp.get('/api/admin/plans', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const plans = await getAllPlans();
  return c.json({ ok: true, plans });
});

workerApp.post('/api/admin/plans', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const plan = (await c.req.json().catch(() => ({}))) as SubscriptionPlan;
  if (!plan?.id || !plan?.name || typeof plan?.priceMonthly !== 'number') {
    return c.json({ ok: false, error: 'Valid plan object with id, name, and priceMonthly required.' }, 400);
  }
  const saved = await upsertPlan(plan, auth.admin.email, auth.admin.uid);
  return c.json({ ok: true, plan: saved });
});

workerApp.delete('/api/admin/plans/:id', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const result = await deletePlan(c.req.param('id'), auth.admin.email, auth.admin.uid);
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.get('/api/admin/ai/latency', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  return c.json({ ok: true, ...(await getAdminAiLatencyStats()) });
});

workerApp.post('/api/admin/businesses/:id/reset-quota', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const businessId = c.req.param('id');
  const res = await resetBusinessAiQuota(businessId);
  await recordAuditLog({
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
    action: 'RESET_BUSINESS_AI_QUOTA',
    targetType: 'business',
    targetId: businessId,
    details: `Reset daily AI quota for business ${businessId} (${res.dayKey})`,
  });
  return c.json(res);
});

workerApp.get('/api/subscriptions/:businessId', async (c) => {
  const businessId = c.req.param('businessId');
  const check = await assertOwnedBusiness(c, businessId);
  if (!check.ok) return check.response;

  const sub = await getBusinessSubscription(check.businessId);
  const allPlans = await getAllPlans();
  const plan = (await getPlanById(sub.planId)) || allPlans[0];
  const now = Date.now();
  const expiresAtMs = new Date(sub.expiresAt).getTime();
  const daysRemaining = Math.max(0, Math.ceil((expiresAtMs - now) / (1000 * 60 * 60 * 24)));

  return c.json({
    ok: true,
    subscription: sub,
    plan,
    daysRemaining,
    isExpired: now > expiresAtMs || sub.status === 'expired',
    isSuspended: sub.status === 'suspended',
  });
});

workerApp.get('/api/admin/subscriptions', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const subscriptions = await getAllSubscriptions();
  return c.json({ ok: true, subscriptions });
});

workerApp.post('/api/admin/subscriptions/assign', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    businessName?: string;
    ownerEmail?: string;
    planId?: string;
    billingCycle?: 'monthly' | 'yearly';
    durationDays?: number;
    notes?: string;
  };
  if (!body.businessId || !body.planId) {
    return c.json({ ok: false, error: 'businessId and planId are required.' }, 400);
  }
  const sub = await activateSubscriptionManual({
    businessId: body.businessId,
    businessName: body.businessName,
    ownerEmail: body.ownerEmail,
    planId: body.planId,
    billingCycle: body.billingCycle,
    durationDays: body.durationDays,
    notes: body.notes,
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
  });
  return c.json({ ok: true, subscription: sub });
});

workerApp.post('/api/admin/subscriptions/status', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    status?: SubscriptionStatus;
    reason?: string;
    extendDays?: number;
  };
  if (!body.businessId || !body.status) {
    return c.json({ ok: false, error: 'businessId and status are required.' }, 400);
  }
  const sub = await updateSubscriptionStatus({
    businessId: body.businessId,
    status: body.status,
    reason: body.reason,
    extendDays: body.extendDays,
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
  });
  return c.json({ ok: true, subscription: sub });
});

// ── Payment Instructions & Payment Requests Management ──────────────────────
workerApp.get('/api/payment-instructions', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;
  const instructions = await getPaymentInstructions();
  return c.json({ ok: true, instructions });
});

workerApp.post('/api/admin/payment-instructions', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const saved = await savePaymentInstructions(body, auth.admin.email, auth.admin.uid);
  return c.json({ ok: true, instructions: saved });
});

workerApp.post('/api/payment-requests', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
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
  if (!body.businessId || !body.planId) {
    return c.json({ ok: false, error: 'businessId and planId are required.' }, 400);
  }
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  const created = await createPaymentRequest({
    businessId: owned.businessId,
    businessName: body.businessName || `Store #${owned.businessId.slice(0, 8)}`,
    ownerId: owned.authUser.uid,
    ownerEmail: body.ownerEmail || owned.authUser.email,
    planId: body.planId,
    billingCycle: body.billingCycle || 'monthly',
    proofData: body.proofData,
    proofFileName: body.proofFileName,
    referenceNumber: body.referenceNumber,
    customerNotes: body.customerNotes,
  });
  return c.json({ ok: true, request: created });
});

workerApp.get('/api/payment-requests/:businessId', async (c) => {
  const businessId = c.req.param('businessId');
  const owned = await assertOwnedBusiness(c, businessId);
  if (!owned.ok) return owned.response;

  const all = await getAllPaymentRequests();
  const businessRequests = all.filter((r) => r.businessId === owned.businessId);
  return c.json({ ok: true, requests: businessRequests });
});

workerApp.get('/api/admin/payment-requests', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const requests = await getAllPaymentRequests();
  return c.json({ ok: true, requests });
});

workerApp.post('/api/admin/payment-requests/:id/review', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    status?: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
    adminNotes?: string;
    durationDays?: number;
  };
  if (!body.status) {
    return c.json({ ok: false, error: 'status is required.' }, 400);
  }
  const result = await reviewPaymentRequest({
    requestId: c.req.param('id'),
    status: body.status,
    adminNotes: body.adminNotes,
    durationDays: body.durationDays,
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
  });
  return c.json(result, result.ok ? 200 : 400);
});

// ── Support Tickets & Direct Admin Messaging (Pre & Post Activation) ─────────
workerApp.get('/api/support/conversations', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;
  const conversations = await listUserSupportConversations(auth.user.uid);
  return c.json({ ok: true, conversations });
});

workerApp.post('/api/support/conversations', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    businessName?: string;
    subject?: string;
    message?: string;
    category?: 'activation' | 'billing' | 'technical' | 'general';
  };
  if (!body.subject?.trim() || !body.message?.trim()) {
    return c.json({ ok: false, error: 'subject and message are required.' }, 400);
  }
  if (body.businessId) {
    const owned = await verifyStoreOwnership({
      businessId: body.businessId,
      uid: auth.user.uid,
      email: auth.user.email,
      idToken: auth.user.idToken,
    });
    if (!owned.ok) {
      return c.json({ ok: false, error: owned.error }, 403);
    }
  }
  const created = await createSupportConversation({
    userId: auth.user.uid,
    userEmail: auth.user.email,
    businessId: body.businessId,
    businessName: body.businessName,
    subject: body.subject,
    message: body.message,
    category: body.category,
  });
  return c.json({ ok: true, ...created });
});

workerApp.get('/api/support/conversations/:id/messages', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;
  const convId = c.req.param('id');
  const conv = await getSupportConversationForUser(convId, auth.user.uid);
  if (!conv) {
    return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
  }
  const messages = await listSupportMessages(convId);
  return c.json({ ok: true, conversation: conv, messages });
});

workerApp.post('/api/support/conversations/:id/messages', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as { text?: string };
  if (!body.text?.trim()) {
    return c.json({ ok: false, error: 'Message text is required.' }, 400);
  }
  const result = await appendUserSupportMessage({
    conversationId: c.req.param('id'),
    userId: auth.user.uid,
    userEmail: auth.user.email,
    text: body.text,
  });
  if (!result) {
    return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
  }
  return c.json({ ok: true, ...result });
});

workerApp.post('/api/support/conversations/:id/read', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;
  const conv = await markSupportConversationReadByUser(c.req.param('id'), auth.user.uid);
  if (!conv) {
    return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
  }
  return c.json({ ok: true, conversation: conv });
});

workerApp.get('/api/admin/support/conversations', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const conversations = await listAdminSupportConversations();
  return c.json({ ok: true, conversations });
});

workerApp.get('/api/admin/support/conversations/:id', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const convId = c.req.param('id');
  const conv = await getAdminSupportConversation(convId);
  if (!conv) {
    return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
  }
  const messages = await listSupportMessages(convId);
  return c.json({ ok: true, conversation: conv, messages });
});

workerApp.post('/api/admin/support/conversations/:id/reply', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    text?: string;
    status?: 'open' | 'pending_admin' | 'replied' | 'resolved';
  };
  if (!body.text?.trim()) {
    return c.json({ ok: false, error: 'Reply text is required.' }, 400);
  }
  const convId = c.req.param('id');
  const result = await appendAdminSupportReply({
    conversationId: convId,
    adminUid: auth.admin.uid,
    adminEmail: auth.admin.email,
    text: body.text,
    status: body.status,
  });
  if (!result) {
    return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
  }
  await recordAuditLog({
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
    action: 'ADMIN_SUPPORT_REPLY',
    targetType: 'system',
    targetId: convId,
    targetName: result.conversation.userEmail,
    details: `Replied to support ticket ${convId} for ${result.conversation.userEmail}`,
  });
  return c.json({ ok: true, ...result });
});

workerApp.post('/api/admin/support/conversations/:id/status', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    status?: 'open' | 'pending_admin' | 'replied' | 'resolved';
  };
  if (!body.status) {
    return c.json({ ok: false, error: 'status is required.' }, 400);
  }
  const convId = c.req.param('id');
  const conv = await updateSupportTicketStatus(convId, body.status);
  if (!conv) {
    return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
  }
  await recordAuditLog({
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
    action: 'ADMIN_SUPPORT_STATUS',
    targetType: 'system',
    targetId: convId,
    details: `Updated support ticket ${convId} status to ${body.status}`,
  });
  return c.json({ ok: true, conversation: conv });
});

// ── Super Admin Roles & Audit Logs ──────────────────────────────────────────
workerApp.get('/api/admin/roles', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const roles = await getAllAdminRoles();
  return c.json({ ok: true, roles });
});

workerApp.post('/api/admin/roles/grant', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    role?: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
  };
  if (!body.email || !body.role) {
    return c.json({ ok: false, error: 'email and role are required.' }, 400);
  }
  const result = await grantAdminRole({
    email: body.email,
    role: body.role,
    grantedByEmail: auth.admin.email,
    grantedByUid: auth.admin.uid,
  });
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.post('/api/admin/roles/revoke', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as { email?: string };
  if (!body.email) {
    return c.json({ ok: false, error: 'email is required.' }, 400);
  }
  const result = await revokeAdminRole({
    email: body.email,
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
  });
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.get('/api/admin/audit-logs', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const logs = await getAdminAuditLogs(200);
  return c.json({ ok: true, logs });
});

// ── Super Admin: Meta & Facebook API Settings ───────────────────────────────
workerApp.get('/api/admin/meta/config', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const origin = getRequestOrigin(c);
  const [baseConfig, messengerStores] = await Promise.all([
    getSanitizedMetaConfig(),
    listMessengerStoreSummaries(),
  ]);
  return c.json({
    ok: true,
    config: {
      ...baseConfig,
      oauthRedirectUri: getRedirectUri('/auth/callback', origin),
      webhookCallbackUrl: `${getAppUrl(origin)}/api/webhooks/messenger`,
    },
    messengerStores,
  });
});

workerApp.post('/api/admin/meta/config', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    appId?: string;
    appSecret?: string;
    webhookVerifyToken?: string;
    graphApiVersion?: string;
    clearAppSecret?: boolean;
    clearWebhookVerifyToken?: boolean;
  };
  const origin = getRequestOrigin(c);
  const result = await saveMetaPlatformConfig({
    appId: body?.appId,
    appSecret: body?.appSecret,
    webhookVerifyToken: body?.webhookVerifyToken,
    graphApiVersion: body?.graphApiVersion,
    clearAppSecret: Boolean(body?.clearAppSecret),
    clearWebhookVerifyToken: Boolean(body?.clearWebhookVerifyToken),
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
  });
  if (result.config) {
    result.config.oauthRedirectUri = getRedirectUri('/auth/callback', origin);
    result.config.webhookCallbackUrl = `${getAppUrl(origin)}/api/webhooks/messenger`;
  }
  return c.json(result, result.ok ? 200 : 400);
});

workerApp.post('/api/admin/meta/test', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const origin = getRequestOrigin(c);
  const result = await testMetaPlatformConnection({
    adminEmail: auth.admin.email,
    adminUid: auth.admin.uid,
  });
  result.config.oauthRedirectUri = getRedirectUri('/auth/callback', origin);
  result.config.webhookCallbackUrl = `${getAppUrl(origin)}/api/webhooks/messenger`;
  return c.json(result, 200);
});

workerApp.post('/api/admin/meta/messenger-diagnostics', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as { businessId?: string };
  const stores = await listMessengerStoreSummaries();
  const targetBusinessId =
    (typeof body.businessId === 'string' && body.businessId.trim()) ||
    stores[0]?.businessId ||
    undefined;
  const report = await runMessengerDiagnostics({ businessId: targetBusinessId });
  return c.json({ ok: true, stores, report }, 200);
});

workerApp.get('/api/meta/diagnostics', async (c) => {
  const businessId = c.req.query('businessId');
  if (businessId && businessId.trim()) {
    const owned = await assertOwnedBusiness(c, businessId);
    if (!owned.ok) return owned.response;
    const report = await runMetaFullDiagnostics(owned.businessId);
    return c.json(report);
  }
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const report = await runMetaFullDiagnostics(undefined);
  return c.json(report);
});

workerApp.get('/api/config/supabase-status', (c) => {
  const configured = isSupabaseAdminConfigured();
  return c.json({
    ok: true,
    configured,
    url: configured ? (getEnvVar('SUPABASE_URL') || null) : null,
    hasServiceKey: Boolean(getEnvVar('SUPABASE_SERVICE_ROLE_KEY')),
  });
});

workerApp.get('/api/admin/activation-requests', async (c) => {
  const auth = await requireAdmin(c, false);
  if (!auth.ok) return auth.response;
  const result = await getAdminActivationRequests();
  return c.json(result, result.ok ? 200 : 500);
});

workerApp.post('/api/admin/activation-requests/:id/review', async (c) => {
  const auth = await requireAdmin(c, true);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as {
    status?: 'APPROVED' | 'REJECTED' | 'CONFIGURATION_REQUIRED' | 'SUSPENDED';
    adminNotes?: string;
    assignPlanId?: string;
    expirationDays?: number;
  };
  if (!body.status) {
    return c.json({ ok: false, error: 'Status is required.' }, 400);
  }
  const result = await reviewStoreActivation({
    requestId: c.req.param('id'),
    status: body.status,
    adminNotes: body.adminNotes,
    adminId: auth.admin.uid,
    adminEmail: auth.admin.email,
    assignPlanId: body.assignPlanId,
    expirationDays: body.expirationDays,
  });
  return c.json(result, result.ok ? 200 : 400);
});

// ── Server-Side Free AI Router, Streaming & Voice Endpoints ─────────────────
workerApp.post('/api/ai/reply', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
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
  };

  if (!body.businessId || !body.customerMessage || !body.knowledge) {
    return c.json({ error: 'Missing required fields for AI generation.' }, 400);
  }

  const check = await assertOwnedBusiness(c, body.businessId);
  if (!check.ok) return check.response;

  const enforcement = await enforceBusinessSubscription(check.businessId, 'ai_reply');
  if (!enforcement.allowed) {
    return c.json(
      {
        ok: false,
        autoRepliesPaused: true,
        reasonCode: enforcement.reasonCode,
        error: enforcement.errorMessage,
      },
      (enforcement.httpStatus || 403) as 402 | 403
    );
  }

  const sanitizedMsg = sanitizeCustomerMessage(body.customerMessage);
  const systemInstruction = buildGroundedSystemInstruction({
    language: body.language || body.aiSettings?.defaultLanguage || 'ar',
    products: body.products ?? [],
    knowledge: body.knowledge,
    aiSettings: body.aiSettings,
    deliveryAreas: body.deliveryAreas,
    customerMessage: sanitizedMsg,
  });

  if (body.useCustomStoreProvider) {
    const hydratedProviders: AiProviderState[] = await Promise.all(
      (body.providers ?? []).map(async (p) => {
        if (p.providerId === 'gemini') {
          return { ...p, hasApiKey: isGeminiConfiguredOnServer() };
        }
        if (p.providerId === 'openrouter' || p.providerId === 'groq') {
          const stored = await getBusinessProviderKey(check.businessId, p.providerId);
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
          businessId: check.businessId,
          providerId: candidate.providerId,
          model: candidate.model,
          systemInstruction,
          userPrompt: sanitizedMsg,
          conversationHistory: body.conversationHistory,
          ollamaEndpoint: providerConfig?.endpointUrl,
        });
        if (result.ok && result.text) {
          return c.json({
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

  const platformReply = await runPlatformAiChat({
    businessId: check.businessId,
    systemInstruction,
    userPrompt: sanitizedMsg,
    conversationHistory: body.conversationHistory,
  });

  if (platformReply.ok && platformReply.text) {
    return c.json({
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

  return c.json(
    {
      ok: false,
      autoRepliesPaused: true,
      reasonCode: platformReply.reasonCode,
      serviceStatus: platformReply.serviceStatus,
      error:
        platformReply.error ||
        'Platform AI service is temporarily paused. Incoming messages are preserved and manual replies remain available.',
    },
    httpCode
  );
});

workerApp.post('/api/ai/reply/stream', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    customerMessage?: string;
    conversationHistory?: { role: 'user' | 'model'; text: string }[];
    language?: Language;
    products?: Product[];
    knowledge?: BusinessKnowledge;
    aiSettings?: AiSettings;
    deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
  };

  if (!body.businessId || !body.customerMessage || !body.knowledge) {
    return c.json({ ok: false, error: 'Missing required fields for AI streaming.' }, 400);
  }

  const check = await assertOwnedBusiness(c, body.businessId);
  if (!check.ok) return check.response;

  const enforcement = await enforceBusinessSubscription(check.businessId, 'ai_reply');
  if (!enforcement.allowed) {
    return c.json(
      {
        ok: false,
        autoRepliesPaused: true,
        reasonCode: enforcement.reasonCode,
        error: enforcement.errorMessage,
      },
      (enforcement.httpStatus || 403) as 402 | 403
    );
  }

  const sanitizedMsg = sanitizeCustomerMessage(body.customerMessage);
  const systemInstruction = buildGroundedSystemInstruction({
    language: body.language || body.aiSettings?.defaultLanguage || 'ar',
    products: body.products ?? [],
    knowledge: body.knowledge,
    aiSettings: body.aiSettings,
    deliveryAreas: body.deliveryAreas,
    customerMessage: sanitizedMsg,
  });

  return sseResponse(() =>
    runPlatformAiChatStream({
      businessId: check.businessId,
      systemInstruction,
      userPrompt: sanitizedMsg,
      conversationHistory: body.conversationHistory,
    })
  );
});

// ── Multi-Turn Gemini Chatbot & Layered SVG Vector Drafter ──────────────────
workerApp.post('/api/gemini/chat', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;

  const body = (await c.req.json().catch(() => ({}))) as {
    model?: GeminiChatModelId;
    systemInstruction?: string;
    history?: ChatTurnPayload[];
    message?: string;
  };
  if (!body.message || typeof body.message !== 'string' || !body.message.trim()) {
    return c.json({ ok: false, error: 'message is required.' }, 400);
  }
  const startedAt = Date.now();
  const outcome = await invokeGeminiChatTurn({
    model: body.model || 'gemini-4-hydrogen',
    systemInstruction: body.systemInstruction,
    history: body.history,
    message: body.message,
  });
  await recordAiLatencyMetric({
    providerId: 'gemini',
    model: outcome.model,
    endpoint: 'chatbot',
    latencyMs: Date.now() - startedAt,
    success: outcome.ok,
  });
  return c.json(outcome, outcome.status as 200 | 400 | 403 | 404 | 429 | 502 | 503);
});

workerApp.post('/api/gemini/chat/stream', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;

  const body = (await c.req.json().catch(() => ({}))) as {
    model?: GeminiChatModelId;
    systemInstruction?: string;
    history?: ChatTurnPayload[];
    message?: string;
  };
  if (!body.message || typeof body.message !== 'string' || !body.message.trim()) {
    return c.json({ ok: false, error: 'message is required.' }, 400);
  }

  return sseResponse(() =>
    invokeGeminiChatTurnStream({
      model: body.model || 'gemini-4-hydrogen',
      systemInstruction: body.systemInstruction,
      history: body.history,
      message: body.message,
    })
  );
});

// ── Voice Transcription (STT) & Speech Synthesis (TTS) ──────────────────────
workerApp.post('/api/voice/transcribe', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    audioBase64?: string;
    mimeType?: string;
    languageHint?: Language;
  };

  let rateKey = '';
  if (body.businessId) {
    const check = await assertOwnedBusiness(c, body.businessId);
    if (!check.ok) return check.response;
    rateKey = check.businessId;
  } else {
    const auth = await requireAuthUser(c);
    if (!auth.ok) return auth.response;
    rateKey = `user_${auth.user.uid}`;
  }

  if (!body.audioBase64 || !body.mimeType) {
    return c.json({ ok: false, error: 'audioBase64 and mimeType are required.' }, 400);
  }

  const startedAt = Date.now();
  const result = await transcribeVoiceAudio({
    businessId: rateKey,
    audioBase64: body.audioBase64,
    mimeType: body.mimeType,
    languageHint: body.languageHint,
  });
  await recordAiLatencyMetric({
    providerId: 'gemini',
    model: 'gemini-3.5-transcribe',
    endpoint: 'voice_stt',
    latencyMs: Date.now() - startedAt,
    success: result.ok,
    businessId: body.businessId,
  });

  if (!result.ok) {
    return c.json(
      { ok: false, error: result.error || 'Voice transcription failed.' },
      (result.status || 400) as 400 | 429 | 502 | 503
    );
  }
  return c.json({ ok: true, result: result.result });
});

workerApp.post('/api/voice/tts', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;

  const body = (await c.req.json().catch(() => ({}))) as {
    text?: string;
    voiceName?: string;
    businessId?: string;
  };
  if (!body.text || !body.text.trim()) {
    return c.json({ ok: false, error: 'text is required.' }, 400);
  }

  const startedAt = Date.now();
  const tts = await synthesizeSpeech({
    text: body.text,
    voiceName: body.voiceName,
  });
  await recordAiLatencyMetric({
    providerId: 'gemini',
    model: 'gemini-3.8-flash-lite-tts',
    endpoint: 'voice_tts',
    latencyMs: Date.now() - startedAt,
    success: tts.ok,
    businessId: body.businessId,
  });

  if (!tts.ok || !tts.wavBytes) {
    return c.json(
      { ok: false, error: tts.error || 'Speech synthesis failed.' },
      (tts.status || 503) as 400 | 502 | 503
    );
  }

  const copy = new Uint8Array(tts.wavBytes.byteLength);
  copy.set(tts.wavBytes);
  return new Response(copy.buffer, {
    status: 200,
    headers: {
      'Content-Type': 'audio/wav',
      'Cache-Control': 'no-store',
    },
  });
});

workerApp.post('/api/studio/svg-draft', async (c) => {
  const auth = await requireAuthUser(c);
  if (!auth.ok) return auth.response;

  const body = (await c.req.json().catch(() => ({}))) as {
    prompt?: string;
    aspectRatio?: string;
  };
  if (!body.prompt || typeof body.prompt !== 'string' || !body.prompt.trim()) {
    return c.json({ ok: false, error: 'prompt is required.' }, 400);
  }
  const outcome = await generateLayeredSvgDraftWithGemini({
    prompt: body.prompt,
    aspectRatio: body.aspectRatio,
  });
  return c.json(outcome, outcome.status as 200 | 400 | 403 | 404 | 429 | 502 | 503);
});

// ── Meta OAuth (Facebook Messenger Page Connection) ─────────────────────────
workerApp.get('/api/integrations/messenger/oauth/url', async (c) => {
  const owned = await assertOwnedBusiness(c, c.req.query('businessId'));
  if (!owned.ok) return owned.response;

  const { appId: metaAppId, appSecret: metaAppSecret, graphApiVersion } =
    await getEffectiveMetaCredentials();
  if (!metaAppId || !metaAppSecret) {
    return c.json(
      {
        ok: false,
        error:
          'Meta OAuth is not configured yet. Ask the Super Admin to configure Meta App ID and Meta App Secret in Super Admin > Meta & Facebook API Settings.',
      },
      400
    );
  }

  const { state, nonce } = await createOAuthState({
    businessId: owned.businessId,
    ownerUid: owned.authUser.uid,
  });

  setCookie(c, STATE_COOKIE_NAME, nonce, getCookieSettings(c, '/auth/callback', 10 * 60));

  const params = new URLSearchParams({
    client_id: metaAppId,
    redirect_uri: getRedirectUri('/auth/callback', getRequestOrigin(c)),
    response_type: 'code',
    scope: 'pages_show_list,pages_messaging,pages_manage_metadata',
    state,
  });

  return c.json({
    ok: true,
    url: `https://www.facebook.com/${graphApiVersion}/dialog/oauth?${params.toString()}`,
  });
});

async function handleOAuthCallback(c: Context<{ Bindings: WorkerEnv; Variables: Variables }>) {
  const error = c.req.query('error');
  const errorDescription = c.req.query('error_description');
  const code = c.req.query('code');
  const state = c.req.query('state');
  const cookies = parseCookieHeader(c.req.header('cookie'));
  const stateNonce = cookies[STATE_COOKIE_NAME];

  deleteCookie(c, STATE_COOKIE_NAME, { path: '/auth/callback' });

  if (error || !code) {
    return c.html(
      renderOAuthCallbackHtml(false, errorDescription || error || 'Authorization cancelled or denied.'),
      400
    );
  }

  const stateCheck = await consumeOAuthState(state, stateNonce);
  if (!stateCheck.valid) {
    return c.html(
      renderOAuthCallbackHtml(false, 'Invalid or expired OAuth state. Please try connecting again.'),
      400
    );
  }

  const { appId: metaAppId, appSecret: metaAppSecret, graphApiVersion } =
    await getEffectiveMetaCredentials();
  if (!metaAppId || !metaAppSecret) {
    return c.html(
      renderOAuthCallbackHtml(false, 'Meta App ID or Meta App Secret is not configured on the platform.'),
      500
    );
  }

  try {
    const tokenUrl = new URL(`https://graph.facebook.com/${graphApiVersion}/oauth/access_token`);
    tokenUrl.searchParams.set('client_id', metaAppId);
    tokenUrl.searchParams.set('client_secret', metaAppSecret);
    tokenUrl.searchParams.set('redirect_uri', getRedirectUri('/auth/callback', getRequestOrigin(c)));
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
      // Continue with initial user access token
    }

    const pagesResp = await fetch(
      `https://graph.facebook.com/${graphApiVersion}/me/accounts?fields=id,name,category,access_token,tasks`,
      { headers: { Authorization: `Bearer ${userAccessToken}` } }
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

    setCookie(c, OAUTH_SESSION_COOKIE_NAME, sessionId, getCookieSettings(c, '/', 15 * 60));
    return c.html(renderOAuthCallbackHtml(true));
  } catch (err) {
    const safeMsg = err instanceof Error ? err.message : 'Meta OAuth failed';
    console.error('[Meta OAuth] Callback failed:', safeMsg);
    return c.html(renderOAuthCallbackHtml(false, safeMsg), 500);
  }
}

workerApp.get('/auth/callback', handleOAuthCallback);
workerApp.get('/auth/callback/', handleOAuthCallback);

workerApp.get('/api/integrations/messenger/oauth/pages', async (c) => {
  const owned = await assertOwnedBusiness(c, c.req.query('businessId'));
  if (!owned.ok) return owned.response;

  const cookies = parseCookieHeader(c.req.header('cookie'));
  const sid = cookies[OAUTH_SESSION_COOKIE_NAME];
  const session = await getPendingPageSession(sid);
  if (
    !session ||
    session.ownerUid !== owned.authUser.uid ||
    session.businessId !== owned.businessId
  ) {
    return c.json(
      {
        ok: false,
        error: 'No active Facebook Page selection session found. Please click Connect Facebook Page again.',
      },
      404
    );
  }

  return c.json({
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
});

workerApp.post('/api/integrations/messenger/oauth/select-page', async (c) => {
  const originHeader = c.req.header('origin');
  if (originHeader && !isAllowedRequestOrigin(originHeader, getRequestOrigin(c))) {
    return c.json({ ok: false, error: 'Forbidden origin.' }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    pageId?: string;
  };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  if (!body.pageId) {
    return c.json({ ok: false, error: 'pageId is required.' }, 400);
  }

  const cookies = parseCookieHeader(c.req.header('cookie'));
  const sid = cookies[OAUTH_SESSION_COOKIE_NAME];
  const session = await getPendingPageSession(sid);
  if (
    !session ||
    session.ownerUid !== owned.authUser.uid ||
    session.businessId !== owned.businessId
  ) {
    return c.json(
      { ok: false, error: 'Page selection session expired. Please reconnect your Facebook Page.' },
      400
    );
  }

  const selected = session.pages.find((p) => p.id === body.pageId);
  if (!selected) {
    return c.json(
      { ok: false, error: 'Selected Facebook Page was not found in your authorized Pages list.' },
      404
    );
  }

  const subCheck = await enforceBusinessSubscription(owned.businessId, 'channel_connect');
  if (!subCheck.allowed) {
    return c.json(
      { ok: false, error: subCheck.errorMessage },
      (subCheck.httpStatus || 403) as 402 | 403
    );
  }
  const [subRecord, currentChannels] = await Promise.all([
    getBusinessSubscription(owned.businessId),
    listSanitizedChannelStatuses(owned.businessId),
  ]);
  const activePlan = (await getPlanById(subRecord.planId)) || (await getAllPlans())[0];
  const alreadyConnectedMessenger = currentChannels.some(
    (ch) => ch.channel === 'messenger' && ch.connected
  );
  const connectedCount = currentChannels.filter((ch) => ch.connected).length;
  if (
    activePlan &&
    activePlan.channelLimit > 0 &&
    !alreadyConnectedMessenger &&
    connectedCount >= activePlan.channelLimit
  ) {
    return c.json(
      {
        ok: false,
        error: `Your "${activePlan.name}" plan allows ${activePlan.channelLimit} connected channel(s). Upgrade your plan to connect more channels.`,
      },
      402
    );
  }

  const conflict = await findConnectionByPageId('messenger', selected.id);
  if (
    conflict &&
    conflict.businessId !== owned.businessId &&
    conflict.ownerUid &&
    conflict.ownerUid !== owned.authUser.uid
  ) {
    return c.json(
      { ok: false, error: 'This Facebook Page is already connected to another OrderPilot store account.' },
      409
    );
  }

  let pageAccessToken = '';
  try {
    pageAccessToken = await decryptSecret(selected.encryptedAccessToken);
  } catch {
    return c.json({ ok: false, error: 'Failed to read encrypted Page session.' }, 500);
  }

  const subRes = await subscribePageToMessengerWebhooks({
    pageId: selected.id,
    pageAccessToken,
  });

  if (!subRes.ok && subRes.tokenStatus === 'expired') {
    return c.json(
      { ok: false, error: subRes.error || 'Facebook Page token expired. Please reconnect.' },
      400
    );
  }

  await saveChannelCredentials(owned.businessId, 'messenger', {
    ownerUid: owned.authUser.uid,
    pageOrPhoneId: selected.id,
    accountName: selected.name,
    accessToken: pageAccessToken,
    tokenStatus: subRes.ok ? 'valid' : subRes.tokenStatus,
    webhookVerified: subRes.ok,
    webhookSubscribedFields: subRes.ok ? ['messages', 'messaging_postbacks'] : [],
    lastError: subRes.ok ? undefined : subRes.error,
  });

  await deletePendingPageSession(sid);
  deleteCookie(c, OAUTH_SESSION_COOKIE_NAME, { path: '/' });

  return c.json({
    ok: true,
    warning: subRes.ok ? undefined : subRes.error,
    integration: await getSanitizedChannelStatus(owned.businessId, 'messenger'),
  });
});

workerApp.get('/api/integrations/channels/:businessId', async (c) => {
  const owned = await assertOwnedBusiness(c, c.req.param('businessId'));
  if (!owned.ok) return owned.response;
  return c.json({
    ok: true,
    channels: await listSanitizedChannelStatuses(owned.businessId),
  });
});

workerApp.get('/api/integrations/messenger/status', async (c) => {
  const owned = await assertOwnedBusiness(c, c.req.query('businessId'));
  if (!owned.ok) return owned.response;
  return c.json({
    ok: true,
    integration: await getSanitizedChannelStatus(owned.businessId, 'messenger'),
  });
});

workerApp.post('/api/integrations/messenger/ai-toggle', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    enabled?: boolean;
  };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;
  if (typeof body.enabled !== 'boolean') {
    return c.json({ ok: false, error: 'enabled boolean is required.' }, 400);
  }
  const updated = await setChannelAiAutoReply(owned.businessId, 'messenger', body.enabled);
  if (!updated) {
    return c.json(
      { ok: false, error: 'Connect a Facebook Page before configuring Messenger AI replies.' },
      404
    );
  }
  return c.json({
    ok: true,
    integration: await getSanitizedChannelStatus(owned.businessId, 'messenger'),
  });
});

workerApp.get('/api/integrations/messenger/conversations', async (c) => {
  const owned = await assertOwnedBusiness(c, c.req.query('businessId'));
  if (!owned.ok) return owned.response;

  const inbox = await getBusinessMessengerInbox(owned.businessId);
  return c.json({
    ok: true,
    customers: inbox.customers,
    conversations: inbox.conversations,
    updatedAt: inbox.updatedAt,
  });
});

workerApp.post('/api/integrations/messenger/conversations/:convId/ai-pause', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    aiPaused?: boolean;
    status?: 'open' | 'pending_human' | 'resolved';
  };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;
  if (typeof body.aiPaused !== 'boolean') {
    return c.json({ ok: false, error: 'aiPaused boolean is required.' }, 400);
  }
  const conv = await setMessengerConversationAiPaused({
    businessId: owned.businessId,
    conversationId: c.req.param('convId'),
    aiPaused: body.aiPaused,
    status: body.status,
  });
  if (!conv) {
    return c.json({ ok: false, error: 'Conversation not found.' }, 404);
  }
  return c.json({ ok: true, conversation: conv });
});

workerApp.post('/api/integrations/messenger/conversations/:convId/read', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { businessId?: string };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;
  const conv = await markMessengerConversationRead({
    businessId: owned.businessId,
    conversationId: c.req.param('convId'),
  });
  return c.json({ ok: true, conversation: conv });
});

workerApp.post('/api/integrations/messenger/diagnostics', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { businessId?: string };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  const report = await runMessengerDiagnostics({ businessId: owned.businessId });
  return c.json(
    {
      ok: true,
      report,
      integration: await getSanitizedChannelStatus(owned.businessId, 'messenger'),
    },
    200
  );
});

// ── Official Channel Integrations & Webhooks ────────────────────────────────
workerApp.post('/api/integrations/:channel/connect', async (c) => {
  const channel = c.req.param('channel') as ChannelType;
  if (isComingSoonChannel(channel)) {
    return c.json(
      { ok: false, comingSoon: true, error: `${channel} integration is coming soon. Only Facebook Messenger is active.` },
      501
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    accessToken?: string;
    pageOrPhoneId?: string;
    appSecret?: string;
  };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  const subCheck = await enforceBusinessSubscription(owned.businessId, 'channel_connect');
  if (!subCheck.allowed) {
    return c.json(
      { ok: false, error: subCheck.errorMessage },
      (subCheck.httpStatus || 403) as 402 | 403
    );
  }

  if (!body.accessToken || !body.pageOrPhoneId) {
    return c.json({ error: 'accessToken and pageOrPhoneId are required.' }, 400);
  }

  await saveChannelCredentials(owned.businessId, channel, {
    ownerUid: owned.authUser.uid,
    accessToken: body.accessToken,
    pageOrPhoneId: body.pageOrPhoneId,
    appSecret: body.appSecret,
  });
  const testResult = await testOfficialChannelConnection(owned.businessId, channel);
  if (!testResult.ok) {
    await disconnectChannelCredentials(owned.businessId, channel);
    return c.json(testResult, 400);
  }
  return c.json({
    ...testResult,
    integration: await getSanitizedChannelStatus(owned.businessId, channel),
  });
});

workerApp.post('/api/integrations/:channel/test', async (c) => {
  const channel = c.req.param('channel') as ChannelType;
  if (isComingSoonChannel(channel)) {
    return c.json(
      { ok: false, comingSoon: true, error: `${channel} integration is coming soon. Only Facebook Messenger is active.` },
      501
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as { businessId?: string };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  const result = await testOfficialChannelConnection(owned.businessId, channel);
  return c.json(
    {
      ...result,
      integration: await getSanitizedChannelStatus(owned.businessId, channel),
    },
    result.ok ? 200 : 400
  );
});

workerApp.post('/api/integrations/:channel/disconnect', async (c) => {
  const channel = c.req.param('channel') as ChannelType;
  if (isComingSoonChannel(channel)) {
    return c.json(
      { ok: false, comingSoon: true, error: `${channel} integration is coming soon.` },
      501
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as { businessId?: string };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  await disconnectChannelCredentials(owned.businessId, channel);
  return c.json({
    ok: true,
    status: 'disconnected',
    integration: await getSanitizedChannelStatus(owned.businessId, channel),
  });
});

workerApp.post('/api/integrations/:channel/send', async (c) => {
  const channel = c.req.param('channel') as ChannelType;
  if (isComingSoonChannel(channel)) {
    return c.json(
      { ok: false, comingSoon: true, error: `${channel} messaging is coming soon. Only Facebook Messenger is active.` },
      501
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    businessId?: string;
    recipientId?: string;
    text?: string;
    conversationId?: string;
    senderType?: 'human' | 'ai';
    providerUsed?: string;
    explanation?: string;
  };
  const owned = await assertOwnedBusiness(c, body.businessId);
  if (!owned.ok) return owned.response;

  if (!body.recipientId || !body.text) {
    return c.json({ error: 'recipientId and text are required.' }, 400);
  }

  if (channel === 'messenger') {
    const outcome = await recordAndSendMessengerReply({
      businessId: owned.businessId,
      recipientPsid: body.recipientId,
      conversationId: body.conversationId,
      text: body.text,
      senderType: body.senderType === 'ai' ? 'ai' : 'human',
      providerUsed: body.providerUsed,
      explanation: body.explanation,
    });
    return c.json(
      {
        ...outcome,
        integration: await getSanitizedChannelStatus(owned.businessId, 'messenger'),
      },
      outcome.ok ? 200 : 400
    );
  }

  const result = await sendOfficialChannelMessage({
    businessId: owned.businessId,
    channel,
    recipientId: body.recipientId,
    text: body.text,
  });
  return c.json(result, result.ok ? 200 : 400);
});

// Meta Webhook Verification Handshake
workerApp.get('/api/webhooks/:channel', async (c) => {
  const channel = c.req.param('channel');
  if (isComingSoonChannel(channel)) {
    return c.json(
      { ok: false, comingSoon: true, error: `${channel} webhook is coming soon.` },
      501
    );
  }
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge');
  const effective = await getEffectiveMetaCredentials();
  if (mode === 'subscribe' && effective.webhookVerifyToken && token === effective.webhookVerifyToken) {
    return c.text(String(challenge ?? ''), 200);
  }
  return c.json({ error: 'Webhook verification failed.' }, 403);
});

// Meta Webhook Receiver with Signature Validation, Idempotency & AI Reply Dispatch
workerApp.post('/api/webhooks/:channel', async (c) => {
  const channel = c.req.param('channel');
  if (isComingSoonChannel(channel)) {
    return c.json(
      { ok: false, comingSoon: true, error: `${channel} webhook is coming soon.` },
      501
    );
  }
  const signature = c.req.header('x-hub-signature-256');
  const effective = await getEffectiveMetaCredentials();
  const appSecret = effective.appSecret;
  if (!appSecret) {
    return c.json({ error: 'Meta App Secret is not configured on the server.' }, 500);
  }

  const rawBytes = new Uint8Array(await c.req.arrayBuffer());
  const validSig = await verifyMetaWebhookSignature(rawBytes, signature, appSecret);
  if (!validSig) {
    return c.json({ error: 'Invalid webhook signature.' }, 401);
  }

  let parsedBody: MetaWebhookPayload & { entry?: { id?: string; time?: number }[] } = {};
  try {
    const rawText = new TextDecoder().decode(rawBytes);
    parsedBody = rawText ? (JSON.parse(rawText) as typeof parsedBody) : {};
  } catch {
    return c.json({ error: 'Invalid JSON payload.' }, 400);
  }

  if (channel === 'messenger') {
    const summary = await processMetaMessengerWebhookPayload(parsedBody);
    return c.json({ ok: true, processed: true, ...summary }, 200);
  }

  const firstEntry = parsedBody.entry?.[0];
  const eventId = firstEntry?.id ? `${channel}:${firstEntry.id}:${firstEntry.time ?? ''}` : '';
  if (eventId && !(await registerWebhookEventId(eventId))) {
    return c.json({ ok: true, deduplicated: true }, 200);
  }
  return c.json({ ok: true, processed: true }, 200);
});
