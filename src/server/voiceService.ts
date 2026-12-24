import { GoogleGenAI } from '@google/genai';
import { detectCustomerDialect } from '../shared/darijaEngine';
import type { Language, VoiceTranscriptionResult } from '../shared/types';
import { getProviderEnvKey } from './providers';
import { getEnvVar } from './runtimeEnv';
import { resolveProviderKeysForBusiness } from './platformAiManager';

export const ALLOWED_VOICE_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
]);

export const MIN_VOICE_AUDIO_BYTES = 16;
export const MAX_VOICE_AUDIO_BYTES = 5 * 1024 * 1024; // 5MB limit

export function normalizeAudioMimeType(rawMime?: string): string {
  const base = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-wav') return 'audio/wav';
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base;
}

export function estimateBase64DecodedBytes(cleanBase64: string): number {
  const pad = cleanBase64.endsWith('==') ? 2 : cleanBase64.endsWith('=') ? 1 : 0;
  return Math.floor((cleanBase64.length * 3) / 4) - pad;
}

export function validateVoiceAudioInput(params: {
  audioBase64?: string;
  mimeType?: string;
}):
  | { ok: true; cleanBase64: string; mimeType: string; byteLength: number }
  | { ok: false; status: number; error: string } {
  const cleanMime = normalizeAudioMimeType(params.mimeType);
  if (!cleanMime || !ALLOWED_VOICE_MIME_TYPES.has(cleanMime)) {
    return {
      ok: false,
      status: 400,
      error: `Unsupported voice MIME type "${params.mimeType || 'unknown'}". Allowed: WebM, OGG, MP4, MP3/MPEG, WAV, AAC, FLAC.`,
    };
  }

  const rawB64 = (params.audioBase64 || '').trim();
  const cleanBase64 = rawB64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid base64 voice payload.',
    };
  }

  const byteLength = estimateBase64DecodedBytes(cleanBase64);
  if (byteLength < MIN_VOICE_AUDIO_BYTES) {
    return {
      ok: false,
      status: 400,
      error: 'Recorded voice note is too short or empty.',
    };
  }
  if (byteLength > MAX_VOICE_AUDIO_BYTES) {
    return {
      ok: false,
      status: 400,
      error: 'Voice note exceeds maximum 5MB size limit.',
    };
  }

  return { ok: true, cleanBase64, mimeType: cleanMime, byteLength };
}

export function buildVoiceTranscriptionResult(params: {
  rawTranscript: string;
  model: string;
  durationMs: number;
  languageHint?: Language;
}): VoiceTranscriptionResult {
  const transcript = (params.rawTranscript || '')
    .replace(/^```[\w-]*\s*/g, '')
    .replace(/```$/g, '')
    .trim();
  const normalizedText = transcript.replace(/\s+/g, ' ').trim();

  if (!normalizedText) {
    return {
      ok: false,
      error: 'No intelligible speech detected in voice recording.',
      model: params.model,
      durationMs: params.durationMs,
    };
  }

  const dialectInfo = detectCustomerDialect(normalizedText);
  const wordCount = normalizedText.split(/\s+/).filter(Boolean).length;
  const baseConfidence = dialectInfo.confidence || 0.72;
  const confidence =
    wordCount <= 1 && normalizedText.length < 4
      ? Math.min(0.45, baseConfidence)
      : Number(Math.min(0.96, baseConfidence).toFixed(2));
  const lowConfidence = confidence < 0.55 || /\[\?\]|\[unclear\]|غير واضح/i.test(normalizedText);

  return {
    ok: true,
    transcript,
    text: transcript,
    normalizedText,
    detectedDialect: dialectInfo.dialect || params.languageHint || 'ar',
    confidence,
    lowConfidence,
    model: params.model,
    durationMs: params.durationMs,
  };
}

function getServerGeminiKey(): string | null {
  const key = getEnvVar('GEMINI_API_KEY')?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY' || key.length < 10) return null;
  return key;
}

function voiceFileExtension(mimeType: string): string {
  const mime = (mimeType || '').toLowerCase();
  if (mime.includes('mp4') || mime.includes('m4a')) return 'mp4';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('flac')) return 'flac';
  if (mime.includes('aac')) return 'aac';
  return 'mp3';
}

/** Transcribes audio with Groq's free Whisper endpoint (OpenAI-compatible). */
async function transcribeWithGroqWhisper(params: {
  apiKey: string;
  audioBase64: string;
  mimeType: string;
  languageHint?: Language;
  startedAt: number;
}): Promise<{ ok: boolean; result?: VoiceTranscriptionResult; error?: string }> {
  const binary = atob(params.audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  const models = ['whisper-large-v3-turbo', 'whisper-large-v3'];
  let lastError = 'Groq transcription failed.';

  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const form = new FormData();
      form.append(
        'file',
        new Blob([buffer], { type: params.mimeType }),
        `voice.${voiceFileExtension(params.mimeType)}`
      );
      form.append('model', model);
      form.append('response_format', 'json');
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${params.apiKey}` },
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) {
        lastError = `groq returned HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) break;
        continue;
      }
      const data = (await res.json().catch(() => ({}))) as { text?: string };
      const structured = buildVoiceTranscriptionResult({
        rawTranscript: data.text || '',
        model,
        durationMs: Date.now() - params.startedAt,
        languageHint: params.languageHint,
      });
      if (!structured.ok) {
        return { ok: false, error: structured.error || 'No speech could be transcribed.' };
      }
      return { ok: true, result: structured };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Groq transcription error.';
      lastError = /abort/i.test(msg) ? 'Voice transcription timed out.' : msg;
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: lastError };
}

export async function transcribeVoiceAudio(params: {
  businessId: string;
  audioBase64: string;
  mimeType: string;
  languageHint?: Language;
}): Promise<{ ok: boolean; status?: number; result?: VoiceTranscriptionResult; error?: string }> {
  const validation = validateVoiceAudioInput({
    audioBase64: params.audioBase64,
    mimeType: params.mimeType,
  });
  if (!validation.ok) {
    return { ok: false, status: validation.status, error: validation.error };
  }

  const apiKey = getServerGeminiKey();
  let lastError = 'Voice transcription failed.';
  const startedAt = Date.now();

  if (apiKey) {
  const audioAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const standardAi = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const hintText = params.languageHint
    ? `Preferred context hint: ${params.languageHint}.`
    : 'Detect Arabic, Algerian Darija (including Arabizi), French, or English naturally.';

  const prompt = [
    'Transcribe this e-commerce customer voice message accurately verbatim in the original spoken language/dialect (Arabic, Algerian Darija, French, or English).',
    hintText,
    'Preserve product names, quantities, wilaya names, and phone numbers accurately. Output ONLY the clean transcript text without commentary.',
  ].join(' ');

  const attempts: { client: GoogleGenAI; model: string }[] = [
    { client: audioAi, model: 'gemini-3.5-transcribe' },
    { client: standardAi, model: 'gemini-4-hydrogen' },
  ];

  for (const attempt of attempts) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const interactionPromise = attempt.client.interactions.create({
        model: attempt.model,
        input: [
          {
            type: 'audio',
            data: validation.cleanBase64,
            mime_type: validation.mimeType,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        store: false,
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Voice transcription timed out.')), 15000);
      });

      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const rawText = interaction.output_text?.trim() || '';
      const structured = buildVoiceTranscriptionResult({
        rawTranscript: rawText,
        model: attempt.model,
        durationMs: Date.now() - startedAt,
        languageHint: params.languageHint,
      });

      if (!structured.ok) {
        return {
          ok: false,
          status: 422,
          error: structured.error || 'No speech could be transcribed.',
        };
      }

      return {
        ok: true,
        status: 200,
        result: structured,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Voice transcription error.';
      if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(lastError)) {
        break;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  }

  // Fallback: Groq Whisper (free tier). Uses the store's own Groq key or the platform Groq key.
  const keys = await resolveProviderKeysForBusiness(params.businessId, ['groq']).catch(
    () => ({}) as Partial<Record<'groq', string>>
  );
  const groqKey = keys.groq?.trim() || getProviderEnvKey('groq')?.trim();
  if (groqKey) {
    const groqOutcome = await transcribeWithGroqWhisper({
      apiKey: groqKey,
      audioBase64: validation.cleanBase64,
      mimeType: validation.mimeType,
      languageHint: params.languageHint,
      startedAt,
    });
    if (groqOutcome.ok && groqOutcome.result) {
      return { ok: true, status: 200, result: groqOutcome.result };
    }
    if (groqOutcome.error) lastError = groqOutcome.error;
  } else if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'No voice transcription AI key is configured on the server (GEMINI_API_KEY or a free Groq key).',
    };
  }

  return {
    ok: false,
    status: /RESOURCE_EXHAUSTED|429/i.test(lastError) ? 429 : 502,
    error: lastError,
  };
}

export async function synthesizeSpeech(_params: {
  text: string;
  voiceName?: string;
}): Promise<{ ok: boolean; status?: number; wavBytes?: Uint8Array; error?: string }> {
  return {
    ok: false,
    status: 501,
    error: 'Server audio synthesis is disabled; browser SpeechSynthesis fallback is active.',
  };
}
