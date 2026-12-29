import http from 'node:http';
import crypto from 'node:crypto';
import { createWorkerApp } from '../worker/app';
import { saveChannelCredentials, setChannelAiAutoReply } from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { saveMetaPlatformConfig } from './metaConfigManager';
import {
  getBusinessMessengerInbox,
  resetMessengerServiceForTest,
  upsertStoreContext,
  type SyncedStoreContext,
} from './messengerService';
import { resetPlatformAiForTest, upsertAdminPlatformProvider } from './platformAiManager';
import { activateSubscriptionManual, registerOrUpdateBusiness } from './superAdminSystem';
import type { AiSettings, BusinessKnowledge, Product } from '../shared/types';

// ── Test environment ────────────────────────────────────────────────────────
// The real Worker app runs behind a local HTTP server. The Worker's internal
// reply task is a real HTTP call back into that server (same path as production).
// Only Meta Graph and the AI provider are mocked (no external network).
const APP_SECRET = 'stress_meta_secret_1234567890';
const ENCRYPTION_SECRET = 'test_encryption_secret_min_32_chars_long';
// STRESS_REAL_TIMING=1 uses the production schedule: watchdog 8s and retry
// delays 4s / 10s / 20s. Default (short) mode keeps 15ms / 10ms so 1000 runs fit.
const REAL_TIMING = process.env['STRESS_REAL_TIMING'] === '1';
const WATCHDOG_MS = REAL_TIMING ? 8000 : 15;
const RETRY_DELAYS_MS = REAL_TIMING ? '4000,10000,20000' : '10,10,10';
// Each batch gets a fresh Worker app (fresh per-IP limiter), a fresh in-memory
// Firestore and a fresh business, so the app's own rate limiters (120 req/min
// per IP, 15 AI calls/min per store) do not block the stress loop. Real-timing
// mode uses one fresh business per run because a failure run takes minutes.
const MAX_RUNS_PER_BATCH = REAL_TIMING ? 1 : 10;
const MAX_AI_CALLS_PER_BATCH = 14;
const TOTAL_RUNS = REAL_TIMING
  ? Math.max(1, Number(process.env['STRESS_RUNS']) || 13)
  : Math.min(1000, Math.max(1, Number(process.env['STRESS_RUNS']) || 1000));

let workerApp = createWorkerApp();

process.env['API_KEY_ENCRYPTION_SECRET'] = ENCRYPTION_SECRET;
process.env['MESSENGER_REPLY_WATCHDOG_MS'] = String(WATCHDOG_MS);
process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'] = RETRY_DELAYS_MS;
delete process.env['APP_URL'];

type ScenarioName = 'happy' | 'fail_once' | 'fail_twice' | 'always_fail' | 'subrequest_limit' | 'dropped_reply' | 'duplicate_webhook';

interface Scenario {
  name: ScenarioName;
  aiFailCount: number; // < 0 means always fail
  aiError: string;
  dropFirstReply: boolean;
  duplicateWebhook: boolean;
  expectSends: number;
  expectAiCalls: number;
  expectOk: boolean;
  /** Real-timing mode: expected gap between AI calls (ms). */
  expectAiGapsMs?: number[];
  /** Real-timing mode: first AI call must wait at least this long (ms) after the webhook. */
  expectFirstAiAfterMs?: number;
}

const SCENARIOS: Record<ScenarioName, Scenario> = {
  happy: {
    name: 'happy',
    aiFailCount: 0,
    aiError: '',
    dropFirstReply: false,
    duplicateWebhook: false,
    expectSends: 1,
    expectAiCalls: 1,
    expectOk: true,
  },
  fail_once: {
    name: 'fail_once',
    aiFailCount: 1,
    aiError: 'Temporary provider outage',
    dropFirstReply: false,
    duplicateWebhook: false,
    expectSends: 1,
    expectAiCalls: 2,
    expectOk: true,
    expectAiGapsMs: [4000],
  },
  fail_twice: {
    name: 'fail_twice',
    aiFailCount: 2,
    aiError: 'Temporary provider outage',
    dropFirstReply: false,
    duplicateWebhook: false,
    expectSends: 1,
    expectAiCalls: 3,
    expectOk: true,
    expectAiGapsMs: [4000, 10000],
  },
  always_fail: {
    name: 'always_fail',
    aiFailCount: -1,
    aiError: 'Provider down for stress test',
    dropFirstReply: false,
    duplicateWebhook: false,
    expectSends: 0,
    expectAiCalls: 4,
    expectOk: false,
    expectAiGapsMs: [4000, 10000, 20000],
  },
  subrequest_limit: {
    name: 'subrequest_limit',
    aiFailCount: -1,
    aiError: 'Too many subrequests.',
    dropFirstReply: false,
    duplicateWebhook: false,
    expectSends: 0,
    expectAiCalls: 4,
    expectOk: false,
    expectAiGapsMs: [4000, 10000, 20000],
  },
  dropped_reply: {
    name: 'dropped_reply',
    aiFailCount: 0,
    aiError: '',
    dropFirstReply: true,
    duplicateWebhook: false,
    expectSends: 1,
    expectAiCalls: 1,
    expectOk: true,
    expectFirstAiAfterMs: 8000,
  },
  duplicate_webhook: {
    name: 'duplicate_webhook',
    aiFailCount: 0,
    aiError: '',
    dropFirstReply: false,
    duplicateWebhook: true,
    expectSends: 1,
    expectAiCalls: 1,
    expectOk: true,
  },
};

const SHORT_SCHEDULE: ScenarioName[] = [
  ...Array(350).fill('happy'),
  ...Array(150).fill('fail_once'),
  ...Array(100).fill('fail_twice'),
  ...Array(150).fill('always_fail'),
  ...Array(100).fill('subrequest_limit'),
  ...Array(100).fill('dropped_reply'),
  ...Array(50).fill('duplicate_webhook'),
];
if (SHORT_SCHEDULE.length !== 1000) throw new Error('Short schedule must total 1000');

// Production timing takes 8s to 34s per failure run, so the real-timing suite
// covers every path instead of repeating the short run 1000 times.
const REAL_SCHEDULE: ScenarioName[] = [
  'happy',
  'happy',
  'fail_once',
  'fail_once',
  'dropped_reply',
  'dropped_reply',
  'fail_twice',
  'fail_twice',
  'duplicate_webhook',
  'duplicate_webhook',
  'always_fail',
  'always_fail',
  'subrequest_limit',
];
const SCHEDULE: ScenarioName[] = REAL_TIMING ? REAL_SCHEDULE : SHORT_SCHEDULE;
if (SCHEDULE.length < TOTAL_RUNS) {
  throw new Error(`Scenario schedule only has ${SCHEDULE.length} runs, ${TOTAL_RUNS} requested`);
}

const originalFetch = globalThis.fetch.bind(globalThis);
const pending = new Set<Promise<unknown>>();

let baseUrl = '';
const state = {
  scenario: SCENARIOS.happy as Scenario,
  aiCalls: 0,
  aiCallTimes: [] as number[],
  sends: 0,
  dropped: 0,
};

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (url.startsWith(baseUrl)) {
    if (state.scenario.dropFirstReply && url.includes('/api/internal/messenger/process-reply') && state.dropped === 0) {
      try {
        const payload = JSON.parse(String(init?.body || '{}')) as { kind?: string; attempt?: number };
        if (payload.kind === 'reply' && Number(payload.attempt || 0) === 0) {
          state.dropped += 1;
          return new Response(JSON.stringify({ ok: false, error: 'dropped' }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      } catch {
        // fall through to the real Worker call
      }
    }
    return originalFetch(input as RequestInfo, init);
  }
  if (url.includes('integrate.api.nvidia.com')) {
    state.aiCalls += 1;
    state.aiCallTimes.push(Date.now());
    const sc = state.scenario;
    const shouldFail = sc.aiFailCount < 0 ? true : state.aiCalls <= sc.aiFailCount;
    if (shouldFail) {
      return new Response(JSON.stringify({ error: { message: sc.aiError } }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: 'أهلا بك، الرد التلقائي يعمل.' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (url.includes('graph.facebook.com')) {
    if (String(init?.method || 'GET').toUpperCase() === 'POST') {
      state.sends += 1;
      return new Response(JSON.stringify({ message_id: `m_stress_${state.sends}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ name: 'Stress Customer' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(`unexpected fetch ${url}`, { status: 500 });
}) as typeof fetch;

async function waitForIdle(timeoutMs = REAL_TIMING ? 90_000 : 8000): Promise<void> {
  const start = Date.now();
  let quiet = 0;
  while (Date.now() - start < timeoutMs) {
    if (pending.size === 0) {
      quiet += 1;
      if (quiet >= 5) return;
    } else {
      quiet = 0;
    }
    await new Promise((r) => setTimeout(r, 4));
  }
  throw new Error(`waitForIdle timeout (pending=${pending.size})`);
}

function buildStorePayload(pageId: string, psid: string, mid: string, text: string): string {
  return JSON.stringify({
    object: 'page',
    entry: [
      {
        id: pageId,
        time: Date.now(),
        messaging: [
          {
            sender: { id: psid },
            recipient: { id: pageId },
            timestamp: Date.now(),
            message: { mid, text },
          },
        ],
      },
    ],
  });
}

async function postWebhook(payload: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const digest = crypto.createHmac('sha256', APP_SECRET).update(payload).digest('hex');
  const res = await originalFetch(`${baseUrl}/api/webhooks/messenger`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-hub-signature-256': `sha256=${digest}`,
    },
    body: payload,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

async function setupBatch(index: number): Promise<{ bizId: string; pageId: string }> {
  await waitForIdle();
  workerApp = createWorkerApp();
  resetPlatformAiForTest();
  resetMessengerServiceForTest();
  resetInMemoryServerStoreForTest();

  const stamp = `${Date.now()}_${index}_${Math.floor(Math.random() * 100000)}`;
  const bizId = `biz_stress_${stamp}`;
  const pageId = `page_stress_${stamp}`;
  await saveMetaPlatformConfig({
    appId: '123456789012345',
    appSecret: APP_SECRET,
    webhookVerifyToken: 'stress_verify_token',
    graphApiVersion: 'v21.0',
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'uid_stress_admin',
  });
  await registerOrUpdateBusiness({
    id: bizId,
    ownerId: `uid_${bizId}`,
    ownerEmail: 'stress@example.com',
    name: 'Stress Store',
    category: 'Retail',
    language: 'ar',
    currency: 'DZD',
  });
  await activateSubscriptionManual({
    businessId: bizId,
    planId: 'pro',
    durationDays: 30,
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'uid_stress_super',
  });
  await saveChannelCredentials(bizId, 'messenger', {
    ownerUid: `uid_${bizId}`,
    pageOrPhoneId: pageId,
    accountName: 'Stress Page',
    accessToken: 'EAAB_STRESS_MOCK_TOKEN_123',
    webhookVerified: true,
  });
  await setChannelAiAutoReply(bizId, 'messenger', true);

  const now = new Date().toISOString();
  const product: Product = {
    id: 'prod_stress',
    businessId: bizId,
    name: 'ساعة ذكية',
    description: 'Smart watch',
    sku: 'WATCH-S1',
    category: 'Electronics',
    price: 7500,
    stockQuantity: 5,
    available: true,
    sizes: [],
    colors: ['black'],
    imageUrl: 'https://cdn.example.com/watch.jpg',
    createdAt: now,
    updatedAt: now,
  };
  const knowledge: BusinessKnowledge = {
    businessId: bizId,
    businessName: 'Stress Store',
    description: 'Test store',
    contactPhone: '0550000000',
    contactEmail: 'store@example.com',
    workingHours: '9-18',
    deliveryPolicy: 'Delivery 2 days',
    returnsPolicy: 'Returns 7 days',
    refundPolicy: 'Refund 7 days',
    customInstructions: 'Answer from catalog only.',
    supportedLanguages: ['ar', 'fr', 'en'],
    faqs: [],
    updatedAt: now,
  };
  const aiSettings: AiSettings = {
    businessId: bizId,
    enabled: false,
    autoReply: false,
    suggestedReplies: true,
    defaultLanguage: 'ar',
    autoDetectCustomerLanguage: true,
    tone: 'friendly',
    maxResponseLength: 450,
    welcomeMessage: '',
    businessInstructions: '',
    restrictedSubjects: 'Never invent prices.',
    escalationRules: 'Escalate complaints.',
    dailyMessageLimit: 100,
    maxTurns: 15,
    requireHumanApproval: true,
    recommendProducts: true,
    maxRecommendations: 3,
    showProductPrices: true,
    showProductImages: true,
    hideOutOfStockRecommendations: true,
    prioritizePromos: false,
    updatedAt: now,
  };
  const ctx: SyncedStoreContext = {
    businessId: bizId,
    ownerUid: `uid_${bizId}`,
    businessName: 'Stress Store',
    language: 'ar',
    products: [product],
    knowledge,
    aiSettings,
    deliveryAreas: [],
    updatedAt: now,
  };
  await upsertStoreContext(ctx);
  const provider = await upsertAdminPlatformProvider({
    providerId: 'nvidia',
    name: 'NVIDIA Stress Test',
    selectedModel: 'meta/llama-3.3-70b-instruct',
    apiKey: 'nvapi-stress-test-key-123456',
    priority: 1,
    enabled: true,
  });
  if (!provider.ok) throw new Error(`Provider setup failed: ${provider.error}`);
  return { bizId, pageId };
}

interface Failure {
  run: number;
  scenario: ScenarioName;
  reasons: string[];
}

async function main(): Promise<void> {
  const server = http.createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      const contentType = req.headers['content-type'];
      if (contentType) headers.set('content-type', String(contentType));
      const signature = req.headers['x-hub-signature-256'];
      if (signature) headers.set('x-hub-signature-256', String(signature));
      const request = new Request(`${baseUrl}${req.url || '/'}`, {
        method: req.method || 'GET',
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
      });
      const executionCtx = {
        waitUntil: (task: Promise<unknown>) => {
          pending.add(task);
          void task.finally(() => pending.delete(task)).catch(() => {});
        },
        passThroughOnException: () => {},
        props: {},
      };
      const response = await workerApp.fetch(request, {} as never, executionCtx as never);
      const responseBody = Buffer.from(await response.arrayBuffer());
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });
      res.writeHead(response.status, responseHeaders);
      res.end(responseBody);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'server error' }));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not bind test server');
  baseUrl = `http://127.0.0.1:${address.port}`;

  const failures: Failure[] = [];
  const counts: Record<ScenarioName, { pass: number; fail: number }> = {} as never;
  for (const key of Object.keys(SCENARIOS) as ScenarioName[]) counts[key] = { pass: 0, fail: 0 };

  const startedAt = Date.now();
  let bizId = '';
  let pageId = '';
  let batchRuns = 0;
  let batchAiBudget = 0;
  let batchCount = 0;

  try {
    for (let run = 0; run < TOTAL_RUNS; run += 1) {
      const scenario = SCENARIOS[SCHEDULE[run]];
      if (
        batchRuns === 0 ||
        batchRuns >= MAX_RUNS_PER_BATCH ||
        batchAiBudget + scenario.expectAiCalls > MAX_AI_CALLS_PER_BATCH
      ) {
        const setup = await setupBatch(batchCount);
        batchCount += 1;
        bizId = setup.bizId;
        pageId = setup.pageId;
        batchRuns = 0;
        batchAiBudget = 0;
      }
      batchRuns += 1;
      batchAiBudget += scenario.expectAiCalls;
      state.scenario = scenario;
      state.aiCalls = 0;
      state.aiCallTimes = [];
      state.sends = 0;
      state.dropped = 0;
      const psid = `psid_stress_${run}_${Math.floor(Math.random() * 100000)}`;
      const mid = `m_stress_${run}_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
      const payload = buildStorePayload(pageId, psid, mid, 'سلام، واش عندكم؟');
      const reasons: string[] = [];
      const runStartedAt = Date.now();

      try {
        let deferredTotal = 0;
        const postedAt = runStartedAt;
        const posts = scenario.duplicateWebhook
          ? await Promise.all([postWebhook(payload), postWebhook(payload)])
          : [await postWebhook(payload)];
        for (const post of posts) {
          if (post.status !== 200) reasons.push(`webhook status ${post.status}: ${JSON.stringify(post.json)}`);
          deferredTotal += Number(post.json.deferredReplies || 0);
        }
        if (deferredTotal !== 1) reasons.push(`deferredReplies total=${deferredTotal}, expected 1`);

        await waitForIdle();

        if (state.aiCalls !== scenario.expectAiCalls) {
          reasons.push(`aiCalls=${state.aiCalls}, expected ${scenario.expectAiCalls}`);
        }
        if (state.sends !== scenario.expectSends) {
          reasons.push(`sends=${state.sends}, expected ${scenario.expectSends}`);
        }
        if (scenario.dropFirstReply && state.dropped !== 1) {
          reasons.push(`dropped=${state.dropped}, expected 1`);
        }
        if (REAL_TIMING && scenario.expectAiGapsMs) {
          const gaps = state.aiCallTimes.slice(1).map((t, i) => t - state.aiCallTimes[i]);
          scenario.expectAiGapsMs.forEach((expected, i) => {
            const actual = gaps[i];
            if (actual === undefined || actual < expected - 50 || actual > expected + 2500) {
              reasons.push(`AI gap ${i + 1}=${actual}ms, expected ~${expected}ms`);
            }
          });
        }
        if (REAL_TIMING && scenario.expectFirstAiAfterMs) {
          const firstDelay = state.aiCallTimes[0] !== undefined ? state.aiCallTimes[0] - postedAt : undefined;
          if (
            firstDelay === undefined ||
            firstDelay < scenario.expectFirstAiAfterMs - 100 ||
            firstDelay > scenario.expectFirstAiAfterMs + 3000
          ) {
            reasons.push(`first AI call after ${firstDelay}ms, expected ~${scenario.expectFirstAiAfterMs}ms (watchdog)`);
          }
        }

        const inbox = await getBusinessMessengerInbox(bizId);
        const conv = inbox.conversations.find((c) => c.externalParticipantId === psid);
        if (!conv) {
          reasons.push('conversation missing from inbox');
        } else {
          const aiSent = conv.messages.filter((m) => m.senderType === 'ai' && m.deliveryStatus === 'sent');
          if (aiSent.length !== scenario.expectSends) {
            reasons.push(`aiSent=${aiSent.length}, expected ${scenario.expectSends}`);
          }
          if (conv.replyLockId) reasons.push(`replyLockId still set: ${conv.replyLockId}`);
          if (scenario.expectOk) {
            if (conv.processingStep !== 'completed') reasons.push(`processingStep=${conv.processingStep}`);
            if (conv.lastError) reasons.push(`lastError=${conv.lastError}`);
            if (conv.lastErrorCode) reasons.push(`lastErrorCode=${conv.lastErrorCode}`);
            if (conv.autoReplyRetries !== undefined) reasons.push(`autoReplyRetries=${conv.autoReplyRetries}`);
            if (conv.autoReplyNextAttemptAt) reasons.push(`autoReplyNextAttemptAt=${conv.autoReplyNextAttemptAt}`);
          } else {
            if (conv.processingStep !== 'failed') reasons.push(`processingStep=${conv.processingStep}`);
            if (conv.lastErrorCode !== 'ai_provider_failed') {
              reasons.push(`lastErrorCode=${conv.lastErrorCode}, expected ai_provider_failed`);
            }
            if (!conv.lastError || !conv.lastError.includes(scenario.aiError)) {
              reasons.push(`lastError does not contain actual reason "${scenario.aiError}": ${conv.lastError}`);
            }
            if (conv.autoReplyRetries !== 3) reasons.push(`autoReplyRetries=${conv.autoReplyRetries}, expected 3`);
            if (conv.autoReplyNextAttemptAt) reasons.push(`autoReplyNextAttemptAt still set: ${conv.autoReplyNextAttemptAt}`);
          }
        }
      } catch (err) {
        reasons.push(`exception: ${err instanceof Error ? err.message : String(err)}`);
      }

      if (reasons.length === 0) {
        counts[scenario.name].pass += 1;
      } else {
        counts[scenario.name].fail += 1;
        failures.push({ run, scenario: scenario.name, reasons });
      }

      if (REAL_TIMING) {
        const runSec = ((Date.now() - runStartedAt) / 1000).toFixed(1);
        const status = reasons.length === 0 ? 'PASS' : `FAIL (${reasons.join(' | ')})`;
        console.log(`run ${run + 1}/${TOTAL_RUNS} [${scenario.name}] ${status} in ${runSec}s (aiCalls=${state.aiCalls}, sends=${state.sends})`);
      } else if ((run + 1) % 100 === 0) {
        const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
        console.log(`progress: ${run + 1}/${TOTAL_RUNS} runs, failures=${failures.length}, elapsed=${elapsed}s`);
      }
    }
  } finally {
    await waitForIdle(2000).catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log('\n=== Messenger auto-reply stress summary ===');
  for (const key of Object.keys(SCENARIOS) as ScenarioName[]) {
    console.log(`${key}: pass=${counts[key].pass} fail=${counts[key].fail}`);
  }
  console.log(
    `timing: ${REAL_TIMING ? 'real (watchdog 8000ms, retry delays 4000/10000/20000ms)' : `short (watchdog ${WATCHDOG_MS}ms, retry delays ${RETRY_DELAYS_MS}ms)`}`
  );
  console.log(`total: ${TOTAL_RUNS}, pass=${TOTAL_RUNS - failures.length}, fail=${failures.length}, elapsed=${elapsed}s`);
  for (const failure of failures.slice(0, 15)) {
    console.log(`- run ${failure.run} [${failure.scenario}]: ${failure.reasons.join(' | ')}`);
  }
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
