import { Hono, type Context, type Next } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ADMIN_BYPASS_PLAN_ID, selectFreeProviderRoute } from '../shared/aiRouter';
import {
  DATA_DELETION_PAGE_HTML,
  PRIVACY_PAGE_HTML,
  TERMS_PAGE_HTML,
} from '../shared/legalPagesHtml';
import { sanitizeCustomerMessage } from '../shared/security';
import { matchCatalogProductsByVisualAttributes } from '../shared/visualSearch';
import type { ChatTurnPayload } from '../shared/geminiChat';
import type {
  AiProviderCapability,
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
  AgentMailWebhookError,
  formatAgentMailError,
  handleAgentMailWebhook,
} from '../server/agentMail';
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
  pruneMessengerWebhookDiag,
  saveChannelCredentials,
  sendOfficialChannelMessage,
  setChannelAiAutoReply,
  subscribePageToMessengerWebhooks,
  testOfficialChannelConnection,
  verifyMetaWebhookSignature,
  type MessengerWebhookDiagStage,
} from '../server/channelAdapters';
import {
  deleteBusinessAiAssignment,
  isBusinessAiProviderId,
  listBusinessAiAssignments,
  runAssignedBusinessAiChat,
  saveBusinessAiAssignment,
} from '../server/businessAiAssignment';
import {
  SERVER_SESSION_COOKIE_NAME,
  SERVER_SESSION_TTL_SECONDS,
  createFirebaseCustomToken,
  createServerSession,
  deleteServerSession,
  getServerSession,
  getUserPreferences,
  saveUserPreferences,
} from '../server/authSession';
import {
  decryptSecret,
  encryptSecret,
  getBusinessProviderKey,
  hasBusinessProviderKey,
  removeBusinessProviderKey,
  saveBusinessProviderKey,
} from '../server/cryptoVault';
import {
  deleteServerDoc,
  getServerDoc,
  getServiceAccountSecretDebug,
  isFirestoreServerConfigured,
  listServerCollectionDocs,
  setServerDoc,
} from '../server/firestoreRest';
import {
  generateLayeredSvgDraftWithGemini,
  invokeGeminiChatTurn,
  invokeGeminiChatTurnStream,
} from '../server/geminiChatbot';
import {
  getEffectiveMetaCredentials,
  getSanitizedMetaConfig,
  listConfiguredMetaAppSecrets,
  listConfiguredMetaWebhookVerifyTokens,
  saveMetaPlatformConfig,
  testMetaPlatformConnection,
} from '../server/metaConfigManager';
import {
  listMessengerStoreSummaries,
  runMetaFullDiagnostics,
  runMessengerDiagnostics,
} from '../server/metaDiagnostics';
import {
  completeMetaOAuthCallback,
  connectFacebookPageManually,
  connectPendingMetaAccount,
  fetchMetaPermissionReview,
  getMetaChannelSpec,
  isMetaOAuthChannel,
  platformMetaSetupBlocker,
  sanitizePendingMetaAccounts,
} from '../server/metaChannelOAuth';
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
  confirmOrderDraftOnce,
  rejectOrderDraft,
} from '../server/orderDrafts';
import { testMessengerConnectionWithRealMessage } from '../server/messengerConnectionTest';
import { notifyLowStockForStoredProduct } from '../server/stockAlerts';
import {
  notifyStoreAiQuota,
  notifyStoreDraftReady,
  notifyStoreHumanNeeded,
  notifyStoreLowStock,
  notifyStoreReplyFailed,
} from '../server/storeNotifications';
import {
  formatMessengerReplyReasonAr,
  mapSubscriptionFailureCode,
} from '../shared/messengerReplyReasons';
import {
  createMessengerReplyTaskToken,
  verifyMessengerReplyTaskToken,
} from '../server/messengerTaskToken';
import {
  getBusinessMessengerInbox,
  getStoreContext,
  markMessengerConversationRead,
  processMessengerReplyTask,
  processPendingMessengerReplies,
  processMetaChannelWebhookPayload,
  processMetaMessengerWebhookPayload,
  recordAndSendMessengerReply,
  selectMessengerAutoReplyCandidate,
  setMessengerConversationAiPaused,
  upsertStoreContext,
} from '../server/messengerService';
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
} from '../server/platformAiManager';
import {
  analyzeProductImageWithGemini,
  discoverFreeModels,
  invokeProviderChat,
  isGeminiConfiguredOnServer,
} from '../server/providers';
import {
  getEnvVar,
  setWorkerEnv,
  type WorkerEnv,
} from '../server/runtimeEnv';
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
  deleteStoreNotification,
  enforceBusinessSubscription,
  getAdminAuditLogs,
  getAdminBypassPlan,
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
  markStoreNotificationRead,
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
  beginSubrequestBudget,
  getActiveSubrequestBudget,
  markSubrequestStep,
  resolveFlowKind,
  runWithSubrequestBudget,
  type SubrequestBudget,
} from '../server/subrequestBudget';
import {
  flushFirestoreRequestSession,
  runWithFirestoreRequestSession,
} from '../server/firestoreRest';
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
  workerBackground?: { add(task: Promise<unknown>): void };
};

export type WorkerHonoContext = Context<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>;

const WORKER_BUILD_TAG = '2026-12-30-payment-review-fix';

/** True when a Worker fetch to its own public origin cannot reach an origin server. */
function isSelfFetchUnreachableStatus(status: number): boolean {
  return status === 521 || status === 522 || status === 523 || status === 524 || status === 0;
}

/**
 * Registers background work with the Worker runtime and with this request's
 * runtime tracker, so the Firestore session and subrequest budget stay active
 * until every waitUntil task finishes (and are cleaned up afterwards).
 */
function registerWorkerWaitUntil(c: WorkerHonoContext, task: Promise<unknown>): void {
  let runtimeAccept = false;
  try {
    c.executionCtx.waitUntil(task);
    runtimeAccept = true;
  } catch {
    // No execution context (tests/local): caller handles awaiting if needed.
  }
  if (runtimeAccept) {
    c.get('workerBackground')?.add(task);
  }
}

// Schedules a signed internal Messenger reply task. With an execution context the
// wait runs in waitUntil (after the response); without one (tests) it is awaited.
async function scheduleInternalMessengerTask(
  c: WorkerHonoContext,
  params: {
    businessId: string;
    conversationId: string;
    origin: string;
    attempt: number;
    kind: 'reply' | 'watchdog';
    delayMs: number;
    lean?: boolean;
    budget?: SubrequestBudget | null;
  }
): Promise<void> {
  const delayMs = Math.max(0, Number(params.delayMs) || 0);
  const lean = params.lean === true;
  const budget = params.budget ?? null;
  const task = (async () => {
    const expiresAt = Date.now() + delayMs + 120_000;
    const token = await createMessengerReplyTaskToken({
      businessId: params.businessId,
      conversationId: params.conversationId,
      expiresAt,
      attempt: params.attempt,
      kind: params.kind,
      lean,
    });
    if (!token) throw new Error('Internal task signing secret is missing.');
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const doFetch: typeof fetch = budget
      ? (input, init) => budget.fetch(input, init)
      : (input, init) => fetch(input, init);
    let res: Response | null = null;
    try {
      res = await doFetch(
        new URL('/api/internal/messenger/process-reply', params.origin).toString(),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            businessId: params.businessId,
            conversationId: params.conversationId,
            expiresAt,
            token,
            attempt: params.attempt,
            kind: params.kind,
            lean,
          }),
        }
      );
      await res.text().catch(() => '');
    } catch {
      res = null;
    }
    // Freebuff Sites answers a Worker fetch to its own public origin with a fast
    // 522, so a queued internal task would never run in production. Run the same
    // reply task locally in this already-tracked waitUntil invocation instead.
    if ((!res || isSelfFetchUnreachableStatus(res.status)) && params.kind !== 'watchdog') {
      budget?.logStep('internal_task_local_fallback');
      await processMessengerReplyTask({
        businessId: params.businessId,
        conversationId: params.conversationId,
        origin: params.origin,
        attempt: params.attempt,
        kind: params.kind,
        lean,
        scheduleTask: (nextTask) =>
          scheduleInternalMessengerTask(c, {
            businessId: params.businessId,
            conversationId: params.conversationId,
            origin: params.origin,
            attempt: nextTask.attempt,
            kind: nextTask.kind,
            delayMs: nextTask.delayMs,
            lean,
            budget,
          }),
      }).catch(() => {});
      await flushFirestoreRequestSession().catch(() => {});
    }
    budget?.logStep('internal_task_scheduled');
  })();
  let runtimeAccept = false;
  try {
    c.executionCtx.waitUntil(task);
    runtimeAccept = true;
  } catch {
    // No execution context: wait so the scheduled retry really runs.
    await task.catch(() => {});
  }
  if (runtimeAccept) c.get('workerBackground')?.add(task);
}

function isSupportedIntegrationChannel(channel: string): channel is ChannelType {
  return channel === 'messenger' || channel === 'instagram' || channel === 'whatsapp';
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

  // Bind Worker environment variables per request without Node process.env,
  // and count every real outgoing fetch in this invocation against a safe
  // subrequest budget that stops before Cloudflare's 50-call hard limit.
  app.use('*', async (c, next) => {
    setWorkerEnv(c.env);
    const flow = resolveFlowKind(c.req.path);
    const previousFetch = globalThis.fetch;
    const baseFetch = ((globalThis.fetch as any)?.__opBaseFetch || previousFetch) as typeof fetch;
    const budget = beginSubrequestBudget(flow, baseFetch);
    // The fetch wrapper looks up the caller's own budget through AsyncLocalStorage,
    // so concurrent requests in one isolate never count each other's calls.
    const trackedFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const active = getActiveSubrequestBudget();
      if (!active) return baseFetch(input, init);
      return active.fetch(input, init);
    }) as typeof fetch;
    (trackedFetch as any).__opBaseFetch = baseFetch;
    globalThis.fetch = trackedFetch;
    return runWithSubrequestBudget(budget, () => runWithFirestoreRequestSession(async () => {
      const backgroundTasks = new Set<Promise<unknown>>();
      c.set('workerBackground', {
        add(task: Promise<unknown>) {
          backgroundTasks.add(task);
          void task.finally(() => backgroundTasks.delete(task)).catch(() => {});
        },
      });
      let finalized = false;
      const finalize = async () => {
        if (finalized) return;
        finalized = true;
        try {
          budget.logStep(`${flow}_waiting_commit`);
          try {
            await flushFirestoreRequestSession();
          } catch (err) {
            // Never hide the original response; log the commit failure.
            // eslint-disable-next-line no-console
            console.log(
              JSON.stringify({
                event: 'worker_firestore_commit_failed',
                flow,
                error: err instanceof Error ? err.message : String(err),
              })
            );
          }
          budget.logStep(`${flow}_done`);
        } finally {
          if (globalThis.fetch === trackedFetch) globalThis.fetch = baseFetch;
          budget.restore();
        }
      };
      const waitForBackgroundThenFinalize = async (): Promise<void> => {
        while (backgroundTasks.size > 0) {
          await Promise.allSettled(Array.from(backgroundTasks));
        }
        await finalize();
      };
      try {
        await next();
      } catch (err) {
        await finalize();
        throw err;
      }
      if (backgroundTasks.size > 0) {
        const cleanup = waitForBackgroundThenFinalize();
        let accepted = false;
        try {
          c.executionCtx.waitUntil(cleanup);
          accepted = true;
        } catch {
          // No execution context: wait so background cleanup still happens.
        }
        if (!accepted) await cleanup;
      } else {
        await finalize();
      }
    }));
  });

  // Security headers
  app.use('*', async (c, next) => {
    await next();
    c.header('X-OP-Worker-Build', WORKER_BUILD_TAG);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  });

  // Sliding window rate limiter per isolate IP. Auth/OAuth endpoints get a
  // tighter bucket (60/min) than normal API traffic (120/min).
  const ipRateHits = new Map<string, { count: number; resetAt: number }>();
  const authRateHits = new Map<string, { count: number; resetAt: number }>();
  const userAiRateHits = new Map<string, { count: number; resetAt: number }>();
  const hitRateBucket = (
    bucket: Map<string, { count: number; resetAt: number }>,
    key: string,
    limit: number
  ): boolean => {
    const now = Date.now();
    const entry = bucket.get(key);
    if (!entry || now > entry.resetAt) {
      bucket.set(key, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    entry.count += 1;
    if (bucket.size > 5000) {
      for (const [k, v] of bucket) if (now > v.resetAt) bucket.delete(k);
    }
    return entry.count <= limit;
  };

  app.use('/api/*', async (c, next) => {
    // Signed internal reply tasks are authenticated by a short-lived HMAC token.
    // They must not consume (or be blocked by) the shared per-IP bucket: a retry
    // burst would otherwise turn into 429 responses and drop reply tasks.
    if (c.req.path === '/api/internal/messenger/process-reply') return next();
    if (c.req.path === '/api/internal/messenger/process-pending') return next();
    const ip =
      c.req.header('cf-connecting-ip') ||
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      'worker-local';
    const isSensitive =
      c.req.path.startsWith('/api/auth/') ||
      c.req.path.startsWith('/api/integrations/meta/oauth') ||
      c.req.path.includes('/oauth/');
    const allowed = isSensitive
      ? hitRateBucket(authRateHits, ip, 60)
      : hitRateBucket(ipRateHits, ip, 120);
    if (!allowed) {
      return c.json(
        {
          ok: false,
          error: isSensitive
            ? 'Too many authentication attempts. Try again shortly.'
            : 'Rate limit exceeded. Try again shortly.',
        },
        429
      );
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
        firestoreServiceAccountSecret: getServiceAccountSecretDebug(),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      return c.json({
        ok: true,
        runtime: 'cloudflare-workers',
        platformAiAvailable: isGeminiConfiguredOnServer(),
        geminiServerConfigured: isGeminiConfiguredOnServer(),
        firestoreServerConfigured: isFirestoreServerConfigured(),
        firestoreServiceAccountSecret: getServiceAccountSecretDebug(),
        warning: err instanceof Error ? err.message : 'Health status degraded',
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.get('/api/diagnostics/firebase', requireAdmin, (c) => {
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
      skipTestConversations?: boolean;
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
      skipTestConversations: body.skipTestConversations === true,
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
      capabilities?: AiProviderCapability[];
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
      capabilities: body.capabilities,
      enabled: body.enabled,
      paused: body.paused,
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  // Add a platform provider from only an API key: detect the provider from the
  // prefix, list models, test them, and save the first working model.
  app.post('/api/admin/ai/providers/auto-add', requireAdmin, async (c) => {
    const body = await readJsonBody<{ apiKey?: string; providerId?: string; name?: string }>(c);
    const result = await autoAddAdminProviderFromKey({
      apiKey: body.apiKey || '',
      providerId: body.providerId,
      name: body.name,
    });
    return c.json(result, asStatus(result.ok ? 200 : result.status === 'needs_choice' ? 409 : 400));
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

  app.get('/api/admin/ai/business-assignments', requireAdmin, async (c) => {
    return c.json({ ok: true, assignments: await listBusinessAiAssignments() });
  });

  app.post('/api/admin/ai/business-assignments', requireAdmin, async (c) => {
    const body = await readJsonBody<{
      businessId?: string;
      providerId?: string;
      model?: string;
      endpointUrl?: string;
      apiKey?: string;
      enabled?: boolean;
    }>(c);
    if (!body.businessId?.trim()) {
      return c.json({ ok: false, error: 'businessId is required.' }, 400);
    }
    if (!isBusinessAiProviderId(body.providerId)) {
      return c.json(
        { ok: false, error: 'Provider must be openrouter, groq, deepseek, nvidia, or custom.' },
        400
      );
    }
    const result = await saveBusinessAiAssignment({
      businessId: body.businessId,
      providerId: body.providerId,
      model: body.model,
      endpointUrl: body.endpointUrl,
      apiKey: body.apiKey,
      enabled: body.enabled,
    });
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.delete('/api/admin/ai/business-assignments/:businessId', requireAdmin, async (c) => {
    const deleted = await deleteBusinessAiAssignment(reqParam(c, 'businessId'));
    return c.json({ ok: deleted }, asStatus(deleted ? 200 : 404));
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

  // ── Persistent server session (cookie) & saved user preferences ────────────
  const serverSessionCookieOptions = (c: WorkerHonoContext) => {
    const oauthOptions = getOAuthCookieOptions(toMinimalRequest(c), '/');
    return {
      httpOnly: true,
      secure: oauthOptions.secure,
      sameSite: 'lax' as const,
      path: '/',
      maxAgeSeconds: SERVER_SESSION_TTL_SECONDS,
    };
  };

  app.post('/api/auth/session', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const { displayName } = await readJsonBody<{ displayName?: string }>(c);
    const session = await createServerSession({
      uid: authUser.uid,
      email: authUser.email,
      displayName,
    });
    setCookieHeader(
      c,
      SERVER_SESSION_COOKIE_NAME,
      session.sessionId,
      serverSessionCookieOptions(c)
    );
    return c.json({ ok: true, expiresAt: session.expiresAt });
  });

  app.get('/api/auth/session', async (c) => {
    const cookies = parseCookieHeader(c.req.header('cookie'));
    const sid = cookies[SERVER_SESSION_COOKIE_NAME];
    const session = await getServerSession(sid);
    if (!session) {
      if (sid) clearCookieHeader(c, SERVER_SESSION_COOKIE_NAME, serverSessionCookieOptions(c));
      return c.json({ ok: true, authenticated: false });
    }
    const firebaseCustomToken = await createFirebaseCustomToken(session.uid);
    return c.json({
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

  app.delete('/api/auth/session', async (c) => {
    const cookies = parseCookieHeader(c.req.header('cookie'));
    await deleteServerSession(cookies[SERVER_SESSION_COOKIE_NAME]);
    clearCookieHeader(c, SERVER_SESSION_COOKIE_NAME, serverSessionCookieOptions(c));
    return c.json({ ok: true });
  });

  app.get('/api/user/preferences', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const preferences = await getUserPreferences(authUser.uid);
    return c.json({ ok: true, preferences });
  });

  app.put('/api/user/preferences', requireAuth, async (c) => {
    const authUser = c.get('authUser')!;
    const body = await readJsonBody<{ language?: unknown; theme?: unknown }>(c);
    const preferences = await saveUserPreferences(authUser.uid, {
      language: body.language,
      theme: body.theme,
    });
    return c.json({ ok: true, preferences });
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

  // Persists read/unread state for server-generated store notifications.
  app.post('/api/notifications/read', requireAuth, async (c) => {
    const { businessId, id, all } = await readJsonBody<{
      businessId?: string;
      id?: string;
      all?: boolean;
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const updated = await markStoreNotificationRead(
      verified.businessId,
      all === true ? undefined : typeof id === 'string' && id.trim() ? id.trim() : undefined
    );
    return c.json({
      ok: true,
      updated,
      notifications: await listStoreNotifications(verified.businessId),
    });
  });

  // Deletes one server-generated notification for the merchant's own store.
  app.post('/api/notifications/delete', requireAuth, async (c) => {
    const { businessId, id } = await readJsonBody<{ businessId?: string; id?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const notificationId = typeof id === 'string' ? id.trim() : '';
    if (!notificationId) return c.json({ ok: false, error: 'Notification id is required.' }, 400);
    const deleted = await deleteStoreNotification(verified.businessId, notificationId).catch(() => false);
    if (!deleted) return c.json({ ok: false, error: 'Notification not found.' }, 404);
    return c.json({ ok: true, deleted });
  });

  // Order draft actions: confirm is guarded server-side so stock changes exactly once.
  app.post('/api/orders/:orderId/confirm', requireAuth, async (c) => {
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const orderId = reqParam(c, 'orderId');
    const result = await confirmOrderDraftOnce({ businessId: verified.businessId, orderId });
    return c.json(result, asStatus(result.status, 400));
  });

  app.post('/api/orders/:orderId/reject', requireAuth, async (c) => {
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const orderId = reqParam(c, 'orderId');
    const result = await rejectOrderDraft({ businessId: verified.businessId, orderId });
    return c.json(result, asStatus(result.status, 400));
  });

  // Called by every client stock change after the product write succeeds.
  // Reads the stored product fresh and creates one low-stock alert per event.
  app.post('/api/products/:productId/stock-alert', requireAuth, async (c) => {
    const { businessId, expectedStock, eventKey } = await readJsonBody<{
      businessId?: string;
      expectedStock?: number;
      eventKey?: string;
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const productId = reqParam(c, 'productId');
    const result = await notifyLowStockForStoredProduct({
      businessId: verified.businessId,
      productId,
      expectedStock: typeof expectedStock === 'number' ? expectedStock : undefined,
      eventKey: typeof eventKey === 'string' ? eventKey : '',
    });
    return c.json(result, asStatus(result.status, 400));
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
    const plan =
      allPlans.find((p) => p.id === sub.planId) ||
      (sub.planId === ADMIN_BYPASS_PLAN_ID ? getAdminBypassPlan() : allPlans[0]);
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
      explicitExtension?: boolean;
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
      explicitExtension: body.explicitExtension === true,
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
      configurationId?: string;
      appSecret?: string;
      webhookVerifyToken?: string;
      graphApiVersion?: string;
      clearAppSecret?: boolean;
      clearWebhookVerifyToken?: boolean;
    }>(c);
    const result = await saveMetaPlatformConfig({
      appId: body.appId,
      configurationId: body.configurationId,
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

  // ── Merchant: own Meta App settings for this store ─────────────────────────
  app.get('/api/meta/config', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
    const reqWrap = toMinimalRequest(c);
    const baseConfig = await getSanitizedMetaConfig(verified.businessId);
    return c.json({
      ok: true,
      config: {
        ...baseConfig,
        oauthRedirectUri: getRedirectUri('/auth/callback', reqWrap),
        webhookCallbackUrl: `${getAppUrl(reqWrap)}/api/webhooks/messenger`,
      },
    });
  });

  app.get('/api/meta/config/verify-token', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
    const creds = await getEffectiveMetaCredentials(verified.businessId);
    return c.json({
      ok: true,
      webhookVerifyToken: creds.webhookVerifyToken || '',
    });
  });

  app.post('/api/meta/config', requireAuth, async (c) => {
    const body = await readJsonBody<{
      businessId?: string;
      appId?: string;
      configurationId?: string;
      appSecret?: string;
      webhookVerifyToken?: string;
      graphApiVersion?: string;
      clearAppSecret?: boolean;
      clearWebhookVerifyToken?: boolean;
    }>(c);
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;
    const reqWrap = toMinimalRequest(c);
    const result = await saveMetaPlatformConfig({
      businessId: verified.businessId,
      appId: body.appId,
      configurationId: body.configurationId,
      appSecret: body.appSecret,
      webhookVerifyToken: body.webhookVerifyToken,
      graphApiVersion: body.graphApiVersion,
      clearAppSecret: Boolean(body.clearAppSecret),
      clearWebhookVerifyToken: Boolean(body.clearWebhookVerifyToken),
      adminEmail: verified.authUser.email || verified.authUser.uid || 'store_owner',
      adminUid: verified.authUser.uid || 'store_owner',
    });
    if (result.config) {
      result.config.oauthRedirectUri = getRedirectUri('/auth/callback', reqWrap);
      result.config.webhookCallbackUrl = `${getAppUrl(reqWrap)}/api/webhooks/messenger`;
    }
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.post('/api/meta/config/test', requireAuth, async (c) => {
    const body = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, body.businessId);
    if (!verified.ok) return verified.response;
    const reqWrap = toMinimalRequest(c);
    const result = await testMetaPlatformConnection({
      businessId: verified.businessId,
      adminEmail: verified.authUser.email || verified.authUser.uid || 'store_owner',
      adminUid: verified.authUser.uid || 'store_owner',
    });
    result.config.oauthRedirectUri = getRedirectUri('/auth/callback', reqWrap);
    result.config.webhookCallbackUrl = `${getAppUrl(reqWrap)}/api/webhooks/messenger`;
    return c.json(result, asStatus(result.ok ? 200 : 400));
  });

  app.get('/api/meta/diagnostics', requireAdmin, async (c) => {
    const businessId = c.req.query('businessId')?.trim() || undefined;
    return c.json(await runMetaFullDiagnostics(businessId));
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
  app.get('/api/config/supabase-status', requireAdmin, (c) => {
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

    const enforcement = await enforceBusinessSubscription(
      verified.businessId,
      'ai_reply',
      body.requestType === 'activation_test' || body.requestType === 'test_panel'
        ? { skipAiQuotaGate: true }
        : undefined
    );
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

    const assignedReply = await runAssignedBusinessAiChat({
      businessId: verified.businessId,
      systemInstruction,
      userPrompt: sanitizedMsg,
      conversationHistory: body.conversationHistory,
    }).catch(() => ({ configured: false, ok: false as const }));
    if (assignedReply.ok && assignedReply.text) {
      return c.json({
        ok: true,
        simulated: false,
        text: assignedReply.text,
        providerId: assignedReply.providerId || 'business_ai',
        model: assignedReply.model || 'account-provider',
        explanation:
          'Live response from the dedicated AI provider assigned to this account, grounded in store catalog.',
      });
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

    return createWorkerSseResponse(async function* () {
      const assigned = await runAssignedBusinessAiChat({
        businessId: verified.businessId,
        systemInstruction,
        userPrompt: sanitizedMsg,
        conversationHistory: body.conversationHistory,
      }).catch(() => ({ configured: false, ok: false as const }));
      if (assigned.ok && assigned.text) {
        const providerId = assigned.providerId || 'business_ai';
        const model = assigned.model || 'account-provider';
        const startedAt = Date.now();
        yield { type: 'meta' as const, providerId, model };
        yield { type: 'delta' as const, text: assigned.text };
        yield {
          type: 'done' as const,
          text: assigned.text,
          providerId,
          model,
          totalTokens: assigned.totalTokens,
          latencyMs: Date.now() - startedAt,
        };
        return;
      }
      yield* runPlatformAiChatStream({
        businessId: verified.businessId,
        systemInstruction,
        userPrompt: sanitizedMsg,
        conversationHistory: body.conversationHistory,
        requestType: body.requestType || 'auto_reply',
        source: 'platform_ai_stream_route',
      });
    });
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
      model: body.model || 'gemini-2.5-flash',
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
        model: body.model || 'gemini-2.5-flash',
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

  // ── Meta OAuth (Facebook Page, Instagram Business & WhatsApp Business) ──────
  const buildMetaOAuthUrl = async (c: WorkerHonoContext) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;

    const requestedChannel = c.req.query('channel') || 'messenger';
    if (!isMetaOAuthChannel(requestedChannel)) {
      return c.json({ ok: false, error: 'Unsupported Meta channel.' }, 400);
    }
    const channel = requestedChannel;

    const {
      appId: metaAppId,
      appSecret: metaAppSecret,
      graphApiVersion,
      configurationId: metaConfigurationId,
    } = await getEffectiveMetaCredentials(verified.businessId);
    if (!metaAppId || !metaAppSecret) {
      return c.json(
        {
          ok: false,
          blockerCode: 'platform_meta_not_configured',
          error: platformMetaSetupBlocker(),
        },
        400
      );
    }

    const spec = getMetaChannelSpec(channel);
    const reqWrap = toMinimalRequest(c);
    const { state, nonce } = await createOAuthState({
      businessId: verified.businessId,
      ownerUid: verified.authUser.uid,
      channel,
    });

    setCookieHeader(c, STATE_COOKIE_NAME, nonce, {
      ...getOAuthCookieOptions(reqWrap, '/auth/callback'),
      maxAgeSeconds: 30 * 60,
    });

    const params = new URLSearchParams({
      client_id: metaAppId,
      redirect_uri: getRedirectUri('/auth/callback', reqWrap),
      response_type: 'code',
      scope: spec.scopes.join(','),
      state,
    });
    if (metaConfigurationId) {
      // Facebook Login for Business uses a Configuration ID to request the
      // permissions and assets defined by the Meta app configuration.
      params.set('config_id', metaConfigurationId);
    }

    return c.json({
      ok: true,
      channel,
      state,
      scopes: spec.scopes,
      requiredPermissions: spec.requiredPermissions,
      usesFacebookLoginForBusiness: Boolean(metaConfigurationId),
      url: `https://www.facebook.com/${graphApiVersion}/dialog/oauth?${params.toString()}`,
    });
  };

  app.get('/api/integrations/messenger/oauth/url', requireAuth, buildMetaOAuthUrl);
  app.get('/api/integrations/meta/oauth/url', requireAuth, buildMetaOAuthUrl);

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

    try {
      const result = await completeMetaOAuthCallback({
        code,
        redirectUri: getRedirectUri('/auth/callback', reqWrap),
        channel: stateCheck.channel,
        businessId: stateCheck.businessId,
        ownerUid: stateCheck.ownerUid,
        sessionKey: state,
      });
      if (!result.ok) {
        return c.html(renderOAuthCallbackHtml(false, result.error), 400);
      }

      setCookieHeader(c, OAUTH_SESSION_COOKIE_NAME, result.sessionId, {
        ...getOAuthCookieOptions(reqWrap, '/'),
        maxAgeSeconds: 60 * 60,
      });

      return c.html(renderOAuthCallbackHtml(true, undefined, result.sessionId), 200);
    } catch (err) {
      const safeMsg = err instanceof Error ? err.message : 'Meta OAuth failed';
      return c.html(renderOAuthCallbackHtml(false, safeMsg), 400);
    }
  };

  app.get('/auth/callback', handleOAuthCallback);
  app.get('/auth/callback/', handleOAuthCallback);

  const handleMetaOAuthAccounts = async (c: WorkerHonoContext) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;

    const requestedChannel =
      isMetaOAuthChannel(c.req.query('channel')) ? c.req.query('channel') : undefined;
    const cookies = parseCookieHeader(c.req.header('cookie'));
    const sid =
      cookies[OAUTH_SESSION_COOKIE_NAME] ||
      c.req.query('sessionId') ||
      c.req.query('state');
    const session = await getPendingPageSession(sid);
    const sessionChannel = session?.channel || 'messenger';
    if (
      !session ||
      session.ownerUid !== verified.authUser.uid ||
      session.businessId !== verified.businessId ||
      (requestedChannel && requestedChannel !== sessionChannel)
    ) {
      return c.json(
        {
          ok: false,
          error: 'No active Meta account selection session found. Click Connect again to authorize your account.',
        },
        404
      );
    }

    const accounts = sanitizePendingMetaAccounts(session.accounts || session.pages || []);
    return c.json({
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
  };

  app.get('/api/integrations/messenger/oauth/pages', requireAuth, handleMetaOAuthAccounts);
  app.get('/api/integrations/meta/oauth/accounts', requireAuth, handleMetaOAuthAccounts);

  const selectMetaOAuthAccount = async (
    c: WorkerHonoContext,
    params: { businessId?: string; channel: string; accountId?: string; sessionId?: string }
  ): Promise<Response> => {
    const reqWrap = toMinimalRequest(c);
    const origin = c.req.header('origin');
    if (origin && !isAllowedRequestOrigin(origin, reqWrap)) {
      return c.json({ ok: false, error: 'Forbidden origin.' }, 403);
    }
    const verified = await assertOwnedBusiness(c, params.businessId);
    if (!verified.ok) return verified.response;
    if (!isMetaOAuthChannel(params.channel)) {
      return c.json({ ok: false, error: 'Unsupported Meta channel.' }, 400);
    }
    const channel = params.channel;
    if (!params.accountId) {
      return c.json({ ok: false, error: 'accountId is required.' }, 400);
    }

    const cookies = parseCookieHeader(c.req.header('cookie'));
    const sid = cookies[OAUTH_SESSION_COOKIE_NAME] || params.sessionId;
    const session = await getPendingPageSession(sid);
    if (
      !session ||
      session.ownerUid !== verified.authUser.uid ||
      session.businessId !== verified.businessId ||
      (session.channel || 'messenger') !== channel
    ) {
      return c.json(
        {
          ok: false,
          error: 'Meta account selection session expired or belongs to another channel. Click Connect again.',
        },
        400
      );
    }

    const accounts = session.accounts || session.pages || [];
    const selected = accounts.find((a) => a.id === params.accountId);
    if (!selected) {
      return c.json(
        {
          ok: false,
          error: 'Selected account was not found in your authorized Meta accounts list.',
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
    const alreadyConnected = currentChannels.some((ch) => ch.channel === channel && ch.connected);
    const connectedCount = currentChannels.filter((ch) => ch.connected).length;
    if (
      activePlan &&
      activePlan.channelLimit > 0 &&
      !alreadyConnected &&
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

    const conflict = await findConnectionByPageId(channel, selected.id);
    if (
      conflict &&
      conflict.businessId !== verified.businessId &&
      conflict.ownerUid &&
      conflict.ownerUid !== verified.authUser.uid
    ) {
      return c.json(
        {
          ok: false,
          error: 'This Meta account is already connected to another OrderPilot store account.',
        },
        409
      );
    }

    const result = await connectPendingMetaAccount({
      businessId: verified.businessId,
      ownerUid: verified.authUser.uid,
      channel,
      account: selected,
    });
    if (!result.ok) {
      return c.json(
        {
          ok: false,
          error: result.error || 'Meta could not activate this connection.',
          integration: result.integration,
        },
        400
      );
    }

    // For Messenger, send a real test message right after saving and subscribing.
    // Green is returned only when Meta accepts it (message ID); otherwise the
    // response carries the exact error for the red banner.
    const test =
      channel === 'messenger'
        ? await testMessengerConnectionWithRealMessage({ businessId: verified.businessId })
        : await testOfficialChannelConnection(verified.businessId, channel);
    await deletePendingPageSession(sid);
    clearCookieHeader(c, OAUTH_SESSION_COOKIE_NAME, getOAuthCookieOptions(reqWrap, '/'));
    return c.json({ ok: true, integration: result.integration, test });
  };

  app.post('/api/integrations/messenger/oauth/select-page', requireAuth, async (c) => {
    const { businessId, pageId, sessionId } = await readJsonBody<{
      businessId?: string;
      pageId?: string;
      sessionId?: string;
    }>(c);
    return selectMetaOAuthAccount(c, {
      businessId,
      channel: 'messenger',
      accountId: pageId,
      sessionId,
    });
  });

  app.post('/api/integrations/meta/oauth/select-account', requireAuth, async (c) => {
    const { businessId, channel, accountId, sessionId } = await readJsonBody<{
      businessId?: string;
      channel?: string;
      accountId?: string;
      sessionId?: string;
    }>(c);
    return selectMetaOAuthAccount(c, {
      businessId,
      channel: channel || '',
      accountId,
      sessionId,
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

  app.get('/api/integrations/messenger/ai-readiness', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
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
    return c.json({
      ok: true,
      channelConnected: Boolean(conn),
      channelAiEnabled: conn ? conn.aiAutoReplyEnabled !== false : false,
      // The Messenger channel switch is the authoritative auto-reply consent.
      aiEmployeeEnabled: conn
        ? conn.aiAutoReplyEnabled !== false
        : storeCtx?.aiSettings
        ? storeCtx.aiSettings.enabled !== false
        : true,
      subscription: {
        allowed: enforcement.allowed,
        reasonCode: enforcement.reasonCode,
        message: enforcement.allowed
          ? undefined
          : formatMessengerReplyReasonAr(
              mapSubscriptionFailureCode(enforcement.reasonCode),
              enforcement.errorMessage
            ),
        technicalMessage: enforcement.errorMessage,
      },
      platformAi: {
        aiAvailable: platformAi.aiAvailable,
        businessDailyUsed: platformAi.businessDailyUsed,
        businessDailyLimit: platformAi.businessDailyLimit,
        interruptionReason: platformAi.interruptionReason,
      },
      lastConversation: lastConv
        ? {
            id: lastConv.id,
            aiPaused: Boolean(lastConv.aiPaused),
            lastError: lastConv.lastError,
            lastErrorCode: lastConv.lastErrorCode,
            lastCustomerText: lastCustomerMessage?.text,
            awaitingReply:
              (lastConv.messages || []).length > 0 &&
              lastConv.messages[lastConv.messages.length - 1]?.senderType === 'customer',
          }
        : null,
    });
  });

  app.get('/api/integrations/messenger/conversations', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
    const inbox = await getBusinessMessengerInbox(verified.businessId);
    const response = c.json({
      ok: true,
      customers: inbox.customers,
      conversations: inbox.conversations,
      updatedAt: inbox.updatedAt,
    });
    // Safety net: if a scheduled automatic retry task was lost (host restart or
    // dropped request), resume the overdue retry while the merchant polls the inbox.
    type InboxConversation = (typeof inbox.conversations)[number];
    const due = inbox.conversations
      .map((conv) => ({ conv, candidate: selectMessengerAutoReplyCandidate(conv) }))
      .filter(
        (entry): entry is { conv: InboxConversation; candidate: { attempt: number } } =>
          entry.candidate !== null
      );
    if (due.length > 0) {
      const origin = new URL(c.req.url).origin;
      const businessId = verified.businessId;
      const budget = getActiveSubrequestBudget();
      const sweep = (async () => {
        for (const entry of due) {
          await processMessengerReplyTask({
            businessId,
            conversationId: entry.conv.id,
            origin,
            attempt: entry.candidate.attempt,
            kind: 'watchdog',
            scheduleTask: (task) =>
              scheduleInternalMessengerTask(c, {
                businessId,
                conversationId: entry.conv.id,
                origin,
                attempt: task.attempt,
                kind: task.kind,
                delayMs: task.delayMs,
                lean: true,
                budget,
              }),
          }).catch(() => {});
        }
      })();
      registerWorkerWaitUntil(c, sweep);
    }
    return response;
  });

  // Shows recent Messenger webhook deliveries for the store's connected Page so a
  // merchant can see whether Meta reached the server, and where processing stopped.
  app.get('/api/integrations/messenger/webhook-diagnostics', requireAuth, async (c) => {
    const verified = await assertOwnedBusiness(c, c.req.query('businessId'));
    if (!verified.ok) return verified.response;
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
    return c.json({ ok: true, pageId, events });
  });

  // Checks (and optionally repairs) the live Page→App webhook subscription in Meta.
  app.post('/api/integrations/messenger/subscription-check', requireAuth, async (c) => {
    const { businessId, resubscribe } = await readJsonBody<{
      businessId?: string;
      resubscribe?: boolean;
    }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const conn = await getChannelConnectionRecord(verified.businessId, 'messenger');
    if (!conn) {
      return c.json({ ok: false, error: 'Connect a Facebook Page first.' }, 404);
    }
    let token = '';
    try {
      token = await decryptSecret(conn.encryptedAccessToken);
    } catch {
      return c.json(
        { ok: false, error: 'Stored Page token cannot be read. Reconnect the Page.' },
        400
      );
    }
    let resubscribed = false;
    if (resubscribe === true) {
      const sub = await subscribePageToMessengerWebhooks({
        pageId: conn.pageOrPhoneId,
        pageAccessToken: token,
      });
      if (!sub.ok) {
        return c.json(
          {
            ok: false,
            pageId: conn.pageOrPhoneId,
            error: sub.error || 'Meta refused the Page webhook subscription.',
          },
          400
        );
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
      return c.json(
        {
          ok: false,
          pageId: conn.pageOrPhoneId,
          resubscribed,
          error: subscription.error || 'Could not read the Page webhook subscription.',
        },
        400
      );
    }
    const hasMessagesField = subscription.apps.some((a) => a.subscribedFields.includes('messages'));
    return c.json({
      ok: true,
      pageId: conn.pageOrPhoneId,
      resubscribed,
      apps: subscription.apps,
      hasMessagesField,
      integration: await getSanitizedChannelStatus(verified.businessId, 'messenger'),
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

  app.post('/api/integrations/messenger/conversations/:convId/retry-ai', requireAuth, async (c) => {
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;
    const conversationId = reqParam(c, 'convId');
    const inbox = await getBusinessMessengerInbox(verified.businessId);
    const conv = inbox.conversations.find((entry) => entry.id === conversationId);
    if (!conv) {
      return c.json({ ok: false, error: 'Conversation not found.' }, 404);
    }
    // Same pattern as the webhook: queue the reply in its own Worker invocation
    // in lean mode (skip memory/order extras) and return immediately so this
    // request never spends its subrequest budget generating the reply.
    const origin = new URL(c.req.url).origin;
    const budget = getActiveSubrequestBudget();
    budget?.logStep('retry_ai_queueing');
    await scheduleInternalMessengerTask(c, {
      businessId: verified.businessId,
      conversationId,
      origin,
      attempt: 0,
      kind: 'reply',
      delayMs: 0,
      lean: true,
      budget,
    });
    budget?.logStep('retry_ai_queued');
    return c.json({ ok: true, queued: true, conversationId });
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
  app.post('/api/integrations/:channel/ai-toggle', requireAuth, async (c) => {
    const channel = reqParam(c, 'channel');
    if (!isSupportedIntegrationChannel(channel)) {
      return c.json({ ok: false, error: 'Unsupported channel.' }, 400);
    }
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
    const updated = await setChannelAiAutoReply(verified.businessId, channel, enabled);
    if (!updated) {
      return c.json(
        { ok: false, error: `Connect ${channel} before configuring AI replies.` },
        404
      );
    }
    return c.json({
      ok: true,
      integration: await getSanitizedChannelStatus(verified.businessId, channel),
    });
  });

  app.post('/api/integrations/:channel/connect', requireAuth, async (c) => {
    const channel = reqParam(c, 'channel');
    if (channel !== 'messenger') {
      return c.json(
        {
          ok: false,
          error:
            'Manual token connection is available only for Facebook Pages. Use the official Meta OAuth button for Instagram and WhatsApp.',
        },
        410
      );
    }
    const { businessId, accessToken, pageOrPhoneId, pageId, pageName, accountName } =
      await readJsonBody<{
        businessId?: string;
        accessToken?: string;
        pageOrPhoneId?: string;
        pageId?: string;
        pageName?: string;
        accountName?: string;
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
      return c.json(
        {
          ok: false,
          error: `Your "${activePlan.name}" plan allows ${activePlan.channelLimit} connected channel(s). Upgrade your plan to connect more channels.`,
        },
        402
      );
    }

    const result = await connectFacebookPageManually({
      businessId: verified.businessId,
      ownerUid: verified.authUser.uid,
      pageId: pageId || pageOrPhoneId || '',
      accessToken: accessToken || '',
      accountName: pageName || accountName,
    });
    return c.json(
      { ok: result.ok, error: result.error, integration: result.integration },
      asStatus(result.status, 400)
    );
  });

  app.post('/api/integrations/:channel/test', requireAuth, async (c) => {
    const channel = reqParam(c, 'channel');
    if (!isSupportedIntegrationChannel(channel)) {
      return c.json({ ok: false, error: 'Unsupported channel.' }, 400);
    }
    const { businessId } = await readJsonBody<{ businessId?: string }>(c);
    const verified = await assertOwnedBusiness(c, businessId);
    if (!verified.ok) return verified.response;

    const result =
      channel === 'messenger'
        ? await testMessengerConnectionWithRealMessage({ businessId: verified.businessId })
        : await testOfficialChannelConnection(verified.businessId, channel);
    return c.json(
      {
        ...result,
        integration: await getSanitizedChannelStatus(verified.businessId, channel),
      },
      asStatus(result.ok ? 200 : 400)
    );
  });

  app.post('/api/integrations/:channel/disconnect', requireAuth, async (c) => {
    const channel = reqParam(c, 'channel');
    if (!isSupportedIntegrationChannel(channel)) {
      return c.json({ ok: false, error: 'Unsupported channel.' }, 400);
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
    const channel = reqParam(c, 'channel');
    if (!isSupportedIntegrationChannel(channel)) {
      return c.json({ ok: false, error: 'Unsupported channel.' }, 400);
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

  // Public product image endpoint so Meta can fetch product photos (including device-imported data URLs).
  app.get('/api/media/product-image/:businessId/:productId', async (c) => {
    const businessId = reqParam(c, 'businessId');
    const productId = reqParam(c, 'productId');
    if (!businessId || !productId) {
      return c.json({ ok: false, error: 'Image not found.' }, 404);
    }
    try {
      const ctx = await getStoreContext(businessId);
      const product = ctx?.products?.find((p) => p.id === productId);
      const gallery = [product?.imageUrl, ...(product?.images ?? [])]
        .map((u) => (u || '').trim())
        .filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);
      const requestedIndex = Math.max(0, Math.min(3, Number(c.req.query('i') || 0) || 0));
      const raw = (gallery[requestedIndex] || '').trim();
      if (raw && /^https:\/\//i.test(raw)) {
        return c.redirect(raw, 302);
      }
      const match = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(raw);
      if (!match) {
        return c.json({ ok: false, error: 'Image not found.' }, 404);
      }
      const binary = atob(match[2]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': match[1] === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
          'Cache-Control': 'public, max-age=86400',
        },
      });
    } catch {
      return c.json({ ok: false, error: 'Image not available.' }, 404);
    }
  });

  // AgentMail Webhook Receiver (Svix signature verification on the raw body)
  app.post('/api/webhooks/agentmail', async (c) => {
    const rawBody = await c.req.text();
    try {
      const result = await handleAgentMailWebhook({ rawBody, headers: c.req.raw.headers });
      return c.json(result, asStatus(result.httpStatus, 200));
    } catch (err) {
      const status = err instanceof AgentMailWebhookError ? err.statusCode : 500;
      return c.json({ ok: false, error: formatAgentMailError(err) }, asStatus(status, 500));
    }
  });

  // Meta Webhook Verification Handshake
  app.get('/api/webhooks/:channel', async (c) => {
    const channel = reqParam(c, 'channel');
    if (!isSupportedIntegrationChannel(channel)) {
      return c.json({ ok: false, error: 'Unsupported webhook channel.' }, 404);
    }
    const mode = c.req.query('hub.mode');
    const token = c.req.query('hub.verify_token');
    const challenge = c.req.query('hub.challenge');
    const configuredTokens = await listConfiguredMetaWebhookVerifyTokens();
    const tokenMatched = Boolean(mode === 'subscribe' && token && configuredTokens.includes(token));
    if (channel === 'messenger') {
      await appendMessengerWebhookDiag({
        stage: tokenMatched ? 'verify_ok' : 'verify_failed',
        signatureValid: false,
        pageIds: [],
      });
    }
    if (tokenMatched) {
      return c.text(String(challenge ?? ''), 200);
    }
    return c.json({ ok: false, error: 'Webhook verification failed.' }, 403);
  });

  // Meta Webhook Receiver with Raw Body HMAC Validation
  // Internal task: generates and sends the Messenger AI reply in its own Worker
  // invocation. Called by the webhook right after it stores the customer message,
  // so Meta gets a fast 200 and the reply is not cut off by Meta's webhook timeout.
  app.post('/api/internal/messenger/process-reply', async (c) => {
    const body = await readJsonBody<{
      businessId?: string;
      conversationId?: string;
      expiresAt?: number;
      token?: string;
      attempt?: number;
      kind?: string;
      lean?: boolean;
    }>(c);
    const businessId = (body.businessId || '').trim();
    const conversationId = (body.conversationId || '').trim();
    const expiresAt = Number(body.expiresAt || 0);
    const token = String(body.token || '');
    const attempt = Math.max(0, Math.min(10, Math.floor(Number(body.attempt) || 0)));
    const kind: 'reply' | 'watchdog' = body.kind === 'watchdog' ? 'watchdog' : 'reply';
    const lean = body.lean === true;
    const budget = getActiveSubrequestBudget();
    budget?.logStep('internal_task_auth');
    const valid = await verifyMessengerReplyTaskToken({
      businessId,
      conversationId,
      expiresAt,
      token,
      attempt,
      kind,
      lean,
    }).catch(() => false);
    if (!valid) {
      return c.json({ ok: false, error: 'Invalid or expired internal task token.' }, 401);
    }
    const origin = new URL(c.req.url).origin;
    try {
      const result = await processMessengerReplyTask({
        businessId,
        conversationId,
        origin,
        attempt,
        kind,
        lean,
        scheduleTask: (task) =>
          scheduleInternalMessengerTask(c, {
            businessId,
            conversationId,
            origin,
            attempt: task.attempt,
            kind: task.kind,
            delayMs: task.delayMs,
            lean,
            budget,
          }),
      });
      // Commit buffered Firestore reads/writes now so the trace includes the commit.
      await flushFirestoreRequestSession().catch((err) => {
        // eslint-disable-next-line no-console
        console.log(
          JSON.stringify({
            event: 'worker_firestore_commit_failed',
            flow: 'internal_reply',
            error: err instanceof Error ? err.message : String(err),
          })
        );
      });
      await appendMessengerWebhookDiag({
        stage: result.ok ? 'reply_task_done' : result.skipped ? 'reply_task_skipped' : 'reply_task_error',
        signatureValid: true,
        pageIds: [],
        businessIds: [businessId],
        conversationId,
        note: result.ok
          ? result.alreadyReplied
            ? 'already_replied'
            : 'reply_ok'
          : result.error || 'reply_task_failed',
        error: result.ok ? undefined : result.error,
      }).catch(() => {});
      budget?.logStep('internal_task_done');
      return c.json({
        ok: result.ok,
        alreadyReplied: result.alreadyReplied === true,
        skipped: result.skipped === true,
        retryable: result.retryable,
        exhausted: result.exhausted === true,
        attempt: result.attempt,
        scheduled: result.scheduled,
        error: result.error,
        subrequestCount: budget?.count?.() ?? 0,
        subrequestCalls: budget?.calls?.() ?? [],
      });
    } catch (err) {
      budget?.logStep('internal_task_error');
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : 'Internal reply task failed.' },
        500
      );
    }
  });

  app.post('/api/internal/messenger/process-pending', async (c) => {
    const cronSecret = (getEnvVar('MESSENGER_CRON_SECRET') || '').trim();
    const provided =
      (c.req.header('x-cron-secret') || c.req.header('authorization')?.replace(/^Bearer\s+/i, '') || '').trim();
    if (!cronSecret || provided !== cronSecret) {
      return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    }
    const origin = new URL(c.req.url).origin;
    const maxConversations = Number(c.req.query('max') || 5);
    try {
      const result = await processPendingMessengerReplies({ origin, maxConversations });
      await flushFirestoreRequestSession().catch(() => {});
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : 'Pending reply processing failed.' },
        500
      );
    }
  });

  // Internal production diagnostics (protected by MESSENGER_CRON_SECRET): shows
  // recent Messenger conversations/transcripts, order drafts, webhook task logs,
  // and masked AI provider status so a real production run can be inspected.
  app.get('/api/internal/messenger/status', async (c) => {
    const cronSecret = (getEnvVar('MESSENGER_CRON_SECRET') || '').trim();
    const provided =
      (c.req.header('x-cron-secret') || c.req.header('authorization')?.replace(/^Bearer\s+/i, '') || '').trim();
    if (!cronSecret || provided !== cronSecret) {
      return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    }
    const onlyBusiness = (c.req.query('businessId') || '').trim();
    try {
      const inboxDocs = await listServerCollectionDocs<Record<string, any>>('messengerInboxes', 30).catch(() => []);
      const inboxes = inboxDocs
        .filter((doc) => !onlyBusiness || doc.id === onlyBusiness)
        .map((doc) => {
          const data = doc.data || {};
          const conversations = Array.isArray(data.conversations) ? data.conversations : [];
          return {
            businessId: doc.id,
            updatedAt: data.updatedAt,
            conversations: conversations.map((conv: Record<string, any>) => ({
              id: conv.id,
              customerName: conv.customerName,
              externalParticipantId: conv.externalParticipantId,
              channel: conv.channel,
              aiPaused: conv.aiPaused,
              status: conv.status,
              unreadCount: conv.unreadCount,
              processingStep: conv.processingStep,
              processingError: conv.processingError,
              processingUpdatedAt: conv.processingUpdatedAt,
              lastError: conv.lastError,
              lastErrorCode: conv.lastErrorCode,
              replyLockExpiresAt: conv.replyLockExpiresAt,
              autoReplyRetries: conv.autoReplyRetries,
              autoReplyNextAttemptAt: conv.autoReplyNextAttemptAt,
              orderDraft: conv.orderDraft,
              messages: (Array.isArray(conv.messages) ? conv.messages : [])
                .slice(-40)
                .map((m: Record<string, any>) => ({
                  id: m.id,
                  senderType: m.senderType,
                  text: m.text,
                  deliveryStatus: m.deliveryStatus,
                  deliveryError: m.deliveryError,
                  replyToMessageId: m.replyToMessageId,
                  providerUsed: m.providerUsed,
                  modelUsed: m.modelUsed,
                  imageUrl: m.imageUrl ? '[image]' : undefined,
                  createdAt: m.createdAt,
                })),
            })),
          };
        });
      const memoriesDocs = await listServerCollectionDocs<Record<string, any>>('conversationMemories', 50).catch(() => []);
      const memories = memoriesDocs
        .filter((doc) => !onlyBusiness || doc.data?.businessId === onlyBusiness)
        .map((doc) => ({
          id: doc.id,
          businessId: doc.data?.businessId,
          conversationId: doc.data?.conversationId,
          customerName: doc.data?.customerName,
          phone: doc.data?.phone,
          wilaya: doc.data?.wilaya,
          selectedProductName: doc.data?.selectedProductName,
          quantity: doc.data?.quantity,
          quantityProvided: doc.data?.quantityProvided,
          lastDraftReason: doc.data?.lastDraftReason,
          orderDraft: doc.data?.orderDraft,
          updatedAt: doc.data?.updatedAt,
        }));
      const orders: Record<string, unknown[]> = {};
      const products: Record<string, unknown[]> = {};
      for (const doc of inboxDocs) {
        if (onlyBusiness && doc.id !== onlyBusiness) continue;
        const orderDocs = await listServerCollectionDocs<Record<string, any>>(
          `businesses/${doc.id}/orders`,
          50
        ).catch(() => []);
        orders[doc.id] = orderDocs.map((o) => ({
          id: o.id,
          status: o.data?.status,
          orderCode: o.data?.orderCode,
          customerName: o.data?.customerName,
          phone: o.data?.phone,
          wilaya: o.data?.wilaya,
          address: o.data?.address,
          total: o.data?.total,
          items: o.data?.items,
          conversationId: o.data?.conversationId,
          updatedAt: o.data?.updatedAt,
          createdAt: o.data?.createdAt,
        }));
        const productDocs = await listServerCollectionDocs<Record<string, any>>(
          `businesses/${doc.id}/products`,
          50
        ).catch(() => []);
        products[doc.id] = productDocs.map((p) => ({
          id: p.id,
          name: p.data?.name,
          stockQuantity: p.data?.stockQuantity,
          available: p.data?.available,
        }));
      }
      const notifications = onlyBusiness ? await listStoreNotifications(onlyBusiness).catch(() => []) : [];
      const webhookDiag = await getMessengerWebhookDiag();
      const providers = (await listAdminPlatformProviders().catch(() => ({ providers: [] as any[] }))).providers.map(
        (p: any) => ({
          id: p.id,
          providerId: p.providerId,
          name: p.name,
          selectedModel: p.selectedModel,
          status: p.status,
          enabled: p.enabled,
          paused: p.paused,
          priority: p.priority,
          hasCredentials: p.hasCredentials,
          credentialSource: p.credentialSource,
          maskedKey: p.maskedKey,
          lastError: p.lastError,
          lastHealthCheckAt: p.lastHealthCheckAt,
          lastSuccessAt: p.lastSuccessAt,
          cooldownUntil: p.cooldownUntil,
          totalRequests: p.totalRequests,
          totalErrors: p.totalErrors,
          availableModels: (p.availableModels || []).slice(0, 12),
        })
      );
      const assignments = await listBusinessAiAssignments().catch(() => []);
      return c.json({
        ok: true,
        generatedAt: new Date().toISOString(),
        inboxes,
        memories,
        orders,
        products,
        notifications,
        webhookDiag,
        providers,
        assignments,
      });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : 'Status read failed.' },
        500
      );
    }
  });

  // Internal production pipeline test (protected by MESSENGER_CRON_SECRET): feeds
  // real Meta-shaped inbound message events through the same Messenger webhook /
  // deferred-reply / Meta Send pipeline for a real connected Page and PSID.
  const requireInternalCronSecret = (c: WorkerHonoContext): boolean => {
    const cronSecret = (getEnvVar('MESSENGER_CRON_SECRET') || '').trim();
    const provided =
      (c.req.header('x-cron-secret') || c.req.header('authorization')?.replace(/^Bearer\s+/i, '') || '').trim();
    return Boolean(cronSecret) && provided === cronSecret;
  };

  // Deletes only the notifications selected by an internal test endpoint.
  // Flushes first so notifications created earlier in this request are listed.
  const cleanupStoreTestNotifications = async (
    businessId: string,
    shouldDelete: (notification: { id: string; targetId?: string; dedupeKey?: string; body?: string }) => boolean
  ): Promise<string[]> => {
    try {
      await flushFirestoreRequestSession().catch(() => {});
      const rows = await listStoreNotifications(businessId);
      const deleted: string[] = [];
      for (const row of rows) {
        if (!shouldDelete(row)) continue;
        const ok = await deleteStoreNotification(businessId, row.id).catch(() => false);
        if (ok) deleted.push(row.id);
      }
      await flushFirestoreRequestSession().catch(() => {});
      return deleted;
    } catch {
      return [];
    }
  };

  // Internal cleanup helper (protected by MESSENGER_CRON_SECRET): removes one
  // conversation from a store inbox.
  app.post('/api/internal/messenger/conversation-delete', async (c) => {
    if (!requireInternalCronSecret(c)) return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    const body = await readJsonBody<{ businessId?: string; conversationId?: string }>(c);
    const businessId = (body.businessId || '').trim();
    const conversationId = (body.conversationId || '').trim();
    if (!businessId || !conversationId) {
      return c.json({ ok: false, error: 'businessId and conversationId are required.' }, 400);
    }
    const inboxDocs = await listServerCollectionDocs<Record<string, any>>('messengerInboxes', 30);
    const inbox = inboxDocs.find((doc) => doc.id === businessId)?.data as any;
    if (!inbox || !Array.isArray(inbox.conversations)) {
      return c.json({ ok: false, removed: 0, conversationId, error: 'Inbox not found.' }, 404);
    }
    const before = inbox.conversations.length;
    inbox.conversations = inbox.conversations.filter((conv: any) => conv.id !== conversationId);
    const removed = before - inbox.conversations.length;
    if (removed > 0) {
      // Replace the stored inbox directly: the merge helper keeps remote
      // conversations, which would resurrect the one we intend to remove.
      await setServerDoc('messengerInboxes', businessId, inbox);
      await flushFirestoreRequestSession().catch(() => {});
    }
    return c.json({ ok: removed > 0, removed, conversationId });
  });

// Internal cleanup helper (protected by MESSENGER_CRON_SECRET): removes
// temporary waitUntil/subrequest probe entries from Messenger diagnostics.
app.post('/api/internal/messenger/webhook-diag-clean', async (c) => {
  if (!requireInternalCronSecret(c)) return c.json({ ok: false, error: 'Unauthorized.' }, 401);
  const removed = await pruneMessengerWebhookDiag(
    (entry) => typeof entry.note === 'string' && /waituntil|subprobe|probe/i.test(entry.note)
  );
  await flushFirestoreRequestSession().catch(() => {});
  return c.json({ ok: true, removed });
});

  // Production verification endpoint: confirms a draft twice through the real
  // service and reports whether stock changed exactly once.
  app.post('/api/internal/messenger/confirm-draft-test', async (c) => {
    if (!requireInternalCronSecret(c)) return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    const body = await readJsonBody<{ businessId?: string; orderId?: string }>(c);
    const businessId = (body.businessId || '').trim();
    const orderId = (body.orderId || '').trim();
    if (!businessId || !orderId) {
      return c.json({ ok: false, error: 'businessId and orderId are required.' }, 400);
    }
    const first = await confirmOrderDraftOnce({ businessId, orderId });
    const second = await confirmOrderDraftOnce({ businessId, orderId });
    return c.json({ ok: first.ok && second.ok, first, second });
  });

  // Production verification endpoint: creates each notification twice and
  // confirms the deterministic dedupe key prevents duplicates. All test
  // notifications (including older ones from previous runs) are deleted.
  app.post('/api/internal/messenger/notifications-test', async (c) => {
    if (!requireInternalCronSecret(c)) return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    const body = await readJsonBody<{ businessId?: string }>(c);
    const businessId = (body.businessId || '').trim();
    if (!businessId) return c.json({ ok: false, error: 'businessId is required.' }, 400);
    const run = async () => {
      const draft = await notifyStoreDraftReady({
        businessId,
        conversationId: 'test_conversation',
        orderId: 'test_order',
        customerName: 'اختبار',
        phone: '0000',
        summary: 'منتج × 1',
        signature: 'test_dedupe_v1',
        language: 'ar',
      });
      const human = await notifyStoreHumanNeeded({
        businessId,
        conversationId: 'test_conversation',
        customerName: 'اختبار',
        reason: 'test_dedupe_v1',
        messageId: 'test_dedupe_v1',
      });
      const failed = await notifyStoreReplyFailed({
        businessId,
        conversationId: 'test_conversation',
        customerName: 'اختبار',
        code: 'test_dedupe_v1',
        detail: 'test',
        messageId: 'test_dedupe_v1',
      });
      const quota = await notifyStoreAiQuota({
        businessId,
        reason: 'test_dedupe_v1',
        dayKey: 'test_dedupe_v1',
      });
      const low = await notifyStoreLowStock({
        businessId,
        productId: 'test_product_dedupe_v1',
        productName: 'اختبار',
        stockQuantity: 1,
        eventKey: 'test_dedupe_v1',
      });
      return [draft.id, human.id, failed.id, quota.id, low.id];
    };
    let firstIds: string[] = [];
    let secondIds: string[] = [];
    let nextLowEventId = '';
    let cleanedIds: string[] = [];
    try {
      firstIds = await run();
      secondIds = await run();
      const nextLowEvent = await notifyStoreLowStock({
        businessId,
        productId: 'test_product_dedupe_v1',
        productName: 'اختبار',
        stockQuantity: 1,
        eventKey: 'test_dedupe_v2_next_change',
      });
      nextLowEventId = nextLowEvent.id;
    } finally {
      cleanedIds = await cleanupStoreTestNotifications(
        businessId,
        (n) =>
          n.targetId === 'test_order' ||
          n.targetId === 'test_conversation' ||
          n.targetId === 'test_product_dedupe_v1' ||
          Boolean(n.dedupeKey && n.dedupeKey.includes('test_dedupe'))
      );
    }
    const duplicatePrevented =
      firstIds.length > 0 && firstIds.every((id, i) => id === secondIds[i]);
    const nextStockChangeCreatedNewAlert = Boolean(
      nextLowEventId && nextLowEventId !== firstIds[4]
    );
    return c.json({
      ok: duplicatePrevented && nextStockChangeCreatedNewAlert,
      firstIds,
      secondIds,
      duplicatePrevented,
      nextStockChangeCreatedNewAlert,
      distinctLowStockEventId: nextLowEventId,
      notificationsDeleted: cleanedIds.length,
      cleanedIds,
    });
  });

  // Production verification endpoint: sends a real Messenger test message and
  // reports Meta configuration state without exposing secrets.
  app.post('/api/internal/messenger/meta-test', async (c) => {
    if (!requireInternalCronSecret(c)) return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    const body = await readJsonBody<{ businessId?: string }>(c);
    const businessId = (body.businessId || '').trim();
    if (!businessId) return c.json({ ok: false, error: 'businessId is required.' }, 400);
    const test = await testMessengerConnectionWithRealMessage({ businessId });
    const cfg = await getSanitizedMetaConfig(businessId);
    return c.json({
      ok: test.ok,
      delivered: test.delivered,
      test,
      config: {
        configStatus: cfg.configStatus,
        appIdPresent: Boolean(cfg.appId),
        hasAppSecret: cfg.hasAppSecret,
        hasWebhookVerifyToken: cfg.hasWebhookVerifyToken,
        configurationId: cfg.configurationId || '',
        configurationIdSource: cfg.configurationIdSource || 'none',
      },
    });
  });

  // Production verification endpoint: proves a low-stock alert fires on each
  // stock change, skips stock above the threshold, and does not duplicate a retry.
  // The temporary test product and every test notification are cleaned up.
  app.post('/api/internal/messenger/stock-alert-test', async (c) => {
    if (!requireInternalCronSecret(c)) return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    const body = await readJsonBody<{ businessId?: string }>(c);
    const businessId = (body.businessId || '').trim();
    if (!businessId) return c.json({ ok: false, error: 'businessId is required.' }, 400);
    const now = new Date().toISOString();
    const productId = `prod_stock_alert_test_${Date.now()}`;
    const productsCollection = `businesses/${businessId}/products`;
    const baseProduct: Product = {
      id: productId,
      businessId,
      name: 'اختبار تنبيه المخزون',
      description: '',
      sku: `STOCK-TEST-${Date.now()}`,
      category: 'Test',
      price: 1,
      stockQuantity: 8,
      available: true,
      sizes: [],
      colors: [],
      createdAt: now,
      updatedAt: now,
    };
    let aboveThreshold: Awaited<ReturnType<typeof notifyLowStockForStoredProduct>> | undefined;
    let first: Awaited<ReturnType<typeof notifyLowStockForStoredProduct>> | undefined;
    let retry: Awaited<ReturnType<typeof notifyLowStockForStoredProduct>> | undefined;
    let second: Awaited<ReturnType<typeof notifyLowStockForStoredProduct>> | undefined;
    let cleanedIds: string[] = [];
    try {
      await setServerDoc(productsCollection, productId, baseProduct);
      aboveThreshold = await notifyLowStockForStoredProduct({
        businessId,
        productId,
        expectedStock: 8,
        eventKey: `${productId}:8`,
      });
      await setServerDoc(productsCollection, productId, { ...baseProduct, stockQuantity: 5, updatedAt: now });
      first = await notifyLowStockForStoredProduct({
        businessId,
        productId,
        expectedStock: 5,
        eventKey: `${productId}:5:first`,
      });
      retry = await notifyLowStockForStoredProduct({
        businessId,
        productId,
        expectedStock: 5,
        eventKey: `${productId}:5:first`,
      });
      await setServerDoc(productsCollection, productId, { ...baseProduct, stockQuantity: 2, updatedAt: now });
      second = await notifyLowStockForStoredProduct({
        businessId,
        productId,
        expectedStock: 2,
        eventKey: `${productId}:2:second`,
      });
    } finally {
      await deleteServerDoc(productsCollection, productId).catch(() => {});
      await flushFirestoreRequestSession().catch(() => {});
      cleanedIds = await cleanupStoreTestNotifications(
        businessId,
        (n) =>
          n.targetId === productId ||
          Boolean(n.targetId && n.targetId.startsWith('prod_stock_alert_test_'))
      );
    }
    const firstId = first?.notification?.id;
    const retryId = retry?.notification?.id;
    const secondId = second?.notification?.id;
    const duplicatePrevented = Boolean(firstId && retryId && firstId === retryId);
    const eachChangeAlerted = Boolean(firstId && secondId && firstId !== secondId);
    return c.json({
      ok:
        aboveThreshold?.skipped === 'above_threshold' &&
        Boolean(firstId) &&
        Boolean(secondId) &&
        duplicatePrevented &&
        eachChangeAlerted,
      aboveThresholdSkipped: aboveThreshold?.skipped,
      firstId,
      retryId,
      secondId,
      duplicatePrevented,
      eachChangeAlerted,
      productDeleted: true,
      notificationsDeleted: cleanedIds.length,
      cleanedIds,
      targetSection: second?.notification?.targetSection,
      targetId: second?.notification?.targetId,
    });
  });

  // Production verification endpoint: fires a real low-stock notification for
  // an existing product, checks the target points back to it, then restores
  // the stock and deletes the verification notification.
  app.post('/api/internal/messenger/real-low-stock-check', async (c) => {
    if (!requireInternalCronSecret(c)) return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    const body = await readJsonBody<{ businessId?: string; productId?: string }>(c);
    const businessId = (body.businessId || '').trim();
    const productId = (body.productId || '').trim();
    if (!businessId || !productId) {
      return c.json({ ok: false, error: 'businessId and productId are required.' }, 400);
    }
    const productsCollection = `businesses/${businessId}/products`;
    const original = await getServerDoc<Product>(productsCollection, productId);
    if (!original) {
      return c.json({ ok: false, error: 'Product was not found.' }, 404);
    }
    const originalStock = Math.max(0, Number(original.stockQuantity) || 0);
    const verifiedStock = Math.min(originalStock, 5);
    const now = new Date().toISOString();
    let notificationId = '';
    let targetSection: string | undefined;
    let targetId: string | undefined;
    let notificationBody: string | undefined;
    let cleanedIds: string[] = [];
    try {
      if (originalStock > 5) {
        // This write stays inside the request session and is overwritten below,
        // so the live product stock is never committed at a lower value.
        await setServerDoc(productsCollection, productId, {
          ...original,
          stockQuantity: verifiedStock,
          available: verifiedStock > 0,
          updatedAt: now,
        });
      }
      const check = await notifyLowStockForStoredProduct({
        businessId,
        productId,
        expectedStock: verifiedStock,
        eventKey: `real_low_stock_check:${Date.now()}`,
      });
      notificationId = check.notification?.id || '';
      targetSection = check.notification?.targetSection;
      targetId = check.notification?.targetId;
      notificationBody = check.notification?.body;
    } finally {
      if (originalStock > 5) {
        // Restore the original product document in the same request session.
        await setServerDoc(productsCollection, productId, original).catch(() => {});
      }
      await flushFirestoreRequestSession().catch(() => {});
      cleanedIds = await cleanupStoreTestNotifications(
        businessId,
        (n) => n.id === notificationId || Boolean(n.dedupeKey && n.dedupeKey.startsWith('low_stock:' + productId + ':low:real_low_stock_check:'))
      );
    }
    const productStillExists = Boolean(await getServerDoc<Product>(productsCollection, productId));
    return c.json({
      ok:
        Boolean(notificationId) &&
        targetSection === 'products' &&
        targetId === productId &&
        productStillExists,
      productId,
      productName: original.name,
      originalStock,
      verifiedStock,
      stockRestored: originalStock,
      targetSection,
      targetId,
      notificationBody,
      productStillExists,
      notificationDeleted: cleanedIds.length > 0,
      notificationsDeleted: cleanedIds.length,
    });
  });

  // Internal cleanup helper (protected by MESSENGER_CRON_SECRET): deletes one
  // notification by id only when it belongs to the given store.
  app.post('/api/internal/messenger/notification-delete', async (c) => {
    if (!requireInternalCronSecret(c)) return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    const body = await readJsonBody<{ businessId?: string; notificationId?: string }>(c);
    const businessId = (body.businessId || '').trim();
    const notificationId = (body.notificationId || '').trim();
    if (!businessId || !notificationId) {
      return c.json({ ok: false, error: 'businessId and notificationId are required.' }, 400);
    }
    const deleted = await deleteStoreNotification(businessId, notificationId);
    await flushFirestoreRequestSession().catch(() => {});
    const stillExists = await listStoreNotifications(businessId)
      .then((rows) => rows.some((n) => n.id === notificationId))
      .catch(() => true);
    return c.json({ ok: deleted && !stillExists, deleted, stillExists, notificationId });
  });

  app.post('/api/internal/messenger/inject-test', async (c) => {
    const cronSecret = (getEnvVar('MESSENGER_CRON_SECRET') || '').trim();
    const provided =
      (c.req.header('x-cron-secret') || c.req.header('authorization')?.replace(/^Bearer\s+/i, '') || '').trim();
    if (!cronSecret || provided !== cronSecret) {
      return c.json({ ok: false, error: 'Unauthorized.' }, 401);
    }
    const body = await readJsonBody<{
      businessId?: string;
      senderPsid?: string;
      pageId?: string;
      texts?: string[];
      gapMs?: number;
    }>(c);
    const businessId = (body.businessId || '').trim();
    const senderPsid = (body.senderPsid || '').trim();
    const texts = Array.isArray(body.texts) ? body.texts.filter((t) => typeof t === 'string' && t.trim()).slice(0, 10) : [];
    if (!businessId || !senderPsid || texts.length === 0) {
      return c.json({ ok: false, error: 'businessId, senderPsid, and texts[] are required.' }, 400);
    }
    const conn = await getChannelConnectionRecord(businessId, 'messenger');
    const pageId = (body.pageId || conn?.pageOrPhoneId || '').trim();
    if (!pageId) {
      return c.json({ ok: false, error: 'No connected Messenger Page ID for this business.' }, 400);
    }
    const origin = new URL(c.req.url).origin;
    const gapMs = Math.max(0, Math.min(5000, Number(body.gapMs) || 300));
    const summaries: unknown[] = [];
    for (let i = 0; i < texts.length; i += 1) {
      const text = texts[i].trim();
      const payload = {
        object: 'page',
        entry: [
          {
            id: pageId,
            time: Math.floor(Date.now() / 1000),
            messaging: [
              {
                sender: { id: senderPsid },
                recipient: { id: pageId },
                timestamp: Math.floor(Date.now() / 1000),
                message: { mid: `m_test_${Date.now()}_${i}_${Math.random().toString(16).slice(2, 8)}`, text },
              },
            ],
          },
        ],
      };
      const summary = await processMetaMessengerWebhookPayload(payload, {
        origin,
        deferReply: async ({ businessId: b, conversationId, origin: o }) => {
          await flushFirestoreRequestSession();
          await processMessengerReplyTask({
            businessId: b,
            conversationId,
            origin: o,
            attempt: 0,
            kind: 'reply',
            lean: false,
          }).catch(() => {});
          await flushFirestoreRequestSession().catch(() => {});
        },
      });
      summaries.push(summary);
      if (i < texts.length - 1 && gapMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, gapMs));
      }
    }
    await flushFirestoreRequestSession().catch(() => {});
    return c.json({
      ok: true,
      businessId,
      pageId,
      senderPsid,
      injected: texts.length,
      summaries,
    });
  });

  app.post('/api/webhooks/:channel', async (c) => {
    const channel = reqParam(c, 'channel');
    if (!isSupportedIntegrationChannel(channel)) {
      return c.json({ ok: false, error: 'Unsupported webhook channel.' }, 404);
    }
    const signature = c.req.header('x-hub-signature-256');
    const appSecrets = await listConfiguredMetaAppSecrets();
    const rawBody = await c.req.text();

    // Parse for diagnostics only; trust nothing until the HMAC signature passes.
    let parsed: {
      object?: string;
      entry?: { id?: string; time?: number; messaging?: unknown[] }[];
    } = {};
    let bodyParsed = false;
    try {
      parsed = rawBody ? (JSON.parse(rawBody) as typeof parsed) : {};
      bodyParsed = true;
    } catch {
      bodyParsed = false;
    }
    const pageIds = Array.isArray(parsed.entry)
      ? Array.from(new Set(parsed.entry.map((e) => String(e?.id || '').trim()).filter(Boolean)))
      : [];
    const eventCount = Array.isArray(parsed.entry)
      ? parsed.entry.reduce(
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
      return c.json({ ok: false, error: 'Meta App Secret is not configured on the server.' }, 500);
    }

    let signatureValid = false;
    for (const secret of appSecrets) {
      if (await verifyMetaWebhookSignature(rawBody, signature, secret)) {
        signatureValid = true;
        break;
      }
    }
    if (!signatureValid) {
      markSubrequestStep('webhook_invalid_signature');
      if (channel === 'messenger') {
        await appendMessengerWebhookDiag({
          stage: 'invalid_signature',
          signatureValid: false,
          pageIds,
          events: eventCount,
        });
      }
      return c.json({ ok: false, error: 'Invalid webhook signature.' }, 401);
    }
    markSubrequestStep('webhook_signature_verified');
    if (!bodyParsed) {
      return c.json({ ok: false, error: 'Malformed webhook JSON payload.' }, 400);
    }
    const body: { entry?: { id?: string; time?: number }[] } = parsed;

    if (channel === 'messenger') {
      try {
        const appendDiagFromSummary = async (
          summary: Awaited<ReturnType<typeof processMetaMessengerWebhookPayload>>
        ) => {
          let stage: MessengerWebhookDiagStage = 'ignored_no_message';
          if (summary.processedMessages > 0) {
            if (summary.aiRepliesSent > 0) stage = 'message_stored_and_replied';
            else if (summary.deferredReplies && summary.deferredReplies > 0) {
              stage = 'message_stored_reply_queued';
            } else if (summary.aiRepliesSkipped > 0) stage = 'message_stored_ai_skipped';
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
            error: summary.skipReason || summary.errors[0],
          });
        };
        // Store the customer message, finish the AI reply inline, then answer Meta.
        // This host returns 522 on Worker self-fetch, and waitUntil shares the same
        // request's subrequest limit, so a split reply stalls when the dashboard is closed.
        const origin = new URL(c.req.url).origin;
        const budget = getActiveSubrequestBudget();
        const summary = await processMetaMessengerWebhookPayload(body, {
          origin,
          deferReply: async ({ businessId, conversationId, origin: taskOrigin }) => {
            await flushFirestoreRequestSession();
            await processMessengerReplyTask({
              businessId,
              conversationId,
              origin: taskOrigin,
              attempt: 0,
              kind: 'reply',
              lean: false,
            }).catch(() => {});
            await flushFirestoreRequestSession().catch(() => {});
          },
        });
        budget?.logStep('webhook_reply_inline');
        await appendDiagFromSummary(summary);
        budget?.logStep('webhook_done');
        return c.json({ ok: true, ...summary }, 200);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Webhook processing failed.';
        await appendMessengerWebhookDiag({
          stage: 'processing_exception',
          signatureValid: true,
          pageIds,
          events: eventCount,
          error: message,
        });
        // 500 so Meta retries; the dedup marker was not written when processing failed early.
        return c.json({ ok: false, error: message }, 500);
      }
    }

    const result = await processMetaChannelWebhookPayload(channel, body);
    return c.json(result, 200);
  });

  // Served inline so hosts that redirect .html URLs to clean paths cannot loop.
  app.get('/privacy', (c) => c.html(PRIVACY_PAGE_HTML));
  app.get('/privacy-policy', (c) => c.html(PRIVACY_PAGE_HTML));
  app.get('/privacy-policy.html', (c) => c.html(PRIVACY_PAGE_HTML));
  app.get('/terms', (c) => c.html(TERMS_PAGE_HTML));
  app.get('/terms-of-use', (c) => c.html(TERMS_PAGE_HTML));
  app.get('/terms-of-use.html', (c) => c.html(TERMS_PAGE_HTML));
  app.get('/data-deletion', (c) => c.html(DATA_DELETION_PAGE_HTML));
  app.get('/data-deletion.html', (c) => c.html(DATA_DELETION_PAGE_HTML));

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
