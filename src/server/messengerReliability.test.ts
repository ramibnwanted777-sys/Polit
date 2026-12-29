import test from 'node:test';
import assert from 'node:assert/strict';
import { workerApp } from '../worker/app';
import { saveChannelCredentials, setChannelAiAutoReply } from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import {
  getBusinessMessengerInbox,
  processMetaMessengerWebhookPayload,
  resetMessengerServiceForTest,
  retryMessengerAiReply,
  upsertStoreContext,
  type SyncedStoreContext,
} from './messengerService';
import { resetPlatformAiForTest, upsertAdminPlatformProvider } from './platformAiManager';
import { setWorkerEnv } from './runtimeEnv';
import {
  activateSubscriptionManual,
  registerOrUpdateBusiness,
} from './superAdminSystem';
import type { AiSettings, BusinessKnowledge, Product } from '../shared/types';

function makeProduct(businessId: string, id: string, imageUrl: string): Product {
  const now = new Date().toISOString();
  return {
    id,
    businessId,
    name: 'ساعة ذكية',
    description: 'Smart watch',
    sku: `SKU-${id}`,
    category: 'Electronics',
    price: 7500,
    stockQuantity: 5,
    available: true,
    sizes: [],
    colors: ['black'],
    imageUrl,
    createdAt: now,
    updatedAt: now,
  };
}

function makeContext(businessId: string, products: Product[]): SyncedStoreContext {
  const now = new Date().toISOString();
  const knowledge: BusinessKnowledge = {
    businessId,
    businessName: 'MOZAIK Reliability Store',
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
    businessId,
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
  return {
    businessId,
    ownerUid: `uid_${businessId}`,
    businessName: knowledge.businessName,
    language: 'ar',
    products,
    knowledge,
    aiSettings,
    deliveryAreas: [],
    updatedAt: now,
  };
}

function buildPayload(pageId: string, mid: string, text: string) {
  return {
    object: 'page',
    entry: [
      {
        id: pageId,
        time: Date.now(),
        messaging: [
          {
            sender: { id: 'psid_reliability_customer' },
            recipient: { id: pageId },
            timestamp: Date.now(),
            message: { mid, text },
          },
        ],
      },
    ],
  };
}

async function setupStore(opts: { activate: boolean; imageUrl?: string }) {
  resetPlatformAiForTest();
  resetMessengerServiceForTest();
  const bizId = `biz_rel_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const pageId = `page_rel_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  await registerOrUpdateBusiness({
    id: bizId,
    ownerId: `uid_${bizId}`,
    ownerEmail: 'rel@example.com',
    name: 'MOZAIK Reliability Store',
    category: 'Retail',
    language: 'ar',
    currency: 'DZD',
  });
  if (opts.activate) {
    await activateSubscriptionManual({
      businessId: bizId,
      planId: 'pro',
      durationDays: 30,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'uid_super_rel',
    });
  }
  await saveChannelCredentials(bizId, 'messenger', {
    ownerUid: `uid_${bizId}`,
    pageOrPhoneId: pageId,
    accountName: 'MOZAIK Reliability Page',
    accessToken: 'EAAB_RELIABILITY_MOCK_TOKEN_123',
    webhookVerified: true,
  });
  await setChannelAiAutoReply(bizId, 'messenger', true);
  const product = makeProduct(
    bizId,
    `prod_rel_${Date.now()}`,
    opts.imageUrl || 'https://cdn.example.com/watch.jpg'
  );
  await upsertStoreContext(makeContext(bizId, [product]));
  const provider = await upsertAdminPlatformProvider({
    providerId: 'nvidia',
    name: 'NVIDIA Reliability Test',
    selectedModel: 'meta/llama-3.3-70b-instruct',
    apiKey: 'nvapi-reliability-test-key-123456',
    priority: 1,
    enabled: true,
  });
  assert.equal(provider.ok, true, provider.error);
  return { bizId, pageId, product };
}

test('Messenger webhook returns fast with waitUntil; text message is not saved with imageUrl; failed image records Meta real error', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  let imageRejected = true;
  const sentBodies: Array<{ recipient?: { id?: string }; message?: { text?: string; attachment?: unknown } }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'تفضل، هذي ساعة ذكية من الكتالوج.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as (typeof sentBodies)[number];
        sentBodies.push(body);
        if (body.message?.attachment && imageRejected) {
          return new Response(
            JSON.stringify({
              error: { code: 100, message: 'Invalid parameter: image URL is not reachable' },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ message_id: `m_out_${sentBodies.length}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Reliability Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore({ activate: true });

    // 1. Background mode: process returns before the AI reply is generated/sent.
    const backgroundTasks: Promise<unknown>[] = [];
    const firstSummary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, `m_rel_bg_${Date.now()}`, 'وريني صورة ساعة ذكية'),
      {
        origin: 'https://shop.example.com',
        waitUntil: (task) => {
          backgroundTasks.push(task);
        },
      }
    );
    assert.equal(firstSummary.processedMessages, 1);
    assert.equal(firstSummary.aiRepliesSent, 0, 'Reply must run in background, not inline');
    assert.equal(backgroundTasks.length, 1, 'Reply work must be handed to waitUntil');
    await Promise.all(backgroundTasks);
    let inbox = await getBusinessMessengerInbox(bizId);
    let conv = inbox.conversations[0];
    const aiText = conv.messages.find(
      (m) => m.senderType === 'ai' && m.deliveryStatus === 'sent' && m.text.includes('ساعة ذكية')
    );
    assert.ok(aiText, 'AI text must be sent');
    assert.equal(aiText?.imageUrl, undefined, 'Text message must not be saved with imageUrl');
    const failedImage = conv.messages.find((m) => m.deliveryStatus === 'failed');
    assert.ok(failedImage, 'Rejected image must be recorded as failed');
    assert.equal(failedImage?.imageUrl, undefined, 'Rejected image must not be recorded as an image');
    assert.match(failedImage?.deliveryError || '', /image URL is not reachable/);
    assert.equal(conv.lastErrorCode, 'image_send_failed');
    assert.match(conv.lastError || '', /صورة المنتج/);
    assert.match(conv.lastError || '', /image URL is not reachable/, 'Must show Meta real error');

    // 2. Image accepted: image recorded with imageUrl only after Meta accepts it.
    imageRejected = false;
    const secondSummary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, `m_rel_ok_${Date.now()}`, 'وريني صورة ساعة ذكية'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(secondSummary.aiRepliesSent, 1, secondSummary.errors.join('; '));
    assert.equal(secondSummary.errors.length, 0);
    inbox = await getBusinessMessengerInbox(bizId);
    conv = inbox.conversations[0];
    const imageMsg = [...conv.messages]
      .reverse()
      .find((m) => m.imageUrl && m.deliveryStatus === 'sent');
    assert.ok(imageMsg, 'Accepted image must be recorded with imageUrl');
    assert.equal(imageMsg?.imageUrl, 'https://cdn.example.com/watch.jpg');
    const latestAiText = [...conv.messages]
      .reverse()
      .find((m) => m.senderType === 'ai' && m.text.includes('ساعة ذكية'));
    assert.equal(latestAiText?.imageUrl, undefined);
    assert.equal(conv.lastError, undefined);
    assert.equal(conv.lastErrorCode, undefined);

    // 3. Media endpoint is public and returns data-URL product images over HTTPS path.
    const dataUrlStore = await setupStore({
      activate: true,
      imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    const imageRes = await workerApp.request(
      `http://localhost/api/media/product-image/${dataUrlStore.bizId}/${dataUrlStore.product.id}`
    );
    assert.equal(imageRes.status, 200);
    assert.equal(imageRes.headers.get('content-type'), 'image/png');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('Inactive subscription blocks the AI reply with an Arabic pending_payment reason, then retry works after activation', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  let providerCalls = 0;
  let sends = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      providerCalls += 1;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'أهلا بك، كيف نساعدك؟' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        sends += 1;
        return new Response(JSON.stringify({ message_id: `m_out_sub_${sends}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Pending Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore({ activate: false });
    const summary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, `m_rel_sub_${Date.now()}`, 'سلام، واش عندكم؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(summary.aiRepliesSkipped, 1);
    assert.equal(summary.aiRepliesSent, 0);
    assert.equal(providerCalls, 0, 'No AI provider call when subscription is inactive');
    let inbox = await getBusinessMessengerInbox(bizId);
    let conv = inbox.conversations[0];
    assert.equal(conv.lastErrorCode, 'subscription_pending_payment');
    assert.match(conv.lastError || '', /اشتراك المتجر بانتظار الدفع/);
    assert.match(conv.lastError || '', /pending payment/);
    assert.equal(conv.messages.some((m) => m.senderType === 'ai'), false);

    // Super Admin activates the store; the retry button path now succeeds once.
    await activateSubscriptionManual({
      businessId: bizId,
      planId: 'pro',
      durationDays: 30,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'uid_super_rel',
    });
    const retry = await retryMessengerAiReply({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'https://shop.example.com',
    });
    assert.equal(retry.ok, true, retry.error);
    assert.equal(sends, 1);
    inbox = await getBusinessMessengerInbox(bizId);
    conv = inbox.conversations[0];
    assert.equal(conv.lastError, undefined);
    assert.equal(conv.lastErrorCode, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('Failed text send is not shown as sent and retry sends once without duplicates', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  let textSendFails = true;
  let successfulSends = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'أهلا بك! السعر 7500 دج.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        if (textSendFails) {
          return new Response(
            JSON.stringify({ error: { code: 1, message: 'Temporary Meta outage' } }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
          );
        }
        successfulSends += 1;
        return new Response(JSON.stringify({ message_id: `m_out_ok_${successfulSends}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Outage Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore({ activate: true });
    const summary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, `m_rel_fail_${Date.now()}`, 'سلام، واش السعر؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(summary.aiRepliesSent, 0);
    assert.equal(successfulSends, 0);

    let inbox = await getBusinessMessengerInbox(bizId);
    let conv = inbox.conversations[0];
    const failedAi = conv.messages.find((m) => m.senderType === 'ai');
    assert.equal(failedAi?.deliveryStatus, 'failed');
    assert.equal(failedAi?.imageUrl, undefined);
    assert.match(failedAi?.deliveryError || '', /Temporary Meta outage/);
    assert.equal(conv.lastMessage, 'سلام، واش السعر؟', 'Failed text must not replace lastMessage as sent');
    assert.equal(conv.lastErrorCode, 'meta_send_failed');
    assert.match(conv.lastError || '', /رفضت Meta/);
    assert.match(conv.lastError || '', /Temporary Meta outage/);
    assert.equal(conv.messages.some((m) => m.imageUrl), false);

    textSendFails = false;
    const retry = await retryMessengerAiReply({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'https://shop.example.com',
    });
    assert.equal(retry.ok, true, retry.error);
    assert.equal(successfulSends, 1);
    const retryAgain = await retryMessengerAiReply({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'https://shop.example.com',
    });
    assert.equal(retryAgain.alreadyReplied, true);
    assert.equal(successfulSends, 1, 'Retry must not duplicate the sent reply');
    inbox = await getBusinessMessengerInbox(bizId);
    conv = inbox.conversations[0];
    assert.equal(conv.lastError, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('AI provider failure keeps the message retryable with Arabic reason and retry sends once', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  let providerFails = true;
  let sends = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      if (providerFails) {
        return new Response(
          JSON.stringify({ error: { message: 'Invalid API key provided' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'تم توليد الرد بعد إعادة المحاولة.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        sends += 1;
        return new Response(JSON.stringify({ message_id: `m_out_ai_${sends}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Retry Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const { bizId, pageId } = await setupStore({ activate: true });
    const summary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, `m_rel_aifail_${Date.now()}`, 'سلام، واش عندكم؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(summary.aiRepliesSent, 0);
    let inbox = await getBusinessMessengerInbox(bizId);
    let conv = inbox.conversations[0];
    assert.equal(conv.lastErrorCode, 'ai_provider_failed');
    assert.match(conv.lastError || '', /فشل مزود الذكاء الاصطناعي/);
    assert.match(conv.lastError || '', /rejected the API key/);
    assert.equal(conv.messages[conv.messages.length - 1]?.senderType, 'customer');
    assert.equal(sends, 0);

    providerFails = false;
    const retry = await retryMessengerAiReply({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'https://shop.example.com',
    });
    assert.equal(retry.ok, true, retry.error);
    assert.equal(sends, 1);
    const retryAgain = await retryMessengerAiReply({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'https://shop.example.com',
    });
    assert.equal(retryAgain.alreadyReplied, true);
    assert.equal(sends, 1);
    inbox = await getBusinessMessengerInbox(bizId);
    conv = inbox.conversations[0];
    assert.equal(conv.lastError, undefined);
    assert.equal(conv.lastErrorCode, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('Subrequest budget: one Messenger reply with 3 product images stays under 40 subrequests', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  let subrequests = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    subrequests += 1;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'تفضل، هذي ساعة ذكية من الكتالوج.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        return new Response(JSON.stringify({ message_id: `m_sub_${subrequests}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Subrequest Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const now = new Date().toISOString();
    resetMessengerServiceForTest();
    const bizId2 = `biz_sub_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const pageId2 = `page_sub_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    await registerOrUpdateBusiness({
      id: bizId2,
      ownerId: `uid_${bizId2}`,
      ownerEmail: 'sub@example.com',
      name: 'MOZAIK Sub Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });
    await activateSubscriptionManual({
      businessId: bizId2,
      planId: 'pro',
      durationDays: 30,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'uid_super_sub',
    });
    await saveChannelCredentials(bizId2, 'messenger', {
      ownerUid: `uid_${bizId2}`,
      pageOrPhoneId: pageId2,
      accountName: 'MOZAIK Sub Page',
      accessToken: 'EAAB_SUB_MOCK_TOKEN_123',
      webhookVerified: true,
    });
    await setChannelAiAutoReply(bizId2, 'messenger', true);
    const gProduct = {
      ...makeProduct(bizId2, `prod_sub_${Date.now()}`, 'https://cdn.example.com/watch.jpg'),
      images: ['https://cdn.example.com/watch2.jpg', 'https://cdn.example.com/watch3.jpg'],
    };
    // Build context using makeContext shape: import not exported, so reconstruct via upsertStoreContext with a cast.
    const ctxObj: any = {
      businessId: bizId2,
      ownerUid: `uid_${bizId2}`,
      businessName: 'MOZAIK Sub Store',
      language: 'ar',
      products: [gProduct],
      knowledge: {
        businessId: bizId2,
        businessName: 'MOZAIK Sub Store',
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
      },
      aiSettings: {
        businessId: bizId2,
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
      },
      deliveryAreas: [],
      updatedAt: now,
    };
    await upsertStoreContext(ctxObj);
    const provider = await upsertAdminPlatformProvider({
      providerId: 'nvidia',
      name: 'NVIDIA Sub Test',
      selectedModel: 'meta/llama-3.3-70b-instruct',
      apiKey: 'nvapi-sub-test-key-123456',
      priority: 1,
      enabled: true,
    });
    assert.equal(provider.ok, true, provider.error);

    const backgroundTasks: Promise<unknown>[] = [];
    const summary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId2, `m_sub_${Date.now()}`, 'وريني صورة ساعة ذكية'),
      {
        origin: 'https://shop.example.com',
        waitUntil: (task) => {
          backgroundTasks.push(task);
        },
      }
    );
    assert.equal(summary.processedMessages, 1);
    await Promise.all(backgroundTasks);

    assert.ok(subrequests <= 40, `subrequests=${subrequests} exceeded 40`);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('Worker runtime: full Messenger reply and image send succeed with process undefined', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  const originalProcess = globalThis.process;
  setWorkerEnv({ API_KEY_ENCRYPTION_SECRET: 'test_encryption_secret_min_32_chars_long', APP_URL: 'https://shop.example.com' });

  let subrequests = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    subrequests += 1;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'تفضل، هذي ساعة ذكية من الكتالوج.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        return new Response(JSON.stringify({ message_id: `m_worker_${subrequests}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Worker Runtime Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  // Simulate the Cloudflare Worker runtime where `process` is not defined.
  (globalThis as { process?: unknown }).process = undefined;

  try {
    const now = new Date().toISOString();
    resetMessengerServiceForTest();
    const bizId = `biz_worker_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const pageId = `page_worker_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    await registerOrUpdateBusiness({
      id: bizId,
      ownerId: `uid_${bizId}`,
      ownerEmail: 'worker@example.com',
      name: 'MOZAIK Worker Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });
    await activateSubscriptionManual({
      businessId: bizId,
      planId: 'pro',
      durationDays: 30,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'uid_super_worker',
    });
    await saveChannelCredentials(bizId, 'messenger', {
      ownerUid: `uid_${bizId}`,
      pageOrPhoneId: pageId,
      accountName: 'MOZAIK Worker Page',
      accessToken: 'EAAB_WORKER_MOCK_TOKEN_123',
      webhookVerified: true,
    });
    await setChannelAiAutoReply(bizId, 'messenger', true);
    const product = makeProduct(bizId, `prod_worker_${Date.now()}`, 'https://cdn.example.com/watch.jpg');
    product.images = ['https://cdn.example.com/watch2.jpg'];
    await upsertStoreContext({
      businessId: bizId,
      ownerUid: `uid_${bizId}`,
      businessName: 'MOZAIK Worker Store',
      language: 'ar',
      products: [product],
      knowledge: makeContext(bizId, [product]).knowledge,
      aiSettings: makeContext(bizId, [product]).aiSettings,
      deliveryAreas: [],
      updatedAt: now,
    });
    const provider = await upsertAdminPlatformProvider({
      providerId: 'nvidia',
      name: 'NVIDIA Worker Test',
      selectedModel: 'meta/llama-3.3-70b-instruct',
      apiKey: 'nvapi-worker-test-key-123456',
      priority: 1,
      enabled: true,
    });
    assert.equal(provider.ok, true, provider.error);

    const backgroundTasks: Promise<unknown>[] = [];
    const summary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, `m_worker_${Date.now()}`, 'وريني صورة ساعة ذكية'),
      {
        origin: 'https://shop.example.com',
        waitUntil: (task) => {
          backgroundTasks.push(task);
        },
      }
    );
    assert.equal(summary.processedMessages, 1);
    await Promise.all(backgroundTasks);

    const inbox = await getBusinessMessengerInbox(bizId);
    const conv = inbox.conversations[0];
    assert.equal(conv.lastErrorCode, undefined, conv.lastError);
    assert.ok(conv.messages.some((m) => m.senderType === 'ai' && m.deliveryStatus === 'sent'));
  } finally {
    (globalThis as { process?: unknown }).process = originalProcess;
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
    setWorkerEnv({});
  }
});
