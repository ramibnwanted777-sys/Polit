import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyProviderHttpError,
  detectProviderFromApiKey,
  isAccountUnavailableDetail,
  isModelUnavailableDetail,
  isRetiredVirtualModelId,
  selectPlatformProviderRoute,
} from '../shared/aiRouter';
import {
  isBusinessAiProviderId,
  runAssignedBusinessAiChat,
  saveBusinessAiAssignment,
} from './businessAiAssignment';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import {
  autoAddAdminProviderFromKey,
  buildModelAttemptList,
  discoverAdminProviderModels,
  listAdminPlatformProviders,
  resetPlatformAiForTest,
  runPlatformAiChat,
  testAdminProviderHealth,
  upsertAdminPlatformProvider,
} from './platformAiManager';
import { normalizeProviderBaseUrl } from './providers';

test('detectProviderFromApiKey detects prefixes and never guesses an ambiguous sk- key', () => {
  assert.equal(detectProviderFromApiKey('gsk_abc12345').providerId, 'groq');
  assert.equal(detectProviderFromApiKey('sk-or-v1-abc12345').providerId, 'openrouter');
  assert.equal(detectProviderFromApiKey('AIzaSyExample12345').providerId, 'gemini');
  assert.equal(detectProviderFromApiKey('AQ.Ab8Example12345').providerId, 'gemini');
  assert.equal(detectProviderFromApiKey('nvapi-abc12345').providerId, 'nvidia');
  assert.equal(detectProviderFromApiKey('sk-ant-abc12345').providerId, 'anthropic');
  const ambiguous = detectProviderFromApiKey('sk-abc12345');
  assert.equal(ambiguous.providerId, null);
  assert.equal(ambiguous.ambiguous, true);
  assert.deepEqual(ambiguous.candidates, ['openrouter', 'anthropic', 'deepseek']);
});

test('auto-add with an ambiguous sk- key asks to choose and sends the key nowhere', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('network must not be called for an ambiguous key');
  }) as typeof fetch;
  try {
    const result = await autoAddAdminProviderFromKey({ apiKey: 'sk-generic-key-1234567890' });
    assert.equal(result.status, 'needs_choice');
    assert.equal(result.ok, false);
    assert.equal(fetchCalls, 0);
    assert.match(result.messageAr, /sk-/);
    // A mismatched provider for a clear prefix is rejected before any network call.
    const mismatch = await autoAddAdminProviderFromKey({
      apiKey: 'gsk_clear_groq_key_1234567890',
      providerId: 'openrouter',
    });
    assert.equal(mismatch.status, 'red');
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('auto-add Groq key lists models, tests them, and saves the working openai/gpt-oss-120b model', async () => {
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  const chatModels: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    urls.push(url);
    const json = { 'Content-Type': 'application/json' };
    if (url === 'https://api.groq.com/openai/v1/models') {
      return new Response(
        JSON.stringify({
          data: [{ id: 'openai/gpt-oss-120b' }, { id: 'llama-3.3-70b-versatile' }],
        }),
        { status: 200, headers: json }
      );
    }
    if (url === 'https://api.groq.com/openai/v1/chat/completions') {
      const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
      chatModels.push(String(body.model));
      if (body.model === 'openai/gpt-oss-120b') {
        return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
          status: 200,
          headers: json,
        });
      }
      return new Response(JSON.stringify({ error: { message: 'model not valid' } }), { status: 404, headers: json });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;
  try {
    const result = await autoAddAdminProviderFromKey({ apiKey: 'gsk_live_key_1234567890' });
    assert.equal(result.status, 'green', result.messageAr);
    assert.equal(result.providerId, 'groq');
    assert.equal(result.model, 'openai/gpt-oss-120b');
    assert.match(result.messageAr, /✅/);
    assert.deepEqual(chatModels, ['openai/gpt-oss-120b']);
    assert.equal(urls.every((u) => u.includes('api.groq.com')), true, 'Key must only go to Groq');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('provider routing accepts NVIDIA and custom OpenAI-compatible models', () => {
  const decision = selectPlatformProviderRoute([
    {
      id: 'p_custom',
      providerId: 'custom',
      enabled: true,
      paused: false,
      priority: 1,
      selectedModel: 'my-org/my-model',
      hasCredentials: true,
      status: 'connected',
    },
    {
      id: 'p_nvidia',
      providerId: 'nvidia',
      enabled: true,
      paused: false,
      priority: 2,
      selectedModel: 'meta/llama-3.3-70b-instruct',
      hasCredentials: true,
      status: 'connected',
    },
  ]);
  assert.equal(decision.reasonCode, 'OK');
  assert.deepEqual(
    decision.eligible.map((p) => p.id),
    ['p_custom', 'p_nvidia']
  );
});

test('base URL validation requires public HTTPS for custom providers', () => {
  assert.equal(normalizeProviderBaseUrl('custom', '').ok, false);
  assert.equal(normalizeProviderBaseUrl('custom', 'http://api.example.com/v1').ok, false);
  assert.equal(normalizeProviderBaseUrl('custom', 'https://localhost/v1').ok, false);
  assert.equal(normalizeProviderBaseUrl('custom', 'https://127.0.0.1/v1').ok, false);
  assert.equal(normalizeProviderBaseUrl('custom', 'https://169.254.169.254/v1').ok, false);
  const ok = normalizeProviderBaseUrl('custom', 'https://api.example.com/v1/');
  assert.deepEqual(ok, { ok: true, baseUrl: 'https://api.example.com/v1' });
  assert.deepEqual(normalizeProviderBaseUrl('nvidia', ''), {
    ok: true,
    baseUrl: 'https://integrate.api.nvidia.com/v1',
  });
});

test('NVIDIA provider: validation, model discovery, live chat test and error messages', async () => {
  resetPlatformAiForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;

  const calls: { url: string; method: string; auth: string; body?: string }[] = [];
  let chatMode: 'ok' | 'bad_key' | 'bad_model' | 'rate' = 'ok';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers || {});
    const method = String(init?.method || 'GET').toUpperCase();
    calls.push({ url, method, auth: headers.get('authorization') || '', body: init?.body ? String(init.body) : undefined });
    if (url === 'https://integrate.api.nvidia.com/v1/models') {
      return new Response(
        JSON.stringify({ data: [{ id: 'meta/llama-3.3-70b-instruct' }, { id: 'nvidia/other-model' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
      if (chatMode === 'bad_key') {
        return new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (chatMode === 'bad_model') {
        return new Response(JSON.stringify({ error: { message: 'Model not found' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (chatMode === 'rate') {
        return new Response(JSON.stringify({ error: { message: 'Too many requests' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    // Missing key must be rejected at creation.
    const noKey = await upsertAdminPlatformProvider({
      providerId: 'nvidia',
      name: 'NVIDIA',
      selectedModel: 'meta/llama-3.3-70b-instruct',
    });
    assert.equal(noKey.ok, false);
    assert.match(noKey.error || '', /API key is required/i);

    const saved = await upsertAdminPlatformProvider({
      providerId: 'nvidia',
      name: 'NVIDIA Build',
      selectedModel: 'meta/llama-3.3-70b-instruct',
      apiKey: 'nvapi-live-test-key-123456',
      priority: 1,
      capabilities: ['chat'],
    });
    assert.equal(saved.ok, true, saved.error);
    assert.equal(saved.provider?.hasCredentials, true);
    assert.equal(saved.provider?.endpointUrl, 'https://integrate.api.nvidia.com/v1');
    assert.deepEqual(saved.provider?.capabilities, ['chat']);
    const id = saved.provider!.id;

    // Model discovery: a successful model list is NOT a chat test.
    const discovered = await discoverAdminProviderModels(id);
    assert.equal(discovered.ok, true, discovered.errorMessage);
    assert.equal(discovered.provider?.availableModels.length, 2);
    assert.equal(
      calls.filter((c) => c.url.endsWith('/chat/completions')).length,
      0,
      'Discovery must not call chat completions'
    );

    // Real chat completions test.
    chatMode = 'ok';
    const tested = await testAdminProviderHealth(id);
    assert.equal(tested.ok, true, tested.errorMessage);
    assert.equal(tested.provider?.connectionVerified, true);
    const chatCall = calls.find((c) => c.url.endsWith('/chat/completions'));
    assert.ok(chatCall);
    assert.equal(chatCall.method, 'POST');
    assert.equal(chatCall.auth, 'Bearer nvapi-live-test-key-123456');
    assert.match(chatCall.body || '', /meta\/llama-3\.3-70b-instruct/);

    // Clear error messages for invalid key, unavailable model, rate limit.
    chatMode = 'bad_key';
    const badKey = await testAdminProviderHealth(id);
    assert.equal(badKey.ok, false);
    assert.match(badKey.errorMessage || '', /rejected the API key/i);

    chatMode = 'bad_model';
    const badModel = await testAdminProviderHealth(id);
    assert.equal(badModel.ok, false);
    assert.match(badModel.errorMessage || '', /not available \(HTTP 404\)/i);

    chatMode = 'rate';
    const rate = await testAdminProviderHealth(id);
    assert.equal(rate.ok, false);
    assert.match(rate.errorMessage || '', /rate limit or quota/i);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('custom OpenAI-compatible provider answers chat and is used before fallback', async () => {
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;

  const order: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers || {});
    if (url === 'https://api.custom-host.example/v1/chat/completions') {
      order.push('custom');
      assert.equal(headers.get('authorization'), 'Bearer custom-key-1234567890');
      return new Response(JSON.stringify({ choices: [{ message: { content: 'custom failed' } }] }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
      order.push('nvidia');
      return new Response(JSON.stringify({ choices: [{ message: { content: 'NVIDIA reply' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const missingBase = await upsertAdminPlatformProvider({
      providerId: 'custom',
      name: 'Custom',
      selectedModel: 'my-model',
      apiKey: 'custom-key-1234567890',
    });
    assert.equal(missingBase.ok, false);
    assert.match(missingBase.error || '', /Base URL is required/i);

    const custom = await upsertAdminPlatformProvider({
      providerId: 'custom',
      name: 'My Custom AI',
      selectedModel: 'my-model',
      endpointUrl: 'https://api.custom-host.example/v1/',
      apiKey: 'custom-key-1234567890',
      priority: 1,
      capabilities: ['chat', 'vision'],
    });
    assert.equal(custom.ok, true, custom.error);
    assert.equal(custom.provider?.endpointUrl, 'https://api.custom-host.example/v1');

    const nvidia = await upsertAdminPlatformProvider({
      providerId: 'nvidia',
      name: 'NVIDIA',
      selectedModel: 'meta/llama-3.3-70b-instruct',
      apiKey: 'nvapi-key-1234567890',
      priority: 2,
    });
    assert.equal(nvidia.ok, true, nvidia.error);

    const result = await runPlatformAiChat({
      businessId: 'biz_route_custom',
      systemInstruction: 'You are a test bot.',
      userPrompt: 'hello',
      maxRetries: 0,
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.text, 'NVIDIA reply');
    assert.deepEqual(order, ['custom', 'nvidia'], 'Priority provider fails, fallback answers');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('per-store assignment accepts NVIDIA and runs a real chat through it', async () => {
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  let calledUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calledUrl = url;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Assigned AI reply' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    assert.equal(isBusinessAiProviderId('nvidia'), true);
    assert.equal(isBusinessAiProviderId('custom'), true);
    assert.equal(isBusinessAiProviderId('other'), false);

    const customNoEndpoint = await saveBusinessAiAssignment({
      businessId: 'biz_assign_1',
      providerId: 'custom',
      model: 'my-model',
      apiKey: 'custom-key-1234567890',
    });
    assert.equal(customNoEndpoint.ok, false);
    assert.match(customNoEndpoint.error || '', /Base URL is required/i);

    const saved = await saveBusinessAiAssignment({
      businessId: 'biz_assign_1',
      providerId: 'nvidia',
      model: 'meta/llama-3.3-70b-instruct',
      apiKey: 'nvapi-assign-key-1234567890',
    });
    assert.equal(saved.ok, true, saved.error);
    assert.equal(saved.assignment?.providerId, 'nvidia');

    const chat = await runAssignedBusinessAiChat({
      businessId: 'biz_assign_1',
      systemInstruction: 'Test',
      userPrompt: 'hi',
    });
    assert.equal(chat.ok, true, chat.error);
    assert.equal(chat.text, 'Assigned AI reply');
    assert.equal(calledUrl, 'https://integrate.api.nvidia.com/v1/chat/completions');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('provider errors classify dead models and empty accounts correctly', () => {
  assert.equal(classifyProviderHttpError(402), 'RATE_LIMIT_OR_QUOTA');
  assert.equal(classifyProviderHttpError(410), 'MODEL_UNAVAILABLE');
  assert.equal(
    isModelUnavailableDetail("NVIDIA returned HTTP 410. The model 'openai/gpt-oss-120b' has reached its end of life"),
    true
  );
  assert.equal(isModelUnavailableDetail('openrouter/free is not a valid model ID'), true);
  assert.equal(
    isModelUnavailableDetail('This model is currently experiencing high demand. Please try again later.'),
    false,
    'A temporary demand spike must stay a server error, not a dead model'
  );
  assert.equal(isAccountUnavailableDetail('DeepSeek returned HTTP 402: Insufficient Balance'), true);
  assert.equal(
    isAccountUnavailableDetail('The Gemini free tier is not available for this project. To use the Gemini API, please set up billing'),
    true
  );
});

test('legacy fake Gemini IDs are skipped so the real free model is tried first', () => {
  assert.equal(isRetiredVirtualModelId('gemini', 'gemini-4-hydrogen'), true);
  assert.equal(isRetiredVirtualModelId('gemini', 'gemini-2.5-flash'), false);
  const attempts = buildModelAttemptList({
    providerId: 'gemini',
    selectedModel: 'gemini-4-hydrogen',
    availableModels: [{ id: 'gemini-4-hydrogen' }],
  });
  assert.deepEqual(attempts, ['gemini-2.5-flash', 'gemini-2.5-flash-lite']);
  const nvidia = buildModelAttemptList({
    providerId: 'nvidia',
    selectedModel: 'openai/gpt-oss-120b',
    availableModels: [{ id: 'meta/llama-3.3-70b-instruct' }],
  });
  assert.deepEqual(nvidia, ['openai/gpt-oss-120b', 'meta/llama-3.3-70b-instruct']);
});

test('provider health test replaces a dead selected model with a working model from its own list', async () => {
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  const chatModels: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const json = { 'Content-Type': 'application/json' };
    if (url === 'https://integrate.api.nvidia.com/v1/models') {
      return new Response(
        JSON.stringify({ data: [{ id: 'meta/llama-3.3-70b-instruct' }] }),
        { status: 200, headers: json }
      );
    }
    if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
      const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
      chatModels.push(String(body.model));
      if (body.model === 'old/dead-model') {
        return new Response(
          JSON.stringify({
            error: { message: "The model 'old/dead-model' has reached its end of life and is no longer available." },
          }),
          { status: 410, headers: json }
        );
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Recovered reply' } }] }), {
        status: 200,
        headers: json,
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const saved = await upsertAdminPlatformProvider({
      providerId: 'nvidia',
      name: 'NVIDIA',
      selectedModel: 'old/dead-model',
      apiKey: 'nvapi-key-1234567890',
      priority: 1,
    });
    assert.equal(saved.ok, true, saved.error);
    const id = saved.provider!.id;

    const discovered = await discoverAdminProviderModels(id);
    assert.equal(discovered.ok, true, discovered.errorMessage);
    assert.equal(discovered.provider?.selectedModel, 'meta/llama-3.3-70b-instruct');

    // Put the dead model back as the selected one, as production has it.
    const forced = await upsertAdminPlatformProvider({
      id,
      providerId: 'nvidia',
      name: 'NVIDIA',
      selectedModel: 'old/dead-model',
    });
    assert.equal(forced.ok, true, forced.error);
    chatModels.length = 0;

    const tested = await testAdminProviderHealth(id);
    assert.equal(tested.ok, true, tested.errorMessage);
    assert.equal(tested.provider?.selectedModel, 'meta/llama-3.3-70b-instruct');
    assert.deepEqual(chatModels, ['old/dead-model', 'meta/llama-3.3-70b-instruct']);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('platform chat parks a dead-model provider and uses the next healthy provider without retrying it', async () => {
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const json = { 'Content-Type': 'application/json' };
    if (url === 'https://api.a.example/v1/chat/completions') {
      calls.push('dead');
      return new Response(
        JSON.stringify({ error: { message: "Model 'a-model' has reached its end of life." } }),
        { status: 410, headers: json }
      );
    }
    if (url === 'https://api.b.example/v1/chat/completions') {
      calls.push('healthy');
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Healthy reply' } }] }), {
        status: 200,
        headers: json,
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    const dead = await upsertAdminPlatformProvider({
      providerId: 'custom',
      name: 'Dead provider',
      selectedModel: 'a-model',
      endpointUrl: 'https://api.a.example/v1',
      apiKey: 'custom-key-1234567890',
      priority: 1,
    });
    assert.equal(dead.ok, true, dead.error);
    const healthy = await upsertAdminPlatformProvider({
      providerId: 'custom',
      name: 'Healthy provider',
      selectedModel: 'b-model',
      endpointUrl: 'https://api.b.example/v1',
      apiKey: 'custom-key-0987654321',
      priority: 2,
    });
    assert.equal(healthy.ok, true, healthy.error);

    const first = await runPlatformAiChat({
      businessId: 'biz_heal_1',
      systemInstruction: 'Test',
      userPrompt: 'hi',
      maxRetries: 0,
    });
    assert.equal(first.ok, true, first.error);
    assert.equal(first.text, 'Healthy reply');
    assert.deepEqual(calls, ['dead', 'healthy']);

    const providers = (await listAdminPlatformProviders()).providers;
    const parked = providers.find((p) => p.id === dead.provider!.id);
    assert.equal(parked?.status, 'error');
    assert.ok(parked?.cooldownUntil, 'Dead-model provider must be parked in cooldown');

    const second = await runPlatformAiChat({
      businessId: 'biz_heal_2',
      systemInstruction: 'Test',
      userPrompt: 'hi again',
      maxRetries: 0,
    });
    assert.equal(second.ok, true, second.error);
    assert.deepEqual(calls, ['dead', 'healthy', 'healthy'], 'Parked provider must be skipped');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('platform fallback uses Groq first, then OpenRouter free, and skips a 429 provider until Retry-After', async () => {
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  const calls: { provider: string; model: string }[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const json = { 'Content-Type': 'application/json' };
    if (url === 'https://api.groq.com/openai/v1/chat/completions') {
      calls.push({ provider: 'groq', model: '' });
      return new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), {
        status: 429,
        headers: { ...json, 'retry-after': '20' },
      });
    }
    if (url === 'https://openrouter.ai/api/v1/chat/completions') {
      const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
      calls.push({ provider: 'openrouter', model: String(body.model || '') });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OpenRouter reply' } }] }), {
        status: 200,
        headers: json,
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    // Default seeded order is Groq first, then OpenRouter free.
    const seeded = await listAdminPlatformProviders();
    assert.equal(seeded.providers.find((p) => p.id === 'plat_groq')?.priority, 1);
    assert.equal(seeded.providers.find((p) => p.id === 'plat_openrouter')?.priority, 2);

    const groq = await upsertAdminPlatformProvider({
      id: 'plat_groq',
      providerId: 'groq',
      name: 'Platform Groq Free Tier',
      selectedModel: 'llama-3.3-70b-versatile',
      apiKey: 'gsk-test-key-1234567890',
    });
    assert.equal(groq.ok, true, groq.error);
    const openrouter = await upsertAdminPlatformProvider({
      id: 'plat_openrouter',
      providerId: 'openrouter',
      name: 'Platform OpenRouter Free',
      selectedModel: 'openrouter/free',
      apiKey: 'sk-or-test-key-1234567890',
    });
    assert.equal(openrouter.ok, true, openrouter.error);

    const first = await runPlatformAiChat({
      businessId: 'biz_fallback_1',
      systemInstruction: 'Test',
      userPrompt: 'hi',
      maxRetries: 0,
    });
    assert.equal(first.ok, true, first.error);
    assert.equal(first.text, 'OpenRouter reply');
    assert.deepEqual(calls.map((c) => c.provider), ['groq', 'openrouter']);
    assert.equal(calls[1].model, 'openrouter/free');
    assert.ok(calls.length < 40, `Fallback must stay under the subrequest budget (calls=${calls.length})`);

    const parked = (await listAdminPlatformProviders()).providers.find((p) => p.id === 'plat_groq');
    assert.equal(parked?.status, 'rate_limited');
    assert.ok(parked?.cooldownUntil, '429 provider must have a Retry-After cooldown');
    const waitMs = Date.parse(parked?.cooldownUntil || '') - Date.now();
    assert.ok(waitMs > 10_000 && waitMs <= 21_000, `Expected ~20s cooldown, got ${waitMs}ms`);

    const second = await runPlatformAiChat({
      businessId: 'biz_fallback_1',
      systemInstruction: 'Test',
      userPrompt: 'hi again',
      maxRetries: 0,
    });
    assert.equal(second.ok, true, second.error);
    assert.deepEqual(
      calls.map((c) => c.provider),
      ['groq', 'openrouter', 'openrouter'],
      'Groq must be skipped while its Retry-After cooldown is active'
    );
    assert.ok(calls.length < 40, `Fallback must stay under the subrequest budget (calls=${calls.length})`);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});

test('OpenRouter falls back to its next free model when the selected free model is dead', async () => {
  resetPlatformAiForTest();
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  const models: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const json = { 'Content-Type': 'application/json' };
    if (url === 'https://openrouter.ai/api/v1/chat/completions') {
      const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
      models.push(String(body.model || ''));
      if (body.model === 'openrouter/free') {
        return new Response(
          JSON.stringify({ error: { message: 'openrouter/free is not a valid model ID' } }),
          { status: 404, headers: json }
        );
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Free model reply' } }] }), {
        status: 200,
        headers: json,
      });
    }
    if (url.includes('api.groq.com')) {
      return new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), {
        status: 429,
        headers: { ...json, 'retry-after': '60' },
      });
    }
    return new Response('unexpected fetch', { status: 500 });
  }) as typeof fetch;

  try {
    await listAdminPlatformProviders();
    const groq = await upsertAdminPlatformProvider({
      id: 'plat_groq',
      providerId: 'groq',
      name: 'Platform Groq Free Tier',
      selectedModel: 'llama-3.3-70b-versatile',
      apiKey: 'gsk-test-key-1234567890',
    });
    assert.equal(groq.ok, true, groq.error);
    const openrouter = await upsertAdminPlatformProvider({
      id: 'plat_openrouter',
      providerId: 'openrouter',
      name: 'Platform OpenRouter Free',
      selectedModel: 'openrouter/free',
      apiKey: 'sk-or-test-key-1234567890',
    });
    assert.equal(openrouter.ok, true, openrouter.error);

    const result = await runPlatformAiChat({
      businessId: 'biz_fallback_free_models',
      systemInstruction: 'Test',
      userPrompt: 'hi',
      maxRetries: 0,
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.text, 'Free model reply');
    assert.deepEqual(models, ['openrouter/free', 'meta-llama/llama-3.3-70b-instruct:free']);
    assert.ok(models.length < 40);
    const saved = (await listAdminPlatformProviders()).providers.find(
      (p) => p.id === 'plat_openrouter'
    );
    assert.equal(saved?.selectedModel, 'meta-llama/llama-3.3-70b-instruct:free');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});
