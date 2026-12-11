import {
  isAllowedFreeChatModel,
  normalizeChatHistory,
  type ChatTurnPayload,
} from '../shared/geminiChat';
import { extractSvgBlockFromText } from '../shared/svgLayers';
import type { GeminiChatModelId } from '../shared/types';
import { getEnvVar } from './runtimeEnv';

function getServerGeminiApiKey(): string | null {
  const key = (getEnvVar('GEMINI_API_KEY') || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY' || key.length < 10) {
    return null;
  }
  return key;
}

function classifyGeminiHttpStatus(httpStatus: number, message: string): { status: number; message: string } {
  const lower = message.toLowerCase();
  if (httpStatus === 403 || lower.includes('permission_denied')) {
    return { status: 403, message };
  }
  if (httpStatus === 400 || lower.includes('api_key_invalid') || lower.includes('invalid_argument')) {
    return { status: 400, message };
  }
  if (httpStatus === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return { status: 429, message };
  }
  if (httpStatus === 404 || lower.includes('not_found')) {
    return { status: 404, message };
  }
  return { status: 503, message };
}

export async function invokeGeminiChatTurn(params: {
  model: GeminiChatModelId;
  systemInstruction?: string;
  history?: ChatTurnPayload[];
  message: string;
}): Promise<{
  ok: boolean;
  status: number;
  text?: string;
  model: GeminiChatModelId;
  totalTokens?: number;
  error?: string;
}> {
  if (!isAllowedFreeChatModel(params.model)) {
    return {
      ok: false,
      status: 400,
      model: 'gemini-4-hydrogen',
      error: `Model "${String(params.model)}" is not enabled. Only free models gemini-4-hydrogen and gemini-3.5-flash-lite are active.`,
    };
  }

  const apiKey = getServerGeminiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      model: params.model,
      error: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  const cleanHistory = normalizeChatHistory(params.history);
  const contents = [
    ...cleanHistory.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [{ text: params.message.trim().slice(0, 6000) }],
    },
  ];

  const systemInstruction = (params.systemInstruction || '').trim().slice(0, 4000);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let resp: Response;
    try {
      resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          params.model
        )}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
            contents,
          }),
          signal: controller.signal,
        }
      );
    } finally {
      clearTimeout(timer);
    }

    const body = (await resp.json().catch(() => ({}))) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { totalTokenCount?: number };
      error?: { message?: string };
    };

    if (!resp.ok) {
      const classified = classifyGeminiHttpStatus(
        resp.status,
        body.error?.message || `Gemini API returned HTTP ${resp.status}`
      );
      return {
        ok: false,
        status: classified.status,
        model: params.model,
        error: classified.message,
      };
    }

    const replyText = body.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('')
      .trim();

    if (!replyText) {
      return {
        ok: false,
        status: 502,
        model: params.model,
        error: 'Gemini returned an empty response.',
      };
    }

    return {
      ok: true,
      status: 200,
      text: replyText,
      model: params.model,
      totalTokens: body.usageMetadata?.totalTokenCount,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gemini API request failed';
    return {
      ok: false,
      status: 503,
      model: params.model,
      error: msg,
    };
  }
}

export type GeminiChatStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; text: string; model: GeminiChatModelId; totalTokens?: number; latencyMs: number }
  | { type: 'error'; status: number; model: GeminiChatModelId; error: string };

export async function* invokeGeminiChatTurnStream(params: {
  model: GeminiChatModelId;
  systemInstruction?: string;
  history?: ChatTurnPayload[];
  message: string;
}): AsyncGenerator<GeminiChatStreamEvent> {
  if (!isAllowedFreeChatModel(params.model)) {
    yield {
      type: 'error',
      status: 400,
      model: 'gemini-4-hydrogen',
      error: `Model "${String(params.model)}" is not enabled. Only free models gemini-4-hydrogen and gemini-3.5-flash-lite are active.`,
    };
    return;
  }

  const apiKey = getServerGeminiApiKey();
  if (!apiKey) {
    yield {
      type: 'error',
      status: 503,
      model: params.model,
      error: 'GEMINI_API_KEY is not configured on the server.',
    };
    return;
  }

  const cleanHistory = normalizeChatHistory(params.history);
  const contents = [
    ...cleanHistory.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [{ text: params.message.trim().slice(0, 6000) }],
    },
  ];
  const systemInstruction = (params.systemInstruction || '').trim().slice(0, 4000);
  const startedAt = Date.now();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    let resp: Response;
    try {
      resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          params.model
        )}:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
            contents,
          }),
          signal: controller.signal,
        }
      );
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok || !resp.body) {
      const body = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
      const classified = classifyGeminiHttpStatus(
        resp.status,
        body.error?.message || `Gemini API returned HTTP ${resp.status}`
      );
      yield {
        type: 'error',
        status: classified.status,
        model: params.model,
        error: classified.message,
      };
      return;
    }

    const reader = resp.body.getReader();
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
            candidates?: { content?: { parts?: { text?: string }[] } }[];
            usageMetadata?: { totalTokenCount?: number };
          };
          const piece = parsed.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
          if (piece) {
            fullText += piece;
            yield { type: 'delta', text: piece };
          }
          if (parsed.usageMetadata?.totalTokenCount) {
            totalTokens = parsed.usageMetadata.totalTokenCount;
          }
        } catch {
          // Ignore malformed SSE line
        }
      }
    }

    if (!fullText.trim()) {
      yield {
        type: 'error',
        status: 502,
        model: params.model,
        error: 'Gemini stream returned an empty response.',
      };
      return;
    }

    yield {
      type: 'done',
      text: fullText.trim(),
      model: params.model,
      totalTokens,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    yield {
      type: 'error',
      status: 503,
      model: params.model,
      error: err instanceof Error ? err.message : 'Gemini streaming request failed',
    };
  }
}

const ASPECT_VIEWBOX: Record<string, string> = {
  '16:9': '0 0 960 540',
  '1:1': '0 0 600 600',
  '4:3': '0 0 800 600',
  '9:16': '0 0 540 960',
};

export async function generateLayeredSvgDraftWithGemini(params: {
  prompt: string;
  aspectRatio?: string;
}): Promise<{
  ok: boolean;
  status: number;
  svg?: string;
  model: string;
  error?: string;
}> {
  const apiKey = getServerGeminiApiKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      model: 'gemini-4-hydrogen',
      error: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  const viewBox = ASPECT_VIEWBOX[params.aspectRatio || '16:9'] || '0 0 800 420';
  const [, , width, height] = viewBox.split(' ');
  const userPrompt = params.prompt.trim().slice(0, 1000);

  const systemInstruction = `You are a precision vector SVG graphic designer. Output ONLY a single valid, self-contained <svg> document with xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}".
Rules:
1. Organize the artwork into 3 to 5 top-level semantic <g> layers with clear id and data-layer-name attributes (e.g. id="layer_background" data-layer-name="Background", id="layer_accents" data-layer-name="Decorative Shapes", id="layer_subject" data-layer-name="Main Subject", id="layer_typography" data-layer-name="Typography").
2. Include clean geometric shapes (<rect>, <circle>, <path>, <polygon>) and editable <text> nodes matching the requested language (Arabic/English/French).
3. Use solid hex colors on fills/strokes (e.g. fill="#101828") so each layer can be restyled easily.
4. NEVER include <script>, <foreignObject>, external href/src URLs, or on* event handlers.
5. Do not output markdown explanations — return the <svg>...</svg> markup directly.`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let resp: Response;
    try {
      resp = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [
              { role: 'user', parts: [{ text: `Design an editable layered vector graphic for: ${userPrompt}` }] },
            ],
          }),
          signal: controller.signal,
        }
      );
    } finally {
      clearTimeout(timer);
    }

    const body = (await resp.json().catch(() => ({}))) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      error?: { message?: string };
    };

    if (!resp.ok) {
      const classified = classifyGeminiHttpStatus(
        resp.status,
        body.error?.message || `Gemini API returned HTTP ${resp.status}`
      );
      return {
        ok: false,
        status: classified.status,
        model: 'gemini-4-hydrogen',
        error: classified.message,
      };
    }

    const rawText =
      body.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('') || '';
    const svg = extractSvgBlockFromText(rawText);
    if (!svg) {
      return {
        ok: false,
        status: 502,
        model: 'gemini-4-hydrogen',
        error: 'Model output did not contain a valid <svg> block.',
      };
    }

    return {
      ok: true,
      status: 200,
      svg,
      model: 'gemini-4-hydrogen',
    };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      model: 'gemini-4-hydrogen',
      error: err instanceof Error ? err.message : 'Gemini API request failed',
    };
  }
}
