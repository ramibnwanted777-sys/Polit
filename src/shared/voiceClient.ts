import type { Language, VoiceTranscriptionResult } from './types';

export interface ActiveVoiceRecording {
  stop: () => Promise<{ audioBase64: string; mimeType: string }>;
  cancel: () => void;
}

export interface ActiveTtsPlayback {
  stop: () => void;
}

export function isVoiceRecordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export async function startVoiceRecorder(): Promise<ActiveVoiceRecording> {
  if (!isVoiceRecordingSupported()) {
    throw new Error('Microphone recording is not supported in this browser.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/webm')
    ? 'audio/webm'
    : 'audio/mp4';
  const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
  const chunks: BlobPart[] = [];

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  recorder.start(250);

  const stopTracks = () => {
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
  };

  return {
    stop: () =>
      new Promise<{ audioBase64: string; mimeType: string }>((resolve, reject) => {
        recorder.onstop = () => {
          stopTracks();
          const blob = new Blob(chunks, { type: recorder.mimeType || preferredMime });
          const reader = new FileReader();
          reader.onloadend = () => {
            const dataUrl = String(reader.result || '');
            const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
            resolve({
              audioBase64: base64,
              mimeType: blob.type || preferredMime,
            });
          };
          reader.onerror = () => reject(new Error('Failed to encode recorded audio.'));
          reader.readAsDataURL(blob);
        };
        try {
          recorder.stop();
        } catch (err) {
          stopTracks();
          reject(err);
        }
      }),
    cancel: () => {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      stopTracks();
    },
  };
}

export async function transcribeVoiceAudio(params: {
  audioBase64: string;
  mimeType: string;
  businessId?: string;
  languageHint?: Language;
  headers?: Record<string, string>;
}): Promise<VoiceTranscriptionResult> {
  const res = await fetch('/api/voice/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(params.headers || {}),
    },
    body: JSON.stringify({
      businessId: params.businessId,
      audioBase64: params.audioBase64,
      mimeType: params.mimeType,
      languageHint: params.languageHint,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    result?: VoiceTranscriptionResult;
  };
  if (!res.ok || !data.ok) {
    return {
      ok: false,
      error: data.error || 'Voice transcription failed.',
    };
  }
  const inner = data.result || ({ ok: true } as VoiceTranscriptionResult);
  return {
    ...inner,
    ok: true,
    text: inner.text || inner.transcript || '',
    normalizedText: inner.normalizedText || inner.text || inner.transcript || '',
  };
}

export async function playTextToSpeech(params: {
  text: string;
  language?: Language;
  voiceName?: string;
  businessId?: string;
  headers?: Record<string, string>;
  onEnded?: () => void;
}): Promise<ActiveTtsPlayback> {
  try {
    const res = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(params.headers || {}),
      },
      body: JSON.stringify({
        text: params.text,
        voiceName: params.voiceName,
        businessId: params.businessId,
      }),
    });
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => {
        URL.revokeObjectURL(url);
        params.onEnded?.();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        params.onEnded?.();
      };
      await audio.play();
      return {
        stop: () => {
          try {
            audio.pause();
            audio.currentTime = 0;
          } catch {
            // ignore
          }
          URL.revokeObjectURL(url);
        },
      };
    }
  } catch {
    // Fall back to browser speechSynthesis if server TTS unavailable
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(params.text);
    utter.lang =
      params.language === 'fr' ? 'fr-FR' : params.language === 'en' ? 'en-US' : 'ar-DZ';
    utter.onend = () => params.onEnded?.();
    utter.onerror = () => params.onEnded?.();
    window.speechSynthesis.speak(utter);
    return {
      stop: () => {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      },
    };
  }

  throw new Error('Speech playback unavailable.');
}

export async function streamSseEndpoint<
  TMeta = Record<string, unknown>,
  TDone = Record<string, unknown>
>(params: {
  url: string;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  onMeta?: (meta: TMeta) => void;
  onToken?: (delta: string, fullText: string) => void;
}): Promise<{ ok: boolean; text: string; donePayload?: TDone; error?: string }> {
  const timeoutMs = params.timeoutMs ?? 35000;
  const timeoutController = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          timeoutController.abort();
        }, timeoutMs)
      : null;

  const onCallerAbort = () => timeoutController.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      timeoutController.abort();
    } else {
      params.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  try {
    const res = await fetch(params.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(params.headers || {}),
      },
      body: JSON.stringify(params.body),
      signal: timeoutController.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('text/event-stream') || !res.body) {
      const jsonErr = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        text?: string;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && jsonErr.ok),
        text: jsonErr.text || '',
        donePayload: jsonErr as unknown as TDone,
        error: jsonErr.error || `Request failed (${res.status})`,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let donePayload: TDone | undefined;
    let streamError: string | undefined;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx !== -1) {
        const frame = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        sepIdx = buffer.indexOf('\n\n');

        const lines = frame
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (lines.length === 0) continue;

        try {
          const evt = JSON.parse(lines.join('\n')) as {
            type?: string;
            text?: string;
            error?: string;
          };
          if (evt.type === 'meta') {
            params.onMeta?.(evt as unknown as TMeta);
          } else if (evt.type === 'delta' && typeof evt.text === 'string') {
            fullText += evt.text;
            params.onToken?.(evt.text, fullText);
          } else if (evt.type === 'done') {
            if (typeof evt.text === 'string' && evt.text.length >= fullText.length) {
              fullText = evt.text;
            }
            donePayload = evt as unknown as TDone;
          } else if (evt.type === 'error') {
            streamError = evt.error || 'AI stream error.';
          }
        } catch {
          // Ignore malformed SSE line
        }
      }
    }

    if (streamError) {
      return { ok: false, text: fullText, donePayload, error: streamError };
    }
    return { ok: true, text: fullText, donePayload };
  } catch (err) {
    if (timedOut) {
      return {
        ok: false,
        text: '',
        error: 'AI response timed out. Please retry.',
      };
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (params.signal) {
      params.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}
