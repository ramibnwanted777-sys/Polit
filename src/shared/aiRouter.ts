import type { AiProviderId, AiProviderState } from './types';

export interface ProviderExecutionAttempt {
  providerId: AiProviderId;
  model: string;
}

export interface RoutingDecision {
  eligible: ProviderExecutionAttempt[];
  allExhausted: boolean;
  reasonCode: 'OK' | 'NO_CONFIGURED_PROVIDERS' | 'FREE_QUOTA_EXHAUSTED';
}

// Stores owned by platform admins never pay for a subscription. This plan id
// marks their effective subscription as active with unlimited quotas.
export const ADMIN_BYPASS_PLAN_ID = 'admin_unlimited';

export const GEMINI_FREE_TIER_MODELS = new Set<string>([
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  // Legacy IDs kept so already-saved providers still route until they heal.
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
]);

// A provider whose model is gone stays parked for a while so one auto-reply
// does not keep paying latency and subrequests for a dead model.
export const MODEL_UNAVAILABLE_COOLDOWN_MS = 30 * 60_000;
export const ACCOUNT_UNAVAILABLE_COOLDOWN_MS = 30 * 60_000;

// IDs that older app versions saved but Google never served. They are kept in
// the allowlist only so old records still route; calls must use a real model.
export const RETIRED_VIRTUAL_GEMINI_MODELS = new Set<string>([
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
]);

export function isRetiredVirtualModelId(providerId: AiProviderId, modelId: string): boolean {
  return providerId === 'gemini' && RETIRED_VIRTUAL_GEMINI_MODELS.has(modelId.trim());
}

/** True when a provider error says the model ID is dead, unknown or retired. */
export function isModelUnavailableDetail(text: string | undefined): boolean {
  const message = String(text || '');
  if (!message) return false;
  return (
    /not a valid model/i.test(message) ||
    /no endpoints found/i.test(message) ||
    /model_not_found/i.test(message) ||
    /unknown model/i.test(message) ||
    /invalid model/i.test(message) ||
    /end of life/i.test(message) ||
    /decommissioned/i.test(message) ||
    /model[^.]{0,80}(does not exist|is not supported|is not available|no longer available|has been deprecated|is deprecated)/i.test(
      message
    ) ||
    /models\/[^\s"']+\s+is not found/i.test(message) ||
    /is not found for API version/i.test(message)
  );
}

/** True when a provider error says the account or free tier cannot run requests. */
export function isAccountUnavailableDetail(text: string | undefined): boolean {
  const message = String(text || '');
  if (!message) return false;
  return (
    /insufficient balance/i.test(message) ||
    /credit balance is too low/i.test(message) ||
    /free tier (is not|isn't) available/i.test(message) ||
    /set up billing/i.test(message) ||
    /billing (is )?not (enabled|set up|active)/i.test(message) ||
    /payment required/i.test(message)
  );
}

/**
 * Strictly enforces free-only model selection.
 * Never allows paid models or silent fallback to paid models.
 */
export function isModelAllowedFree(providerId: AiProviderId, modelId: string): boolean {
  const normalized = modelId.trim();
  if (!normalized) return false;

  if (providerId === 'openrouter') {
    // OpenRouter free models always carry ':free' or use the official 'openrouter/free' router
    return normalized === 'openrouter/free' || normalized.endsWith(':free');
  }

  if (providerId === 'gemini') {
    return GEMINI_FREE_TIER_MODELS.has(normalized);
  }

  if (providerId === 'groq') {
    // Allowlist known Groq free-tier text models (excluding paid/external enterprise tiers)
    return !normalized.includes(':paid') && !normalized.includes('whisper');
  }

  if (providerId === 'deepseek') {
    // DeepSeek is operator-configured only (disabled by default) and uses explicit model IDs.
    return normalized === 'deepseek-chat' || normalized === 'deepseek-reasoner';
  }

  if (providerId === 'ollama') {
    // Local inference runs on owner's hardware with zero API billing
    return true;
  }

  if (providerId === 'nvidia' || providerId === 'custom' || providerId === 'anthropic') {
    // Providers added explicitly by the platform admin with their own key,
    // model, and (for custom) base URL. Never auto-selected unless configured.
    return true;
  }

  return false;
}

export interface ProviderKeyDetection {
  providerId: AiProviderId | null;
  ambiguous: boolean;
  candidates: AiProviderId[];
  reason: 'prefix' | 'ambiguous_sk' | 'unknown';
}

/**
 * Detects the provider type from the API key prefix only. No network request is
 * made here, so an ambiguous key is never sent to several companies to guess.
 */
export function detectProviderFromApiKey(apiKey: string): ProviderKeyDetection {
  const key = (apiKey || '').trim();
  if (key.startsWith('gsk_')) {
    return { providerId: 'groq', ambiguous: false, candidates: ['groq'], reason: 'prefix' };
  }
  if (key.startsWith('sk-or-')) {
    return { providerId: 'openrouter', ambiguous: false, candidates: ['openrouter'], reason: 'prefix' };
  }
  if (key.startsWith('sk-ant-')) {
    return { providerId: 'anthropic', ambiguous: false, candidates: ['anthropic'], reason: 'prefix' };
  }
  if (key.startsWith('AIza') || key.startsWith('AQ.')) {
    return { providerId: 'gemini', ambiguous: false, candidates: ['gemini'], reason: 'prefix' };
  }
  if (key.startsWith('nvapi-')) {
    return { providerId: 'nvidia', ambiguous: false, candidates: ['nvidia'], reason: 'prefix' };
  }
  if (key.startsWith('sk-')) {
    return {
      providerId: null,
      ambiguous: true,
      candidates: ['openrouter', 'anthropic', 'deepseek'],
      reason: 'ambiguous_sk',
    };
  }
  return { providerId: null, ambiguous: false, candidates: [], reason: 'unknown' };
}

/**
 * Orders enabled free providers by priority role (primary -> backup),
 * skipping exhausted, rate-limited, unconfigured, or non-free providers.
 */
export function selectFreeProviderRoute(
  providers: AiProviderState[]
): RoutingDecision {
  const configured = providers.filter(
    (p) =>
      p.enabled &&
      p.priorityRole !== 'disabled' &&
      (p.hasApiKey || p.providerId === 'ollama')
  );

  if (configured.length === 0) {
    return {
      eligible: [],
      allExhausted: false,
      reasonCode: 'NO_CONFIGURED_PROVIDERS',
    };
  }

  const roleWeight = (role: AiProviderState['priorityRole']): number =>
    role === 'primary' ? 0 : role === 'backup' ? 1 : 2;

  const sorted = [...configured].sort(
    (a, b) => roleWeight(a.priorityRole) - roleWeight(b.priorityRole)
  );

  const eligible: ProviderExecutionAttempt[] = [];
  for (const p of sorted) {
    if (p.status === 'quota_exhausted' || p.status === 'rate_limited') {
      continue;
    }
    if (!isModelAllowedFree(p.providerId, p.selectedModel)) {
      continue;
    }
    eligible.push({
      providerId: p.providerId,
      model: p.selectedModel,
    });
  }

  if (eligible.length === 0) {
    return {
      eligible: [],
      allExhausted: true,
      reasonCode: 'FREE_QUOTA_EXHAUSTED',
    };
  }

  return {
    eligible,
    allExhausted: false,
    reasonCode: 'OK',
  };
}

export type ProviderErrorClass =
  | 'AUTH_ERROR'
  | 'PERMISSION_ERROR'
  | 'MODEL_UNAVAILABLE'
  | 'RATE_LIMIT_OR_QUOTA'
  | 'PROVIDER_SERVER_ERROR'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_RESPONSE';

export function classifyProviderHttpError(status: number): ProviderErrorClass {
  if (status === 401) return 'AUTH_ERROR';
  if (status === 402) return 'RATE_LIMIT_OR_QUOTA';
  if (status === 403) return 'PERMISSION_ERROR';
  if (status === 404) return 'MODEL_UNAVAILABLE';
  if (status === 410) return 'MODEL_UNAVAILABLE';
  if (status === 429) return 'RATE_LIMIT_OR_QUOTA';
  if (status >= 500) return 'PROVIDER_SERVER_ERROR';
  return 'INVALID_RESPONSE';
}

/**
 * Parses a Retry-After header (seconds or HTTP date) into milliseconds.
 * Returns undefined when the header is missing or invalid.
 */
export function parseRetryAfterHeader(
  value: string | null | undefined,
  nowMs: number = Date.now()
): number | undefined {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const seconds = Number(raw);
    if (!Number.isFinite(seconds) || seconds < 0) return undefined;
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - nowMs);
  }
  return undefined;
}

export function extractRateLimitMetadata(headers: Record<string, string | undefined>): {
  remainingQuota: string;
  rateLimitInfo: string;
  resetTimeInfo: string;
} {
  const remaining =
    headers['x-ratelimit-remaining-requests'] ||
    headers['x-ratelimit-remaining'] ||
    headers['x-ratelimit-remaining-tokens'];
  const limit =
    headers['x-ratelimit-limit-requests'] ||
    headers['x-ratelimit-limit'];
  const reset =
    headers['x-ratelimit-reset-requests'] ||
    headers['x-ratelimit-reset'] ||
    headers['retry-after'];

  return {
    remainingQuota: remaining ? `${remaining}` : 'Not provided by provider',
    rateLimitInfo: limit ? `${limit} req` : 'Not provided by provider',
    resetTimeInfo: reset ? `${reset}` : 'Reset time unknown',
  };
}

export interface PlatformProviderCandidate {
  id: string;
  providerId: AiProviderId;
  enabled: boolean;
  paused: boolean;
  priority: number;
  selectedModel: string;
  hasCredentials: boolean;
  status: AiProviderState['status'] | 'paused';
  cooldownUntil?: string;
  endpointUrl?: string;
}

/**
 * Selects eligible free platform providers in admin-configured priority order.
 * Respects paused state, active rate-limit cooldowns, and free-only model enforcement.
 * Never allows paid models or account/key rotation tricks to bypass limits.
 */
export function selectPlatformProviderRoute(
  providers: PlatformProviderCandidate[],
  nowMs: number = Date.now()
): {
  eligible: PlatformProviderCandidate[];
  allExhausted: boolean;
  reasonCode: 'OK' | 'NO_CONFIGURED_PROVIDERS' | 'FREE_QUOTA_EXHAUSTED';
} {
  const configured = providers.filter(
    (p) => p.enabled && !p.paused && (p.hasCredentials || p.providerId === 'ollama')
  );

  if (configured.length === 0) {
    return {
      eligible: [],
      allExhausted: false,
      reasonCode: 'NO_CONFIGURED_PROVIDERS',
    };
  }

  const sorted = [...configured].sort((a, b) => a.priority - b.priority);

  const eligible: PlatformProviderCandidate[] = [];
  for (const p of sorted) {
    // A rate_limited / quota_exhausted provider is blocked only during its
    // cooldown. After the cooldown ends it must be tried again, otherwise the
    // saved status would block it forever.
    const cooldownActive = p.cooldownUntil ? Date.parse(p.cooldownUntil) > nowMs : false;
    if (cooldownActive || p.status === 'paused') {
      continue;
    }
    if (!isModelAllowedFree(p.providerId, p.selectedModel)) {
      continue;
    }
    eligible.push(p);
  }

  if (eligible.length === 0) {
    return {
      eligible: [],
      allExhausted: true,
      reasonCode: 'FREE_QUOTA_EXHAUSTED',
    };
  }

  return {
    eligible,
    allExhausted: false,
    reasonCode: 'OK',
  };
}

export function buildToneInstruction(tone?: string): string {
  switch (tone) {
    case 'professional':
    case 'formal':
      return 'Professional, polite, structured, and clear.';
    case 'sales_expert':
    case 'sales_oriented':
      return 'Helpful sales expert: highlight real product benefits from catalog, clarify size/color options, and guide toward completing order details without pressuring or inventing discounts.';
    case 'short_direct':
      return 'Short and direct: answer in 1–2 concise sentences with exact verified numbers.';
    case 'friendly':
    default:
      return 'Warm, friendly, welcoming, and natural.';
  }
}

export interface OrderDraftValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validates AI-extracted order draft data before saving to workspace/database.
 */
export function validateOrderDraftForSave(draft: {
  customerName?: string;
  items?: { productName?: string; quantity: number; unitPrice: number }[];
  subtotal: number;
  deliveryFee: number;
  total: number;
}): OrderDraftValidationResult {
  const errors: string[] = [];
  if (!draft.customerName || !draft.customerName.trim()) {
    errors.push('Customer name is required.');
  }
  if (!Number.isFinite(draft.subtotal) || draft.subtotal < 0) {
    errors.push('Subtotal must be a non-negative number.');
  }
  if (!Number.isFinite(draft.deliveryFee) || draft.deliveryFee < 0) {
    errors.push('Delivery fee must be a non-negative number.');
  }
  if (!Number.isFinite(draft.total) || draft.total < 0) {
    errors.push('Total must be a non-negative number.');
  }
  for (const item of draft.items ?? []) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0 || item.quantity > 100) {
      errors.push(`Invalid quantity for item ${item.productName || 'unknown'}.`);
    }
    if (!Number.isFinite(item.unitPrice) || item.unitPrice < 0) {
      errors.push(`Invalid price for item ${item.productName || 'unknown'}.`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export type ResourceAlertLevel = 'ok' | 'warning_70' | 'high_85' | 'critical_95';

export interface ResourceUsageEvaluation {
  used: number;
  limit: number;
  unlimited: boolean;
  percent: number;
  level: ResourceAlertLevel;
}

/**
 * Computes resource usage ratio and classifies alerts at 70%, 85%, and 95% thresholds.
 */
export function evaluateResourceUsageThreshold(used: number, limit: number): ResourceUsageEvaluation {
  if (limit < 0 || !Number.isFinite(limit)) {
    return { used: Math.max(0, used), limit, unlimited: true, percent: 0, level: 'ok' };
  }
  if (limit === 0) {
    return {
      used: Math.max(0, used),
      limit: 0,
      unlimited: false,
      percent: used > 0 ? 100 : 0,
      level: used > 0 ? 'critical_95' : 'ok',
    };
  }
  const safeUsed = Math.max(0, used);
  const percent = Math.min(100, Math.round((safeUsed / limit) * 100));
  let level: ResourceAlertLevel = 'ok';
  if (percent >= 95) level = 'critical_95';
  else if (percent >= 85) level = 'high_85';
  else if (percent >= 70) level = 'warning_70';

  return { used: safeUsed, limit, unlimited: false, percent, level };
}

