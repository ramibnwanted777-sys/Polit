import {
  classifyProviderHttpError,
  extractRateLimitMetadata,
  isModelAllowedFree,
  type ProviderErrorClass,
} from '../shared/aiRouter';
import type { AiProviderId, AiProviderModel } from '../shared/types';
import { getBusinessProviderKey } from './cryptoVault';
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
}

export interface ProviderDiscoveryResult {
  ok: boolean;
  models: AiProviderModel[];
  remainingQuota: string;
  rateLimitInfo: string;
  resetTimeInfo: string;
  errorMessage?: string;
}

function getGeminiApiKey(overrideKey?: string): string | null {
  const key = (overrideKey?.trim() || getEnvVar('GEMINI_API_KEY') || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY' || key.length < 10) {
    return null;
  }
  return key;
}

export function isGeminiConfiguredOnServer(): boolean {
  return getGeminiApiKey() !== null;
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
        { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen (Free Tier)', isFree: true },
        { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite (Free Tier)', isFree: true },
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

function validateSafeOllamaUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.hostname === '169.254.169.254') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export async function invokeProviderChat(params: {
  businessId: string;
  providerId: AiProviderId;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  ollamaEndpoint?: string;
  overrideApiKey?: string;
}): Promise<ProviderChatResult> {
  const { businessId, providerId, model, systemInstruction, userPrompt, ollamaEndpoint, overrideApiKey } = params;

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
    const apiKey = getGeminiApiKey(overrideApiKey);
    if (!apiKey) {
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
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;
      const res = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          ...(systemInstruction
            ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
            : {}),
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { totalTokenCount?: number };
        error?: { message?: string };
      };

      if (!res.ok) {
        const msg = body.error?.message || `Gemini returned HTTP ${res.status}`;
        return {
          ok: false,
          providerId,
          model,
          remainingQuota: 'Not provided by provider',
          rateLimitInfo: 'Not provided by provider',
          resetTimeInfo: 'Reset time unknown',
          errorClass: classifyProviderHttpError(res.status),
          errorMessage: msg,
        };
      }

      const text = body.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim();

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
        totalTokens: body.usageMetadata?.totalTokenCount,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini request failed';
      const isQuota = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: isQuota ? 'RATE_LIMIT_OR_QUOTA' : 'PROVIDER_SERVER_ERROR',
        errorMessage: msg,
      };
    }
  }

  if (providerId === 'openrouter' || providerId === 'groq') {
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
        errorMessage: `Missing API key for ${providerId}.`,
      };
    }
    const url =
      providerId === 'openrouter'
        ? 'https://openrouter.ai/api/v1/chat/completions'
        : 'https://api.groq.com/openai/v1/chat/completions';

    try {
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
        }),
      });

      const rl = extractRateLimitMetadata({
        'x-ratelimit-remaining-requests': res.headers.get('x-ratelimit-remaining-requests') ?? undefined,
        'x-ratelimit-limit-requests': res.headers.get('x-ratelimit-limit-requests') ?? undefined,
        'x-ratelimit-reset-requests': res.headers.get('x-ratelimit-reset-requests') ?? undefined,
      });

      if (!res.ok) {
        return {
          ok: false,
          providerId,
          model,
          ...rl,
          errorClass: classifyProviderHttpError(res.status),
          errorMessage: `${providerId} returned HTTP ${res.status}`,
        };
      }

      const json = (await res.json()) as {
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
          errorMessage: `Invalid response payload from ${providerId}.`,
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
      return {
        ok: false,
        providerId,
        model,
        remainingQuota: 'Not provided by provider',
        rateLimitInfo: 'Not provided by provider',
        resetTimeInfo: 'Reset time unknown',
        errorClass: 'NETWORK_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Network error',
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
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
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
