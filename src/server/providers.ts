import { GoogleGenAI } from '@google/genai';
import {
  classifyProviderHttpError,
  extractRateLimitMetadata,
  isAccountUnavailableDetail,
  isModelAllowedFree,
  isModelUnavailableDetail,
  parseRetryAfterHeader,
  type ProviderErrorClass,
} from '../shared/aiRouter';
import type { AiProviderId, AiProviderModel } from '../shared/types';
import {
  normalizeExtractedImageAttributes,
  type ExtractedImageProductAttributes,
} from '../shared/visualSearch';
import { getBusinessProviderKey } from './cryptoVault';
import { getMerchantCorrectionsPrompt } from './merchantAiInsights';
import { getEnvVar } from './runtimeEnv';

export interface ProviderChatResult {
  ok: boolean;
  text?: string;
  providerId: AiProviderId;
  model: string;
  totalTokens?: number;
  remainingQuota: string;
  rateLimitInfo: string;
  resetTimeInfo: string;
  errorClass?: ProviderErrorClass;
  errorMessage?: string;
  /** Milliseconds to wait before retrying, from a Retry-After header. */
  retryAfterMs?: number;
}

export interface ProviderDiscoveryResult {
  ok: boolean;
  models: AiProviderModel[];
  remainingQuota: string;
  rateLimitInfo: string;
  resetTimeInfo: string;
  errorMessage?: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const key = getEnvVar('GEMINI_API_KEY');
  if (!key || key === 'MY_GEMINI_API_KEY' || key.trim().length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey: key.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isGeminiConfiguredOnServer(): boolean {
  return getGeminiClient() !== null;
}

const PROVIDER_ENV_VAR_BY_ID: Record<AiProviderId, string> = {
  gemini: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  groq: 'GROQ_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  ollama: '',
  nvidia: 'NVIDIA_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  custom: '',
};

export const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';
export const ANTHROPIC_VERSION = '2023-06-01';

/**
 * Validates and normalizes the base URL for OpenAI-compatible providers.
 * NVIDIA has a fixed default base URL. Custom providers must supply their own
 * public HTTPS base URL; private and loopback hosts are rejected (SSRF guard).
 */
export function normalizeProviderBaseUrl(
  providerId: AiProviderId,
  rawEndpoint?: string
): { ok: true; baseUrl?: string } | { ok: false; error: string } {
  if (providerId !== 'nvidia' && providerId !== 'custom') {
    return { ok: true, baseUrl: rawEndpoint?.trim() || undefined };
  }
  const raw = (rawEndpoint || '').trim();
  if (!raw) {
    if (providerId === 'nvidia') return { ok: true, baseUrl: NVIDIA_BASE_URL };
    return { ok: false, error: 'Base URL is required for a custom OpenAI-compatible provider.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'Base URL is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Base URL must use https://.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL must not include a username or password.' };
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return { ok: false, error: 'Base URL must point to a public host, not localhost or a private network.' };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const base = `${parsed.origin}${cleanPath}`;
  return { ok: true, baseUrl: base === parsed.origin && !cleanPath ? parsed.origin : base };
}

/** Resolves the OpenAI-compatible chat completions URL for a provider. */
export function resolveChatCompletionsUrl(
  providerId: AiProviderId,
  endpointOrBaseUrl?: string,
  modelBase?: string
): string | undefined {
  if (providerId === 'openrouter') return 'https://openrouter.ai/api/v1/chat/completions';
  if (providerId === 'groq') return 'https://api.groq.com/openai/v1/chat/completions';
  if (providerId === 'deepseek') return modelBase;
  if (providerId === 'nvidia' || providerId === 'custom') {
    const norm = normalizeProviderBaseUrl(providerId, endpointOrBaseUrl);
    if (!norm.ok || !norm.baseUrl) return undefined;
    const base = norm.baseUrl.replace(/\/+$/, '');
    return /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
  }
  return undefined;
}

export function getProviderEnvVarName(providerId: AiProviderId): string {
  return PROVIDER_ENV_VAR_BY_ID[providerId] || '';
}

/** Reads a platform AI provider key from the server environment (never the browser). */
export function getProviderEnvKey(providerId: AiProviderId): string | null {
  const envName = getProviderEnvVarName(providerId);
  if (!envName) return null;
  const raw = (getEnvVar(envName) || '').trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY' || raw.length < 10) return null;
  return raw;
}

export function isProviderEnvConfigured(providerId: AiProviderId): boolean {
  return getProviderEnvKey(providerId) !== null;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Reads a short, secret-free provider error message from a failed response. */
async function readProviderErrorDetail(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as {
      error?: { message?: string } | string;
      message?: string;
      detail?: string;
    };
    const raw =
      typeof data?.error === 'string'
        ? data.error
        : data?.error?.message || data?.message || data?.detail || '';
    return String(raw).replace(/\s+/g, ' ').trim().slice(0, 180);
  } catch {
    return '';
  }
}

function classifyHttpFailure(status: number, detail: string): ProviderErrorClass {
  // Some providers report a dead model ID as HTTP 400, 403 or 502 in the body
  // instead of HTTP 404/410. Read the detail so routing can react correctly.
  if (isModelUnavailableDetail(detail)) return 'MODEL_UNAVAILABLE';
  if (isAccountUnavailableDetail(detail)) return 'RATE_LIMIT_OR_QUOTA';
  return classifyProviderHttpError(status);
}

function describeHttpFailure(providerLabel: string, status: number, detail: string): {
  errorClass: ProviderErrorClass;
  errorMessage: string;
} {
  const errorClass = classifyHttpFailure(status, detail);
  const suffix = detail ? ` (${detail})` : '';
  if (status === 401) {
    return {
      errorClass,
      errorMessage: `${providerLabel} rejected the API key (HTTP 401). Check the saved key.${suffix}`,
    };
  }
  if (status === 403) {
    return {
      errorClass,
      errorMessage: `${providerLabel} denied access (HTTP 403). Check key permissions.${suffix}`,
    };
  }
  if (status === 404) {
    return {
      errorClass,
      errorMessage: `${providerLabel} model or endpoint is not available (HTTP 404). Check the model ID and base URL.${suffix}`,
    };
  }
  if (status === 429) {
    return {
      errorClass,
      errorMessage: `${providerLabel} rate limit or quota reached (HTTP 429).${suffix}`,
    };
  }
  return {
    errorClass,
    errorMessage: `${providerLabel} returned HTTP ${status}.${suffix}`,
  };
}

function describeFetchError(providerLabel: string, err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : '';
  if (name === 'AbortError' || /abort/i.test(message)) {
    return `${providerLabel} request timed out.`;
  }
  return `${providerLabel} network error: ${message || 'request failed'}`;
}

export async function discoverFreeModels(
  businessId: string,
  providerId: AiProviderId,
  ollamaEndpoint?: string,
  overrideApiKey?: string
): Promise<ProviderDiscoveryResult> {
  if (providerId === 'gemini') {
    const configured = isGeminiConfiguredOnServer() || Boolean(overrideApiKey?.trim());
    return {
      ok: configured,
      models: [
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash (Free Tier)', isFree: true },
        { id: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite (Free Tier)', isFree: true },
      ],
      remainingQuota: 'Not provided by provider',
      rateLimitInfo: 'Not provided by provider',
      resetTimeInfo: 'Reset time unknown',
      errorMessage: configured ? undefined : 'Server Gemini key is not configured.',
    };
  }

  if (providerId === 'openrouter') {
    const key = overrideApiKey?.trim() || (await getBusinessProviderKey(businessId, 'openrouter'));
    try {
      const headers: Record<string, string> = {};
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await fetchWithTimeout('https://openrouter.ai/api/v1/models', { headers });
      const rl = extractRateLimitMetadata({
        'x-ratelimit-remaining-requests': res.headers.get('x-ratelimit-remaining-requests') ?? undefined,
        'x-ratelimit-limit-requests': res.headers.get('x-ratelimit-limit-requests') ?? undefined,
        'x-ratelimit-reset-requests': res.headers.get('x-ratelimit-reset-requests') ?? undefined,
      });
      if (!res.ok) {
        return {
          ok: false,
          models: [],
          ...rl,
          errorMessage: `OpenRouter returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as {
        data?: { id: string; name?: string; context_length?: number; pricing?: { prompt?: string; completion?: string } }[];
      };
      const freeModels: AiProviderModel[] = (data.data ?? [])
        .filter((m) => isModelAllowedFree('openrouter', m.id))
        .slice(0, 30)
        .map((m) => ({
          id: m.id,
          name: m.name || m.id,
          isFree: true,
          contextLength: m.context_length,
        }));
      if (!freeModels.some((m) => m.id === 'openrouter/free')) {
        freeModels.unshift({
          id: 'openrouter/free',
          name: 'OpenRouter Official Free Router',
          isFree: true,
        });
      }
      return { ok: true, models: freeModels, ...rl };
    } catch (err) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  if (providerId === 'groq') {
    const key = overrideApiKey?.trim() || (await getBusinessProviderKey(businessId, 'groq'));
    if (!key) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: 'Groq API key is required to discover account models.',
      };
    }
    try {
      const res = await fetchWithTimeout('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      const rl = extractRateLimitMetadata({
        'x-ratelimit-remaining-requests': res.headers.get('x-ratelimit-remaining-requests') ?? undefined,
        'x-ratelimit-limit-requests': res.headers.get('x-ratelimit-limit-requests') ?? undefined,
        'x-ratelimit-reset-requests': res.headers.get('x-ratelimit-reset-requests') ?? undefined,
      });
      if (!res.ok) {
        return { ok: false, models: [], ...rl, errorMessage: `Groq returned HTTP ${res.status}` };
      }
      const data = (await res.json()) as { data?: { id: string; context_window?: number }[] };
      const models: AiProviderModel[] = (data.data ?? [])
        .filter((m) => isModelAllowedFree('groq', m.id))
        .map((m) => ({
          id: m.id,
          name: m.id,
          isFree: true,
          contextLength: m.context_window,
        }));
      return { ok: true, models, ...rl };
    } catch (err) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  if (providerId === 'deepseek') {
    const key = overrideApiKey?.trim() || (await getBusinessProviderKey(businessId, 'deepseek'));
    if (!key) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: 'DeepSeek API key is required. Add it in Super Admin AI Providers or DEEPSEEK_API_KEY.',
      };
    }
    try {
      const res = await fetchWithTimeout('https://api.deepseek.com/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        return {
          ok: false,
          models: [],
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorMessage: `DeepSeek returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as { data?: { id: string }[] };
      const models: AiProviderModel[] = (data.data ?? [])
        .filter((m) => isModelAllowedFree('deepseek', m.id))
        .map((m) => ({
          id: m.id,
          name: m.id,
          isFree: false,
        }));
      return {
        ok: true,
        models,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
      };
    } catch (err) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  if (providerId === 'anthropic') {
    const key = overrideApiKey?.trim() || (await getBusinessProviderKey(businessId, 'anthropic'));
    if (!key) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: 'Anthropic API key is required to discover models.',
      };
    }
    try {
      const res = await fetchWithTimeout(`${ANTHROPIC_BASE_URL}/models?limit=100`, {
        headers: {
          'x-api-key': key,
          'anthropic-version': ANTHROPIC_VERSION,
        },
      });
      if (!res.ok) {
        const detail = await readProviderErrorDetail(res);
        const failure = describeHttpFailure('Anthropic', res.status, detail);
        return {
          ok: false,
          models: [],
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorMessage: failure.errorMessage,
        };
      }
      const data = (await res.json()) as {
        data?: { id?: string; display_name?: string; created_at?: string }[];
      };
      const rows = Array.isArray(data.data) ? data.data : [];
      const models: AiProviderModel[] = rows
        .filter((m) => m && typeof m.id === 'string' && m.id.trim())
        .map((m) => ({
          id: String(m.id).trim(),
          name: m.display_name ? String(m.display_name) : String(m.id).trim(),
          isFree: false,
        }));
      if (models.length === 0) {
        return {
          ok: false,
          models: [],
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorMessage: 'Anthropic returned an empty model list.',
        };
      }
      return {
        ok: true,
        models,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
      };
    } catch (err) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: describeFetchError('Anthropic', err),
      };
    }
  }

  if (providerId === 'nvidia' || providerId === 'custom') {
    const label = providerId === 'nvidia' ? 'NVIDIA' : 'Custom provider';
    const key = overrideApiKey?.trim() || (await getBusinessProviderKey(businessId, providerId));
    if (!key) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: `${label} API key is required before model discovery.`,
      };
    }
    const norm = normalizeProviderBaseUrl(providerId, ollamaEndpoint);
    if (!norm.ok || !norm.baseUrl) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: norm.ok ? `${label} base URL is missing.` : norm.error,
      };
    }
    const base = norm.baseUrl.replace(/\/+$/, '');
    const modelsUrl = /\/models$/i.test(base) ? base : `${base}/models`;
    try {
      const res = await fetchWithTimeout(modelsUrl, {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        const detail = await readProviderErrorDetail(res);
        const failure = describeHttpFailure(label, res.status, detail);
        return {
          ok: false,
          models: [],
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorMessage:
            res.status === 404
              ? `${label} model list endpoint was not found (HTTP 404). Enter the model ID manually if you know it.${detail ? ` (${detail})` : ''}`
              : failure.errorMessage,
        };
      }
      const data = (await res.json()) as {
        data?: { id?: string; name?: string; context_length?: number }[];
        models?: { id?: string; name?: string }[];
      };
      const rows = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
      const models: AiProviderModel[] = rows
        .filter((m) => m && typeof m.id === 'string' && m.id.trim())
        .map((m) => ({
          id: String(m.id).trim(),
          name: m.name ? String(m.name) : String(m.id).trim(),
          isFree: true,
          ...(typeof m.context_length === 'number' ? { contextLength: m.context_length } : {}),
        }));
      if (models.length === 0) {
        return {
          ok: false,
          models: [],
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorMessage: `${label} returned an empty model list. Enter the model ID manually.`,
        };
      }
      return {
        ok: true,
        models,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
      };
    } catch (err) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorMessage: describeFetchError(label, err),
      };
    }
  }

  if (providerId === 'ollama') {
    const endpoint = validateSafeOllamaUrl(ollamaEndpoint);
    if (!endpoint) {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Local hardware limit',
        rateLimitInfo: 'Local hardware',
        resetTimeInfo: 'Not applicable',
        errorMessage: 'Invalid or unsafe Ollama endpoint URL.',
      };
    }
    try {
      const res = await fetchWithTimeout(`${endpoint}/api/tags`, {}, 4000);
      if (!res.ok) {
        return {
          ok: false,
          models: [],
          remainingQuota: 'Local hardware limit',
          rateLimitInfo: 'Local hardware',
          resetTimeInfo: 'Not applicable',
          errorMessage: `Ollama returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as { models?: { name: string }[] };
      return {
        ok: true,
        models: (data.models ?? []).map((m) => ({ id: m.name, name: m.name, isFree: true })),
        remainingQuota: 'Local hardware limit',
        rateLimitInfo: 'Local hardware',
        resetTimeInfo: 'Not applicable',
      };
    } catch {
      return {
        ok: false,
        models: [],
        remainingQuota: 'Local hardware limit',
        rateLimitInfo: 'Local hardware',
        resetTimeInfo: 'Not applicable',
        errorMessage: 'Local Ollama instance unreachable from server. Run Ollama locally on your machine.',
      };
    }
  }

  return {
    ok: false,
    models: [],
    remainingQuota: 'Not provided by provider',
    rateLimitInfo: 'Not provided by provider',
    resetTimeInfo: 'Reset time unknown',
    errorMessage: 'Unsupported provider',
  };
}

function isPrivateOrLocalHostname(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1'
  ) {
    return true;
  }

  // IPv6 private/link-local/ULA/mapped ranges
  if (host.includes(':')) {
    const normalized = host.toLowerCase();
    if (
      normalized === '::1' ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('::ffff:')
    ) {
      return true;
    }
    return false;
  }

  // IPv4 literal check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((n) => Number(n));
    if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) return true;
    const [a, b] = octets;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  // Reject decimal/hex integer IP forms (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }

  return false;
}

export function validateSafeOllamaUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isPrivateOrLocalHostname(parsed.hostname)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function createGeminiClient(overrideKey?: string): GoogleGenAI | null {
  const key = overrideKey?.trim() || getEnvVar('GEMINI_API_KEY');
  if (!key || key === 'MY_GEMINI_API_KEY' || key.trim().length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey: key.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export type ProviderStreamChunk =
  | { type: 'delta'; text: string }
  | {
      type: 'done';
      text: string;
      providerId: AiProviderId;
      model: string;
      totalTokens?: number;
    }
  | {
      type: 'error';
      providerId: AiProviderId;
      model: string;
      errorClass: ProviderErrorClass;
      errorMessage: string;
      retryAfterMs?: number;
    };

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetryProviderError(errorClass?: ProviderErrorClass): boolean {
  // A 429 must never be retried against the same provider — callers fall back
  // to a DIFFERENT configured provider instead.
  return (
    errorClass === 'PROVIDER_SERVER_ERROR' ||
    errorClass === 'NETWORK_ERROR'
  );
}

function buildGeminiContents(
  userPrompt: string,
  history?: { role: 'user' | 'model'; text: string }[]
) {
  const safeHistory = (history ?? [])
    .filter((t) => t && typeof t.text === 'string' && t.text.trim())
    .slice(-10)
    .map((t) => ({
      role: t.role === 'model' ? ('model' as const) : ('user' as const),
      parts: [{ text: t.text.trim().slice(0, 3000) }],
    }));
  return [
    ...safeHistory,
    {
      role: 'user' as const,
      parts: [{ text: userPrompt }],
    },
  ];
}

function buildAnthropicMessages(
  userPrompt: string,
  history?: { role: 'user' | 'model'; text: string }[]
): { role: 'user' | 'assistant'; content: string }[] {
  const messages: { role: 'user' | 'assistant'; content: string }[] = [];
  const push = (role: 'user' | 'assistant', content: string) => {
    const clean = content.trim().slice(0, 3000);
    if (!clean) return;
    const last = messages[messages.length - 1];
    if (last && last.role === role) {
      last.content = `${last.content}\n${clean}`;
    } else {
      messages.push({ role, content: clean });
    }
  };
  for (const item of (history ?? []).slice(-10)) {
    if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
    push(item.role === 'model' ? 'assistant' : 'user', item.text);
  }
  push('user', userPrompt);
  return messages;
}

function buildOpenAiMessages(
  systemInstruction: string,
  userPrompt: string,
  history?: { role: 'user' | 'model'; text: string }[]
) {
  const safeHistory = (history ?? [])
    .filter((t) => t && typeof t.text === 'string' && t.text.trim())
    .slice(-10)
    .map((t) => ({
      role: t.role === 'model' ? ('assistant' as const) : ('user' as const),
      content: t.text.trim().slice(0, 3000),
    }));
  return [
    { role: 'system' as const, content: systemInstruction },
    ...safeHistory,
    { role: 'user' as const, content: userPrompt },
  ];
}

async function invokeProviderChatOnce(params: {
  businessId: string;
  providerId: AiProviderId;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  conversationHistory?: { role: 'user' | 'model'; text: string }[];
  ollamaEndpoint?: string;
  overrideApiKey?: string;
}): Promise<ProviderChatResult> {
  const {
    businessId,
    providerId,
    model,
    systemInstruction,
    userPrompt,
    conversationHistory,
    ollamaEndpoint,
    overrideApiKey,
  } = params;

  if (!isModelAllowedFree(providerId, model)) {
    return {
      ok: false,
      providerId,
      model,
      remainingQuota: 'Not provided by provider',
      rateLimitInfo: 'Not provided by provider',
      resetTimeInfo: 'Reset time unknown',
      errorClass: 'PERMISSION_ERROR',
      errorMessage: `Blocked non-free model "${model}" for provider "${providerId}".`,
    };
  }

  if (providerId === 'gemini') {
    const ai = createGeminiClient(overrideApiKey);
    if (!ai) {
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: 'AUTH_ERROR',
        errorMessage: 'Gemini API key is not configured on the server.',
      };
    }
    try {
      const contents =
        conversationHistory && conversationHistory.length > 0
          ? buildGeminiContents(userPrompt, conversationHistory)
          : userPrompt;
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
        },
      });
      const text = response.text?.trim();
      if (!text) {
        return {
          ok: false,
          providerId,
          model,
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorClass: 'INVALID_RESPONSE',
          errorMessage: 'Empty response from Gemini API.',
        };
      }
      return {
        ok: true,
        text,
        providerId,
        model,
        totalTokens: response.usageMetadata?.totalTokenCount,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini request failed';
      const isQuota =
        msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || isAccountUnavailableDetail(msg);
      const errorClass: ProviderErrorClass = isModelUnavailableDetail(msg)
        ? 'MODEL_UNAVAILABLE'
        : isQuota
        ? 'RATE_LIMIT_OR_QUOTA'
        : /API_KEY_INVALID|API key not valid/i.test(msg)
        ? 'AUTH_ERROR'
        : /PERMISSION_DENIED/i.test(msg)
        ? 'PERMISSION_ERROR'
        : 'PROVIDER_SERVER_ERROR';
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass,
        errorMessage: msg,
      };
    }
  }

  if (providerId === 'anthropic') {
    const key = overrideApiKey?.trim() || (await getBusinessProviderKey(businessId, 'anthropic'));
    if (!key) {
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: 'AUTH_ERROR',
        errorMessage: 'Anthropic API key is not configured.',
      };
    }
    try {
      const res = await fetchWithTimeout(`${ANTHROPIC_BASE_URL}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          system: systemInstruction,
          messages: buildAnthropicMessages(userPrompt, conversationHistory),
        }),
      });
      if (!res.ok) {
        const detail = await readProviderErrorDetail(res);
        const failure = describeHttpFailure('Anthropic', res.status, detail);
        return {
          ok: false,
          providerId,
          model,
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorClass: failure.errorClass,
          errorMessage: failure.errorMessage,
        };
      }
      const json = (await res.json().catch(() => ({}))) as {
        content?: { type?: string; text?: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = Array.isArray(json.content)
        ? json.content
            .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
            .map((c) => String(c.text))
            .join('\n')
            .trim()
        : '';
      if (!text) {
        return {
          ok: false,
          providerId,
          model,
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorClass: 'INVALID_RESPONSE',
          errorMessage: `Invalid or empty response payload from Anthropic for model "${model}".`,
        };
      }
      const totalTokens =
        (Number(json.usage?.input_tokens) || 0) + (Number(json.usage?.output_tokens) || 0) || undefined;
      return {
        ok: true,
        text,
        providerId,
        model,
        totalTokens,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
      };
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR',
        errorMessage: describeFetchError('Anthropic', err),
      };
    }
  }

  if (
    providerId === 'openrouter' ||
    providerId === 'groq' ||
    providerId === 'deepseek' ||
    providerId === 'nvidia' ||
    providerId === 'custom'
  ) {
    const label =
      providerId === 'openrouter'
        ? 'OpenRouter'
        : providerId === 'groq'
        ? 'Groq'
        : providerId === 'deepseek'
        ? 'DeepSeek'
        : providerId === 'nvidia'
        ? 'NVIDIA'
        : 'Custom provider';
    const key = overrideApiKey?.trim() || (await getBusinessProviderKey(businessId, providerId));
    if (!key) {
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: 'AUTH_ERROR',
        errorMessage: `${label} API key is not configured.`,
      };
    }
    const url = resolveChatCompletionsUrl(
      providerId,
      ollamaEndpoint,
      'https://api.deepseek.com/chat/completions'
    );
    if (!url) {
      const norm = normalizeProviderBaseUrl(providerId, ollamaEndpoint);
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: 'INVALID_RESPONSE',
        errorMessage: norm.ok ? `${label} base URL is missing.` : norm.error,
      };
    }

    try {
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages: buildOpenAiMessages(systemInstruction, userPrompt, conversationHistory),
        }),
      });

      const retryAfterHeader = res.headers.get('retry-after');
      const retryAfterMs = parseRetryAfterHeader(retryAfterHeader);
      const rl = extractRateLimitMetadata({
        'x-ratelimit-remaining-requests': res.headers.get('x-ratelimit-remaining-requests') ?? undefined,
        'x-ratelimit-limit-requests': res.headers.get('x-ratelimit-limit-requests') ?? undefined,
        'x-ratelimit-reset-requests': res.headers.get('x-ratelimit-reset-requests') ?? undefined,
        'retry-after': retryAfterHeader ?? undefined,
      });

      if (!res.ok) {
        const detail = await readProviderErrorDetail(res);
        const failure = describeHttpFailure(label, res.status, detail);
        return {
          ok: false,
          providerId,
          model,
          ...rl,
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          errorClass: failure.errorClass,
          errorMessage: failure.errorMessage,
        };
      }

      const json = (await res.json().catch(() => ({}))) as {
        choices?: { message?: { content?: string } }[];
        usage?: { total_tokens?: number };
      };
      const text = json.choices?.[0]?.message?.content?.trim();
      if (!text) {
        return {
          ok: false,
          providerId,
          model,
          ...rl,
          errorClass: 'INVALID_RESPONSE',
          errorMessage: `Invalid or empty response payload from ${label} for model "${model}".`,
        };
      }
      return {
        ok: true,
        text,
        providerId,
        model,
        totalTokens: json.usage?.total_tokens,
        ...rl,
      };
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const isTimeout = name === 'AbortError';
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        errorMessage: describeFetchError(label, err),
      };
    }
  }

  if (providerId === 'ollama') {
    const endpoint = validateSafeOllamaUrl(ollamaEndpoint);
    if (!endpoint) {
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Local hardware limit',
        rateLimitInfo: 'Local hardware',
        resetTimeInfo: 'Not applicable',
        errorClass: 'AUTH_ERROR',
        errorMessage: 'Ollama endpoint not configured.',
      };
    }
    try {
      const res = await fetchWithTimeout(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          messages: buildOpenAiMessages(systemInstruction, userPrompt, conversationHistory),
        }),
      });
      if (!res.ok) {
        return {
          ok: false,
          providerId,
          model,
          remainingQuota: 'Local hardware limit',
          rateLimitInfo: 'Local hardware',
          resetTimeInfo: 'Not applicable',
          errorClass: classifyProviderHttpError(res.status),
          errorMessage: `Ollama returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as { message?: { content?: string } };
      const text = data.message?.content?.trim();
      if (!text) {
        return {
          ok: false,
          providerId,
          model,
          remainingQuota: 'Local hardware limit',
          rateLimitInfo: 'Local hardware',
          resetTimeInfo: 'Not applicable',
          errorClass: 'INVALID_RESPONSE',
          errorMessage: 'Empty response from Ollama.',
        };
      }
      return {
        ok: true,
        text,
        providerId,
        model,
        remainingQuota: 'Local hardware limit',
        rateLimitInfo: 'Local hardware',
        resetTimeInfo: 'Not applicable',
      };
    } catch (err) {
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Local hardware limit',
        rateLimitInfo: 'Local hardware',
        resetTimeInfo: 'Not applicable',
        errorClass: 'NETWORK_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Local Ollama connection failed',
      };
    }
  }

  return {
    ok: false,
    providerId,
    model,
    remainingQuota: 'Not provided by provider',
    rateLimitInfo: 'Not provided by provider',
    resetTimeInfo: 'Reset time unknown',
    errorClass: 'PROVIDER_SERVER_ERROR',
    errorMessage: 'Unknown provider',
  };
}

export async function invokeProviderChat(params: {
  businessId: string;
  providerId: AiProviderId;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  conversationHistory?: { role: 'user' | 'model'; text: string }[];
  ollamaEndpoint?: string;
  overrideApiKey?: string;
  maxRetries?: number;
}): Promise<ProviderChatResult> {
  const maxRetries = typeof params.maxRetries === 'number' ? Math.max(0, Math.min(params.maxRetries, 2)) : 2;
  // Resolve the vault key once per call so retries do not repeat the Firestore read.
  let overrideApiKey = params.overrideApiKey?.trim() || undefined;
  const usesVaultKey =
    params.providerId === 'openrouter' ||
    params.providerId === 'groq' ||
    params.providerId === 'deepseek' ||
    params.providerId === 'nvidia' ||
    params.providerId === 'anthropic' ||
    params.providerId === 'custom';
  if (!overrideApiKey && usesVaultKey) {
    const vaultKey = await getBusinessProviderKey(params.businessId, params.providerId).catch(() => null);
    if (!vaultKey?.trim()) {
      return {
        ok: false,
        providerId: params.providerId,
        model: params.model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: 'AUTH_ERROR',
        errorMessage: `Missing API key for ${params.providerId}.`,
      };
    }
    overrideApiKey = vaultKey.trim();
  }
  const corrections = await getMerchantCorrectionsPrompt(params.businessId);
  const effectiveParams = {
    ...params,
    overrideApiKey,
    ...(corrections ? { systemInstruction: `${params.systemInstruction}\n\n${corrections}` } : {}),
  };
  let lastResult = await invokeProviderChatOnce(effectiveParams);
  let attempt = 0;
  while (!lastResult.ok && attempt < maxRetries && shouldRetryProviderError(lastResult.errorClass)) {
    attempt += 1;
    await delayMs(attempt === 1 ? 300 : 800);
    lastResult = await invokeProviderChatOnce(effectiveParams);
  }
  return lastResult;
}

export async function* invokeProviderChatStream(params: {
  businessId: string;
  providerId: AiProviderId;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  conversationHistory?: { role: 'user' | 'model'; text: string }[];
  ollamaEndpoint?: string;
  overrideApiKey?: string;
}): AsyncGenerator<ProviderStreamChunk> {
  const {
    businessId,
    providerId,
    model,
    systemInstruction,
    userPrompt,
    conversationHistory,
    ollamaEndpoint,
    overrideApiKey,
  } = params;

  if (!isModelAllowedFree(providerId, model)) {
    yield {
      type: 'error',
      providerId,
      model,
      errorClass: 'PERMISSION_ERROR',
      errorMessage: `Blocked non-free model "${model}" for provider "${providerId}".`,
    };
    return;
  }

  const corrections = await getMerchantCorrectionsPrompt(businessId);
  const effectiveSystemInstruction = corrections
    ? `${systemInstruction}\n\n${corrections}`
    : systemInstruction;

  if (providerId === 'gemini') {
    const ai = createGeminiClient(overrideApiKey);
    if (!ai) {
      yield {
        type: 'error',
        providerId,
        model,
        errorClass: 'AUTH_ERROR',
        errorMessage: 'Gemini API key is not configured on the server.',
      };
      return;
    }

    try {
      const contents =
        conversationHistory && conversationHistory.length > 0
          ? buildGeminiContents(userPrompt, conversationHistory)
          : userPrompt;
      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config: { systemInstruction: effectiveSystemInstruction },
      });

      let fullText = '';
      let totalTokens: number | undefined;
      for await (const chunk of stream) {
        const piece = chunk.text || '';
        if (piece) {
          fullText += piece;
          yield { type: 'delta', text: piece };
        }
        if (chunk.usageMetadata?.totalTokenCount) {
          totalTokens = chunk.usageMetadata.totalTokenCount;
        }
      }

      if (!fullText.trim()) {
        yield {
          type: 'error',
          providerId,
          model,
          errorClass: 'INVALID_RESPONSE',
          errorMessage: 'Empty stream response from Gemini API.',
        };
        return;
      }

      yield {
        type: 'done',
        text: fullText.trim(),
        providerId,
        model,
        totalTokens,
      };
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini streaming failed';
      const isQuota =
        msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || isAccountUnavailableDetail(msg);
      const errorClass: ProviderErrorClass = isModelUnavailableDetail(msg)
        ? 'MODEL_UNAVAILABLE'
        : isQuota
        ? 'RATE_LIMIT_OR_QUOTA'
        : /PERMISSION_DENIED/i.test(msg)
        ? 'PERMISSION_ERROR'
        : 'PROVIDER_SERVER_ERROR';
      yield {
        type: 'error',
        providerId,
        model,
        errorClass,
        errorMessage: msg,
      };
      return;
    }
  }

  if (providerId === 'openrouter' || providerId === 'groq' || providerId === 'deepseek') {
    const key = overrideApiKey?.trim() || (await getBusinessProviderKey(businessId, providerId));
    if (!key) {
      yield {
        type: 'error',
        providerId,
        model,
        errorClass: 'AUTH_ERROR',
        errorMessage: `Missing API key for ${providerId}.`,
      };
      return;
    }

    const url =
      providerId === 'openrouter'
        ? 'https://openrouter.ai/api/v1/chat/completions'
        : providerId === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://api.deepseek.com/chat/completions';

    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify({
            model,
            stream: true,
            messages: buildOpenAiMessages(effectiveSystemInstruction, userPrompt, conversationHistory),
          }),
        },
        25000
      );

      if (!res.ok || !res.body) {
        const retryAfterMs = parseRetryAfterHeader(res.headers.get('retry-after'));
        const detail = res.ok ? '' : await readProviderErrorDetail(res);
        const label = providerId === 'openrouter' ? 'OpenRouter' : providerId === 'groq' ? 'Groq' : 'DeepSeek';
        const failure = describeHttpFailure(label, res.status, detail);
        yield {
          type: 'error',
          providerId,
          model,
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          errorClass: failure.errorClass,
          errorMessage: failure.errorMessage,
        };
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';
      let totalTokens: number | undefined;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: { delta?: { content?: string } }[];
              usage?: { total_tokens?: number };
            };
            const piece = parsed.choices?.[0]?.delta?.content || '';
            if (piece) {
              fullText += piece;
              yield { type: 'delta', text: piece };
            }
            if (parsed.usage?.total_tokens) {
              totalTokens = parsed.usage.total_tokens;
            }
          } catch {
            // Ignore malformed SSE chunks
          }
        }
      }

      if (!fullText.trim()) {
        yield {
          type: 'error',
          providerId,
          model,
          errorClass: 'INVALID_RESPONSE',
          errorMessage: `Empty stream response from ${providerId}.`,
        };
        return;
      }

      yield {
        type: 'done',
        text: fullText.trim(),
        providerId,
        model,
        totalTokens,
      };
      return;
    } catch (err) {
      yield {
        type: 'error',
        providerId,
        model,
        errorClass: 'NETWORK_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Streaming network error',
      };
      return;
    }
  }

  // Fallback for Ollama or other providers
  const single = await invokeProviderChat({
    businessId,
    providerId,
    model,
    systemInstruction,
    userPrompt,
    conversationHistory,
    ollamaEndpoint,
    overrideApiKey,
    maxRetries: 0,
  });
  if (single.ok && single.text) {
    yield { type: 'delta', text: single.text };
    yield {
      type: 'done',
      text: single.text,
      providerId: single.providerId,
      model: single.model,
      totalTokens: single.totalTokens,
    };
  } else {
    yield {
      type: 'error',
      providerId,
      model,
      ...(single.retryAfterMs !== undefined ? { retryAfterMs: single.retryAfterMs } : {}),
      errorClass: single.errorClass || 'PROVIDER_SERVER_ERROR',
      errorMessage: single.errorMessage || 'Streaming failed',
    };
  }
}

const ALLOWED_VISION_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const MAX_VISION_IMAGE_BYTES = 4 * 1024 * 1024;

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function estimateBase64Bytes(base64Clean: string): number {
  const padding = base64Clean.endsWith('==') ? 2 : base64Clean.endsWith('=') ? 1 : 0;
  return Math.floor((base64Clean.length * 3) / 4) - padding;
}

export async function fetchSafeRemoteAttachment(
  rawUrl: string,
  options: {
    expectedKind: 'image' | 'audio';
    maxBytes: number;
    timeoutMs?: number;
  }
): Promise<{
  ok: boolean;
  base64?: string;
  mimeType?: string;
  byteLength?: number;
  error?: string;
}> {
  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    return { ok: false, error: 'Invalid attachment URL.' };
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return { ok: false, error: 'Attachment URL must use clean HTTPS.' };
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return { ok: false, error: 'Blocked unsafe attachment host.' };
  }

  const timeoutMs = options.timeoutMs ?? 10000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Follow a few redirects (Meta CDN links often redirect), re-checking host safety each hop.
    let currentUrl = parsed;
    let res: Response | undefined;
    for (let hop = 0; hop < 4; hop += 1) {
      res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        let next: URL;
        try {
          next = new URL(location, currentUrl);
        } catch {
          return { ok: false, error: 'Invalid attachment redirect.' };
        }
        if (
          next.protocol !== 'https:' ||
          next.username ||
          next.password ||
          isPrivateOrLocalHostname(next.hostname)
        ) {
          return { ok: false, error: 'Blocked unsafe attachment host.' };
        }
        currentUrl = next;
        continue;
      }
      break;
    }
    if (!res) {
      return { ok: false, error: 'Attachment download failed.' };
    }
    if (!res.ok) {
      return { ok: false, error: `Attachment download failed (HTTP ${res.status}).` };
    }

    const declaredLen = Number(res.headers.get('content-length') || 0);
    if (declaredLen > options.maxBytes) {
      return { ok: false, error: `Attachment exceeds ${Math.round(options.maxBytes / (1024 * 1024))}MB limit.` };
    }

    const rawMime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const expectedPrefix = `${options.expectedKind}/`;
    const isExpectedMime = rawMime.startsWith(expectedPrefix);
    const isGenericOctet = !rawMime || rawMime === 'application/octet-stream';
    if (!isExpectedMime && !isGenericOctet) {
      return { ok: false, error: `Unexpected attachment content-type "${rawMime}".` };
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength <= 16) {
      return { ok: false, error: 'Attachment payload is empty.' };
    }
    if (buf.byteLength > options.maxBytes) {
      return { ok: false, error: `Attachment exceeds ${Math.round(options.maxBytes / (1024 * 1024))}MB limit.` };
    }

    const bytes = new Uint8Array(buf);
    const fallbackMime = options.expectedKind === 'image' ? 'image/jpeg' : 'audio/mpeg';
    return {
      ok: true,
      base64: uint8ToBase64(bytes),
      mimeType: isExpectedMime ? rawMime : fallbackMime,
      byteLength: bytes.byteLength,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Attachment download failed.';
    return {
      ok: false,
      error: /abort/i.test(msg) ? 'Attachment download timed out.' : msg,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function analyzeProductImageWithGemini(params: {
  imageBase64: string;
  mimeType: string;
  catalogCategories?: string[];
  overrideApiKey?: string;
}): Promise<{
  ok: boolean;
  status: number;
  attributes?: ExtractedImageProductAttributes;
  model?: string;
  error?: string;
}> {
  const cleanMime = (params.mimeType || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_VISION_IMAGE_MIMES.has(cleanMime)) {
    return { ok: false, status: 400, error: `Unsupported image type: ${cleanMime || 'unknown'}` };
  }

  const normalizedMime = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime;
  const cleanBase64 = (params.imageBase64 || '')
    .trim()
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');

  if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    return { ok: false, status: 400, error: 'Invalid base64 image payload.' };
  }

  const approxBytes = estimateBase64Bytes(cleanBase64);
  if (approxBytes < 16 || approxBytes > MAX_VISION_IMAGE_BYTES) {
    return {
      ok: false,
      status: 400,
      error: 'Image must be between 16 bytes and 4MB.',
    };
  }

  const ai = createGeminiClient(params.overrideApiKey);
  if (!ai) {
    return {
      ok: false,
      status: 503,
      error: 'GEMINI_API_KEY is not configured on the server for visual product search.',
    };
  }

  const categoryHint =
    params.catalogCategories && params.catalogCategories.length > 0
      ? `Store catalog categories for reference: ${params.catalogCategories.slice(0, 20).join(', ')}.`
      : '';

  const prompt = [
    'Analyze this customer product photo for e-commerce catalog matching.',
    categoryHint,
    'Extract only visually observable attributes: product category, dominant colors, descriptive keywords (English, French, and Arabic terms if relevant), short visual description, and confidence (0.0 to 1.0).',
    'Never guess prices, brand names not clearly printed, or SKU codes.',
  ]
    .filter(Boolean)
    .join(' ');

  const candidateModels = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  let lastError = 'Visual analysis failed.';

  for (const model of candidateModels) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const interactionPromise = ai.interactions.create({
        model,
        input: [
          {
            type: 'image',
            mime_type: normalizedMime,
            data: cleanBase64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              category: { type: 'string' },
              colors: { type: 'array', items: { type: 'string' } },
              keywords: { type: 'array', items: { type: 'string' } },
              description: { type: 'string' },
              confidence: { type: 'number' },
            },
            required: ['category', 'colors', 'keywords', 'description', 'confidence'],
          },
        },
        store: false,
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Gemini vision request timed out.')), 12000);
      });

      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        lastError = `Empty visual analysis response from ${model}.`;
        continue;
      }

      const attributes = normalizeExtractedImageAttributes(rawText);
      return {
        ok: true,
        status: 200,
        attributes,
        model,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Visual analysis failed.';
      if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(lastError)) {
        return { ok: false, status: 403, error: lastError };
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    ok: false,
    status: /RESOURCE_EXHAUSTED|429/i.test(lastError) ? 429 : 502,
    error: lastError,
  };
}

/** Vision analysis through an OpenAI-compatible provider (Groq / OpenRouter) that accepts image data URLs. */
export async function analyzeImageWithOpenAiCompatible(params: {
  providerId: 'groq' | 'openrouter' | 'deepseek';
  model: string;
  apiKey: string;
  imageBase64: string;
  mimeType: string;
  catalogCategories?: string[];
}): Promise<{ ok: boolean; text?: string; error?: string }> {
  const cleanMime = (params.mimeType || '').split(';')[0].trim().toLowerCase();
  const mime = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime || 'image/jpeg';
  const cleanB64 = (params.imageBase64 || '')
    .trim()
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!cleanB64) return { ok: false, error: 'Empty image payload.' };
  if (estimateBase64Bytes(cleanB64) > MAX_VISION_IMAGE_BYTES) {
    return { ok: false, error: 'Image is larger than 4MB.' };
  }
  const url =
    params.providerId === 'groq'
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';
  const categoryHint =
    params.catalogCategories && params.catalogCategories.length > 0
      ? `Store catalog categories for reference: ${params.catalogCategories.slice(0, 20).join(', ')}.`
      : '';
  const prompt = [
    'Analyze this customer product photo for e-commerce catalog matching.',
    categoryHint,
    'Reply with ONLY a JSON object: {"category": string, "colors": string[], "keywords": string[], "description": string, "confidence": number between 0 and 1}.',
    'Keywords must include English, French, and Arabic words when relevant.',
    'Never guess prices, brand names not clearly printed, or SKU codes.',
  ]
    .filter(Boolean)
    .join(' ');
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`,
        },
        body: JSON.stringify({
          model: params.model,
          temperature: 0.1,
          max_tokens: 600,
          messages: [
            { role: 'system', content: 'You output only valid JSON.' },
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:${mime};base64,${cleanB64}` } },
              ],
            },
          ],
        }),
      },
      18000
    );
    if (!res.ok) {
      return { ok: false, error: `${params.providerId} returned HTTP ${res.status}` };
    }
    const data = (await res.json().catch(() => ({}))) as {
      choices?: { message?: { content?: string } }[];
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) return { ok: false, error: `${params.providerId} returned an empty response.` };
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Vision request failed.' };
  }
}
