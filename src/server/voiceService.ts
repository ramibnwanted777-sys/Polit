import { GoogleGenAI } from '@google/genai';
import { detectCustomerDialect } from '../shared/darijaEngine';
import type { Language, VoiceTranscriptionResult } from '../shared/types';
import { getEnvVar } from './runtimeEnv';

const MAX_AUDIO_BYTES = 8 * 1024 * 1024; // 8 MB
const VOICE_PER_MINUTE_LIMIT = 15;
const ALLOWED_AUDIO_MIME_BASES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/flac',
  'audio/aac',
]);

const voiceMinuteWindows = new Map<string, number[]>();

export const STT_MODEL_ID = 'gemini-3.5-transcribe';
export const TTS_MODEL_ID = 'gemini-3.8-flash-lite-tts';

export function resetVoiceRateLimitsForTest(): void {
  voiceMinuteWindows.clear();
}

function checkVoiceRateLimit(businessId: string): boolean {
  const key = businessId.trim() || 'global';
  const now = Date.now();
  const active = (voiceMinuteWindows.get(key) || []).filter((ts) => now - ts < 60_000);
  if (active.length >= VOICE_PER_MINUTE_LIMIT) {
    voiceMinuteWindows.set(key, active);
    return false;
  }
  active.push(now);
  voiceMinuteWindows.set(key, active);
  return true;
}

export function normalizeAudioMimeType(rawMime?: string): string | null {
  if (!rawMime || typeof rawMime !== 'string') return null;
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_MIME_BASES.has(base)) return null;
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-wav') return 'audio/wav';
  return base;
}

export function estimateBase64ByteLength(base64: string): number {
  const cleaned = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!cleaned) return 0;
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.floor((cleaned.length * 3) / 4) - padding;
}

export function stripDataUrlPrefix(raw: string): string {
  return raw.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function getStandardGeminiClient(): GoogleGenAI | null {
  const key = (getEnvVar('GEMINI_API_KEY') || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY' || key.length < 10) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getTtsGeminiClient(): GoogleGenAI | null {
  const key = (getEnvVar('GEMINI_API_KEY') || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY' || key.length < 10) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function transcribeVoiceAudio(params: {
  businessId?: string;
  audioBase64: string;
  mimeType: string;
  languageHint?: Language;
}): Promise<VoiceTranscriptionResult & { status: number }> {
  const startedAt = Date.now();
  const normalizedMime = normalizeAudioMimeType(params.mimeType);
  if (!normalizedMime) {
    return {
      ok: false,
      status: 400,
      error: 'Unsupported audio MIME type. Allowed: audio/webm, audio/ogg, audio/mp4, audio/mpeg, audio/wav, audio/flac.',
    };
  }

  const cleanBase64 = stripDataUrlPrefix(params.audioBase64 || '');
  if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    return {
      ok: false,
      status: 400,
      error: 'Valid base64 audio payload is required.',
    };
  }

  const byteLen = estimateBase64ByteLength(cleanBase64);
  if (byteLen <= 0 || byteLen > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'Audio recording exceeds the 8MB safety limit.',
    };
  }

  if (!checkVoiceRateLimit(params.businessId || 'user')) {
    return {
      ok: false,
      status: 429,
      error: 'Voice transcription rate limit reached. Please wait a moment and try again.',
    };
  }

  const ai = getStandardGeminiClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      error: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  try {
    const prompt = [
      'Transcribe the spoken audio accurately word-for-word.',
      'The speaker may use Arabic, Algerian Darija, French, English, or mixed Algerian Arabic/French.',
      'Preserve Darija/Arabic spelling naturally without translating it to another language.',
      params.languageHint ? `Language hint: ${params.languageHint}.` : '',
      'Respond with JSON ONLY in this shape: {"transcript":"...","confidence":0.92,"uncertain":false}',
    ]
      .filter(Boolean)
      .join(' ');

    const response = await ai.models.generateContent({
      model: STT_MODEL_ID,
      contents: [
        { text: prompt },
        {
          inlineData: {
            mimeType: normalizedMime,
            data: cleanBase64,
          },
        },
      ],
    });

    const rawText = (response.text || '').trim();
    const durationMs = Date.now() - startedAt;
    if (!rawText) {
      return {
        ok: false,
        status: 502,
        model: STT_MODEL_ID,
        durationMs,
        error: 'Empty transcription returned by speech model.',
      };
    }

    let transcript = rawText;
    let confidence = 0.85;
    let uncertain = false;

    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as {
          transcript?: string;
          confidence?: number;
          uncertain?: boolean;
        };
        if (typeof parsed.transcript === 'string') {
          transcript = parsed.transcript.trim();
        }
        if (typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)) {
          confidence = Math.max(0, Math.min(1, parsed.confidence));
        }
        if (typeof parsed.uncertain === 'boolean') {
          uncertain = parsed.uncertain;
        }
      } catch {
        // Fallback to raw text transcription
      }
    }

    const lowConfidence = uncertain || confidence < 0.65 || transcript.length < 2;
    const dialect = detectCustomerDialect(transcript, params.languageHint || 'ar');

    return {
      ok: true,
      status: 200,
      transcript,
      detectedDialect: dialect.dialect,
      confidence,
      lowConfidence,
      model: STT_MODEL_ID,
      durationMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Speech transcription failed.';
    const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 503;
    return {
      ok: false,
      status,
      model: STT_MODEL_ID,
      durationMs: Date.now() - startedAt,
      error: msg,
    };
  }
}

export async function synthesizeSpeech(params: {
  businessId?: string;
  text: string;
  language?: Language;
  voiceName?: string;
}): Promise<{
  ok: boolean;
  status: number;
  audioBase64?: string;
  mimeType?: string;
  model: string;
  durationMs?: number;
  error?: string;
}> {
  const startedAt = Date.now();
  const cleanText = (params.text || '').trim().slice(0, 3000);
  if (!cleanText) {
    return {
      ok: false,
      status: 400,
      model: TTS_MODEL_ID,
      error: 'Text is required for speech synthesis.',
    };
  }

  if (!checkVoiceRateLimit(params.businessId || 'user')) {
    return {
      ok: false,
      status: 429,
      model: TTS_MODEL_ID,
      error: 'Voice synthesis rate limit reached. Please wait a moment and try again.',
    };
  }

  const ttsAi = getTtsGeminiClient();
  if (!ttsAi) {
    return {
      ok: false,
      status: 503,
      model: TTS_MODEL_ID,
      error: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  try {
    const response = await ttsAi.models.generateContent({
      model: TTS_MODEL_ID,
      contents: cleanText,
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.voiceName || 'Kore',
            },
          },
        },
      },
    });

    const parts = response.candidates?.[0]?.content?.parts || [];
    let audioBase64: string | undefined;
    let mimeType = 'audio/wav';

    for (const part of parts) {
      const inline = (part as { inlineData?: { data?: string; mimeType?: string } }).inlineData;
      if (inline?.data) {
        audioBase64 = typeof inline.data === 'string' ? inline.data : bytesToBase64(inline.data as unknown as Uint8Array);
        if (inline.mimeType) mimeType = inline.mimeType;
        break;
      }
    }

    const durationMs = Date.now() - startedAt;
    if (!audioBase64) {
      return {
        ok: false,
        status: 502,
        model: TTS_MODEL_ID,
        durationMs,
        error: 'Speech model returned no audio output.',
      };
    }

    return {
      ok: true,
      status: 200,
      audioBase64,
      mimeType,
      model: TTS_MODEL_ID,
      durationMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Speech synthesis failed.';
    const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 503;
    return {
      ok: false,
      status,
      model: TTS_MODEL_ID,
      durationMs: Date.now() - startedAt,
      error: msg,
    };
  }
}
