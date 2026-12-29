import test from 'node:test';
import assert from 'node:assert/strict';
import { saveChannelCredentials, setChannelAiAutoReply } from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import {
  getBusinessMessengerInbox,
  processMetaMessengerWebhookPayload,
  resetMessengerServiceForTest,
  upsertStoreContext,
  type SyncedStoreContext,
} from './messengerService';
import {
  buildGroundedSystemInstruction,
  resetPlatformAiForTest,
  upsertAdminPlatformProvider,
} from './platformAiManager';
import {
  activateSubscriptionManual,
  registerOrUpdateBusiness,
} from './superAdminSystem';
import {
  buildConversationMemoryPrompt,
  deriveConversationMemory,
} from './conversationMemory';
import {
  isGeneralCatalogQuestion,
  selectRelevantMessengerProducts,
} from '../shared/messengerProductSelection';
import type { AiSettings, BusinessKnowledge, Product } from '../shared/types';

function makeProduct(
  businessId: string,
  overrides: Partial<Product> & Pick<Product, 'id' | 'name' | 'sku'>
): Product {
  const now = new Date().toISOString();
  return {
    businessId,
    description: 'Test product',
    category: 'General',
    price: 1000,
    stockQuantity: 5,
    available: true,
    sizes: [],
    colors: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCatalog(businessId: string): Product[] {
  return [
    makeProduct(businessId, {
      id: 'p_watch',
      name: 'ساعة ذكية',
      sku: 'WATCH-01',
      category: 'Electronics',
      price: 7500,
      stockQuantity: 5,
      imageUrl: 'https://cdn.example.com/watch.jpg',
    }),
    makeProduct(businessId, {
      id: 'p_shoes',
      name: 'حذاء رياضي',
      sku: 'SHOES-02',
      category: 'Fashion',
      price: 4500,
      stockQuantity: 8,
    }),
    makeProduct(businessId, {
      id: 'p_bag',
      name: 'حقيبة ظهر',
      sku: 'BAG-03',
      category: 'Fashion',
      price: 3200,
      stockQuantity: 6,
    }),
    makeProduct(businessId, {
      id: 'p_phone',
      name: 'هاتف ذكي',
      sku: 'PHONE-04',
      category: 'Electronics',
      price: 32000,
      stockQuantity: 4,
    }),
    makeProduct(businessId, {
      id: 'p_perfume',
      name: 'عطر شرقي',
      sku: 'PERF-05',
      category: 'Beauty',
      price: 5000,
      stockQuantity: 9,
    }),
    makeProduct(businessId, {
      id: 'p_dress',
      name: 'فستان صيفي',
      sku: 'DRESS-06',
      category: 'Fashion',
      price: 6000,
      stockQuantity: 3,
    }),
    makeProduct(businessId, {
      id: 'p_shirt',
      name: 'قميص قطني',
      sku: 'SHIRT-07',
      category: 'Fashion',
      price: 2500,
      stockQuantity: 12,
    }),
    makeProduct(businessId, {
      id: 'p_pants',
      name: 'سروال جينز',
      sku: 'PANTS-08',
      category: 'Fashion',
      price: 3800,
      stockQuantity: 7,
    }),
    makeProduct(businessId, {
      id: 'p_toy',
      name: 'لعبة سيارة',
      sku: 'TOY-09',
      category: 'Toys',
      price: 1500,
      stockQuantity: 15,
    }),
    makeProduct(businessId, {
      id: 'p_headphone',
      name: 'سماعة بلوتوث',
      sku: 'HEAD-10',
      category: 'Electronics',
      price: 4200,
      stockQuantity: 11,
    }),
    makeProduct(businessId, {
      id: 'p_oos_unrelated',
      name: 'مكتب خشبي',
      sku: 'DESK-11',
      category: 'Home',
      price: 18000,
      stockQuantity: 0,
      available: false,
    }),
    makeProduct(businessId, {
      id: 'p_sofa_unrelated',
      name: 'طاولة قهوة',
      sku: 'TABLE-12',
      category: 'Home',
      price: 12000,
      stockQuantity: 2,
    }),
  ];
}

function makeContext(
  businessId: string,
  products: Product[],
  overrides?: Partial<AiSettings>
): SyncedStoreContext {
  const now = new Date().toISOString();
  const knowledge: BusinessKnowledge = {
    businessId,
    businessName: 'MOZAIK Quality Store',
    description: 'Algerian online store.',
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
    ...overrides,
  };
  return {
    businessId,
    ownerUid: `uid_${businessId}`,
    businessName: knowledge.businessName,
    language: 'ar',
    products,
    knowledge,
    aiSettings,
    deliveryAreas: [{ id: 'dz_19', name: 'سطيف', fee: 400, estimatedDays: '1-2' }],
    updatedAt: now,
  };
}

test('Relevant product selection picks matching products in Arabic, Darija and French spellings (max 8)', () => {
  const businessId = 'biz_selection';
  const catalog = makeCatalog(businessId);

  // Arabic message
  const arabic = selectRelevantMessengerProducts({
    products: catalog,
    customerMessage: 'شحال ساعة ذكية؟',
    hideOutOfStock: true,
  });
  assert.equal(arabic.matched, true);
  assert.equal(arabic.products[0].id, 'p_watch');
  assert.ok(arabic.products.length <= 8);
  assert.equal(arabic.products.some((p) => p.id === 'p_sofa_unrelated'), false);
  assert.equal(arabic.products.some((p) => p.id === 'p_shoes'), false);

  // French / Darija spelling for the same Arabic product name
  const french = selectRelevantMessengerProducts({
    products: catalog,
    customerMessage: 'bghit montre svp',
    hideOutOfStock: true,
  });
  assert.equal(french.products[0].id, 'p_watch');

  // Algerian Darija word "صباط" matches the Arabic name "حذاء رياضي"
  const darija = selectRelevantMessengerProducts({
    products: catalog,
    customerMessage: 'واش كاين صباط؟',
    hideOutOfStock: true,
  });
  assert.equal(darija.matched, true);
  assert.equal(darija.products[0].id, 'p_shoes');

  // More than 8 matching products are capped at 8
  const many = selectRelevantMessengerProducts({
    products: catalog,
    customerMessage: 'بغيت ساعة، صباط، حقيبة، هاتف، سماعة، عطر، فستان، قميص، سروال، لعبة',
    hideOutOfStock: true,
  });
  assert.equal(many.products.length, 8);

  // Requested out-of-stock product stays visible, unrelated out-of-stock product does not
  const oosCatalog = catalog.map((p) =>
    p.id === 'p_watch' ? { ...p, stockQuantity: 0, available: false } : p
  );
  const oos = selectRelevantMessengerProducts({
    products: oosCatalog,
    customerMessage: 'واش كاين ساعة ذكية؟',
    hideOutOfStock: true,
  });
  assert.equal(oos.products.some((p) => p.id === 'p_watch'), true);
  assert.equal(oos.products.some((p) => p.id === 'p_oos_unrelated'), false);

  // Recent conversation context also selects products (Darija follow-up)
  const fromHistory = selectRelevantMessengerProducts({
    products: catalog,
    customerMessage: 'واش متوفر بالأبيض؟',
    conversationHistory: [
      { role: 'user', text: 'شحال الصباط هذا؟' },
      { role: 'model', text: 'الصباط 4500 DZD.' },
    ],
    hideOutOfStock: true,
  });
  assert.equal(fromHistory.products.some((p) => p.id === 'p_shoes'), true);
});

test('Grounded prompt sends only relevant products with DZD, spelling aliases, out-of-stock truth and short-reply rules', () => {
  const businessId = 'biz_prompt';
  const catalog = makeCatalog(businessId);
  const knowledge = makeContext(businessId, catalog).knowledge;
  const aiSettings = makeContext(businessId, catalog).aiSettings;

  const prompt = buildGroundedSystemInstruction({
    language: 'ar',
    products: catalog,
    knowledge,
    aiSettings,
    deliveryAreas: [{ id: 'dz_19', name: 'سطيف', fee: 400, estimatedDays: '1-2' }],
    customerMessage: 'شحال ساعة ذكية؟',
  });

  assert.match(prompt, /ساعة ذكية/);
  assert.match(prompt, /WATCH-01/);
  assert.match(prompt, /7500 DZD/);
  assert.match(prompt, /Also known as: .*montre/);
  assert.match(prompt, /fee 400 DZD/);
  assert.equal(prompt.includes('حقيبة ظهر'), false, 'Unrelated product must not be sent to the AI');
  assert.equal(prompt.includes('مكتب خشبي'), false, 'Unrelated out-of-stock product must not be sent');

  // Style, language, currency, SKU and honesty rules
  assert.match(prompt, /2 to 4 short lines/);
  assert.match(prompt, /Answer the customer's question FIRST/);
  assert.match(prompt, /at most ONE missing detail/);
  assert.match(prompt, /Currency Rule: Always show the currency code DZD/);
  assert.match(prompt, /SKU Rule: Never mention internal SKUs/);
  assert.match(prompt, /NEVER invent or guess prices, sizes, stock/);

  // Out-of-stock requested product is present and flagged
  const oosCatalog = catalog.map((p) =>
    p.id === 'p_watch' ? { ...p, stockQuantity: 0, available: false } : p
  );
  const oosPrompt = buildGroundedSystemInstruction({
    language: 'ar',
    products: oosCatalog,
    knowledge,
    aiSettings,
    customerMessage: 'واش كاين ساعة ذكية؟',
  });
  assert.match(oosPrompt, /ساعة ذكية/);
  assert.match(oosPrompt, /OUT OF STOCK NOW/);
  assert.match(oosPrompt, /say clearly that it is out of stock/);

  // Darija message selects the right product and replies in Darija
  const darijaPrompt = buildGroundedSystemInstruction({
    language: 'ar',
    products: catalog,
    knowledge,
    aiSettings,
    customerMessage: 'واش كاين صباط؟ بشحال؟',
  });
  assert.match(darijaPrompt, /حذاء رياضي/);
  assert.match(darijaPrompt, /Algerian Darija/);
  assert.equal(darijaPrompt.includes('ساعة ذكية'), false);

  // Photo rule: only promise a photo when the product has one
  assert.match(prompt, /Has Photo: Yes/);
  assert.match(prompt, /Has Photo: No/);
  assert.match(prompt, /Say a photo is being sent ONLY when .*Has Photo: Yes/);
  assert.match(prompt, /say honestly that no photo is available/);
  assert.match(prompt, /sending the photo failed, tell the customer/);

  // Remembered details: never ask again for name, phone, wilaya or quantity
  const memory = deriveConversationMemory({
    businessId,
    conversationId: 'conv_mem_ar',
    messages: [
      { senderType: 'customer', text: 'نحب 2 من ساعة ذكية، اسمي أحمد، هاتفي 0550000000، سطيف' },
    ],
    products: catalog,
  }).memory;
  const memoryPrompt = buildConversationMemoryPrompt(memory);
  assert.match(memoryPrompt, /NEVER ask again for any detail listed above \(name, phone, wilaya, quantity/);
  const withMemory = buildGroundedSystemInstruction({
    language: 'ar',
    products: catalog,
    knowledge,
    aiSettings,
    customerMessage: 'وقتاش التوصيل؟',
    conversationMemoryContext: memoryPrompt,
  });
  assert.match(withMemory, /NEVER ask again for their name, phone, wilaya, or quantity/);
  assert.match(withMemory, /name: أحمد/);
  assert.match(withMemory, /phone: 0550000000/);
  assert.match(withMemory, /wilaya: سطيف/);
  assert.match(withMemory, /quantity: 2/);
});

interface SentBody {
  recipient?: { id?: string };
  message?: { text?: string; attachment?: unknown };
}

async function setupStore(opts: {
  products: Product[];
  aiSettings?: Partial<AiSettings>;
  imageRejected?: boolean;
}) {
  resetPlatformAiForTest();
  resetMessengerServiceForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const bizId = `biz_quality_${suffix}`;
  const pageId = `page_quality_${suffix}`;
  const products = opts.products.map((p) => ({ ...p, businessId: bizId }));

  await registerOrUpdateBusiness({
    id: bizId,
    ownerId: `uid_${bizId}`,
    ownerEmail: 'quality@example.com',
    name: 'MOZAIK Quality Store',
    category: 'Retail',
    language: 'ar',
    currency: 'DZD',
  });
  await activateSubscriptionManual({
    businessId: bizId,
    planId: 'pro',
    durationDays: 30,
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'uid_super_quality',
  });
  await saveChannelCredentials(bizId, 'messenger', {
    ownerUid: `uid_${bizId}`,
    pageOrPhoneId: pageId,
    accountName: 'MOZAIK Quality Page',
    accessToken: 'EAAB_QUALITY_MOCK_TOKEN_123',
    webhookVerified: true,
  });
  await setChannelAiAutoReply(bizId, 'messenger', true);
  await upsertStoreContext(makeContext(bizId, products, opts.aiSettings));
  const provider = await upsertAdminPlatformProvider({
    providerId: 'nvidia',
    name: 'NVIDIA Quality Test',
    selectedModel: 'meta/llama-3.3-70b-instruct',
    apiKey: 'nvapi-quality-test-key-123456',
    priority: 1,
    enabled: true,
  });
  assert.equal(provider.ok, true, provider.error);
  return { bizId, pageId, products, prevSecret };
}

function buildPayload(pageId: string, psid: string, mid: string, text: string) {
  return {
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
  };
}

test('Arabic and Darija Messenger replies get relevant products, DZD prices and remembered details', async () => {
  const { bizId, pageId, prevSecret } = await setupStore({
    products: makeCatalog('placeholder'),
  });
  const originalFetch = globalThis.fetch;
  const providerPrompts: string[] = [];
  const sentTexts: string[] = [];
  let replyText = 'السعر 7500 DZD.';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        messages?: { role: string; content: string }[];
      };
      providerPrompts.push(body.messages?.[0]?.content || '');
      return new Response(
        JSON.stringify({ choices: [{ message: { content: replyText } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as SentBody;
        if (body.message?.text) sentTexts.push(body.message.text);
        return new Response(JSON.stringify({ message_id: `m_q_${sentTexts.length}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Quality Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const psid = 'psid_quality_1';
    const first = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, psid, `m_q_ar_${Date.now()}`, 'شحال ساعة ذكية؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(first.aiRepliesSent, 1, first.errors.join('; '));

    const arabicPrompt = providerPrompts[0];
    assert.match(arabicPrompt, /ساعة ذكية/);
    assert.match(arabicPrompt, /WATCH-01/);
    assert.match(arabicPrompt, /7500 DZD/);
    assert.match(arabicPrompt, /Also known as: .*montre/);
    assert.match(arabicPrompt, /2 to 4 short lines/);
    assert.match(arabicPrompt, /Currency Rule: Always show the currency code DZD/);
    assert.equal(arabicPrompt.includes('طاولة قهوة'), false, 'Unrelated product must not be in prompt');
    assert.equal(arabicPrompt.includes('مكتب خشبي'), false, 'Unrelated OOS product must not be in prompt');

    // Darija follow-up with remembered name, phone, wilaya and quantity
    replyText = 'التوصيل لسطيف 400 DZD، والتوصيل خلال 1-2 يوم.';
    const second = await processMetaMessengerWebhookPayload(
      buildPayload(
        pageId,
        psid,
        `m_q_dz_${Date.now()}`,
        'اسمي أحمد، هاتفي 0550000000، انا في سطيف، نحب 2، واش وقتاش التوصيل؟'
      ),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(second.aiRepliesSent, 1, second.errors.join('; '));
    const darijaPrompt = providerPrompts[1];
    assert.match(darijaPrompt, /Algerian Darija/);
    assert.match(darijaPrompt, /NEVER ask again for their name, phone, wilaya, or quantity/);
    assert.match(darijaPrompt, /name: أحمد/);
    assert.match(darijaPrompt, /phone: 0550000000/);
    assert.match(darijaPrompt, /wilaya: سطيف/);
    assert.match(darijaPrompt, /quantity: 2/);
    assert.ok(sentTexts.some((t) => t.includes('التوصيل لسطيف 400 DZD')));
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('Out-of-stock requested product is shown to the AI and an AI photo claim without a photo is corrected (Arabic)', async () => {
  const catalog = makeCatalog('placeholder').filter((p) => p.id === 'p_watch');
  catalog[0] = { ...catalog[0], stockQuantity: 0, available: false, imageUrl: undefined, images: [] };
  const { pageId, prevSecret } = await setupStore({ products: catalog });
  const originalFetch = globalThis.fetch;
  let providerPrompt = '';
  const sentTexts: string[] = [];
  const sentAttachments: unknown[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        messages?: { role: string; content: string }[];
      };
      providerPrompt = body.messages?.[0]?.content || '';
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'ها هي الصورة، السعر 7500 DZD.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as SentBody;
        if (body.message?.attachment) sentAttachments.push(body.message.attachment);
        if (body.message?.text) sentTexts.push(body.message.text);
        return new Response(JSON.stringify({ message_id: `m_q_${sentTexts.length}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Photo Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const summary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, 'psid_quality_photo', `m_q_oos_${Date.now()}`, 'وريني صورة ساعة ذكية، واش كاينة؟'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(summary.aiRepliesSent, 1, summary.errors.join('; '));
    assert.match(providerPrompt, /ساعة ذكية/);
    assert.match(providerPrompt, /OUT OF STOCK NOW/);
    assert.match(providerPrompt, /say clearly that it is out of stock/);
    assert.match(providerPrompt, /Has Photo: No/);
    assert.equal(sentAttachments.length, 0, 'No photo can be sent when the product has no photo');
    assert.ok(
      sentTexts.some((t) => t.includes('ما عندوش صورة متوفرة')),
      'AI photo claim must be replaced with an honest no-photo message'
    );
    assert.equal(sentTexts.some((t) => t.includes('ها هي الصورة')), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('Darija customer is told when the product photo fails to send', async () => {
  const catalog = makeCatalog('placeholder').filter((p) => p.id === 'p_watch');
  const { bizId, pageId, prevSecret } = await setupStore({ products: catalog });
  const originalFetch = globalThis.fetch;
  const sentTexts: string[] = [];
  let photoAttempts = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('integrate.api.nvidia.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'تفضل الصورة.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('graph.facebook.com')) {
      if (String(init?.method || 'GET').toUpperCase() === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as SentBody;
        if (body.message?.attachment) {
          photoAttempts += 1;
          return new Response(
            JSON.stringify({ error: { code: 100, message: 'image URL is not reachable' } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (body.message?.text) sentTexts.push(body.message.text);
        return new Response(JSON.stringify({ message_id: `m_q_${sentTexts.length}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'Darija Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const summary = await processMetaMessengerWebhookPayload(
      buildPayload(pageId, 'psid_quality_dz', `m_q_dz_photo_${Date.now()}`, 'واش راك، بغيت نشوف صورة ساعة ذكية'),
      { origin: 'https://shop.example.com' }
    );
    assert.equal(summary.aiRepliesSent, 1, summary.errors.join('; '));
    assert.equal(photoAttempts, 1, 'One photo send must be attempted');
    assert.ok(
      sentTexts.some((t) => t.includes('نعتذر، تعذر إرسال صورة المنتج الآن')),
      'Customer must be told that the product photo failed'
    );
    const inbox = await getBusinessMessengerInbox(bizId);
    assert.equal(inbox.conversations[0].lastErrorCode, 'image_send_failed');
    assert.match(inbox.conversations[0].lastError || '', /image URL is not reachable/);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('General question "هل لديكم منتجات" lists available products and never returns an empty list', () => {
  const businessId = 'biz_general_catalog';
  const catalog = makeCatalog(businessId);
  assert.equal(isGeneralCatalogQuestion('هل لديكم منتجات'), true);
  assert.equal(isGeneralCatalogQuestion('what do you have?'), true);
  assert.equal(isGeneralCatalogQuestion('شحال ساعة ذكية؟'), false);

  const general = selectRelevantMessengerProducts({
    products: catalog,
    customerMessage: 'هل لديكم منتجات',
    hideOutOfStock: true,
  });
  assert.equal(general.matched, false);
  assert.ok(general.products.length > 0, 'General question must list available products');
  assert.ok(general.products.every((p) => p.available && p.stockQuantity > 0));

  // Products marked available with zero stock still appear for general questions.
  const zeroStock = catalog.map((p) => ({ ...p, stockQuantity: 0 }));
  const fromAvailable = selectRelevantMessengerProducts({
    products: zeroStock,
    customerMessage: 'هل لديكم منتجات',
    hideOutOfStock: true,
  });
  assert.ok(fromAvailable.products.length > 0);

  const prompt = buildGroundedSystemInstruction({
    language: 'ar',
    products: catalog,
    knowledge: makeContext(businessId, catalog).knowledge,
    aiSettings: makeContext(businessId, catalog).aiSettings,
    customerMessage: 'هل لديكم منتجات',
  });
  assert.equal(prompt.includes('No products listed.'), false);
  assert.match(prompt, /Catalog Question Rule/);
  assert.match(prompt, /NEVER reply that the store has no products/);
  assert.match(prompt, /ساعة ذكية/);
});
