import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { workerApp } from '../worker/app';
import { saveChannelCredentials, setChannelAiAutoReply } from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { saveMetaPlatformConfig } from './metaConfigManager';
import {
  getBusinessMessengerInbox,
  upsertStoreContext,
  type SyncedStoreContext,
} from './messengerService';
import { resetPlatformAiForTest, upsertAdminPlatformProvider } from './platformAiManager';
import { resetMessengerServiceForTest } from './messengerService';
import { activateSubscriptionManual, registerOrUpdateBusiness } from './superAdminSystem';
import type { AiSettings, BusinessKnowledge, Product } from '../shared/types';

test('Worker webhook: stores the message, defers the AI reply to the internal task, and sends it', async () => {
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  const prevWatchdog = process.env['MESSENGER_REPLY_WATCHDOG_MS'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  process.env['MESSENGER_REPLY_WATCHDOG_MS'] = '60';
  const originalFetch = globalThis.fetch;
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  resetMessengerServiceForTest();

  const bizId = `biz_defer_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const pageId = `page_defer_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const psid = 'psid_defer_customer';
  const appSecret = 'defer_test_meta_secret_123456';
  const sentMessages: { recipient?: { id?: string }; message?: { text?: string } }[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/api/internal/messenger/process-reply')) {
      // Dispatch the internal task to the same Worker app, like the live Worker does.
      return workerApp.request(url, init);
    }
    if (url.includes('integrate.api.nvidia.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'أهلا بك، الرد التلقائي يعمل.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        sentMessages.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ message_id: `m_defer_${sentMessages.length}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Deferred Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    await saveMetaPlatformConfig({
      appId: '123456789012345',
      appSecret,
      webhookVerifyToken: 'defer_verify_token',
      graphApiVersion: 'v21.0',
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'uid_defer_admin',
    });
    await registerOrUpdateBusiness({
      id: bizId,
      ownerId: `uid_${bizId}`,
      ownerEmail: 'defer@example.com',
      name: 'Deferred Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });
    await activateSubscriptionManual({
      businessId: bizId,
      planId: 'pro',
      durationDays: 30,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'uid_defer_super',
    });
    await saveChannelCredentials(bizId, 'messenger', {
      ownerUid: `uid_${bizId}`,
      pageOrPhoneId: pageId,
      accountName: 'Deferred Page',
      accessToken: 'EAAB_DEFER_MOCK_TOKEN_123',
      webhookVerified: true,
    });
    await setChannelAiAutoReply(bizId, 'messenger', true);

    const now = new Date().toISOString();
    const product: Product = {
      id: 'prod_defer',
      businessId: bizId,
      name: 'ساعة ذكية',
      description: 'Smart watch',
      sku: 'WATCH-D1',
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
      businessName: 'Deferred Store',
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
      businessName: 'Deferred Store',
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
      name: 'NVIDIA Defer Test',
      selectedModel: 'meta/llama-3.3-70b-instruct',
      apiKey: 'nvapi-defer-test-key-123456',
      priority: 1,
      enabled: true,
    });
    assert.equal(provider.ok, true, provider.error);

    const payload = JSON.stringify({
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
              message: { mid: `m_defer_first_${Date.now()}`, text: 'سلام، واش عندكم؟' },
            },
          ],
        },
      ],
    });
    const digest = crypto.createHmac('sha256', appSecret).update(payload).digest('hex');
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
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      processedMessages: number;
      deferredReplies?: number;
      aiRepliesSent: number;
    };
    assert.equal(json.processedMessages, 1);
    assert.equal(json.deferredReplies, 1);
    assert.equal(json.aiRepliesSent, 0);

    await Promise.all(pending);

    assert.equal(sentMessages.length, 1, 'The deferred task must send the AI reply');
    assert.equal(sentMessages[0].message?.text, 'أهلا بك، الرد التلقائي يعمل.');
    const inbox = await getBusinessMessengerInbox(bizId);
    const conv = inbox.conversations[0];
    assert.ok(conv.messages.some((m) => m.senderType === 'ai' && m.deliveryStatus === 'sent'));
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
    if (prevWatchdog === undefined) delete process.env['MESSENGER_REPLY_WATCHDOG_MS'];
    else process.env['MESSENGER_REPLY_WATCHDOG_MS'] = prevWatchdog;
  }
});
