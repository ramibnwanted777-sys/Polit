import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isModelAllowedFree,
  selectFreeProviderRoute,
  classifyProviderHttpError,
  extractRateLimitMetadata,
  parseRetryAfterHeader,
} from './aiRouter';
import type { AiProviderState } from './types';

function makeProvider(overrides: Partial<AiProviderState>): AiProviderState {
  return {
    businessId: 'biz_1',
    providerId: 'openrouter',
    name: 'OpenRouter Free',
    classification: 'free_models',
    enabled: true,
    priorityRole: 'primary',
    selectedModel: 'openrouter/free',
    availableModels: [],
    hasApiKey: true,
    status: 'connected',
    remainingQuota: 'Not provided by provider',
    rateLimitInfo: 'Not provided by provider',
    resetTimeInfo: 'Reset time unknown',
    dailyRequests: 0,
    monthlyRequests: 0,
    updatedAt: '2026-12-10T00:00:00Z',
    ...overrides,
  };
}

test('isModelAllowedFree blocks paid OpenRouter and paid Gemini models', () => {
  assert.equal(isModelAllowedFree('openrouter', 'openai/gpt-4o'), false);
  assert.equal(isModelAllowedFree('openrouter', 'meta-llama/llama-3.3-70b-instruct:free'), true);
  assert.equal(isModelAllowedFree('openrouter', 'openrouter/free'), true);
  assert.equal(isModelAllowedFree('gemini', 'gemini-4-hydrogen'), true);
  assert.equal(isModelAllowedFree('gemini', 'gemini-4-carbon'), false);
});

test('isModelAllowedFree accepts only explicit DeepSeek operator models', () => {
  assert.equal(isModelAllowedFree('deepseek', 'deepseek-chat'), true);
  assert.equal(isModelAllowedFree('deepseek', 'deepseek-reasoner'), true);
  assert.equal(isModelAllowedFree('deepseek', 'deepseek-unknown-paid-model'), false);
});

test('selectFreeProviderRoute falls back from rate-limited primary to backup free provider', () => {
  const providers = [
    makeProvider({
      providerId: 'openrouter',
      priorityRole: 'primary',
      status: 'rate_limited',
      selectedModel: 'openrouter/free',
    }),
    makeProvider({
      providerId: 'gemini',
      name: 'Gemini Free Tier',
      classification: 'free_tier',
      priorityRole: 'backup',
      selectedModel: 'gemini-4-hydrogen',
      status: 'connected',
    }),
  ];

  const route = selectFreeProviderRoute(providers);
  assert.equal(route.allExhausted, false);
  assert.equal(route.reasonCode, 'OK');
  assert.deepEqual(route.eligible, [
    { providerId: 'gemini', model: 'gemini-4-hydrogen' },
  ]);
});

test('selectFreeProviderRoute reports FREE_QUOTA_EXHAUSTED when all enabled free providers are exhausted', () => {
  const providers = [
    makeProvider({ providerId: 'openrouter', status: 'quota_exhausted' }),
    makeProvider({
      providerId: 'gemini',
      priorityRole: 'backup',
      selectedModel: 'gemini-4-hydrogen',
      status: 'rate_limited',
    }),
  ];
  const route = selectFreeProviderRoute(providers);
  assert.equal(route.allExhausted, true);
  assert.equal(route.reasonCode, 'FREE_QUOTA_EXHAUSTED');
  assert.equal(route.eligible.length, 0);
});

test('classifyProviderHttpError maps standard HTTP statuses accurately', () => {
  assert.equal(classifyProviderHttpError(401), 'AUTH_ERROR');
  assert.equal(classifyProviderHttpError(403), 'PERMISSION_ERROR');
  assert.equal(classifyProviderHttpError(404), 'MODEL_UNAVAILABLE');
  assert.equal(classifyProviderHttpError(429), 'RATE_LIMIT_OR_QUOTA');
  assert.equal(classifyProviderHttpError(503), 'PROVIDER_SERVER_ERROR');
});

test('extractRateLimitMetadata never invents missing quota numbers', () => {
  const empty = extractRateLimitMetadata({});
  assert.equal(empty.remainingQuota, 'Not provided by provider');
  assert.equal(empty.resetTimeInfo, 'Reset time unknown');
});

test('parseRetryAfterHeader honors seconds and HTTP dates', () => {
  assert.equal(parseRetryAfterHeader('30'), 30_000);
  assert.equal(parseRetryAfterHeader('0'), 0);
  assert.equal(parseRetryAfterHeader(''), undefined);
  assert.equal(parseRetryAfterHeader(undefined), undefined);
  const now = Date.parse('2026-12-26T10:00:00Z');
  assert.equal(parseRetryAfterHeader('Sat, 26 Dec 2026 10:00:45 GMT', now), 45_000);
});

import {
  selectPlatformProviderRoute,
  buildToneInstruction,
  validateOrderDraftForSave,
  type PlatformProviderCandidate,
} from './aiRouter';

test('selectPlatformProviderRoute enforces priority order, paused state, cooldowns, and free-only models', () => {
  const now = Date.parse('2026-12-10T10:00:00Z');
  const candidates: PlatformProviderCandidate[] = [
    {
      id: 'p1',
      providerId: 'openrouter',
      enabled: true,
      paused: false,
      priority: 1,
      selectedModel: 'openrouter/free',
      hasCredentials: true,
      status: 'connected',
      cooldownUntil: '2026-12-10T10:05:00Z', // Still in cooldown -> skip!
    },
    {
      id: 'p2',
      providerId: 'gemini',
      enabled: true,
      paused: false,
      priority: 2,
      selectedModel: 'gemini-4-carbon', // Paid model -> MUST be blocked!
      hasCredentials: true,
      status: 'connected',
    },
    {
      id: 'p3',
      providerId: 'groq',
      enabled: true,
      paused: false,
      priority: 3,
      selectedModel: 'llama-3.3-70b-versatile',
      hasCredentials: true,
      status: 'connected',
    },
  ];

  const decision = selectPlatformProviderRoute(candidates, now);
  assert.equal(decision.reasonCode, 'OK');
  assert.deepEqual(
    decision.eligible.map((c) => c.id),
    ['p3']
  );
});

test('selectPlatformProviderRoute retries a rate_limited provider after its cooldown ends', () => {
  const now = Date.parse('2026-12-10T10:10:00Z');
  const candidates: PlatformProviderCandidate[] = [
    {
      id: 'p1',
      providerId: 'gemini',
      enabled: true,
      paused: false,
      priority: 1,
      selectedModel: 'gemini-3.5-flash-lite',
      hasCredentials: true,
      status: 'rate_limited',
      cooldownUntil: '2026-12-10T10:05:00Z', // cooldown ended before now
    },
  ];

  const decision = selectPlatformProviderRoute(candidates, now);
  assert.equal(decision.reasonCode, 'OK');
  assert.deepEqual(
    decision.eligible.map((c) => c.id),
    ['p1']
  );
});

test('buildToneInstruction maps all 4 core AI Employee personalities accurately', () => {
  assert.ok(buildToneInstruction('professional').toLowerCase().includes('professional'));
  assert.ok(buildToneInstruction('friendly').toLowerCase().includes('friendly'));
  assert.ok(buildToneInstruction('sales_expert').toLowerCase().includes('sales'));
  assert.ok(buildToneInstruction('short_direct').toLowerCase().includes('concise'));
});

test('validateOrderDraftForSave blocks negative prices or invalid quantities', () => {
  const bad = validateOrderDraftForSave({
    customerName: 'Yacine',
    items: [{ productName: 'Jacket', quantity: 0, unitPrice: 7200 }],
    subtotal: -10,
    deliveryFee: 400,
    total: 390,
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 2);

  const ok = validateOrderDraftForSave({
    customerName: 'Yacine',
    items: [{ productName: 'Jacket', quantity: 1, unitPrice: 7200 }],
    subtotal: 7200,
    deliveryFee: 400,
    total: 7600,
  });
  assert.equal(ok.valid, true);
});

