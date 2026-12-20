import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enableInMemoryServerStoreForTest,
  resetInMemoryServerStoreForTest,
} from './firestoreRest';
import { setFirestoreGcpFetcherForTest } from './runtimeEnv';
import {
  getAdminSystemHealth,
  resetLastFirestoreProbeForTest,
} from './systemHealth';
import {
  getProviderEnvKey,
  getProviderEnvVarName,
  isProviderEnvConfigured,
} from './providers';
import {
  listAdminPlatformProviders,
  resetPlatformAiForTest,
  testAdminProviderHealth,
  upsertAdminPlatformProvider,
} from './platformAiManager';

test('Configuration checklist distinguishes configured, missing, invalid, failed, and verified', async (t) => {
  const prevEnc = process.env['API_KEY_ENCRYPTION_SECRET'];
  const prevDeepSeek = process.env['DEEPSEEK_API_KEY'];
  const prevAdmin = process.env['APP_URL'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'config_checklist_test_secret_min_32_chars';
  delete process.env['DEEPSEEK_API_KEY'];
  delete process.env['APP_URL'];
  setFirestoreGcpFetcherForTest(null);
  enableInMemoryServerStoreForTest(false);
  resetPlatformAiForTest();
  resetLastFirestoreProbeForTest();

  t.after(() => {
    if (prevEnc === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEnc;
    if (prevDeepSeek === undefined) delete process.env['DEEPSEEK_API_KEY'];
    else process.env['DEEPSEEK_API_KEY'] = prevDeepSeek;
    if (prevAdmin === undefined) delete process.env['APP_URL'];
    else process.env['APP_URL'] = prevAdmin;
    setFirestoreGcpFetcherForTest(null);
    enableInMemoryServerStoreForTest(false);
    resetPlatformAiForTest();
    resetLastFirestoreProbeForTest();
  });

  await t.test('1. Missing WIF, missing DeepSeek key, and missing APP_URL are reported honestly', async () => {
    // Use the local test store only so provider reads work without real WIF.
    resetInMemoryServerStoreForTest();
    resetPlatformAiForTest();
    resetLastFirestoreProbeForTest();

    const report = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    const checklist = report.configurationChecklist;
    assert.equal(checklist.overallStatus, 'blocked');

    const byId = new Map(checklist.items.map((item) => [item.id, item]));

    const web = byId.get('frontend_firebase_web_config');
    assert.equal(web?.status, 'configured');
    assert.equal(web?.connectionTested, false);

    const wif = byId.get('firestore_wif_binding');
    assert.equal(wif?.status, 'invalid');
    assert.equal(wif?.configured, false);
    assert.equal(byId.get('firestore_wif_connection')?.status, 'missing');

    const deepseek = byId.get('platform_ai_plat_deepseek');
    assert.ok(deepseek, 'DeepSeek must be in the seeded platform provider list');
    assert.equal(deepseek?.status, 'missing');
    assert.equal(byId.get('app_url')?.status, 'missing');
    assert.equal(byId.get('vault_encryption_secret')?.status, 'configured');

    const legacy = byId.get('legacy_service_account');
    assert.equal(legacy?.status, 'not_required');
    assert.equal(byId.get('merchant_instagram_whatsapp')?.status, 'not_required');
  });

  await t.test('2. DeepSeek credentials are configured after save, but not verified until a live test passes', async () => {
    resetInMemoryServerStoreForTest();
    resetPlatformAiForTest();
    resetLastFirestoreProbeForTest();

    const providers = (await listAdminPlatformProviders()).providers;
    assert.equal(providers.some((p) => p.providerId === 'deepseek'), true);
    const seededDeepSeek = providers.find((p) => p.providerId === 'deepseek');
    assert.equal(seededDeepSeek?.enabled, false);
    assert.equal(seededDeepSeek?.connectionVerified, false);

    const saved = await upsertAdminPlatformProvider({
      id: seededDeepSeek?.id,
      providerId: 'deepseek',
      name: 'DeepSeek Test',
      selectedModel: 'deepseek-chat',
      apiKey: 'sk-test-deepseek-key-for-unit-test-only',
      enabled: true,
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.provider?.hasCredentials, true);
    assert.equal(saved.provider?.connectionVerified, false);
    assert.equal(saved.provider?.credentialSource, 'vault');

    const beforeTest = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    const beforeItem = beforeTest.configurationChecklist.items.find(
      (i) => i.id === `platform_ai_${saved.provider?.id}`
    );
    assert.equal(beforeItem?.status, 'configured');
    assert.match(beforeItem?.detail || '', /no live test has passed yet/i);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.deepseek.com/chat/completions')) {
        const auth = new Headers(init?.headers).get('authorization') || '';
        assert.match(auth, /^Bearer sk-test-/);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'OK' } }],
            usage: { total_tokens: 2 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const tested = await testAdminProviderHealth(saved.provider!.id);
      assert.equal(tested.ok, true);
      assert.equal(tested.provider?.connectionVerified, true);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const afterTest = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    const afterItem = afterTest.configurationChecklist.items.find(
      (i) => i.id === `platform_ai_${saved.provider?.id}`
    );
    assert.equal(afterItem?.status, 'verified');
    assert.equal(afterItem?.connectionTested, true);
  });

  await t.test('3. Provider environment variables are isolated by provider and reject placeholders', () => {
    assert.equal(getProviderEnvVarName('deepseek'), 'DEEPSEEK_API_KEY');
    assert.equal(getProviderEnvVarName('openrouter'), 'OPENROUTER_API_KEY');
    assert.equal(getProviderEnvVarName('groq'), 'GROQ_API_KEY');
    assert.equal(getProviderEnvVarName('gemini'), 'GEMINI_API_KEY');
    assert.equal(getProviderEnvVarName('ollama'), '');

    delete process.env['DEEPSEEK_API_KEY'];
    assert.equal(isProviderEnvConfigured('deepseek'), false);
    process.env['DEEPSEEK_API_KEY'] = 'short';
    assert.equal(isProviderEnvConfigured('deepseek'), false);
    process.env['DEEPSEEK_API_KEY'] = 'sk-deepseek-env-key-valid-length-123';
    assert.equal(isProviderEnvConfigured('deepseek'), true);
    assert.equal(getProviderEnvKey('deepseek'), 'sk-deepseek-env-key-valid-length-123');
  });
});
