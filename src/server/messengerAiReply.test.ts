import test from 'node:test';
import assert from 'node:assert/strict';
import { saveChannelCredentials, setChannelAiAutoReply } from './channelAdapters';
import { saveBusinessProviderKey } from './cryptoVault';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import {
  getBusinessMessengerInbox,
  processMetaMessengerWebhookPayload,
  retryMessengerAiReply,
  upsertStoreContext,
  type SyncedStoreContext,
} from './messengerService';
import { resetPlatformAiForTest, upsertAdminPlatformProvider } from './platformAiManager';
import {
  registerOrUpdateBusiness,
  updateSubscriptionStatus,
} from './superAdminSystem';
import type { AiSettings, BusinessKnowledge, Product } from '../shared/types';

interface ProviderCall {
  url: string;
  auth: string;
  body: {
    model?: string;
    messages?: { role: string; content: string }[];
  };
}

function makeStoreContext(businessId: string, product: Product): SyncedStoreContext {
  const now = new Date().toISOString();
  const knowledge: BusinessKnowledge = {
    businessId,
    businessName: 'MOZAIK Test Store',
    description: 'Test store for Messenger replies.',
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
    // Same default as the workspace template for a new store.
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
    products: [product],
    knowledge,
    aiSettings,
    deliveryAreas: [],
    updatedAt: now,
  };
}

test('Messenger AI replies work when channel AI is ON even if workspace aiSettings.enabled is false', async () => {
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;

  const bizId = `biz_ai_${Date.now()}`;
  const pageId = `page_ai_${Date.now()}`;
  const psid = 'psid_customer_1';
  const now = new Date().toISOString();
  const product: Product = {
    id: 'prod_watch',
    businessId: bizId,
    name: 'ساعة ذكية',
    description: 'Smart watch',
    sku: 'WATCH-01',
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

  const providerCalls: ProviderCall[] = [];
  const sentMessages: { recipient?: { id?: string }; message?: { text?: string; attachment?: unknown } }[] = [];
  let providerMode: 'ok' | 'auth_fail' = 'ok';
  let replySeq = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers || {});
    if (url.includes('integrate.api.nvidia.com')) {
      const body = JSON.parse(String(init?.body || '{}')) as ProviderCall['body'];
      providerCalls.push({ url, auth: headers.get('authorization') || '', body });
      if (providerMode === 'auth_fail') {
        return new Response(
          JSON.stringify({ error: { message: 'Invalid API key provided' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'أهلا بك! كيف نساعدك؟' } }],
          usage: { total_tokens: 42 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as (typeof sentMessages)[number];
        sentMessages.push(body);
        replySeq += 1;
        return new Response(JSON.stringify({ message_id: `m_sent_${replySeq}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Karim Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('api.groq.com') && url.includes('/audio/transcriptions')) {
      return new Response(JSON.stringify({ text: 'واش عندكم ساعة ذكية؟' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('cdn.example.com/voice.ogg')) {
      return new Response(new Uint8Array(64).fill(7), {
        status: 200,
        headers: { 'Content-Type': 'audio/ogg' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    await registerOrUpdateBusiness({
      id: bizId,
      ownerId: `uid_${bizId}`,
      ownerEmail: 'ai-test@example.com',
      name: 'MOZAIK Test Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });
    await updateSubscriptionStatus({
      businessId: bizId,
      status: 'active',
      extendDays: 30,
      adminEmail: 'super@example.com',
      adminUid: 'uid_admin',
    });
    await saveChannelCredentials(bizId, 'messenger', {
      ownerUid: `uid_${bizId}`,
      pageOrPhoneId: pageId,
      accountName: 'MOZAIK Page',
      accessToken: 'EAAB_MOCK_PAGE_TOKEN_AI_TEST',
      webhookVerified: true,
    });
    await setChannelAiAutoReply(bizId, 'messenger', true);
    await upsertStoreContext(makeStoreContext(bizId, product));
    await saveBusinessProviderKey(bizId, 'groq', 'gsk_test_key_1234567890');
    const provider = await upsertAdminPlatformProvider({
      providerId: 'nvidia',
      name: 'NVIDIA Test',
      selectedModel: 'meta/llama-3.3-70b-instruct',
      apiKey: 'nvapi-test-key-1234567890',
      priority: 1,
      enabled: true,
    });
    assert.equal(provider.ok, true, provider.error);

    const buildPayload = (mid: string, text?: string, attachmentUrl?: string) => ({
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
              message: {
                mid,
                ...(text ? { text } : {}),
                ...(attachmentUrl
                  ? {
                      attachments: [
                        { type: 'audio', payload: { url: attachmentUrl } },
                      ],
                    }
                  : {}),
              },
            },
          ],
        },
      ],
    });

    // 1. Normal text message -> exactly one AI reply through the NVIDIA endpoint.
    const firstMid = `m_ai_first_${Date.now()}`;
    const first = await processMetaMessengerWebhookPayload(
      buildPayload(firstMid, 'سلام، واش عندكم؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(first.processedMessages, 1);
    assert.equal(first.aiRepliesSent, 1, first.errors.join('; '));
    assert.equal(providerCalls.length, 1);
    assert.equal(providerCalls[0].url, 'https://integrate.api.nvidia.com/v1/chat/completions');
    assert.equal(providerCalls[0].auth, 'Bearer nvapi-test-key-1234567890');
    assert.equal(providerCalls[0].body.model, 'meta/llama-3.3-70b-instruct');
    const systemPrompt = providerCalls[0].body.messages?.[0]?.content || '';
    assert.match(systemPrompt, /ساعة ذكية/, 'System prompt must include the store catalog');
    assert.match(systemPrompt, /7500/, 'System prompt must include the server catalog price');
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].message?.text, 'أهلا بك! كيف نساعدك؟');

    let inbox = await getBusinessMessengerInbox(bizId);
    assert.equal(inbox.conversations.length, 1);
    assert.equal(inbox.conversations[0].lastError, undefined);
    assert.equal(inbox.conversations[0].messages.filter((m) => m.senderType === 'ai').length, 1);

    // 2. Duplicate delivery of the same Meta event -> no second reply or send.
    const duplicate = await processMetaMessengerWebhookPayload(
      buildPayload(firstMid, 'سلام، واش عندكم؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(duplicate.processedMessages, 0);
    assert.equal(duplicate.deduplicatedEvents, 1);
    assert.equal(duplicate.aiRepliesSent, 0);
    assert.equal(providerCalls.length, 1);
    assert.equal(sentMessages.length, 1);

    // 3. Follow-up -> conversation history (previous customer + AI turn) is sent.
    const secondMid = `m_ai_second_${Date.now()}`;
    const followUp = await processMetaMessengerWebhookPayload(
      buildPayload(secondMid, 'واش متوفرة بالأبيض؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(followUp.aiRepliesSent, 1, followUp.errors.join('; '));
    assert.equal(providerCalls.length, 2);
    const followUpMessages = providerCalls[1].body.messages || [];
    assert.ok(
      followUpMessages.some((m) => m.role === 'user' && m.content.includes('سلام، واش عندكم؟')),
      'Follow-up must include earlier customer message'
    );
    assert.ok(
      followUpMessages.some((m) => m.role === 'assistant' && m.content.includes('كيف نساعدك')),
      'Follow-up must include earlier AI reply'
    );

    // 4. Product photo request -> product photo is sent as a Messenger attachment.
    const thirdMid = `m_ai_third_${Date.now()}`;
    const photoRequest = await processMetaMessengerWebhookPayload(
      buildPayload(thirdMid, 'وريني صورة ساعة ذكية'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(photoRequest.aiRepliesSent, 1, photoRequest.errors.join('; '));
    const imageSend = sentMessages.find((m) => Boolean(m.message?.attachment));
    assert.ok(imageSend, 'A product photo attachment must be sent');
    assert.match(JSON.stringify(imageSend), /https:\/\/cdn\.example\.com\/watch\.jpg/);

    // 5. Voice message -> transcribed by Groq mock, stored with transcription, answered by AI.
    const fourthMid = `m_ai_fourth_${Date.now()}`;
    const voice = await processMetaMessengerWebhookPayload(
      buildPayload(fourthMid, undefined, 'https://cdn.example.com/voice.ogg'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(voice.processedMessages, 1);
    assert.equal(voice.aiRepliesSent, 1, voice.errors.join('; '));
    inbox = await getBusinessMessengerInbox(bizId);
    const voiceMsg = inbox.conversations[0].messages.find(
      (m) => m.idempotencyKey === `messenger:mid:${fourthMid}`
    );
    assert.ok(voiceMsg);
    assert.equal(voiceMsg.mediaType, 'audio');
    assert.equal(voiceMsg.transcriptionStatus, 'transcribed');
    assert.match(voiceMsg.transcription || '', /ساعة ذكية/);
    assert.ok(
      (providerCalls.at(-1)?.body.messages || []).some((m) => m.content.includes('واش عندكم ساعة ذكية؟')),
      'Transcribed voice text must reach the AI'
    );

    // 6. Provider failure -> visible in inbox, retry sends once, a second retry does not duplicate.
    providerMode = 'auth_fail';
    const fifthMid = `m_ai_fifth_${Date.now()}`;
    const failed = await processMetaMessengerWebhookPayload(
      buildPayload(fifthMid, 'سلام، واش السعر؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(failed.processedMessages, 1);
    assert.equal(failed.aiRepliesSent, 0);
    assert.match(failed.errors.join('; '), /rejected the API key/i);
    inbox = await getBusinessMessengerInbox(bizId);
    const conv = inbox.conversations[0];
    assert.match(conv.lastError || '', /rejected the API key/i);
    const sentBeforeRetry = sentMessages.length;

    providerMode = 'ok';
    const retry = await retryMessengerAiReply({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'https://shop.example.com',
    });
    assert.equal(retry.ok, true, retry.error);
    assert.equal(sentMessages.length, sentBeforeRetry + 1);
    const retryAgain = await retryMessengerAiReply({
      businessId: bizId,
      conversationId: conv.id,
      origin: 'https://shop.example.com',
    });
    assert.equal(retryAgain.ok, true);
    assert.equal(retryAgain.alreadyReplied, true);
    assert.equal(sentMessages.length, sentBeforeRetry + 1, 'Retry must not send duplicate replies');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});
