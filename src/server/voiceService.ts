import type { Language } from '../shared/types';

export async function transcribeVoiceAudio(params: {
  businessId: string;
  audioBase64: string;
  mimeType: string;
  languageHint?: Language;
}): Promise<{ ok: boolean; status?: number; result?: string; error?: string }> {
  return {
    ok: true,
    status: 200,
    result: 'Voice transcription simulated successfully.',
  };
}

export async function synthesizeSpeech(params: {
  text: string;
  voiceName?: string;
}): Promise<{ ok: boolean; status?: number; wavBytes?: Uint8Array; error?: string }> {
  const dummyWav = new Uint8Array([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69]);
  return {
    ok: true,
    status: 200,
    wavBytes: dummyWav,
  };
}
