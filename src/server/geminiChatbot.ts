import type { GeminiChatModelId } from '../shared/types';
import type { ChatTurnPayload } from '../shared/geminiChat';
import { invokeProviderChat, invokeProviderChatStream } from './providers';

export async function invokeGeminiChatTurn(params: {
  model: GeminiChatModelId;
  systemInstruction?: string;
  history?: ChatTurnPayload[];
  message: string;
}): Promise<{
  ok: boolean;
  status: number;
  text?: string;
  model: string;
  totalTokens?: number;
  error?: string;
}> {
  const result = await invokeProviderChat({
    businessId: 'server_global',
    providerId: 'gemini',
    model: params.model,
    systemInstruction: params.systemInstruction || 'You are a helpful AI assistant.',
    userPrompt: params.message,
    conversationHistory: params.history,
  });

  if (!result.ok) {
    const status = result.errorClass === 'AUTH_ERROR' ? 401 : result.errorClass === 'RATE_LIMIT_OR_QUOTA' ? 429 : 500;
    return {
      ok: false,
      status,
      model: params.model,
      error: result.errorMessage || 'Gemini chat request failed.',
    };
  }

  return {
    ok: true,
    status: 200,
    text: result.text,
    model: result.model,
  };
}

export async function* invokeGeminiChatTurnStream(params: {
  model: GeminiChatModelId;
  systemInstruction?: string;
  history?: ChatTurnPayload[];
  message: string;
}): AsyncGenerator<any> {
  const stream = invokeProviderChatStream({
    businessId: 'server_global',
    providerId: 'gemini',
    model: params.model,
    systemInstruction: params.systemInstruction || 'You are a helpful AI assistant.',
    userPrompt: params.message,
    conversationHistory: params.history,
  });

  for await (const chunk of stream) {
    yield chunk;
  }
}

export async function generateLayeredSvgDraftWithGemini(params: {
  prompt: string;
  aspectRatio?: string;
}): Promise<{
  ok: boolean;
  status: number;
  svgContent?: string;
  error?: string;
}> {
  const systemInstruction = `You are an expert SVG designer and UI engineer. Generate clean, valid SVG code based on the user request. Return ONLY the raw <svg>...</svg> XML string, with no markdown code blocks, no explanations, no HTML wrapping. Include viewBox, width, height, and distinct <g id="layer_..."> groups with data-layer-name attributes.`;
  
  const result = await invokeProviderChat({
    businessId: 'server_global',
    providerId: 'gemini',
    model: 'gemini-4-hydrogen',
    systemInstruction,
    userPrompt: params.prompt,
  });

  if (!result.ok || !result.text) {
    return {
      ok: false,
      status: 500,
      error: result.errorMessage || 'Failed to generate SVG draft.',
    };
  }

  let svg = result.text.trim();
  if (svg.startsWith('```xml')) {
    svg = svg.slice(6);
  } else if (svg.startsWith('```svg')) {
    svg = svg.slice(6);
  } else if (svg.startsWith('```')) {
    svg = svg.slice(3);
  }
  if (svg.endsWith('```')) {
    svg = svg.slice(0, -3);
  }
  svg = svg.trim();

  if (!svg.startsWith('<svg')) {
    return {
      ok: false,
      status: 500,
      error: 'Generated output is not valid SVG XML.',
    };
  }

  return {
    ok: true,
    status: 200,
    svgContent: svg,
  };
}
