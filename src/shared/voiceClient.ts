export interface VoiceTranscribeResult {
  ok: boolean;
  text?: string;
  normalizedText?: string;
  language?: string;
  dialect?: string;
  confidence?: number;
  lowConfidence?: boolean;
  error?: string;
  code?: string;
}

export interface ActiveVoiceRecording {
  stop: () => Promise<{ audioBase64: string; mimeType: string }>;
  cancel: () => void;
}

export interface ActiveTtsPlayback {
  stop: () => void;
  done: Promise<void>;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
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
    throw new Error('Voice recording is not supported in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const candidateMimeTypes = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  const selectedMime = candidateMimeTypes.find((mime) => {
    try {
      return typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime);
    } catch {
      return false;
    }
  });

  const recorder = selectedMime
    ? new MediaRecorder(stream, { mimeType: selectedMime })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  let cancelled = false;

  const stopTracks = () => {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore cleanup errors
      }
    });
  };

  recorder.ondataavailable = (event: BlobEvent) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  recorder.start(200);

  return {
    cancel: () => {
      cancelled = true;
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // Ignore stop errors
      }
      stopTracks();
    },
    stop: () =>
      new Promise<{ audioBase64: string; mimeType: string }>((resolve, reject) => {
        if (cancelled) {
          stopTracks();
          reject(new Error('Recording was cancelled.'));
          return;
        }
        recorder.onerror = () => {
          stopTracks();
          reject(new Error('Failed to capture microphone audio.'));
        };
        recorder.onstop = async () => {
          stopTracks();
          if (cancelled) {
            reject(new Error('Recording was cancelled.'));
            return;
          }
          try {
            const rawMime = recorder.mimeType || selectedMime || 'audio/webm';
            const cleanMime = rawMime.split(';')[0].trim() || 'audio/webm';
            const blob = new Blob(chunks, { type: cleanMime });
            if (blob.size === 0) {
              reject(new Error('No audio was captured. Please hold and speak clearly.'));
              return;
            }
            const buffer = await blob.arrayBuffer();
            resolve({
              audioBase64: arrayBufferToBase64(buffer),
              mimeType: cleanMime,
            });
          } catch (error: unknown) {
            reject(error instanceof Error ? error : new Error('Audio encoding failed.'));
          }
        };
        try {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          } else {
            recorder.onstop?.(new Event('stop'));
          }
        } catch (error: unknown) {
          stopTracks();
          reject(error instanceof Error ? error : new Error('Could not stop recorder.'));
        }
      }),
  };
}

export async function transcribeVoiceAudio(params: {
  audioBase64: string;
  mimeType: string;
  businessId?: string;
  languageHint?: 'ar' | 'fr' | 'en';
  headers: Record<string, string>;
}): Promise<VoiceTranscribeResult> {
  const res = await fetch('/api/voice/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...params.headers,
    },
    body: JSON.stringify({
      audioBase64: params.audioBase64,
      mimeType: params.mimeType,
      businessId: params.businessId,
      languageHint: params.languageHint,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as VoiceTranscribeResult;
  if (!res.ok) {
    return {
      ok: false,
      error: data.error || `Voice transcription failed (${res.status}).`,
      code: data.code,
    };
  }
  return data;
}

export async function playTextToSpeech(params: {
  text: string;
  language?: 'ar' | 'fr' | 'en';
  headers: Record<string, string>;
  onEnded?: () => void;
}): Promise<ActiveTtsPlayback> {
  const trimmed = params.text.trim();
  if (!trimmed) {
    throw new Error('No text provided for speech playback.');
  }

  const res = await fetch('/api/voice/tts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...params.headers,
    },
    body: JSON.stringify({
      text: trimmed.slice(0, 1200),
      language: params.language,
    }),
  });

  if (!res.ok) {
    const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errPayload.error || `Speech synthesis failed (${res.status}).`);
  }

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const audio = new Audio(objectUrl);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      audio.pause();
      audio.src = '';
    } catch {
      // Ignore cleanup errors
    }
    URL.revokeObjectURL(objectUrl);
  };

  const done = new Promise<void>((resolve, reject) => {
    audio.onended = () => {
      cleanup();
      params.onEnded?.();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      params.onEnded?.();
      reject(new Error('Audio playback failed in this browser.'));
    };
    audio.play().catch((err) => {
      cleanup();
      params.onEnded?.();
      reject(err instanceof Error ? err : new Error('Audio playback blocked by browser.'));
    });
  });

  return {
    stop: () => {
      cleanup();
      params.onEnded?.();
    },
    done,
  };
}

export async function streamSseEndpoint<TMeta = Record<string, unknown>, TDone = Record<string, unknown>>(params: {
  url: string;
  body: unknown;
  headers: Record<string, string>;
  signal?: AbortSignal;
  onMeta?: (payload: TMeta) => void;
  onToken?: (delta: string, fullText: string) => void;
  onDone?: (payload: TDone) => void;
  onError?: (errorMessage: string) => void;
}): Promise<{ ok: boolean; text: string; donePayload?: TDone; error?: string }> {
  const res = await fetch(params.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...params.headers,
    },
    body: JSON.stringify(params.body),
    signal: params.signal,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok || contentType.includes('application/json')) {
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      reply?: string;
      text?: string;
      error?: string;
    };
    if (!res.ok || json.ok === false) {
      const msg = json.error || `Request failed (${res.status}).`;
      params.onError?.(msg);
      return { ok: false, text: '', error: msg };
    }
    const text = json.reply || json.text || '';
    if (text) {
      params.onToken?.(text, text);
    }
    params.onDone?.(json as unknown as TDone);
    return { ok: true, text, donePayload: json as unknown as TDone };
  }

  if (!res.body) {
    const msg = 'Streaming response body unavailable.';
    params.onError?.(msg);
    return { ok: false, text: '', error: msg };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let donePayload: TDone | undefined;
  let streamError: string | undefined;

  const processEventBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    if (rawData === '[DONE]') return;

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      parsed = { text: rawData };
    }

    if (eventName === 'meta') {
      params.onMeta?.(parsed as unknown as TMeta);
    } else if (eventName === 'token') {
      const delta =
        typeof parsed.delta === 'string'
          ? parsed.delta
          : typeof parsed.text === 'string'
            ? parsed.text
            : '';
      if (delta) {
        fullText += delta;
        params.onToken?.(delta, fullText);
      }
    } else if (eventName === 'done') {
      donePayload = parsed as unknown as TDone;
      if (typeof parsed.reply === 'string' && !fullText) {
        fullText = parsed.reply;
      } else if (typeof parsed.text === 'string' && !fullText) {
        fullText = parsed.text;
      }
      params.onDone?.(donePayload);
    } else if (eventName === 'error') {
      streamError = typeof parsed.error === 'string' ? parsed.error : 'AI streaming failed.';
      params.onError?.(streamError);
    } else {
      const delta =
        typeof parsed.delta === 'string'
          ? parsed.delta
          : typeof parsed.text === 'string'
            ? parsed.text
            : '';
      if (delta) {
        fullText += delta;
        params.onToken?.(delta, fullText);
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let separatorIdx = buffer.indexOf('\n\n');
      while (separatorIdx !== -1) {
        const block = buffer.slice(0, separatorIdx);
        buffer = buffer.slice(separatorIdx + 2);
        processEventBlock(block);
        separatorIdx = buffer.indexOf('\n\n');
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      processEventBlock(buffer.trim());
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors
    }
  }

  if (streamError) {
    return { ok: false, text: fullText, donePayload, error: streamError };
  }
  return { ok: true, text: fullText, donePayload };
}
