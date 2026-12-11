import { GoogleGenAI, type Content, type GenerateContentResponse } from '@google/genai';
import {
  isAllowedFreeChatModel,
  normalizeChatHistory,
  type ChatTurnPayload,
} from '../shared/geminiChat';
import { extractSvgBlockFromText } from '../shared/svgLayers';
import type { GeminiChatModelId } from '../shared/types';

function createServerGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY;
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

function classifyGeminiErrorStatus(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err || 'Gemini API request failed');
  const lower = msg.toLowerCase();
  if (lower.includes('403') || lower.includes('permission_denied')) {
    return { status: 403, message: msg };
  }
  if (lower.includes('400') || lower.includes('api_key_invalid') || lower.includes('invalid_argument')) {
    return { status: 400, message: msg };
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return { status: 429, message: msg };
  }
  if (lower.includes('404') || lower.includes('not_found')) {
    return { status: 404, message: msg };
  }
  return { status: 503, message: msg };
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

  const ai = createServerGeminiClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      model: params.model,
      error: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  const cleanHistory = normalizeChatHistory(params.history);
  const sdkHistory: Content[] = cleanHistory.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));

  const systemInstruction = (params.systemInstruction || '').trim().slice(0, 4000);
  const message = params.message.trim().slice(0, 6000);

  try {
    const chat = ai.chats.create({
      model: params.model,
      history: sdkHistory,
      config: systemInstruction ? { systemInstruction } : undefined,
    });

    const response: GenerateContentResponse = await chat.sendMessage({
      message,
    });

    const replyText = response.text?.trim();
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
      totalTokens: response.usageMetadata?.totalTokenCount,
    };
  } catch (err) {
    const classified = classifyGeminiErrorStatus(err);
    return {
      ok: false,
      status: classified.status,
      model: params.model,
      error: classified.message,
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
  const ai = createServerGeminiClient();
  if (!ai) {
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
    const response: GenerateContentResponse = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Design an editable layered vector graphic for: ${userPrompt}`,
      config: {
        systemInstruction,
      },
    });

    const rawText = response.text ?? '';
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
    const classified = classifyGeminiErrorStatus(err);
    return {
      ok: false,
      status: classified.status,
      model: 'gemini-4-hydrogen',
      error: classified.message,
    };
  }
}
