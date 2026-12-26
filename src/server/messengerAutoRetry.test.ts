import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { workerApp } from '../worker/app';
import { saveChannelCredentials, setChannelAiAutoReply } from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { saveMetaPlatformConfig } from './metaConfigManager';
import {
  getBusinessMessengerInbox,
  isMessengerSubrequestLimitError,
  processMessengerReplyTask,
  selectMessengerAutoReplyCandidate,
  upsertStoreContext,
  type SyncedStoreContext,
} from './messengerService';
import { resetPlatformAiForTest, upsertAdminPlatformProvider } from './platformAiManager';
import { resetMessengerServiceForTest } from './messengerService';
import { activateSubscriptionManual, registerOrUpdateBusiness } from './superAdminSystem';
import type { AiSettings, BusinessKnowledge, Product } from '../shared/types';

const APP_SECRET = 'autoretry_test_meta_secret_123456';
const ENCRYPTION_SECRET = 'test_encryption_secret_min_32_chars_long';

async function setupStore(prefix: string) {
  const bizId = `biz_${prefix}_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const pageId = `page_${prefix}_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  await saveMetaPlatformConfig({
    appId: '123456789012345',
    appSecret: APP_SECRET,
    webhookVerifyToken: 'autoretry_verify_token',
    graphApiVersion: 'v21.0',
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'uid_autoretry_admin',
  });
  await registerOrUpdateBusiness({
    id: bizId,
    ownerId: `uid_${bizId}`,
    ownerEmail: 'autoretry@example.com',
    name: 'Auto Retry Store',
    category: 'Retail',
    language: 'ar',
    currency: 'DZD',
  });
  await activateSubscriptionManual({
    businessId: bizId,
    planId: 'pro',
    durationDays: 30,
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'uid_autoretry_super',
  });
  await saveChannelCredentials(bizId, 'messenger', {
    ownerUid: `uid_${bizId}`,
    pageOrPhoneId: pageId,
    accountName: 'Auto Retry Page',
    accessToken: 'EAAB_AUTORETRY_MOCK_TOKEN_123',
    webhookVerified: true,
  });
  await setChannelAiAutoReply(bizId, 'messenger', true);

  const now = new Date().toISOString();
  const product: Product = {
    id: 'prod_autoretry',
    businessId: bizId,
    name: 'ساعة ذكية',
    description: 'Smart watch',
    sku: 'WATCH-A1',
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
    businessName: 'Auto Retry Store',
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
    businessName: 'Auto Retry Store',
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
    name: 'NVIDIA Auto Retry Test',
    selectedModel: 'meta/llama-3.3-70b-instruct',
    apiKey: 'nvapi-autoretry-test-key-123456',
    priority: 1,
    enabled: true,
  });
  assert.equal(provider.ok, true, provider.error);
  return { bizId, pageId };
}

function buildPayload(pageId: string, mid: string, text: string): string {
  return JSON.stringify({
    object: 'page',
    entry: [
      {
        id: pageId,
        time: Date.now(),
        messaging: [
          {
            sender: { id: 'psid_autoretry_customer' },
            recipient: { id: pageId },
            timestamp: Date.now(),
            message: { mid, text },
          },
        ],
      },
    ],
  });
}

async function postSignedWebhook(payload: string) {
  const digest = crypto.createHmac('sha256', APP_SECRET).update(payload).digest('hex');
  const pending: Promise<unknown>[] = [];
  const res = await workerApp.request(
    'http://localhost/api/webhooks/messenger',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': `sha256=${digest}`,
      },
      body: payload,
    },
    undefined,
    {
      waitUntil: (task: Promise<unknown>) => {
        pending.push(task);
      },
      passThroughOnException: () => {},
      props: {},
    }
  );
  return { res, pending };
}

test('Auto retry: failed deferred task retries automatically, sends once, and clears the error', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  const prevWatchdog = process.env['MESSENGER_REPLY_WATCHDOG_MS'];
  const prevDelays = process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = ENCRYPTION_SECRET;
  process.env['MESSENGER_REPLY_WATCHDOG_MS'] = '200';
  process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'] = '25,25';
  const originalFetch = globalThis.fetch;
  resetPlatformAiForTest();
  resetMessengerServiceForTest();
  resetInMemoryServerStoreForTest();

  let aiCalls = 0;
  let sends = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/api/internal/messenger/process-reply')) {
      return workerApp.request(url, init);
    }
    if (url.includes('integrate.api.nvidia.com')) {
      aiCalls += 1;
      if (aiCalls === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'Temporary provider outage' } }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'أهلا بك، الرد التلقائي يعمل.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        sends += 1;
        return new Response(JSON.stringify({ message_id: `m_autoretry_${sends}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Auto Retry Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore('retry');
    const { res, pending } = await postSignedWebhook(
      buildPayload(pageId, `m_autoretry_${Date.now()}`, 'سلام، واش عندكم؟')
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as { processedMessages: number; deferredReplies?: number };
    assert.equal(json.processedMessages, 1);
    assert.equal(json.deferredReplies, 1);

    await Promise.all(pending);

    assert.equal(aiCalls, 2, 'The first failure must trigger one automatic retry');
    assert.equal(sends, 1, 'The automatic retry must send exactly one reply');
    const inbox = await getBusinessMessengerInbox(bizId);
    const conv = inbox.conversations[0];
    const aiSent = conv.messages.filter(
      (m) => m.senderType === 'ai' && m.deliveryStatus === 'sent'
    );
    assert.equal(aiSent.length, 1);
    assert.equal(conv.lastError, undefined);
    assert.equal(conv.lastErrorCode, undefined);
    assert.equal(conv.processingStep, 'completed');
    assert.equal(conv.autoReplyRetries, undefined);
    assert.equal(conv.autoReplyNextAttemptAt, undefined);

    // A late watchdog task must not duplicate the sent reply.
    const lateResult = await processMessengerReplyTask({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'http://localhost',
      attempt: 1,
      kind: 'watchdog',
      scheduleTask: () => {
        throw new Error('A replied conversation must not schedule another retry');
      },
    });
    assert.equal(lateResult.ok, true);
    assert.equal(lateResult.alreadyReplied, true);
    assert.equal(lateResult.scheduled, undefined);
    assert.equal(sends, 1, 'Late watchdog must not send a duplicate reply');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
    if (prevWatchdog === undefined) delete process.env['MESSENGER_REPLY_WATCHDOG_MS'];
    else process.env['MESSENGER_REPLY_WATCHDOG_MS'] = prevWatchdog;
    if (prevDelays === undefined) delete process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'];
    else process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'] = prevDelays;
  }
});

test('Auto retry: subrequest limit failure stays visible and never drops the pending retry', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  const prevWatchdog = process.env['MESSENGER_REPLY_WATCHDOG_MS'];
  const prevDelays = process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = ENCRYPTION_SECRET;
  process.env['MESSENGER_REPLY_WATCHDOG_MS'] = '10';
  process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'] = '10,10,10';
  const originalFetch = globalThis.fetch;
  resetPlatformAiForTest();
  resetMessengerServiceForTest();
  resetInMemoryServerStoreForTest();

  assert.equal(isMessengerSubrequestLimitError('Too many subrequests.'), true);
  assert.equal(isMessengerSubrequestLimitError('Provider down'), false);

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/api/internal/messenger/process-reply')) {
      return workerApp.request(url, init);
    }
    if (url.includes('integrate.api.nvidia.com')) {
      return new Response(
        JSON.stringify({ error: { message: 'Too many subrequests.' } }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      return new Response(JSON.stringify({ name: 'Limit Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore('sublimit');
    const { res, pending } = await postSignedWebhook(
      buildPayload(pageId, `m_sublimit_${Date.now()}`, 'سلام')
    );
    assert.equal(res.status, 200);
    await Promise.all(pending);

    const inbox = await getBusinessMessengerInbox(bizId);
    const conv = inbox.conversations[0];
    assert.equal(conv.lastErrorCode, 'ai_provider_failed');
    assert.match(conv.lastError || '', /Too many subrequests\./);
    assert.equal(conv.processingStep, 'failed');
    assert.equal(conv.autoReplyRetries, 3);
    assert.equal(conv.autoReplyNextAttemptAt, undefined);

    // Now simulate a failure whose scheduling request also fails (subrequest limit).
    const conv2Inbox = await getBusinessMessengerInbox(bizId);
    const conv2 = conv2Inbox.conversations[0];
    conv2.messages.push({
      id: `msg_customer_${Date.now()}`,
      businessId: bizId,
      conversationId: conv2.id,
      senderType: 'customer',
      text: 'واش عندكم؟',
      deliveryStatus: 'sent',
      createdAt: new Date().toISOString(),
    });
    conv2.messages.push({
      id: `msg_ai_failed_${Date.now()}`,
      businessId: bizId,
      conversationId: conv2.id,
      senderType: 'ai',
      text: 'failed',
      deliveryStatus: 'failed',
      createdAt: new Date().toISOString(),
    });
    const result = await processMessengerReplyTask({
      businessId: bizId,
      conversationId: conv2.id,
      origin: 'http://localhost',
      attempt: 0,
      kind: 'reply',
      scheduleTask: () => {
        throw new Error('Too many subrequests.');
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.scheduled, undefined);
    assert.equal(result.retryable, true);
    assert.equal(conv2.processingStep, 'auto_retry_scheduled');
    assert.match(conv2.lastError || '', /Too many subrequests\./);
    const dueAt = Date.parse(conv2.autoReplyNextAttemptAt || '');
    assert.ok(Number.isFinite(dueAt), 'The pending retry must stay scheduled for the sweep');
    const candidate = selectMessengerAutoReplyCandidate(conv2, dueAt + 1);
    assert.deepEqual(candidate, { attempt: 1 });
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
    if (prevWatchdog === undefined) delete process.env['MESSENGER_REPLY_WATCHDOG_MS'];
    else process.env['MESSENGER_REPLY_WATCHDOG_MS'] = prevWatchdog;
    if (prevDelays === undefined) delete process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'];
    else process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'] = prevDelays;
  }
});

test('Auto retry: dropped reply task is recovered by the watchdog, stops after 3 retries, and keeps the failure reason', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  const prevWatchdog = process.env['MESSENGER_REPLY_WATCHDOG_MS'];
  const prevDelays = process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = ENCRYPTION_SECRET;
  process.env['MESSENGER_REPLY_WATCHDOG_MS'] = '30';
  process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'] = '15,15';
  const originalFetch = globalThis.fetch;
  resetPlatformAiForTest();
  resetMessengerServiceForTest();
  resetInMemoryServerStoreForTest();

  let aiCalls = 0;
  let sends = 0;
  let droppedReplyTasks = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/api/internal/messenger/process-reply')) {
      const body = JSON.parse(String(init?.body || '{}')) as { kind?: string; attempt?: number };
      if (body.kind !== 'watchdog' && Number(body.attempt || 0) === 0) {
        // Simulate the host dropping the first deferred reply task.
        droppedReplyTasks += 1;
        return new Response(JSON.stringify({ ok: false, error: 'dropped' }), { status: 502 });
      }
      return workerApp.request(url, init);
    }
    if (url.includes('integrate.api.nvidia.com')) {
      aiCalls += 1;
      return new Response(
        JSON.stringify({ error: { message: 'Provider down for retry test' } }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        sends += 1;
        return new Response(JSON.stringify({ message_id: `m_should_not_send_${sends}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Down Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore('watchdog');
    const { res, pending } = await postSignedWebhook(
      buildPayload(pageId, `m_autoretry_wd_${Date.now()}`, 'سلام، واش السعر؟')
    );
    assert.equal(res.status, 200);
    await Promise.all(pending);

    assert.equal(droppedReplyTasks, 1, 'The first reply task must be dropped');
    assert.equal(aiCalls, 3, 'Watchdog plus bounded retries must try 3 times');
    assert.equal(sends, 0, 'No reply must be sent while the provider fails');

    const inbox = await getBusinessMessengerInbox(bizId);
    const conv = inbox.conversations[0];
    assert.equal(conv.messages.some((m) => m.senderType === 'ai' && m.deliveryStatus === 'sent'), false);
    assert.equal(conv.processingStep, 'failed');
    assert.equal(conv.lastErrorCode, 'ai_provider_failed');
    assert.match(conv.lastError || '', /فشل مزود الذكاء الاصطناعي/);
    assert.match(conv.lastError || '', /Provider down for retry test/);
    assert.equal(conv.autoReplyRetries, 3);
    assert.equal(conv.autoReplyNextAttemptAt, undefined);
    assert.equal(conv.replyLockId, undefined);

    // No further attempt is scheduled after the retry cap.
    const afterCap = await processMessengerReplyTask({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'http://localhost',
      attempt: 4,
      kind: 'watchdog',
      scheduleTask: () => {
        throw new Error('Retries past the cap must not be scheduled');
      },
    });
    assert.equal(afterCap.ok, false);
    assert.equal(afterCap.exhausted, true);
    assert.equal(afterCap.scheduled, undefined);
    assert.equal(aiCalls, 3, 'No extra AI call after the retry cap');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
    if (prevWatchdog === undefined) delete process.env['MESSENGER_REPLY_WATCHDOG_MS'];
    else process.env['MESSENGER_REPLY_WATCHDOG_MS'] = prevWatchdog;
    if (prevDelays === undefined) delete process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'];
    else process.env['MESSENGER_AUTO_RETRY_DELAYS_MS'] = prevDelays;
  }
});

test('Auto retry: a watchdog cannot repeat an attempt that is already queued', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  const prevWatchdog = process.env['MESSENGER_REPLY_WATCHDOG_MS'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = ENCRYPTION_SECRET;
  process.env['MESSENGER_REPLY_WATCHDOG_MS'] = '60';
  const originalFetch = globalThis.fetch;
  resetPlatformAiForTest();
  resetMessengerServiceForTest();
  resetInMemoryServerStoreForTest();

  let aiCalls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/api/internal/messenger/process-reply')) {
      // Simulate the host dropping both queued tasks.
      return new Response(JSON.stringify({ ok: false, error: 'dropped' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('integrate.api.nvidia.com')) {
      aiCalls += 1;
      return new Response(
        JSON.stringify({ error: { message: 'Provider down for queue race test' } }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      return new Response(JSON.stringify({ name: 'Queued Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore('queued');
    const { res, pending } = await postSignedWebhook(
      buildPayload(pageId, `m_queued_${Date.now()}`, 'سلام')
    );
    assert.equal(res.status, 200);
    await Promise.all(pending);

    const inbox = await getBusinessMessengerInbox(bizId);
    const conv = inbox.conversations[0];
    // Attempt 0 and attempt 1 already failed, so attempt 2 is now queued.
    conv.autoReplyRetries = 2;
    conv.autoReplyNextAttemptAt = new Date(Date.now() + 10).toISOString();
    conv.processingStep = 'auto_retry_scheduled';

    const stale = await processMessengerReplyTask({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'http://localhost',
      attempt: 1,
      kind: 'watchdog',
      scheduleTask: () => {
        throw new Error('A stale watchdog attempt must not schedule anything');
      },
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.skipped, true);
    assert.equal(stale.scheduled, undefined);
    assert.equal(aiCalls, 0, 'A stale watchdog attempt must not call the AI');
    assert.equal(conv.autoReplyRetries, 2, 'The queued attempt must stay armed');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
    if (prevWatchdog === undefined) delete process.env['MESSENGER_REPLY_WATCHDOG_MS'];
    else process.env['MESSENGER_REPLY_WATCHDOG_MS'] = prevWatchdog;
  }
});

test('Consecutive Messenger messages 3 seconds apart are both answered with no duplicate (self-fetch 522 fallback)', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  const prevWatchdog = process.env['MESSENGER_REPLY_WATCHDOG_MS'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = ENCRYPTION_SECRET;
  process.env['MESSENGER_REPLY_WATCHDOG_MS'] = '80';
  const originalFetch = globalThis.fetch;
  resetPlatformAiForTest();
  resetMessengerServiceForTest();
  resetInMemoryServerStoreForTest();

  let aiCalls = 0;
  let sends = 0;
  let internalFetches = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/api/internal/messenger/process-reply')) {
      internalFetches += 1;
      // Production host: Worker self-fetch to its own public origin gets a fast 522.
      return new Response('error code: 522\n', { status: 522 });
    }
    if (url.includes('integrate.api.nvidia.com')) {
      aiCalls += 1;
      const call = aiCalls;
      if (call === 1) await new Promise((resolve) => setTimeout(resolve, 3600));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: `رد تجريبي رقم ${call}` } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        sends += 1;
        return new Response(JSON.stringify({ message_id: `m_consecutive_${sends}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Consecutive Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore('consecutive');
    const first = await postSignedWebhook(
      buildPayload(pageId, `m_consec_1_${Date.now()}`, 'سلام، واش عندكم؟')
    );
    assert.equal(first.res.status, 200);
    // Second customer message arrives exactly 3 seconds later, while reply 1 is still generating.
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const second = await postSignedWebhook(
      buildPayload(pageId, `m_consec_2_${Date.now()}`, 'شكرا، واش السعر؟')
    );
    assert.equal(second.res.status, 200);

    await Promise.all([...first.pending, ...second.pending]);

    assert.equal(internalFetches, 2, 'Both webhooks hit the self-fetch 522 fallback');
    assert.equal(aiCalls, 2, 'Both customer messages must be answered');
    assert.equal(sends, 2, 'Exactly one reply per customer message, no duplicate');
    const inbox = await getBusinessMessengerInbox(bizId);
    const conv = inbox.conversations[0];
    const customers = conv.messages.filter((m) => m.senderType === 'customer');
    const aiSent = conv.messages.filter((m) => m.senderType === 'ai' && m.deliveryStatus === 'sent');
    assert.equal(customers.length, 2);
    assert.equal(aiSent.length, 2);
    for (const customer of customers) {
      const index = conv.messages.findIndex((m) => m.id === customer.id);
      const repliedAfter = conv.messages
        .slice(index + 1)
        .some((m) => m.senderType === 'ai' && m.deliveryStatus === 'sent');
      assert.equal(repliedAfter, true, 'Every customer message must have a reply after it');
    }
    assert.equal(conv.replyLockId, undefined, 'Reply lock must be released right after sending');
    assert.equal(conv.autoReplyNextAttemptAt, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
    if (prevWatchdog === undefined) delete process.env['MESSENGER_REPLY_WATCHDOG_MS'];
    else process.env['MESSENGER_REPLY_WATCHDOG_MS'] = prevWatchdog;
  }
});
