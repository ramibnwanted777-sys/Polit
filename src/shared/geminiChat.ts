import type { GeminiChatModelId } from './types';

export interface ChatTurnPayload {
  role: 'user' | 'model';
  text: string;
}

export interface GeminiChatRequestPayload {
  model?: GeminiChatModelId;
  systemInstruction?: string;
  history?: ChatTurnPayload[];
  message: string;
}

export interface GeminiChatResponsePayload {
  ok: boolean;
  status: number;
  model: string;
  text?: string;
  error?: string;
  totalTokens?: number;
}
