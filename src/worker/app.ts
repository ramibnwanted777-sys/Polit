import { Hono, type Context, type Next } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { selectFreeProviderRoute } from '../shared/aiRouter';
import { sanitizeCustomerMessage } from '../shared/security';
import { matchCatalogProductsByVisualAttributes } from '../shared/visualSearch';
import type { ChatTurnPayload } from '../shared/geminiChat';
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
  getOAuthCookieOptions,
  getPendingPageSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  parseCookieHeader,
  renderOAuthCallbackHtml,
  type MinimalHttpRequest,
  type PendingMetaPage,
} from '../server/metaOAuth';
import {
  getBusinessMessengerInbox,
  markMessengerConversationRead,
  processMetaMessengerWebhookPayload,
  recordAndSendMessengerReply,
  setMessengerConversationAiPaused,
  upsertStoreContext,
} from '../server/messengerService';
import {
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
} from '../server/platformAiManager';
import {
  analyzeProductImageWithGemini,
  discoverFreeModels,
  invokeProviderChat,
  isGeminiConfiguredOnServer,
} from '../server/providers';
import { getEnvVar, setWorkerEnv, type WorkerEnv } from '../server/runtimeEnv';
import {
  getAdminActivationRequests,
  isSupabaseAdminConfigured,
  reviewStoreActivation,
} from '../server/supabaseAdmin';
import {
  activateSubscriptionManual,
  bootstrapSuperAdmin,
  cancelBusinessSubscription,
  computeTrialExpiryStatus,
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
  getBusinessSubscriptionHistory,
  getPaymentInstructions,
  getPlanById,
  getPlatformSubscriptionSettings,
  getAllRegisteredBusinesses,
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
} from '../server/superAdminSystem';
import {
  getAdminSystemHealth,
  runAdminFirestoreLiveProbe,
} from '../server/systemHealth';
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
import { synthesizeSpeech, transcribeVoiceAudio } from '../server/voiceService';
import {
  createAiFeedback,
  getAdminAiUsageSummary,
  listBusinessAiFeedback,
  listBusinessAiUsage,
  recordAiUsageEvent,
  updateAiFeedback,
} from '../server/merchantAiInsights';

export type WorkerVariables = {
  authUser?: AuthenticatedUserContext;
  adminUser?: VerifiedAdminContext;
};

export type WorkerHonoContext = Context<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>;

function isComingSoonChannel(channel: string): boolean {
  return channel === 'instagram' || channel === 'whatsapp';
}

function asStatus(
  status: number | undefined,
  fallback: ContentfulStatusCode = 400
): ContentfulStatusCode {
  if (typeof status === 'number' && status >= 200 && status <= 599) {
    return status as ContentfulStatusCode;
  }
  return fallback;
}

function reqParam(c: WorkerHonoContext, key: string): string {
  return String(c.req.param(key) || '').trim();
}

function toMinimalRequest(c: WorkerHonoContext): MinimalHttpRequest {
  const url = new URL(c.req.url);
  const proto = url.protocol.replace(/:$/, '') || 'http';
  return {
    protocol: proto,
    secure: proto === 'https',
    header: (name: string) => c.req.header(name),
  };
}

function serializeSetCookie(
  name: string,
  value: string,
  options: {
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'none' | 'lax' | 'strict';
    path?: string;
    maxAgeSeconds?: number;
  }
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || '/'}`);
  if (typeof options.maxAgeSeconds === 'number') {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  }
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  if (options.sameSite) {
    const label =
      options.sameSite === 'none' ? 'None' : options.sameSite === 'strict' ? 'Strict' : 'Lax';
    parts.push(`SameSite=${label}`);
  }
  return parts.join('; ');
}

function setCookieHeader(
  c: WorkerHonoContext,
  name: string,
  value: string,
  options: {
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'none' | 'lax' | 'strict';
    path?: string;
    maxAgeSeconds?: number;
  }
): void {
  c.header('Set-Cookie', serializeSetCookie(name, value, options), { append: true });
}

function clearCookieHeader(
  c: WorkerHonoContext,
  name: string,
  options: { httpOnly?: boolean; secure?: boolean; sameSite?: 'none' | 'lax'; path?: string }
): void {
  setCookieHeader(c, name, '', { ...options, maxAgeSeconds: 0 });
}

function createWorkerSseResponse(
  generatorFactory: () => AsyncGenerator<unknown>
): Response {
  const encoder = new TextEncoder();
  let iterator: AsyncGenerator<unknown> | null = null;
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      iterator = generatorFactory();
      try {
        while (!cancelled) {
          const { value, done } = await iterator.next();
          if (done || cancelled) break;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
        }
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : 'Streaming failed';
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ type: 'error', error: message })}\n\n`)
          );
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Ignore already closed stream
        }
      }
    },
    async cancel() {
      cancelled = true;
      try {
        await iterator?.return?.(undefined);
      } catch {
        // Ignore cleanup errors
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

async function readJsonBody<T extends Record<string, unknown>>(c: WorkerHonoContext): Promise<T> {
  try {
    const parsed = await c.req.json();
    return (parsed && typeof parsed === 'object' ? parsed : {}) as T;
  } catch {
    return {} as T;
  }
}

export function createWorkerApp() {
  const app = new Hono<{ Bindings: WorkerEnv; Variables: WorkerVariables }>();

  // Bind Worker environment variables per request without Node process.env
  app.use('*', async (c, next) => {
    setWorkerEnv(c.env);
    await next();
  });

  // Security headers
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  });

  // Sliding window rate limiter per isolate IP
  const ipRateHits = new Map<string, { count: number; resetAt: number }>();
  const userAiRateHits = new Map<string, { count: number; resetAt: number }>();

  app.use('/api/*', async (c, next) => {
    const ip =
      c.req.header('cf-connecting-ip') ||
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      'worker-local';
    const now = Date.now();
    const entry = ipRateHits.get(ip);
    if (!entry || now > entry.resetAt) {
      ipRateHits.set(ip, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    entry.count += 1;
    if (entry.count > 120) {
      return c.json({ ok: false, error: 'Rate limit exceeded. Try again shortly.' }, 429);
    }
    return next();
  });

  async function requireAuth(c: WorkerHonoContext, next: Next) {
    const authHeader = c.req.header('authorization') || c.req.header('Authorization');
    const check = await verifyUniversalToken(authHeader);
    if (!check.ok) {
      return c.json({ ok: false, error: check.error }, asStatus(check.status, 401));
    }
    c.set('authUser', check.user);
    return next();
  }

  async function requireAdmin(c: WorkerHonoContext, next: Next) {
    const authHeader = c.req.header('authorization') || c.req.header('Authorization');
    const check = await verifyAdminBearerToken(authHeader);
    if (!check.ok) {
      return c.json({ ok: false, error: check.error }, asStatus(check.status, 403));
    }
    c.set('adminUser', check.admin);
    c.set('authUser', {
      uid: check.admin.uid,
      email: check.admin.email,
      emailVerified: true,
      idToken: (authHeader || '').replace(/^Bearer\s+/i, '').trim(),
    });
    return next();
  }

  async function requireSuper(c: WorkerHonoContext, next: Next) {
    const authHeader = c.req.header('authorization') || c.req.header('Authorization');
    const check = await verifyAdminBearerToken(authHeader);
    if (!check.ok) {
      return c.json({ ok: false, error: check.error }, asStatus(check.status, 403));
    }
    if (!check.admin.isSuperAdmin) {
      return c.json(
        {
          ok: false,
          error: 'Forbidden: Super Admin privileges are required for this operation.',
        },
        403
      );
    }
    c.set('adminUser', check.admin);
    c.set('authUser', {
      uid: check.admin.uid,
      email: check.admin.email,
      emailVerified: true,
      idToken: (authHeader || '').replace(/^Bearer\s+/i, '').trim(),
    });
    return next();
  }

  function checkUserMeterLimit(c: WorkerHonoContext): Response | null {
    const authUser = c.get('authUser');
    if (!authUser) return null;
    const now = Date.now();
    const key = authUser.uid;
    const entry = userAiRateHits.get(key);
    if (!entry || now > entry.resetAt) {
      userAiRateHits.set(key, { count: 1, resetAt: now + 60_000 });
      return null;
    }
    entry.count += 1;
    if (entry.count > 30) {
      return c.json(
        { ok: false, error: 'AI request rate limit exceeded for your account. Please wait a minute.' },
        429
      );
    }
    return null;
  }

  async function assertOwnedBusiness(
    c: WorkerHonoContext,
    businessIdInput?: string
  ): Promise<
    | { ok: true; authUser: AuthenticatedUserContext; businessId: string }
    | { ok: false; response: Response }
  > {
    const authUser = c.get('authUser');
    if (!authUser) {
      return {
        ok: false,
        response: c.json({ ok: false, error: 'Authentication required.' }, 401),
      };
    }
    const businessId = String(businessIdInput || '').trim();
    if (!businessId || businessId.length > 128) {
      return {
        ok: false,
        response: c.json({ ok: false, error: 'Valid businessId is required.' }, 400),
      };
    }
    const ownership = await verifyStoreOwnership({
      businessId,
      uid: authUser.uid,
      email: authUser.email,
      idToken: authUser.idToken,
    });
    if (!ownership.ok) {
      return {
        ok: false,
        response: c.json(
          { ok: false, error: ownership.error },
          asStatus(ownership.status, 403)
        ),
      };
    }
    return { ok: true, authUser, businessId };
  }

  async function assertAiSubscriptionAllowed(
    c: WorkerHonoContext,
    businessIdInput?: string
  ): Promise<{ ok: true; rateKey: string; businessId?: string } | { ok: false; response: Response }> {
    const authUser = c.get('authUser');
    if (!authUser) {
      return {
        ok: false,
        response: c.json({ ok: false, error: 'Authentication required.' }, 401),
      };
    }

    const cleanBusinessId = String(businessIdInput || '').trim();
    if (cleanBusinessId) {
      const verified = await assertOwnedBusiness(c, cleanBusinessId);
      if (!verified.ok) return { ok: false, response: verified.response };
      const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
      if (!enforcement.allowed) {
        return {
          ok: false,
          response: c.json(
            {
              ok: false,
              autoRepliesPaused: true,
              reasonCode: enforcement.reasonCode,
              error: enforcement.errorMessage,
            },
            asStatus(enforcement.httpStatus, 402)
          ),
        };
      }
      return { ok: true, rateKey: verified.businessId, businessId: verified.businessId };
    }

    const ownedBusinesses = await listBusinessesByOwner(authUser.uid, authUser.email);
    if (ownedBusinesses.length > 0) {
      let firstDenied: Awaited<ReturnType<typeof enforceBusinessSubscription>> | null = null;
      for (const biz of ownedBusinesses) {
        const check = await enforceBusinessSubscription(biz.id, 'ai_reply');
        if (check.allowed) {
          return { ok: true, rateKey: biz.id, businessId: biz.id };
        }
        if (!firstDenied) firstDenied = check;
      }
      if (firstDenied) {
        return {
          ok: false,
          response: c.json(
            {
              ok: false,
              autoRepliesPaused: true,
              reasonCode: firstDenied.reasonCode,
              error: firstDenied.errorMessage,
            },
            asStatus(firstDenied.httpStatus, 402)
          ),
        };
      }
    }

    return { ok: true, rateKey: `user_${authUser.uid}` };
  }

  // ── Health & Provider Status ────────────────────────────────────────────────
  app.get('/api/health', async (c) => {
    try {
      const status = await getStorePlatformAiStatus('health');
      return c.json({
        ok: true,
        runtime: 'cloudflare-workers',
        platformAiAvailable: status.aiAvailable,
        geminiServerConfigured: isGeminiConfiguredOnServer(),
        firestoreServerConfigured: isFirestoreServerConfigured(),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      return c.json({
        ok: true,
        runtime: 'cloudflare-workers',
        platformAiAvailable: isGeminiConfiguredOnServer(),
        geminiServerConfigured: isGeminiConfiguredOnServer(),
        firestoreServerConfigured: isFirestoreServerConfigured(),
        warning: err instanceof Error ? err.message : 'Health status degraded',
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.get('/api/diagnostics/firebase', (c) => {
    const url = new URL(c.req.url);
    return c.json({
      ok: true,
      hostname: c.req.header('host') || url.hostname,
      ...getBackendFirebaseDiagnostics(),
      timestamp: new Date().toISOString(),
    });
  });

  // ── Platform AI Service Status & One-Click Activation (Auth + Ownership) ───
  app.get('/api/ai/service-status/:businessId', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, reqParam(c, 'businessId'));
    if (!verified.ok) return verified.response;

    const summary = await getStorePlatformAiStatus(verified.businessId);
    const [orKey, groqKey, deepseekKey] = await Promise.all([
      hasBusinessProviderKey(verified.businessId, 'openrouter'),
      hasBusinessProviderKey(verified.businessId, 'groq'),
      hasBusinessProviderKey(verified.businessId, 'deepseek'),
    ]);
    return c.json({
      ...summary,
      hasCustomStoreKeys: orKey.hasKey || groqKey.hasKey || deepseekKey.hasKey,
    });
  });

  app.post('/api/ai/activate', requireAuth, async (c) => {
    const body = await readJsonBody<{
      businessId?: string;
      language?: Language;
      products?: Product[];
      knowledge?: BusinessKnowledge;
      aiSettings?: AiSettings;
      deliveryAreas?: { name: string; fee: number; estimatedDays: string }[];
    }>(c);

    if (!body.businessId || !body.knowledge) {
      return c.json({ ok: false, error: 'businessId and business knowledge are required.' }, 400);
    }
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;

    const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
    if (!enforcement.allowed) {
      return c.json(
        {
          ok: false,
          autoRepliesPaused: true,
          reasonCode: enforcement.reasonCode,
          error: enforcement.errorMessage,
        },
        asStatus(enforcement.httpStatus, 403)
      );
    }

    const result = await runPlatformActivationFlow({
      businessId: verified.businessId,
      language: body.language || body.aiSettings?.defaultLanguage || 'ar',
      products: body.products ?? [],
      knowledge: body.knowledge,
      aiSettings: body.aiSettings,
      deliveryAreas: body.deliveryAreas,
    });

    return c.json(result, asStatus(result.ok ? 200 : 503));
  });

  // ── Store-Owner Custom AI Provider Vault (Auth + Ownership) ────────────────
  app.post('/api/ai/providers/key', requireAuth, async (c) => {
    const { businessId, providerId, apiKey } = await readJsonBody<{
      businessId?: string;
      providerId?: AiProviderId;
      apiKey?: string;
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    if (!providerId || !apiKey || apiKey.trim().length < 8) {
      return c.json({ ok: false, error: 'Valid businessId, providerId, and API key are required.' }, 400);
    }
    if (providerId === 'gemini') {
      return c.json(
        { ok: false, error: 'Gemini Free Tier uses server-managed environment credentials.' },
        400
      );
    }
    const { masked } = await saveBusinessProviderKey(verified.businessId, providerId, apiKey);
    return c.json({ ok: true, hasApiKey: true, maskedKey: masked });
  });

  app.delete('/api/ai/providers/key', requireAuth, async (c) => {
    const { businessId, providerId } = await readJsonBody<{
      businessId?: string;
      providerId?: AiProviderId;
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    if (!providerId) {
      return c.json({ ok: false, error: 'providerId is required.' }, 400);
    }
    await removeBusinessProviderKey(verified.businessId, providerId);
    return c.json({ ok: true, hasApiKey: false });
  });

  app.post('/api/ai/providers/models', requireAuth, async (c) => {
    const { businessId, providerId, ollamaEndpoint } = await readJsonBody<{
      businessId?: string;
      providerId?: AiProviderId;
      ollamaEndpoint?: string;
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    if (!providerId) {
      return c.json({ ok: false, error: 'providerId is required.' }, 400);
    }
    return c.json(await discoverFreeModels(verified.businessId, providerId, ollamaEndpoint));
  });

  app.post('/api/ai/providers/test', requireAuth, async (c) => {
    const { businessId, providerId, model, ollamaEndpoint } = await readJsonBody<{
      businessId?: string;
      providerId?: AiProviderId;
      model?: string;
      ollamaEndpoint?: string;
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    if (!providerId || !model) {
      return c.json({ ok: false, error: 'businessId, providerId, and model are required.' }, 400);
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
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.get('/api/ai/providers/status/:businessId', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, reqParam(c, 'businessId'));
    if (!verified.ok) return verified.response;
    const [openrouter, groq, deepseek] = await Promise.all([
      hasBusinessProviderKey(verified.businessId, 'openrouter'),
      hasBusinessProviderKey(verified.businessId, 'groq'),
      hasBusinessProviderKey(verified.businessId, 'deepseek'),
    ]);
    return c.json({
      gemini: { hasKey: isGeminiConfiguredOnServer(), managedByServer: true },
      openrouter,
      groq,
      deepseek,
    });
  });

  // ── Merchant AI Usage & Correction Feedback ─────────────────────────────────
  app.get('/api/ai/usage', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
    const limit = Number(c.req.query('limit')) || 100;
    return c.json({ ok: true, summary: await listBusinessAiUsage(verified.businessId, limit) });
  });

  app.get('/api/ai/feedback', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
    return c.json({ ok: true, feedback: await listBusinessAiFeedback(verified.businessId) });
  });

  app.post('/api/ai/feedback', requireAuth, async (c) => {
    const body = await readJsonBody<{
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
    }>(c);
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;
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
    return c.json(created, asStatus(created.ok ? 201 : 400));
  });

  app.patch('/api/ai/feedback/:id', requireAuth, async (c) => {
    const body = await readJsonBody<{
      businessId?: string;
      correctedReply?: string;
      category?: string;
      status?: 'open' | 'resolved' | 'dismissed';
      applyToKnowledge?: boolean;
    }>(c);
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;
    const updated = await updateAiFeedback({
      businessId: verified.businessId,
      id: reqParam(c, 'id'),
      correctedReply: body.correctedReply,
      category: body.category,
      status: body.status,
      applyToKnowledge: body.applyToKnowledge,
      resolvedBy: verified.authUser.uid,
    });
    return c.json(
      updated,
      asStatus(updated.ok ? 200 : updated.error?.includes('not found') ? 404 : 400)
    );
  });

  // ── Admin & Super Admin Session / Bootstrap ─────────────────────────────────
  app.get('/api/admin/ai/session', requireAdmin, (c) => {
    const adminUser = c.get('adminUser');
    return c.json({
      ok: true,
      isAdmin: true,
      isSuperAdmin: Boolean(adminUser?.isSuperAdmin),
      role: adminUser?.role || 'platform_admin',
      email: adminUser?.email || '',
    });
  });

  app.post('/api/admin/bootstrap', async (c) => {
    const { idToken, bootstrapSecret } = await readJsonBody<{
      idToken?: string;
      bootstrapSecret?: string;
    }>(c);
    const authHeader = c.req.header('authorization') || (idToken ? `Bearer ${idToken}` : '');
    const result = await verifyAdminBearerToken(authHeader);
    if (!result.ok) {
      return c.json({ ok: false, error: result.error }, asStatus(result.status, 403));
    }
    const bootstrapRes = await bootstrapSuperAdmin({
      email: result.admin.email,
      uid: result.admin.uid,
      bootstrapSecret,
    });
    return c.json(bootstrapRes, asStatus(bootstrapRes.ok ? 200 : 403));
  });

  app.get('/api/admin/ai/providers', requireAdmin, async (c) => {
    return c.json({ ok: true, ...(await listAdminPlatformProviders()) });
  });

  app.get('/api/admin/ai/usage', requireAdmin, async (c) => {
    return c.json({ ok: true, summary: await getAdminAiUsageSummary() });
  });

  app.post('/api/admin/ai/providers', requireAdmin, async (c) => {
    const body = await readJsonBody<{
      id?: string;
      providerId?: AiProviderId;
      name?: string;
      priority?: number;
      selectedModel?: string;
      apiKey?: string;
      endpointUrl?: string;
      enabled?: boolean;
      paused?: boolean;
    }>(c);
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
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.delete('/api/admin/ai/providers/:id', requireAdmin, async (c) => {
    const deleted = await deleteAdminPlatformProvider(reqParam(c, 'id'));
    return c.json({ ok: deleted }, asStatus(deleted ? 200 : 404));
  });

  app.delete('/api/admin/ai/providers/:id/key', requireAdmin, async (c) => {
    const cleared = await clearAdminProviderCredentials(reqParam(c, 'id'));
    return c.json({ ok: cleared }, asStatus(cleared ? 200 : 404));
  });

  app.post('/api/admin/ai/providers/:id/discover', requireAdmin, async (c) => {
    const result = await discoverAdminProviderModels(reqParam(c, 'id'));
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.post('/api/admin/ai/providers/:id/test', requireAdmin, async (c) => {
    const result = await testAdminProviderHealth(reqParam(c, 'id'));
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.post('/api/admin/ai/providers/:id/pause', requireAdmin, async (c) => {
    const { paused } = await readJsonBody<{ paused?: boolean }>(c);
    const updated = await toggleAdminProviderPause(reqParam(c, 'id'), Boolean(paused));
    if (!updated) {
      return c.json({ ok: false, error: 'Provider not found.' }, 404);
    }
    return c.json({ ok: true, provider: updated });
  });

  app.post('/api/admin/ai/providers/priority', requireAdmin, async (c) => {
    const { orderedIds } = await readJsonBody<{ orderedIds?: string[] }>(c);
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      return c.json({ ok: false, error: 'orderedIds array is required.' }, 400);
    }
    const providers = await updateAdminProviderPriorities(orderedIds);
    return c.json({ ok: true, providers });
  });

  // ── Super Admin Stats, Users, Businesses ────────────────────────────────────
  app.get('/api/admin/stats', requireAdmin, async (c) => {
    return c.json({ ok: true, stats: await getAdminDashboardStats() });
  });

  app.get('/api/admin/users', requireAdmin, async (c) => {
    return c.json({ ok: true, users: await getAllUsersSummary() });
  });

  app.get('/api/admin/businesses', requireAdmin, async (c) => {
    return c.json({ ok: true, businesses: await getAllRegisteredBusinesses() });
  });

  app.post('/api/admin/users/status', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const { uid, status, reason } = await readJsonBody<{
      uid?: string;
      status?: 'active' | 'suspended' | 'deactivated';
      reason?: string;
    }>(c);
    if (!uid || !status) {
      return c.json({ ok: false, error: 'uid and status are required.' }, 400);
    }
    const result = await setUserAccountStatus({
      uid,
      status,
      reason,
      adminEmail: admin?.email || 'admin',
      adminUid: admin?.uid || 'admin',
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.post('/api/admin/businesses/status', requireAdmin, async (c) => {
    const admin = c.get('adminUser');
    const { businessId, suspended, reason } = await readJsonBody<{
      businessId?: string;
      suspended?: boolean;
      reason?: string;
    }>(c);
    if (!businessId || typeof suspended !== 'boolean') {
      return c.json({ ok: false, error: 'businessId and suspended are required.' }, 400);
    }
    const result = await setBusinessSuspension({
      businessId,
      suspended,
      reason,
      adminEmail: admin?.email || 'admin',
      adminUid: admin?.uid || 'admin',
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  // ── Registry Sync ───────────────────────────────────────────────────────────
  app.post('/api/sync/user', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const { uid, email, displayName, preferredLanguage } = await readJsonBody<{
      uid?: string;
      email?: string;
      displayName?: string;
      preferredLanguage?: 'ar' | 'fr' | 'en';
    }>(c);
    if (uid && uid !== authUser.uid) {
      return c.json({ ok: false, error: 'Forbidden: UID mismatch.' }, 403);
    }
    await registerOrUpdateUser({
      uid: authUser.uid,
      email: email || authUser.email,
      displayName,
      preferredLanguage,
    });
    return c.json({ ok: true });
  });

  app.post('/api/sync/business', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const { id, ownerId, ownerEmail, name, category, description, language, currency } =
      await readJsonBody<{
        id?: string;
        ownerId?: string;
        ownerEmail?: string;
        name?: string;
        category?: string;
        description?: string;
        language?: string;
        currency?: Currency;
      }>(c);
    if (!id || !name) {
      return c.json({ ok: false, error: 'id and name are required.' }, 400);
    }
    if (ownerId && ownerId !== authUser.uid) {
      return c.json({ ok: false, error: 'Forbidden: Store owner mismatch.' }, 403);
    }
    const existing = await getRegisteredBusiness(id);
    if (existing && existing.ownerId !== authUser.uid) {
      return c.json({ ok: false, error: 'Forbidden: Store belongs to another owner.' }, 403);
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
    return c.json({ ok: true });
  });

  app.post('/api/sync/store-context', requireAuth, async (c) => {
    const body = await readJsonBody<{
      businessId?: string;
      businessName?: string;
      language?: Language;
      products?: Product[];
      knowledge?: BusinessKnowledge;
      aiSettings?: AiSettings;
      deliveryAreas?: DeliveryArea[];
    }>(c);
    if (!body.businessId || !body.knowledge) {
      return c.json({ ok: false, error: 'businessId and knowledge are required.' }, 400);
    }
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;

    await upsertStoreContext({
      businessId: verified.businessId,
      ownerUid: verified.authUser.uid,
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

  // ── Subscription Plans & Quotas ─────────────────────────────────────────────
  app.get('/api/plans', async (c) => {
    const plans = (await getAllPlans()).filter((p) => p.enabled);
    return c.json({ ok: true, plans });
  });

  app.get('/api/admin/plans', requireAdmin, async (c) => {
    return c.json({ ok: true, plans: await getAllPlans() });
  });

  app.post('/api/admin/plans', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const plan = await readJsonBody<SubscriptionPlan & Record<string, unknown>>(c);
    if (!plan?.id || !plan?.name || typeof plan?.priceMonthly !== 'number') {
      return c.json(
        { ok: false, error: 'Valid plan object with id, name, and priceMonthly required.' },
        400
      );
    }
    const saved = await upsertPlan(
      plan as SubscriptionPlan,
      admin?.email || 'admin',
      admin?.uid || 'admin'
    );
    return c.json({ ok: true, plan: saved });
  });

  app.delete('/api/admin/plans/:id', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const result = await deletePlan(
      reqParam(c, 'id'),
      admin?.email || 'admin',
      admin?.uid || 'admin'
    );
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.get('/api/admin/ai/latency', requireAdmin, async (c) => {
    return c.json({ ok: true, ...(await getAdminAiLatencyStats()) });
  });

  app.post('/api/admin/businesses/:id/reset-quota', requireAdmin, async (c) => {
    const admin = c.get('adminUser');
    const businessId = reqParam(c, 'id');
    const result = await resetBusinessAiQuota(businessId);
    await recordAuditLog({
      adminEmail: admin?.email || 'admin',
      adminUid: admin?.uid || 'admin',
      action: 'RESET_BUSINESS_AI_QUOTA',
      targetType: 'business',
      targetId: businessId,
      details: `Reset daily AI quota for business ${businessId} (${result.dayKey})`,
    });
    return c.json(result);
  });

  // ── Platform Subscription Settings & Business Subscriptions ─────────────────
  app.get('/api/subscription-settings', async (c) => {
    const settings = await getPlatformSubscriptionSettings();
    return c.json({ ok: true, settings });
  });

  app.post('/api/admin/subscription-settings', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const body = await readJsonBody<{
      trialDurationDays?: number;
      allowFreeTrial?: boolean;
    }>(c);
    const saved = await savePlatformSubscriptionSettings(
      { trialDurationDays: body.trialDurationDays, allowFreeTrial: body.allowFreeTrial },
      admin?.email || 'admin',
      admin?.uid || 'admin'
    );
    return c.json({ ok: true, settings: saved });
  });

  app.get('/api/subscriptions/:businessId', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, reqParam(c, 'businessId'));
    if (!verified.ok) return verified.response;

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
    const plan = allPlans.find((p) => p.id === sub.planId) || allPlans[0];
    const expiryMeta = computeTrialExpiryStatus(sub);

    return c.json({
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

  app.get('/api/subscriptions/:businessId/history', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, reqParam(c, 'businessId'));
    if (!verified.ok) return verified.response;
    return c.json({
      ok: true,
      history: await getBusinessSubscriptionHistory(verified.businessId),
    });
  });

  app.post('/api/subscriptions/:businessId/cancel', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, reqParam(c, 'businessId'));
    if (!verified.ok) return verified.response;
    const { reason } = await readJsonBody<{ reason?: string }>(c);
    const sub = await cancelBusinessSubscription({
      businessId: verified.businessId,
      actorEmail: verified.authUser.email,
      actorUid: verified.authUser.uid,
      reason,
    });
    return c.json({ ok: true, subscription: sub });
  });

  app.post('/api/subscriptions/:businessId/check-quota', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, reqParam(c, 'businessId'));
    if (!verified.ok) return verified.response;
    const body = await readJsonBody<{
      feature?: 'ai_reply' | 'add_product' | 'add_team_member' | 'channel_connect' | 'active_conversation';
      currentProductCount?: number;
      currentTeamCount?: number;
      currentChannelCount?: number;
      activeConversationsCount?: number;
      requestedAiFeature?: string;
    }>(c);
    if (!body.feature) {
      return c.json({ ok: false, error: 'feature is required.' }, 400);
    }
    const result = await enforceBusinessSubscription(verified.businessId, body.feature, {
      currentProductCount: body.currentProductCount,
      currentTeamCount: body.currentTeamCount,
      currentChannelCount: body.currentChannelCount,
      activeConversationsCount: body.activeConversationsCount,
      requestedAiFeature: body.requestedAiFeature,
    });
    return c.json(
      { ok: result.allowed, ...result },
      asStatus(result.allowed ? 200 : result.httpStatus, 402)
    );
  });

  app.get('/api/admin/subscriptions', requireAdmin, async (c) => {
    return c.json({ ok: true, subscriptions: await getAllSubscriptions() });
  });

  app.post('/api/admin/subscriptions/assign', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const body = await readJsonBody<{
      businessId?: string;
      businessName?: string;
      ownerEmail?: string;
      planId?: string;
      billingCycle?: 'monthly' | 'yearly';
      durationDays?: number;
      notes?: string;
    }>(c);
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
      adminEmail: admin?.email || 'admin',
      adminUid: admin?.uid || 'admin',
    });
    return c.json({ ok: true, subscription: sub });
  });

  app.post('/api/admin/subscriptions/status', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const body = await readJsonBody<{
      businessId?: string;
      status?: SubscriptionStatus;
      reason?: string;
      extendDays?: number;
    }>(c);
    if (!body.businessId || !body.status) {
      return c.json({ ok: false, error: 'businessId and status are required.' }, 400);
    }
    const sub = await updateSubscriptionStatus({
      businessId: body.businessId,
      status: body.status,
      reason: body.reason,
      extendDays: body.extendDays,
      adminEmail: admin?.email || 'admin',
      adminUid: admin?.uid || 'admin',
    });
    return c.json({ ok: true, subscription: sub });
  });

  app.get('/api/payment-instructions', requireAuth, async (c) => {
    return c.json({ ok: true, instructions: await getPaymentInstructions() });
  });

  app.post('/api/admin/payment-instructions', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const body = await readJsonBody<Record<string, unknown>>(c);
    const saved = await savePaymentInstructions(
      body,
      admin?.email || 'admin',
      admin?.uid || 'admin'
    );
    return c.json({ ok: true, instructions: saved });
  });

  app.post('/api/payment-requests', requireAuth, async (c) => {
    const body = await readJsonBody<{
      businessId?: string;
      businessName?: string;
      ownerEmail?: string;
      planId?: string;
      billingCycle?: 'monthly' | 'yearly';
      proofData?: string;
      proofFileName?: string;
      referenceNumber?: string;
      customerNotes?: string;
    }>(c);
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;
    if (!body.planId) {
      return c.json({ ok: false, error: 'planId is required.' }, 400);
    }

    try {
      const created = await createPaymentRequest({
        businessId: verified.businessId,
        businessName: body.businessName || `Store #${verified.businessId.slice(0, 8)}`,
        ownerId: verified.authUser.uid,
        ownerEmail: body.ownerEmail || verified.authUser.email,
        planId: body.planId,
        billingCycle: body.billingCycle || 'monthly',
        proofData: body.proofData,
        proofFileName: body.proofFileName,
        referenceNumber: body.referenceNumber,
        customerNotes: body.customerNotes,
      });
      return c.json({ ok: true, request: created });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : 'Invalid payment request.' },
        400
      );
    }
  });

  app.get('/api/payment-requests/:businessId', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, reqParam(c, 'businessId'));
    if (!verified.ok) return verified.response;
    const all = await getAllPaymentRequests();
    return c.json({
      ok: true,
      requests: all.filter((r) => r.businessId === verified.businessId),
    });
  });

  app.get('/api/admin/payment-requests', requireAdmin, async (c) => {
    return c.json({ ok: true, requests: await getAllPaymentRequests() });
  });

  app.post('/api/admin/payment-requests/:id/review', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const body = await readJsonBody<{
      status?: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
      adminNotes?: string;
      durationDays?: number;
    }>(c);
    if (!body.status) {
      return c.json({ ok: false, error: 'status is required.' }, 400);
    }
    const result = await reviewPaymentRequest({
      requestId: reqParam(c, 'id'),
      status: body.status,
      adminNotes: body.adminNotes,
      durationDays: body.durationDays,
      adminEmail: admin?.email || 'admin',
      adminUid: admin?.uid || 'admin',
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  // ── Support Tickets ─────────────────────────────────────────────────────────
  app.get('/api/support/conversations', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    return c.json({
      ok: true,
      conversations: await listUserSupportConversations(authUser.uid),
    });
  });

  app.post('/api/support/conversations', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const body = await readJsonBody<{
      businessId?: string;
      businessName?: string;
      subject?: string;
      message?: string;
      category?: 'activation' | 'payment' | 'billing' | 'technical' | 'general';
    }>(c);
    if (!body.subject?.trim() || !body.message?.trim()) {
      return c.json({ ok: false, error: 'subject and message are required.' }, 400);
    }
    if (body.businessId) {
      const owned = await verifyStoreOwnership({
        businessId: body.businessId,
        uid: authUser.uid,
        email: authUser.email,
        idToken: authUser.idToken,
      });
      if (!owned.ok) {
        return c.json({ ok: false, error: owned.error }, 403);
      }
    }
    const created = await createSupportConversation({
      userId: authUser.uid,
      userEmail: authUser.email,
      businessId: body.businessId,
      businessName: body.businessName,
      subject: body.subject,
      message: body.message,
      category: body.category,
    });
    return c.json({ ok: true, ...created });
  });

  app.get('/api/support/conversations/:id/messages', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const convId = reqParam(c, 'id');
    const conv = await getSupportConversationForUser(convId, authUser.uid);
    if (!conv) {
      return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
    }
    const messages = await listSupportMessages(convId);
    return c.json({ ok: true, conversation: conv, messages });
  });

  app.post('/api/support/conversations/:id/messages', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const { text } = await readJsonBody<{ text?: string }>(c);
    if (!text?.trim()) {
      return c.json({ ok: false, error: 'Message text is required.' }, 400);
    }
    const result = await appendUserSupportMessage({
      conversationId: reqParam(c, 'id'),
      userId: authUser.uid,
      userEmail: authUser.email,
      text,
    });
    if (!result.ok) {
      return c.json({ ok: false, error: result.error }, asStatus(result.status, 404));
    }
    return c.json({ ok: true, conversation: result.conversation, message: result.message });
  });

  app.post('/api/support/conversations/:id/read', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const conv = await markSupportConversationReadByUser(reqParam(c, 'id'), authUser.uid);
    if (!conv) {
      return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
    }
    return c.json({ ok: true, conversation: conv });
  });

  app.get('/api/admin/support/conversations', requireAdmin, async (c) => {
    return c.json({ ok: true, conversations: await listAdminSupportConversations() });
  });

  app.get('/api/admin/support/conversations/:id', requireAdmin, async (c) => {
    const convId = reqParam(c, 'id');
    const conv = await getAdminSupportConversation(convId);
    if (!conv) {
      return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
    }
    const messages = await listSupportMessages(convId);
    return c.json({ ok: true, conversation: conv, messages });
  });

  const validSupportStatuses = new Set([
    'open',
    'waiting_admin',
    'waiting_user',
    'resolved',
    'closed',
    'pending_admin',
    'replied',
  ]);

  app.post('/api/admin/support/conversations/:id/reply', requireAdmin, async (c) => {
    const admin = c.get('adminUser');
    const { text, status } = await readJsonBody<{
      text?: string;
      status?: 'open' | 'waiting_admin' | 'waiting_user' | 'resolved' | 'closed' | 'pending_admin' | 'replied';
    }>(c);
    if (!text?.trim()) {
      return c.json({ ok: false, error: 'Reply text is required.' }, 400);
    }
    if (status && !validSupportStatuses.has(status)) {
      return c.json({ ok: false, error: 'Invalid support ticket status.' }, 400);
    }
    const convId = reqParam(c, 'id');
    const result = await appendAdminSupportReply({
      conversationId: convId,
      adminUid: admin?.uid || 'admin',
      adminEmail: admin?.email || 'admin',
      text,
      status,
    });
    if (!result) {
      return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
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
    return c.json({ ok: true, conversation: result.conversation, message: result.message });
  });

  app.post('/api/admin/support/conversations/:id/status', requireAdmin, async (c) => {
    const admin = c.get('adminUser');
    const { status } = await readJsonBody<{
      status?: 'open' | 'waiting_admin' | 'waiting_user' | 'resolved' | 'closed' | 'pending_admin' | 'replied';
    }>(c);
    if (!status || !validSupportStatuses.has(status)) {
      return c.json({ ok: false, error: 'Valid status is required.' }, 400);
    }
    const convId = reqParam(c, 'id');
    const conv = await updateSupportTicketStatus(convId, status);
    if (!conv) {
      return c.json({ ok: false, error: 'Support conversation not found.' }, 404);
    }
    await recordAuditLog({
      adminEmail: admin?.email || 'admin',
      adminUid: admin?.uid || 'admin',
      action: 'ADMIN_SUPPORT_STATUS',
      targetType: 'system',
      targetId: convId,
      details: `Updated support ticket ${convId} status to ${status}`,
    });
    return c.json({ ok: true, conversation: conv });
  });

  // ── Admin Roles & Audit Logs ────────────────────────────────────────────────
  app.get('/api/admin/roles', requireSuper, async (c) => {
    return c.json({ ok: true, roles: await getAllAdminRoles() });
  });

  app.post('/api/admin/roles/grant', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const { email, role } = await readJsonBody<{
      email?: string;
      role?: 'super_admin' | 'platform_admin' | 'billing_admin' | 'support_admin';
    }>(c);
    if (!email || !role) {
      return c.json({ ok: false, error: 'email and role are required.' }, 400);
    }
    const result = await grantAdminRole({
      email,
      role,
      grantedByEmail: admin?.email || 'super_admin',
      grantedByUid: admin?.uid || 'super_admin',
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.post('/api/admin/roles/revoke', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const { email } = await readJsonBody<{ email?: string }>(c);
    if (!email) {
      return c.json({ ok: false, error: 'email is required.' }, 400);
    }
    const result = await revokeAdminRole({
      email,
      adminEmail: admin?.email || 'super_admin',
      adminUid: admin?.uid || 'super_admin',
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.get('/api/admin/audit-logs', requireAdmin, async (c) => {
    return c.json({ ok: true, logs: await getAdminAuditLogs(200) });
  });

  // ── Super Admin: Meta & Facebook API Settings ───────────────────────────────
  app.get('/api/admin/meta/config', requireSuper, async (c) => {
    const reqWrap = toMinimalRequest(c);
    const baseConfig = await getSanitizedMetaConfig();
    return c.json({
      ok: true,
      config: {
        ...baseConfig,
        oauthRedirectUri: getRedirectUri('/auth/callback', reqWrap),
        webhookCallbackUrl: `${getAppUrl(reqWrap)}/api/webhooks/messenger`,
      },
    });
  });

  app.post('/api/admin/meta/config', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const reqWrap = toMinimalRequest(c);
    const body = await readJsonBody<{
      appId?: string;
      appSecret?: string;
      webhookVerifyToken?: string;
      graphApiVersion?: string;
      clearAppSecret?: boolean;
      clearWebhookVerifyToken?: boolean;
    }>(c);
    const result = await saveMetaPlatformConfig({
      appId: body.appId,
      appSecret: body.appSecret,
      webhookVerifyToken: body.webhookVerifyToken,
      graphApiVersion: body.graphApiVersion,
      clearAppSecret: Boolean(body.clearAppSecret),
      clearWebhookVerifyToken: Boolean(body.clearWebhookVerifyToken),
      adminEmail: admin?.email || 'super_admin',
      adminUid: admin?.uid || 'super_admin',
    });
    if (result.config) {
      result.config.oauthRedirectUri = getRedirectUri('/auth/callback', reqWrap);
      result.config.webhookCallbackUrl = `${getAppUrl(reqWrap)}/api/webhooks/messenger`;
    }
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.post('/api/admin/meta/test', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const reqWrap = toMinimalRequest(c);
    const result = await testMetaPlatformConnection({
      adminEmail: admin?.email || 'super_admin',
      adminUid: admin?.uid || 'super_admin',
    });
    result.config.oauthRedirectUri = getRedirectUri('/auth/callback', reqWrap);
    result.config.webhookCallbackUrl = `${getAppUrl(reqWrap)}/api/webhooks/messenger`;
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.get('/api/meta/diagnostics', requireAuth, async (c) => {
    const businessId = c.req.query('businessId')?.trim();
    if (businessId) {
      const verified = await assertOwnedBusiness(c, businessId);
      if (!verified.ok) return verified.response;
      return c.json(await runMetaFullDiagnostics(verified.businessId));
    }
    const adminCheck = await verifyAdminBearerToken(
      c.req.header('authorization') || c.req.header('Authorization')
    );
    if (!adminCheck.ok) {
      return c.json({ ok: false, error: adminCheck.error }, asStatus(adminCheck.status, 403));
    }
    return c.json(await runMetaFullDiagnostics(undefined));
  });

  app.get('/api/admin/meta/diagnostics', requireAdmin, async (c) => {
    const businessId = c.req.query('businessId')?.trim() || undefined;
    return c.json(await runMetaFullDiagnostics(businessId));
  });

  app.get('/api/admin/system-health', requireAdmin, async (c) => {
    const report = await getAdminSystemHealth({
      runtime: 'cloudflare-workers',
      requestUrl: c.req.url,
    });
    return c.json(report);
  });

  app.post('/api/admin/system-health/firestore-test', requireAdmin, async (c) => {
    const probe = await runAdminFirestoreLiveProbe();
    return c.json(probe, asStatus(probe.ok ? 200 : probe.configured ? 502 : 503));
  });

  // ── Supabase Config Status & Activation ─────────────────────────────────────
  app.get('/api/config/supabase-status', (c) => {
    const configured = isSupabaseAdminConfigured();
    return c.json({
      ok: true,
      configured,
      url: configured ? (getEnvVar('SUPABASE_URL') || null) : null,
      hasServiceKey: Boolean(getEnvVar('SUPABASE_SERVICE_ROLE_KEY')),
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

  app.get('/api/admin/activation-requests', requireAdmin, async (c) => {
    const result = await getAdminActivationRequests();
    return c.json(result, asStatus(result.ok ? 200 : 500));
  });

  app.post('/api/admin/activation-requests/:id/review', requireSuper, async (c) => {
    const admin = c.get('adminUser');
    const body = await readJsonBody<{
      status?: 'APPROVED' | 'REJECTED' | 'CONFIGURATION_REQUIRED' | 'SUSPENDED';
      adminNotes?: string;
      assignPlanId?: string;
      expirationDays?: number;
    }>(c);
    if (!body.status) {
      return c.json({ ok: false, error: 'Status is required.' }, 400);
    }
    const result = await reviewStoreActivation({
      requestId: reqParam(c, 'id'),
      status: body.status,
      adminNotes: body.adminNotes,
      adminId: admin?.uid || 'admin',
      adminEmail: admin?.email || 'admin',
      assignPlanId: body.assignPlanId,
      expirationDays: body.expirationDays,
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  // ── AI Reply, Streaming, Gemini Chat & Voice ────────────────────────────────
  app.post('/api/ai/visual-search', requireAuth, async (c) => {
    const limited = checkUserMeterLimit(c);
    if (limited) return limited;

    const body = await readJsonBody<{
      businessId?: string;
      imageBase64?: string;
      mimeType?: string;
      products?: Product[];
      aiSettings?: AiSettings;
    }>(c);

    if (!body.businessId || !body.imageBase64 || !body.mimeType) {
      return c.json(
        { ok: false, error: 'businessId, imageBase64, and mimeType are required.' },
        400
      );
    }
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;

    const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
    if (!enforcement.allowed) {
      return c.json(
        {
          ok: false,
          reasonCode: enforcement.reasonCode,
          error: enforcement.errorMessage,
        },
        asStatus(enforcement.httpStatus, 403)
      );
    }

    const catalog = Array.isArray(body.products) ? body.products : [];
    const categories = Array.from(new Set(catalog.map((p) => p.category).filter(Boolean)));
    const vision = await analyzeProductImageWithGemini({
      imageBase64: body.imageBase64,
      mimeType: body.mimeType,
      catalogCategories: categories,
    });
    if (!vision.ok || !vision.attributes) {
      return c.json(
        { ok: false, error: vision.error || 'Visual analysis failed.' },
        asStatus(vision.status, 502)
      );
    }

    const matchResult = matchCatalogProductsByVisualAttributes(catalog, vision.attributes, {
      maxResults: body.aiSettings?.maxRecommendations ?? 3,
      hideOutOfStock: body.aiSettings?.hideOutOfStockRecommendations !== false,
      showPrices: body.aiSettings?.showProductPrices !== false,
    });

    return c.json({
      ok: true,
      model: vision.model,
      attributes: matchResult.attributes,
      matches: matchResult.matches,
      lowConfidence: matchResult.lowConfidence,
      promptContext: matchResult.promptContext,
    });
  });

  app.post('/api/ai/reply', requireAuth, async (c) => {
    const body = await readJsonBody<{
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
    }>(c);

    if (!body.businessId || !body.customerMessage || !body.knowledge) {
      return c.json({ ok: false, error: 'Missing required fields for AI generation.' }, 400);
    }
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;

    const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
    if (!enforcement.allowed) {
      return c.json(
        {
          ok: false,
          autoRepliesPaused: true,
          reasonCode: enforcement.reasonCode,
          error: enforcement.errorMessage,
        },
        asStatus(enforcement.httpStatus, 403)
      );
    }

    let visualSearchContext: string | undefined;
    if (body.imageBase64 && body.imageMimeType) {
      const catalog = body.products ?? [];
      const vision = await analyzeProductImageWithGemini({
        imageBase64: body.imageBase64,
        mimeType: body.imageMimeType,
        catalogCategories: Array.from(new Set(catalog.map((p) => p.category).filter(Boolean))),
      });
      if (vision.ok && vision.attributes) {
        visualSearchContext = matchCatalogProductsByVisualAttributes(catalog, vision.attributes, {
          maxResults: body.aiSettings?.maxRecommendations ?? 3,
          hideOutOfStock: body.aiSettings?.hideOutOfStockRecommendations !== false,
          showPrices: body.aiSettings?.showProductPrices !== false,
        }).promptContext;
      } else {
        visualSearchContext =
          'Visual Product Search: Customer attached an image, but automatic visual analysis is unavailable. Ask politely for product details rather than guessing.';
      }
    }

    const sanitizedMsg = sanitizeCustomerMessage(body.customerMessage);
    const systemInstruction = buildGroundedSystemInstruction({
      language: body.language || body.aiSettings?.defaultLanguage || 'ar',
      products: body.products ?? [],
      knowledge: body.knowledge,
      aiSettings: body.aiSettings,
      deliveryAreas: body.deliveryAreas,
      customerMessage: sanitizedMsg,
      visualSearchContext,
    });

    if (body.useCustomStoreProvider) {
      const hydratedProviders: AiProviderState[] = await Promise.all(
        (body.providers ?? []).map(async (p) => {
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
          const providerConfig = hydratedProviders.find(
            (p) => p.providerId === candidate.providerId
          );
          const startedAt = Date.now();
          const result = await invokeProviderChat({
            businessId: verified.businessId,
            providerId: candidate.providerId,
            model: candidate.model,
            systemInstruction,
            userPrompt: sanitizedMsg,
            conversationHistory: body.conversationHistory,
            ollamaEndpoint: providerConfig?.endpointUrl,
          });
          const latencyMs = Date.now() - startedAt;
          await recordAiUsageEvent({
            businessId: verified.businessId,
            providerId: candidate.providerId,
            model: result.model || candidate.model,
            requestType: body.requestType || 'auto_reply',
            success: Boolean(result.ok && result.text),
            rateLimited: result.errorClass === 'RATE_LIMIT_OR_QUOTA',
            totalTokens: result.totalTokens,
            latencyMs,
            errorCode: result.errorClass,
            source: 'custom_provider_route',
          });
          if (result.ok && result.text) {
            return c.json({
              ok: true,
              simulated: false,
              text: result.text,
              providerId: result.providerId,
              model: result.model,
              explanation:
                'Live response from your Advanced Custom AI Provider grounded in store catalog.',
            });
          }
        }
      }
    }

    const platformReply = await runPlatformAiChat({
      businessId: verified.businessId,
      systemInstruction,
      userPrompt: sanitizedMsg,
      conversationHistory: body.conversationHistory,
      requestType: body.requestType || 'auto_reply',
      source: 'platform_ai_route',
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
        explanation:
          'Live AI Employee response grounded strictly in your store catalog and policies.',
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
      asStatus(httpCode, 503)
    );
  });

  app.post('/api/ai/reply/stream', requireAuth, async (c) => {
    const body = await readJsonBody<{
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
    }>(c);

    if (!body.businessId || !body.customerMessage || !body.knowledge) {
      return c.json({ ok: false, error: 'Missing required fields for AI streaming.' }, 400);
    }
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;

    const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
    if (!enforcement.allowed) {
      return c.json(
        {
          ok: false,
          autoRepliesPaused: true,
          reasonCode: enforcement.reasonCode,
          error: enforcement.errorMessage,
        },
        asStatus(enforcement.httpStatus, 403)
      );
    }

    let visualSearchContext: string | undefined;
    if (body.imageBase64 && body.imageMimeType) {
      const catalog = body.products ?? [];
      const vision = await analyzeProductImageWithGemini({
        imageBase64: body.imageBase64,
        mimeType: body.imageMimeType,
        catalogCategories: Array.from(new Set(catalog.map((p) => p.category).filter(Boolean))),
      });
      if (vision.ok && vision.attributes) {
        visualSearchContext = matchCatalogProductsByVisualAttributes(catalog, vision.attributes, {
          maxResults: body.aiSettings?.maxRecommendations ?? 3,
          hideOutOfStock: body.aiSettings?.hideOutOfStockRecommendations !== false,
          showPrices: body.aiSettings?.showProductPrices !== false,
        }).promptContext;
      } else {
        visualSearchContext =
          'Visual Product Search: Customer attached an image, but automatic visual analysis is unavailable. Ask politely for product details rather than guessing.';
      }
    }

    const sanitizedMsg = sanitizeCustomerMessage(body.customerMessage);
    const systemInstruction = buildGroundedSystemInstruction({
      language: body.language || body.aiSettings?.defaultLanguage || 'ar',
      products: body.products ?? [],
      knowledge: body.knowledge,
      aiSettings: body.aiSettings,
      deliveryAreas: body.deliveryAreas,
      customerMessage: sanitizedMsg,
      visualSearchContext,
    });

    return createWorkerSseResponse(() =>
      runPlatformAiChatStream({
        businessId: verified.businessId,
        systemInstruction,
        userPrompt: sanitizedMsg,
        conversationHistory: body.conversationHistory,
        requestType: body.requestType || 'auto_reply',
        source: 'platform_ai_stream_route',
      })
    );
  });

  app.post('/api/gemini/chat', requireAuth, async (c) => {
    const limited = checkUserMeterLimit(c);
    if (limited) return limited;

    const body = await readJsonBody<{
      businessId?: string;
      model?: GeminiChatModelId;
      systemInstruction?: string;
      history?: ChatTurnPayload[];
      message?: string;
    }>(c);
    const subCheck = await assertAiSubscriptionAllowed(c, body.businessId);
    if (!subCheck.ok) return subCheck.response;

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
      businessId: subCheck.businessId,
    });
    return c.json(outcome, asStatus(outcome.status, 500));
  });

  app.post('/api/gemini/chat/stream', requireAuth, async (c) => {
    const limited = checkUserMeterLimit(c);
    if (limited) return limited;

    const body = await readJsonBody<{
      businessId?: string;
      model?: GeminiChatModelId;
      systemInstruction?: string;
      history?: ChatTurnPayload[];
      message?: string;
    }>(c);
    const subCheck = await assertAiSubscriptionAllowed(c, body.businessId);
    if (!subCheck.ok) return subCheck.response;

    if (!body.message || typeof body.message !== 'string' || !body.message.trim()) {
      return c.json({ ok: false, error: 'message is required.' }, 400);
    }
    const promptMessage = body.message;
    return createWorkerSseResponse(() =>
      invokeGeminiChatTurnStream({
        model: body.model || 'gemini-4-hydrogen',
        systemInstruction: body.systemInstruction,
        history: body.history,
        message: promptMessage,
      })
    );
  });

  app.post('/api/voice/transcribe', requireAuth, async (c) => {
    const limited = checkUserMeterLimit(c);
    if (limited) return limited;

    const body = await readJsonBody<{
      businessId?: string;
      audioBase64?: string;
      mimeType?: string;
      languageHint?: Language;
    }>(c);
    const subCheck = await assertAiSubscriptionAllowed(c, body.businessId);
    if (!subCheck.ok) return subCheck.response;

    if (!body.audioBase64 || !body.mimeType) {
      return c.json({ ok: false, error: 'audioBase64 and mimeType are required.' }, 400);
    }
    const startedAt = Date.now();
    const result = await transcribeVoiceAudio({
      businessId: subCheck.rateKey,
      audioBase64: body.audioBase64,
      mimeType: body.mimeType,
      languageHint: body.languageHint,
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
      return c.json(
        { ok: false, error: result.error || 'Voice transcription failed.' },
        asStatus(result.status, 400)
      );
    }
    return c.json({ ok: true, result: result.result });
  });

  app.post('/api/voice/tts', requireAuth, async (c) => {
    const limited = checkUserMeterLimit(c);
    if (limited) return limited;

    const body = await readJsonBody<{
      text?: string;
      voiceName?: string;
      businessId?: string;
    }>(c);
    const subCheck = await assertAiSubscriptionAllowed(c, body.businessId);
    if (!subCheck.ok) return subCheck.response;

    if (!body.text || !body.text.trim()) {
      return c.json({ ok: false, error: 'text is required.' }, 400);
    }
    const startedAt = Date.now();
    const tts = await synthesizeSpeech({ text: body.text, voiceName: body.voiceName });
    await recordAiLatencyMetric({
      providerId: 'gemini',
      model: 'gemini-3.8-flash-lite-tts',
      endpoint: 'voice_tts',
      latencyMs: Date.now() - startedAt,
      success: tts.ok,
      businessId: subCheck.businessId,
    });
    if (!tts.ok || !tts.wavBytes) {
      return c.json(
        {
          ok: false,
          fallbackClientTts: tts.status === 501,
          error: tts.error || 'Speech synthesis unavailable.',
        },
        asStatus(tts.status, 503)
      );
    }
    const buf = new ArrayBuffer(tts.wavBytes.byteLength);
    new Uint8Array(buf).set(tts.wavBytes);
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': 'audio/wav',
        'Cache-Control': 'no-store',
      },
    });
  });

  app.post('/api/studio/svg-draft', requireAuth, async (c) => {
    const limited = checkUserMeterLimit(c);
    if (limited) return limited;

    const { businessId, prompt, aspectRatio } = await readJsonBody<{
      businessId?: string;
      prompt?: string;
      aspectRatio?: string;
    }>(c);
    const subCheck = await assertAiSubscriptionAllowed(c, businessId);
    if (!subCheck.ok) return subCheck.response;

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return c.json({ ok: false, error: 'prompt is required.' }, 400);
    }
    const outcome = await generateLayeredSvgDraftWithGemini({ prompt, aspectRatio });
    return c.json(outcome, asStatus(outcome.status, 500));
  });

  // ── Meta OAuth (Facebook Messenger Page Connection) ─────────────────────────
  app.get('/api/integrations/messenger/oauth/url', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;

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

    const reqWrap = toMinimalRequest(c);
    const { state, nonce } = await createOAuthState({
      businessId: verified.businessId,
      ownerUid: verified.authUser.uid,
    });

    setCookieHeader(c, STATE_COOKIE_NAME, nonce, {
      ...getOAuthCookieOptions(reqWrap, '/auth/callback'),
      maxAgeSeconds: 10 * 60,
    });

    const params = new URLSearchParams({
      client_id: metaAppId,
      redirect_uri: getRedirectUri('/auth/callback', reqWrap),
      response_type: 'code',
      scope: 'pages_show_list,pages_messaging,pages_manage_metadata',
      state,
    });

    return c.json({
      ok: true,
      url: `https://www.facebook.com/${graphApiVersion}/dialog/oauth?${params.toString()}`,
    });
  });

  const handleOAuthCallback = async (c: WorkerHonoContext) => {
    const reqWrap = toMinimalRequest(c);
    const error = c.req.query('error');
    const errorDescription = c.req.query('error_description');
    const code = c.req.query('code');
    const state = c.req.query('state');
    const cookies = parseCookieHeader(c.req.header('cookie'));
    const stateNonce = cookies[STATE_COOKIE_NAME];

    clearCookieHeader(c, STATE_COOKIE_NAME, getOAuthCookieOptions(reqWrap, '/auth/callback'));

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
      tokenUrl.searchParams.set('redirect_uri', getRedirectUri('/auth/callback', reqWrap));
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
        // Keep initial user token if long-lived exchange fails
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

      setCookieHeader(c, OAUTH_SESSION_COOKIE_NAME, sessionId, {
        ...getOAuthCookieOptions(reqWrap, '/'),
        maxAgeSeconds: 15 * 60,
      });

      return c.html(renderOAuthCallbackHtml(true), 200);
    } catch (err) {
      const safeMsg = err instanceof Error ? err.message : 'Meta OAuth failed';
      return c.html(renderOAuthCallbackHtml(false, safeMsg), 500);
    }
  };

  app.get('/auth/callback', handleOAuthCallback);
  app.get('/auth/callback/', handleOAuthCallback);

  app.get('/api/integrations/messenger/oauth/pages', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;

    const cookies = parseCookieHeader(c.req.header('cookie'));
    const sid = cookies[OAUTH_SESSION_COOKIE_NAME];
    const session = await getPendingPageSession(sid);
    if (
      !session ||
      session.ownerUid !== verified.authUser.uid ||
      session.businessId !== verified.businessId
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

  app.post('/api/integrations/messenger/oauth/select-page', requireAuth, async (c) => {
    const reqWrap = toMinimalRequest(c);
    const origin = c.req.header('origin');
    if (origin && !isAllowedRequestOrigin(origin, reqWrap)) {
      return c.json({ ok: false, error: 'Forbidden origin.' }, 403);
    }

    const { businessId, pageId } = await readJsonBody<{ businessId?: string; pageId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;

    if (!pageId) {
      return c.json({ ok: false, error: 'pageId is required.' }, 400);
    }

    const cookies = parseCookieHeader(c.req.header('cookie'));
    const sid = cookies[OAUTH_SESSION_COOKIE_NAME];
    const session = await getPendingPageSession(sid);
    if (
      !session ||
      session.ownerUid !== verified.authUser.uid ||
      session.businessId !== verified.businessId
    ) {
      return c.json(
        {
          ok: false,
          error: 'Page selection session expired. Please reconnect your Facebook Page.',
        },
        400
      );
    }

    const selected = session.pages.find((p) => p.id === pageId);
    if (!selected) {
      return c.json(
        {
          ok: false,
          error: 'Selected Facebook Page was not found in your authorized Pages list.',
        },
        404
      );
    }

    const subCheck = await enforceBusinessSubscription(verified.businessId, 'channel_connect');
    if (!subCheck.allowed) {
      return c.json(
        { ok: false, error: subCheck.errorMessage },
        asStatus(subCheck.httpStatus, 403)
      );
    }

    const [subRecord, currentChannels] = await Promise.all([
      getBusinessSubscription(verified.businessId),
      listSanitizedChannelStatuses(verified.businessId),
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
      conflict.businessId !== verified.businessId &&
      conflict.ownerUid &&
      conflict.ownerUid !== verified.authUser.uid
    ) {
      return c.json(
        {
          ok: false,
          error: 'This Facebook Page is already connected to another OrderPilot store account.',
        },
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
        {
          ok: false,
          error: subRes.error || 'Facebook Page token expired. Please reconnect.',
        },
        400
      );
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
    clearCookieHeader(c, OAUTH_SESSION_COOKIE_NAME, getOAuthCookieOptions(reqWrap, '/'));

    return c.json({
      ok: true,
      warning: subRes.ok ? undefined : subRes.error,
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
    });
  });

  app.get('/api/integrations/channels/:businessId', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, reqParam(c, 'businessId'));
    if (!verified.ok) return verified.response;
    return c.json({
      ok: true,
      channels: await listSanitizedChannelStatuses(verified.businessId),
    });
  });

  app.get('/api/integrations/messenger/status', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
    return c.json({
      ok: true,
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
    });
  });

  app.post('/api/integrations/messenger/ai-toggle', requireAuth, async (c) => {
    const { businessId, enabled } = await readJsonBody<{ businessId?: string; enabled?: boolean }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    if (typeof enabled !== 'boolean') {
      return c.json({ ok: false, error: 'enabled boolean is required.' }, 400);
    }
    if (enabled) {
      const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
      if (!enforcement.allowed) {
        return c.json(
          {
            ok: false,
            autoRepliesPaused: true,
            reasonCode: enforcement.reasonCode,
            error: enforcement.errorMessage,
          },
          asStatus(enforcement.httpStatus, 402)
        );
      }
    }
    const updated = await setChannelAiAutoReply(verified.businessId, 'messenger', enabled);
    if (!updated) {
      return c.json(
        {
          ok: false,
          error: 'Connect a Facebook Page before configuring Messenger AI replies.',
        },
        404
      );
    }
    return c.json({
      ok: true,
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
    });
  });

  app.get('/api/integrations/messenger/conversations', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
    const inbox = await getBusinessMessengerInbox(verified.businessId);
    return c.json({
      ok: true,
      customers: inbox.customers,
      conversations: inbox.conversations,
      updatedAt: inbox.updatedAt,
    });
  });

  app.post('/api/integrations/messenger/conversations/:convId/ai-pause', requireAuth, async (c) => {
    const { businessId, aiPaused, status } = await readJsonBody<{
      businessId?: string;
      aiPaused?: boolean;
      status?: 'open' | 'pending_human' | 'resolved';
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    if (typeof aiPaused !== 'boolean') {
      return c.json({ ok: false, error: 'aiPaused boolean is required.' }, 400);
    }
    const conv = await setMessengerConversationAiPaused({
      businessId: verified.businessId,
      conversationId: reqParam(c, 'convId'),
      aiPaused,
      status,
    });
    if (!conv) {
      return c.json({ ok: false, error: 'Conversation not found.' }, 404);
    }
    return c.json({ ok: true, conversation: conv });
  });

  app.post('/api/integrations/messenger/conversations/:convId/read', requireAuth, async (c) => {
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const conv = await markMessengerConversationRead({
      businessId: verified.businessId,
      conversationId: reqParam(c, 'convId'),
    });
    return c.json({ ok: true, conversation: conv });
  });

  app.post('/api/integrations/messenger/diagnostics', requireAuth, async (c) => {
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const report = await runMessengerDiagnostics({ businessId: verified.businessId });
    return c.json({
      ok: true,
      report,
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
    });
  });

  app.post('/api/admin/meta/messenger-diagnostics', requireSuper, async (c) => {
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const stores = await listMessengerStoreSummaries();
    const targetBusinessId =
      (typeof businessId === 'string' && businessId.trim()) || stores[0]?.businessId || undefined;
    const report = await runMessengerDiagnostics({ businessId: targetBusinessId });
    return c.json({ ok: true, stores, report });
  });

  // ── Official Channel Integrations & Webhooks ────────────────────────────────
  app.post('/api/integrations/:channel/connect', requireAuth, async (c) => {
    const channel = reqParam(c, 'channel') as ChannelType;
    if (isComingSoonChannel(channel)) {
      return c.json(
        {
          ok: false,
          comingSoon: true,
          error: `${channel} integration is coming soon. Only Facebook Messenger is active.`,
        },
        501
      );
    }
    const { businessId, accessToken, pageOrPhoneId, appSecret } = await readJsonBody<{
      businessId?: string;
      accessToken?: string;
      pageOrPhoneId?: string;
      appSecret?: string;
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;

    const subCheck = await enforceBusinessSubscription(verified.businessId, 'channel_connect');
    if (!subCheck.allowed) {
      return c.json(
        { ok: false, error: subCheck.errorMessage },
        asStatus(subCheck.httpStatus, 403)
      );
    }
    if (!accessToken || !pageOrPhoneId) {
      return c.json({ ok: false, error: 'accessToken and pageOrPhoneId are required.' }, 400);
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
      return c.json(testResult, 400);
    }
    return c.json({
      ...testResult,
      integration: await getSanitizedChannelStatus(verified.businessId, channel),
    });
  });

  app.post('/api/integrations/:channel/test', requireAuth, async (c) => {
    const channel = reqParam(c, 'channel') as ChannelType;
    if (isComingSoonChannel(channel)) {
      return c.json(
        {
          ok: false,
          comingSoon: true,
          error: `${channel} integration is coming soon. Only Facebook Messenger is active.`,
        },
        501
      );
    }
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;

    const result = await testOfficialChannelConnection(verified.businessId, channel);
    return c.json(
      {
        ...result,
        integration: await getSanitizedChannelStatus(verified.businessId, channel),
      },
      asStatus(result.ok ? 200 : 400)
    );
  });

  app.post('/api/integrations/:channel/disconnect', requireAuth, async (c) => {
    const channel = reqParam(c, 'channel') as ChannelType;
    if (isComingSoonChannel(channel)) {
      return c.json(
        { ok: false, comingSoon: true, error: `${channel} integration is coming soon.` },
        501
      );
    }
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;

    await disconnectChannelCredentials(verified.businessId, channel);
    return c.json({
      ok: true,
      status: 'disconnected',
      integration: await getSanitizedChannelStatus(verified.businessId, channel),
    });
  });

  app.post('/api/integrations/:channel/send', requireAuth, async (c) => {
    const channel = reqParam(c, 'channel') as ChannelType;
    if (isComingSoonChannel(channel)) {
      return c.json(
        {
          ok: false,
          comingSoon: true,
          error: `${channel} messaging is coming soon. Only Facebook Messenger is active.`,
        },
        501
      );
    }
    const { businessId, recipientId, text, conversationId, senderType, providerUsed, explanation } =
      await readJsonBody<{
        businessId?: string;
        recipientId?: string;
        text?: string;
        conversationId?: string;
        senderType?: 'human' | 'ai';
        providerUsed?: string;
        explanation?: string;
      }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;

    if (!recipientId || !text) {
      return c.json({ ok: false, error: 'recipientId and text are required.' }, 400);
    }
    if (senderType === 'ai') {
      const enforcement = await enforceBusinessSubscription(verified.businessId, 'ai_reply');
      if (!enforcement.allowed) {
        return c.json(
          {
            ok: false,
            autoRepliesPaused: true,
            reasonCode: enforcement.reasonCode,
            error: enforcement.errorMessage,
          },
          asStatus(enforcement.httpStatus, 402)
        );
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
      return c.json(
        {
          ...outcome,
          integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
        },
        asStatus(outcome.ok ? 200 : 400)
      );
    }

    const result = await sendOfficialChannelMessage({
      businessId: verified.businessId,
      channel,
      recipientId,
      text,
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  // Meta Webhook Verification Handshake
  app.get('/api/webhooks/:channel', async (c) => {
    const channel = reqParam(c, 'channel');
    if (isComingSoonChannel(channel)) {
      return c.json(
        { ok: false, comingSoon: true, error: `${channel} webhook is coming soon.` },
        501
      );
    }
    const mode = c.req.query('hub.mode');
    const token = c.req.query('hub.verify_token');
    const challenge = c.req.query('hub.challenge');
    const expectedToken = (await getEffectiveMetaCredentials()).webhookVerifyToken;
    if (mode === 'subscribe' && expectedToken && token === expectedToken) {
      return c.text(String(challenge ?? ''), 200);
    }
    return c.json({ ok: false, error: 'Webhook verification failed.' }, 403);
  });

  // Meta Webhook Receiver with Raw Body HMAC Validation
  app.post('/api/webhooks/:channel', async (c) => {
    const channel = reqParam(c, 'channel');
    if (isComingSoonChannel(channel)) {
      return c.json(
        { ok: false, comingSoon: true, error: `${channel} webhook is coming soon.` },
        501
      );
    }
    const signature = c.req.header('x-hub-signature-256');
    const appSecret = (await getEffectiveMetaCredentials()).appSecret;
    if (!appSecret) {
      return c.json({ ok: false, error: 'Meta App Secret is not configured on the server.' }, 500);
    }
    const rawBody = await c.req.text();
    if (!(await verifyMetaWebhookSignature(rawBody, signature, appSecret))) {
      return c.json({ ok: false, error: 'Invalid webhook signature.' }, 401);
    }
    let body: { entry?: { id?: string; time?: number }[] } = {};
    try {
      body = rawBody ? (JSON.parse(rawBody) as { entry?: { id?: string; time?: number }[] }) : {};
    } catch {
      return c.json({ ok: false, error: 'Malformed webhook JSON payload.' }, 400);
    }

    if (channel === 'messenger') {
      const summary = await processMetaMessengerWebhookPayload(body);
      return c.json({ ok: true, processed: true, ...summary }, 200);
    }

    const eventId = body?.entry?.[0]?.id
      ? `${channel}:${body.entry[0].id}:${body.entry[0].time ?? ''}`
      : '';
    if (eventId && !(await registerWebhookEventId(eventId))) {
      return c.json({ ok: true, deduplicated: true }, 200);
    }
    return c.json({ ok: true, processed: true }, 200);
  });

  app.all('/api/*', (c) => {
    return c.json({ ok: false, error: `Unknown API route: ${c.req.path}` }, 404);
  });

  app.notFound(async (c) => {
    if (c.env?.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.json({ ok: false, error: 'Not Found' }, 404);
  });

  app.onError((err, c) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    return c.json({ ok: false, error: message }, 500);
  });

  return app;
}

export const workerApp = createWorkerApp();
