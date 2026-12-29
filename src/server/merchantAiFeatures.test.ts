import test from 'node:test';
import assert from 'node:assert/strict';
import { workerApp } from '../worker/app';
import { setTokenVerifierForTest } from './adminAuth';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { resetPlatformAiForTest } from './platformAiManager';
import { resetMessengerServiceForTest } from './messengerService';
import { activateSubscriptionManual } from './superAdminSystem';
import { getMerchantCorrectionsPrompt } from './merchantAiInsights';

test('Merchant AI feedback, detailed usage tracking, self-service onboarding, and Super Admin provider controls', async (t) => {
  const prevEnc = process.env['API_KEY_ENCRYPTION_SECRET'];
  const providerEnvKeys = ['GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'DEEPSEEK_API_KEY'];
  const prevProviderEnv = Object.fromEntries(providerEnvKeys.map((k) => [k, process.env[k]]));
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'merchant_ai_features_test_secret_32_chars';
  for (const key of providerEnvKeys) delete process.env[key];

  resetInMemoryServerStoreForTest();
  resetPlatformAiForTest();
  resetMessengerServiceForTest();

  const stamp = Date.now();
  const merchantA = {
    uid: `uid_ai_a_${stamp}`,
    email: `ai_a_${stamp}@example.com`,
    businessId: `biz_ai_a_${stamp}`,
    name: 'Atlas AI Store',
  };
  const merchantB = {
    uid: `uid_ai_b_${stamp}`,
    email: `ai_b_${stamp}@example.com`,
    businessId: `biz_ai_b_${stamp}`,
    name: 'Sahara AI Store',
  };

  setTokenVerifierForTest(async (authHeader) => {
    const token = (authHeader || '').replace(/^Bearer\s+/i, '').trim();
    if (token === 'merchant-a-token') {
      return { ok: true, user: { uid: merchantA.uid, email: merchantA.email, emailVerified: true, idToken: token } };
    }
    if (token === 'merchant-b-token') {
      return { ok: true, user: { uid: merchantB.uid, email: merchantB.email, emailVerified: true, idToken: token } };
    }
    if (token === 'super-admin-token') {
      return {
        ok: true,
        user: { uid: 'uid_super_ai_features', email: 'ramimc679@gmail.com', emailVerified: true, idToken: token },
      };
    }
    return { ok: false, status: 401, error: 'Unauthenticated test token.' };
  });

  t.after(() => {
    setTokenVerifierForTest(null);
    resetMessengerServiceForTest();
    resetPlatformAiForTest();
    resetInMemoryServerStoreForTest();
    if (prevEnc === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEnc;
    for (const key of providerEnvKeys) {
      if (prevProviderEnv[key] === undefined) delete process.env[key];
      else process.env[key] = prevProviderEnv[key];
    }
  });

  const headersA = { Authorization: 'Bearer merchant-a-token', 'Content-Type': 'application/json' };
  const headersB = { Authorization: 'Bearer merchant-b-token', 'Content-Type': 'application/json' };
  const headersSuper = { Authorization: 'Bearer super-admin-token', 'Content-Type': 'application/json' };

  const knowledgeFor = (m: typeof merchantA) => ({
    businessId: m.businessId,
    businessName: m.name,
    description: `${m.name} independent knowledge`,
    contactPhone: '',
    contactEmail: m.email,
    workingHours: '09:00-18:00',
    deliveryPolicy: 'Home delivery',
    returnsPolicy: '7 days',
    refundPolicy: 'Original condition',
    customInstructions: '',
    supportedLanguages: ['ar', 'en'],
    faqs: [{ id: 'faq1', question: 'Delivery?', answer: 'Available' }],
    updatedAt: new Date().toISOString(),
  });

  await t.test('1. Merchants register, onboard, and save their own store knowledge without Super Admin', async () => {
    for (const m of [merchantA, merchantB]) {
      const headers = m === merchantA ? headersA : headersB;
      const userRes = await workerApp.request('http://localhost/api/sync/user', {
        method: 'POST',
        headers,
        body: JSON.stringify({ displayName: m.name, preferredLanguage: 'ar' }),
      });
      assert.equal(userRes.status, 200);

      const bizRes = await workerApp.request('http://localhost/api/sync/business', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: m.businessId,
          ownerId: m.uid,
          ownerEmail: m.email,
          name: m.name,
          category: 'Retail',
          description: `${m.name} store`,
          language: 'ar',
          currency: 'DZD',
        }),
      });
      assert.equal(bizRes.status, 200);

      const ctxRes = await workerApp.request('http://localhost/api/sync/store-context', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          businessId: m.businessId,
          businessName: m.name,
          language: 'ar',
          products: [
            {
              id: `prod_${m.businessId}`,
              businessId: m.businessId,
              name: `${m.name} Product`,
              description: 'Verified product',
              sku: `SKU-${m.businessId}`,
              category: 'General',
              price: 1500,
              stockQuantity: 5,
              available: true,
              sizes: [],
              colors: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
          knowledge: knowledgeFor(m),
          deliveryAreas: [{ name: 'Algiers', fee: 500, estimatedDays: '1-2' }],
        }),
      });
      assert.equal(ctxRes.status, 200);

      // Test setup: new stores start on pending_payment by design, so activate the
      // plan here (same as a Super Admin approving payment) to test paid AI routes.
      await activateSubscriptionManual({
        businessId: m.businessId,
        businessName: m.name,
        ownerEmail: m.email,
        planId: 'pro',
        durationDays: 30,
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'uid_super_ai_features',
      });
    }
  });

  await t.test('2. Merchant-specific key storage and correction knowledge stay isolated', async () => {
    const saveKeyA = await workerApp.request('http://localhost/api/ai/providers/key', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        businessId: merchantA.businessId,
        providerId: 'openrouter',
        apiKey: 'sk-or-test-only-key-for-merchant-a-123456',
      }),
    });
    assert.equal(saveKeyA.status, 200);

    const statusA = await workerApp.request(
      `http://localhost/api/ai/providers/status/${merchantA.businessId}`,
      { headers: headersA }
    );
    const statusAJson = (await statusA.json()) as {
      openrouter: { hasKey: boolean; masked?: string };
    };
    assert.equal(statusAJson.openrouter.hasKey, true);
    assert.ok(statusAJson.openrouter.masked?.includes('•') || statusAJson.openrouter.masked?.includes('*'));

    const statusB = await workerApp.request(
      `http://localhost/api/ai/providers/status/${merchantB.businessId}`,
      { headers: headersB }
    );
    const statusBJson = (await statusB.json()) as { openrouter: { hasKey: boolean } };
    assert.equal(statusBJson.openrouter.hasKey, false);

    const createFeedback = await workerApp.request('http://localhost/api/ai/feedback', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        businessId: merchantA.businessId,
        customerMessage: 'Do you deliver to Oran?',
        aiReply: 'No, we only deliver inside Algiers.',
        correctedReply: 'Yes, we deliver to Oran for 800 DZD within 48 hours.',
        category: 'wrong_delivery',
        applyToKnowledge: true,
        source: 'inbox',
      }),
    });
    assert.equal(createFeedback.status, 201);
    const created = (await createFeedback.json()) as {
      ok: boolean;
      feedback: { id: string; status: string; appliedToKnowledge: boolean; businessId: string };
    };
    assert.equal(created.ok, true);
    assert.equal(created.feedback.status, 'resolved');
    assert.equal(created.feedback.appliedToKnowledge, true);

    const feedbackA = await workerApp.request(
      `http://localhost/api/ai/feedback?businessId=${merchantA.businessId}`,
      { headers: headersA }
    );
    const feedbackAJson = (await feedbackA.json()) as { feedback: Array<{ id: string }> };
    assert.equal(feedbackAJson.feedback.length, 1);
    assert.equal(feedbackAJson.feedback[0].id, created.feedback.id);

    const feedbackB = await workerApp.request(
      `http://localhost/api/ai/feedback?businessId=${merchantB.businessId}`,
      { headers: headersB }
    );
    const feedbackBJson = (await feedbackB.json()) as { feedback: Array<{ id: string }> };
    assert.equal(feedbackBJson.feedback.length, 0);

    const crossTenantPatch = await workerApp.request(
      `http://localhost/api/ai/feedback/${encodeURIComponent(created.feedback.id)}`,
      {
        method: 'PATCH',
        headers: headersB,
        body: JSON.stringify({ businessId: merchantB.businessId, applyToKnowledge: true }),
      }
    );
    assert.equal(crossTenantPatch.status, 404);

    const crossTenantList = await workerApp.request(
      `http://localhost/api/ai/feedback?businessId=${merchantA.businessId}`,
      { headers: headersB }
    );
    assert.equal(crossTenantList.status, 403);

    const promptA = await getMerchantCorrectionsPrompt(merchantA.businessId);
    const promptB = await getMerchantCorrectionsPrompt(merchantB.businessId);
    assert.match(promptA, /Yes, we deliver to Oran for 800 DZD/);
    assert.equal(promptB.includes('Oran'), false);
    assert.equal(promptA.includes(merchantB.name), false);
  });

  await t.test('3. Real configured provider receives only the merchant-specific correction and records detailed usage', async () => {
    const originalFetch = globalThis.fetch;
    const capturedSystemPrompts: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.deepseek.com/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        capturedSystemPrompts.push(
          (body.messages || [])
            .filter((m) => m.role === 'system')
            .map((m) => m.content || '')
            .join('\n')
        );
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Yes, we deliver to Oran for 800 DZD within 48 hours.' } }],
            usage: { total_tokens: 42 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      // Super Admin configures DeepSeek through the same API the panel uses.
      const saveProvider = await workerApp.request('http://localhost/api/admin/ai/providers', {
        method: 'POST',
        headers: headersSuper,
        body: JSON.stringify({
          id: 'plat_deepseek',
          providerId: 'deepseek',
          name: 'DeepSeek Production Test',
          selectedModel: 'deepseek-chat',
          apiKey: 'sk-test-deepseek-key-for-merchant-features-123456',
          enabled: true,
        }),
      });
      assert.equal(saveProvider.status, 200);
      const saved = (await saveProvider.json()) as {
        ok: boolean;
        provider: { connectionVerified: boolean; hasCredentials: boolean };
      };
      assert.equal(saved.ok, true);
      assert.equal(saved.provider.hasCredentials, true);
      assert.equal(saved.provider.connectionVerified, false);

      // A non-allowed DeepSeek model must be rejected.
      const badModel = await workerApp.request('http://localhost/api/admin/ai/providers', {
        method: 'POST',
        headers: headersSuper,
        body: JSON.stringify({
          id: 'plat_deepseek',
          providerId: 'deepseek',
          name: 'DeepSeek Production Test',
          selectedModel: 'deepseek-unapproved-model',
        }),
      });
      assert.equal(badModel.status, 400);

      // Provider type must not change on an existing row.
      const badTypeChange = await workerApp.request('http://localhost/api/admin/ai/providers', {
        method: 'POST',
        headers: headersSuper,
        body: JSON.stringify({
          id: 'plat_deepseek',
          providerId: 'openrouter',
          name: 'DeepSeek Production Test',
          selectedModel: 'openrouter/free',
        }),
      });
      assert.equal(badTypeChange.status, 400);

      const testProvider = await workerApp.request(
        'http://localhost/api/admin/ai/providers/plat_deepseek/test',
        { method: 'POST', headers: headersSuper }
      );
      assert.equal(testProvider.status, 200);
      const tested = (await testProvider.json()) as {
        ok: boolean;
        provider: { connectionVerified: boolean };
      };
      assert.equal(tested.ok, true);
      assert.equal(tested.provider.connectionVerified, true);

      // Merchant A gets a live provider answer through the Worker route.
      const replyA = await workerApp.request('http://localhost/api/ai/reply', {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({
          businessId: merchantA.businessId,
          customerMessage: 'Do you deliver to Oran?',
          language: 'en',
          products: [
            {
              id: 'prod_a',
              businessId: merchantA.businessId,
              name: 'Product A',
              description: '',
              sku: 'A1',
              category: 'General',
              price: 1500,
              stockQuantity: 5,
              available: true,
              sizes: [],
              colors: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
          knowledge: knowledgeFor(merchantA),
          requestType: 'test_panel',
        }),
      });
      assert.equal(replyA.status, 200, await replyA.clone().text());
      const replyAJson = (await replyA.json()) as {
        ok: boolean;
        text: string;
        providerId: string;
        model: string;
      };
      assert.equal(replyAJson.ok, true);
      assert.equal(replyAJson.providerId, 'platform_ai');
      assert.equal(replyAJson.model, 'deepseek-chat');
      assert.match(replyAJson.text, /Oran/);
      assert.ok(
        capturedSystemPrompts.some(
          (p) => p.includes('MERCHANT-APPROVED CORRECTIONS') && p.includes('800 DZD')
        ),
        'Merchant A prompt must include its approved correction'
      );

      // Merchant B gets an answer without Merchant A's correction.
      const beforeBCount = capturedSystemPrompts.length;
      const replyB = await workerApp.request('http://localhost/api/ai/reply', {
        method: 'POST',
        headers: headersB,
        body: JSON.stringify({
          businessId: merchantB.businessId,
          customerMessage: 'Do you deliver to Oran?',
          language: 'en',
          products: [
            {
              id: 'prod_b',
              businessId: merchantB.businessId,
              name: 'Product B',
              description: '',
              sku: 'B1',
              category: 'General',
              price: 2000,
              stockQuantity: 3,
              available: true,
              sizes: [],
              colors: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
          knowledge: knowledgeFor(merchantB),
          requestType: 'test_panel',
        }),
      });
      assert.equal(replyB.status, 200, await replyB.clone().text());
      const promptB = capturedSystemPrompts[beforeBCount] || '';
      assert.equal(promptB.includes('800 DZD'), false);
      assert.equal(promptB.includes('MERCHANT-APPROVED CORRECTIONS'), false);
      assert.match(promptB, /Sahara AI Store/);
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Merchant A usage log contains only A events with real per-request details.
    const usageA = await workerApp.request(
      `http://localhost/api/ai/usage?businessId=${merchantA.businessId}`,
      { headers: headersA }
    );
    assert.equal(usageA.status, 200);
    const usageAJson = (await usageA.json()) as {
      summary: {
        totalRequests: number;
        successfulRequests: number;
        totalTokens: number;
        averageLatencyMs: number;
        recent: Array<{ businessId: string; providerId: string; requestType: string; totalTokens?: number; latencyMs?: number }>;
      };
    };
    assert.ok(usageAJson.summary.totalRequests >= 1);
    assert.ok(usageAJson.summary.successfulRequests >= 1);
    assert.ok(usageAJson.summary.recent.every((r) => r.businessId === merchantA.businessId));
    const requestEvent = usageAJson.summary.recent.find(
      (r) => r.providerId === 'deepseek' && r.requestType === 'test_panel'
    );
    assert.ok(requestEvent, 'DeepSeek request event must be recorded');
    assert.equal(requestEvent?.totalTokens, 42);
    assert.equal(typeof requestEvent?.latencyMs, 'number');

    const usageB = await workerApp.request(
      `http://localhost/api/ai/usage?businessId=${merchantB.businessId}`,
      { headers: headersB }
    );
    const usageBJson = (await usageB.json()) as { summary: { recent: Array<{ businessId: string }> } };
    assert.ok(usageBJson.summary.recent.every((r) => r.businessId === merchantB.businessId));

    const adminUsage = await workerApp.request('http://localhost/api/admin/ai/usage', {
      headers: headersSuper,
    });
    assert.equal(adminUsage.status, 200);
    const adminUsageJson = (await adminUsage.json()) as {
      summary: {
        requests24h: number;
        tokens24h: number;
        byBusiness: Array<{ businessId: string }>;
        recent: Array<{ providerId: string; totalTokens?: number }>;
      };
    };
    assert.ok(adminUsageJson.summary.requests24h >= 2);
    assert.ok(adminUsageJson.summary.byBusiness.some((b) => b.businessId === merchantA.businessId));
    assert.ok(adminUsageJson.summary.byBusiness.some((b) => b.businessId === merchantB.businessId));
    assert.equal(
      adminUsageJson.summary.recent.some((r) => r.providerId === 'deepseek' && r.totalTokens === 42),
      true
    );

    const dashboardStats = await workerApp.request('http://localhost/api/admin/stats', {
      headers: headersSuper,
    });
    assert.equal(dashboardStats.status, 200);
    const statsJson = (await dashboardStats.json()) as {
      stats: { totalAiRequests24h: number; totalAiTokens24h: number };
    };
    assert.ok(statsJson.stats.totalAiRequests24h >= 2);
    assert.ok(statsJson.stats.totalAiTokens24h >= 42);
  });

  await t.test('4. Super Admin provider pause, priority, delete, and AI session endpoints work', async () => {
    const pause = await workerApp.request('http://localhost/api/admin/ai/providers/plat_deepseek/pause', {
      method: 'POST',
      headers: headersSuper,
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(pause.status, 200);
    assert.equal(((await pause.json()) as { provider: { paused: boolean } }).provider.paused, true);

    const resume = await workerApp.request('http://localhost/api/admin/ai/providers/plat_deepseek/pause', {
      method: 'POST',
      headers: headersSuper,
      body: JSON.stringify({ paused: false }),
    });
    assert.equal(resume.status, 200);
    assert.equal(((await resume.json()) as { provider: { paused: boolean } }).provider.paused, false);

    const priority = await workerApp.request('http://localhost/api/admin/ai/providers/priority', {
      method: 'POST',
      headers: headersSuper,
      body: JSON.stringify({ orderedIds: ['plat_deepseek', 'plat_gemini', 'plat_openrouter'] }),
    });
    assert.equal(priority.status, 200);

    const providersRes = await workerApp.request('http://localhost/api/admin/ai/providers', {
      headers: headersSuper,
    });
    const providersJson = (await providersRes.json()) as {
      ok: boolean;
      providers: Array<{ id: string; priority: number }>;
      usageSummary: { totalRequests: number } | null;
    };
    assert.equal(providersJson.ok, true);
    assert.equal(providersJson.providers.find((p) => p.id === 'plat_deepseek')?.priority, 1);
    assert.ok((providersJson.usageSummary?.totalRequests ?? 0) >= 2);

    const addTemp = await workerApp.request('http://localhost/api/admin/ai/providers', {
      method: 'POST',
      headers: headersSuper,
      body: JSON.stringify({
        providerId: 'groq',
        name: 'Temporary Groq Provider',
        selectedModel: 'llama-3.3-70b-versatile',
        enabled: false,
      }),
    });
    assert.equal(addTemp.status, 200);
    const tempId = ((await addTemp.json()) as { provider: { id: string } }).provider.id;

    const del = await workerApp.request(`http://localhost/api/admin/ai/providers/${encodeURIComponent(tempId)}`, {
      method: 'DELETE',
      headers: headersSuper,
    });
    assert.equal(del.status, 200);
    assert.equal(((await del.json()) as { ok: boolean }).ok, true);

    const session = await workerApp.request('http://localhost/api/admin/ai/session', {
      headers: headersSuper,
    });
    assert.equal(session.status, 200);
    const sessionJson = (await session.json()) as { isAdmin: boolean; isSuperAdmin: boolean };
    assert.equal(sessionJson.isAdmin, true);
    assert.equal(sessionJson.isSuperAdmin, true);

    const denied = await workerApp.request('http://localhost/api/admin/ai/providers', {
      headers: headersA,
    });
    assert.equal(denied.status, 403);
  });

  await t.test('5. Super Admin Meta configuration save, list, and connection test endpoints work', async () => {
    const saveMeta = await workerApp.request('http://localhost/api/admin/meta/config', {
      method: 'POST',
      headers: headersSuper,
      body: JSON.stringify({
        appId: '123456789012345',
        appSecret: 'meta-test-app-secret-only-32chars',
        webhookVerifyToken: 'meta-test-webhook-verify-token-1234',
        graphApiVersion: 'v21.0',
      }),
    });
    assert.equal(saveMeta.status, 200);
    const saveMetaText = await saveMeta.text();
    assert.equal(saveMetaText.includes('meta-test-app-secret-only-32chars'), false);
    const saveMetaJson = JSON.parse(saveMetaText) as {
      ok: boolean;
      config: { appId: string; hasAppSecret: boolean; hasWebhookVerifyToken: boolean; configStatus: string };
    };
    assert.equal(saveMetaJson.ok, true);
    assert.equal(saveMetaJson.config.appId, '123456789012345');
    assert.equal(saveMetaJson.config.hasAppSecret, true);
    assert.equal(saveMetaJson.config.hasWebhookVerifyToken, true);
    assert.equal(saveMetaJson.config.configStatus, 'configured');

    const getMeta = await workerApp.request('http://localhost/api/admin/meta/config', {
      headers: headersSuper,
    });
    assert.equal(getMeta.status, 200);
    const getMetaJson = (await getMeta.json()) as {
      ok: boolean;
      config: { hasAppSecret: boolean; maskedAppSecret?: string };
    };
    assert.equal(getMetaJson.ok, true);
    assert.equal(getMetaJson.config.hasAppSecret, true);
    assert.equal(String(getMetaJson.config.maskedAppSecret || '').includes('meta-test-app-secret'), false);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('graph.facebook.com') && url.includes('/oauth/access_token')) {
        return Response.json({ access_token: 'meta-test-app-access-token' });
      }
      if (url.includes('graph.facebook.com') && url.includes('/123456789012345')) {
        return Response.json({ id: '123456789012345', name: 'OrderPilot Test Meta App' });
      }
      return originalFetch(input);
    }) as typeof fetch;
    try {
      const testMeta = await workerApp.request('http://localhost/api/admin/meta/test', {
        method: 'POST',
        headers: headersSuper,
      });
      assert.equal(testMeta.status, 200);
      const testMetaJson = (await testMeta.json()) as {
        ok: boolean;
        appName?: string;
        config: { lastTestOk?: boolean; lastTestAppName?: string };
      };
      assert.equal(testMetaJson.ok, true);
      assert.equal(testMetaJson.appName, 'OrderPilot Test Meta App');
      assert.equal(testMetaJson.config.lastTestOk, true);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const metaDenied = await workerApp.request('http://localhost/api/admin/meta/config', {
      headers: headersA,
    });
    assert.equal(metaDenied.status, 403);
  });
});
