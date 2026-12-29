import { randomUUID } from 'node:crypto';

export const LOGMOTH_NAMESPACE = 'agent_traces';

const INSTANCE_HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.logmoth\.sh$/;
const NAMESPACE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const ATTR_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_ATTR_COUNT = 32;
const MAX_ATTR_STRING_LENGTH = 256;
const MAX_TRACE_PAYLOAD_BYTES = 256 * 1024;
const MAX_KEPT_ACCEPTED_EVENTS = 200;

const DEFAULT_FLUSH_INTERVAL_MS = 500;
const DEFAULT_MAX_BATCH_SIZE = 50;
const DEFAULT_MAX_BATCH_BYTES = 1024 * 1024;
const DEFAULT_MAX_QUEUE_SIZE = 500;
const DEFAULT_REQUEST_TIMEOUT_MS = 5000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_BACKOFF_MS = 500;
const DEFAULT_MAX_BACKOFF_MS = 10000;
const DEFAULT_MAX_RETRY_AFTER_MS = 60000;
const DEFAULT_MAX_BATCHES_PER_FLUSH = 10;

export interface LogmothConfig {
  instanceUrl: string;
  ingestKey: string;
}

export type TraceAttrValue = string | number | boolean;

export interface TraceRecordInput {
  requestId?: string;
  attrs: Record<string, TraceAttrValue>;
  trace: Record<string, unknown>;
}

export interface TraceQueuedResult {
  queued: boolean;
  requestId: string | null;
}

export interface TraceStats {
  batches: number;
  accepted: number;
  duplicates: number;
  dropped: number;
  failed: number;
  retries: number;
  lastFailure: string | null;
}

export interface TraceAcceptedEvent {
  request_id: string;
  event_id: string;
}

export interface LogmothTracerOptions {
  /** Explicit config for tests/tools. `null` disables sending. `undefined` reads env at runtime. */
  config?: LogmothConfig | null;
  fetchImpl?: typeof fetch;
  namespace?: string;
  flushIntervalMs?: number;
  maxBatchSize?: number;
  maxBatchBytes?: number;
  maxQueueSize?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  maxRetryAfterMs?: number;
  maxBatchesPerFlush?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface TraceModelCallOptions<T> {
  operation: string;
  requestId?: string;
  model?: string;
  attrs?: Record<string, TraceAttrValue>;
  summary?: string;
  resolveModel?: (result: T) => string | undefined;
  resolveStatus?: (result: T) => 'ok' | 'error' | 'skipped';
  /** Explicit caller opt-in. Supply only reviewed, sanitized values. */
  captureContent?: { prompt?: string; response?: string };
}

export interface LogmothQueryEvent {
  event_id: string;
  ts?: string;
  idempotency_key?: string;
  attrs?: Record<string, unknown>;
  payloads?: Record<string, unknown>;
}

export interface LogmothQueryOptions {
  config: LogmothConfig;
  readKey: string;
  requestId: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface LogmothQueryResult {
  ok: boolean;
  events: LogmothQueryEvent[];
  status?: number;
  error?: string;
}

export interface VerifyTraceExpectation {
  requestId: string;
  expectedEventId?: string;
  expectedTraceMarker?: string;
}

export interface VerifyTraceResult {
  verified: boolean;
  reason: string;
  matchedEventId?: string;
}

interface QueuedEvent {
  line: string;
  requestId: string;
  idempotencyKey: string;
  bytes: number;
}

interface BatchReceiptEntry {
  event_id: string;
  duplicate: boolean;
}

function readEnv(key: string): string | undefined {
  const nodeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const value = nodeProcess?.env?.[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Validate a Logmoth dashboard instance origin:
 * HTTPS only, one hostname label under logmoth.sh, no credentials, port, path or query.
 */
export function validateInstanceOrigin(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^https:\/\/([^/?#]+)\/?$/i.exec(trimmed);
  if (!match) return null;
  const authority = match[1];
  if (authority.includes('@') || authority.includes(':')) return null;
  const host = authority.toLowerCase();
  if (!INSTANCE_HOST_PATTERN.test(host)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.origin !== `https://${host}`) return null;
  return `https://${host}`;
}

function normalizeConfig(config: LogmothConfig | null | undefined): LogmothConfig | null {
  if (!config || typeof config !== 'object') return null;
  const instanceUrl = validateInstanceOrigin(config.instanceUrl);
  const ingestKey = typeof config.ingestKey === 'string' ? config.ingestKey.trim() : '';
  if (!instanceUrl || !ingestKey) return null;
  return { instanceUrl, ingestKey };
}

/** Read Logmoth settings at server runtime only. Missing or invalid settings mean no work. */
export function loadLogmothConfigFromEnv(): LogmothConfig | null {
  const instanceUrl = validateInstanceOrigin(readEnv('LOGMOTH_INSTANCE_URL'));
  const ingestKey = readEnv('LOGMOTH_INGEST_KEY');
  if (!instanceUrl || !ingestKey) return null;
  return { instanceUrl, ingestKey };
}

function normalizeRequestId(raw: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (REQUEST_ID_PATTERN.test(trimmed)) return trimmed;
  }
  return randomUUID();
}

function sanitizeAttrs(input: Record<string, TraceAttrValue> | undefined, requestId: string): Record<string, TraceAttrValue> {
  const attrs: Record<string, TraceAttrValue> = {};
  if (input && typeof input === 'object') {
    for (const [key, value] of Object.entries(input)) {
      if (Object.keys(attrs).length >= MAX_ATTR_COUNT - 1) break;
      if (!ATTR_NAME_PATTERN.test(key)) continue;
      if (typeof value === 'string') {
        if (value.length > MAX_ATTR_STRING_LENGTH) continue;
        attrs[key] = value;
      } else if (typeof value === 'number') {
        if (Number.isFinite(value)) attrs[key] = value;
      } else if (typeof value === 'boolean') {
        attrs[key] = value;
      }
    }
  }
  attrs.request_id = requestId;
  return attrs;
}

function parseRetryAfterMs(header: string | null, nowMs: number): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - nowMs);
  return null;
}

function parseBatchReceipt(text: string, expectedCount: number): BatchReceiptEntry[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const body = parsed as { accepted?: unknown; events?: unknown };
  if (body.accepted !== expectedCount) return null;
  if (!Array.isArray(body.events) || body.events.length !== expectedCount) return null;
  const entries: BatchReceiptEntry[] = [];
  for (const item of body.events) {
    if (!item || typeof item !== 'object') return null;
    const record = item as { event_id?: unknown; duplicate?: unknown };
    if (typeof record.event_id !== 'string' || record.event_id.length === 0) return null;
    entries.push({ event_id: record.event_id, duplicate: record.duplicate === true });
  }
  return entries;
}

function isLogmothQueryEvent(value: unknown): value is LogmothQueryEvent {
  if (!value || typeof value !== 'object') return false;
  const record = value as { event_id?: unknown };
  return typeof record.event_id === 'string' && record.event_id.length > 0;
}

function buildTracePayload<T>(
  options: TraceModelCallOptions<T>,
  status: string,
  durationMs: number,
  model: string | undefined,
  includeResponse: boolean
): Record<string, unknown> {
  const trace: Record<string, unknown> = {
    operation: options.operation,
    status,
    duration_ms: durationMs,
    summary: options.summary ?? `${options.operation} ${status}`,
    steps: [
      {
        step: options.operation,
        status: status === 'ok' ? 'completed' : status,
        duration_ms: durationMs,
        ...(model ? { model } : {}),
      },
    ],
  };
  if (model) trace.model = model;
  if (options.captureContent) {
    const content: Record<string, unknown> = {};
    if (typeof options.captureContent.prompt === 'string') content.prompt = options.captureContent.prompt;
    if (includeResponse && typeof options.captureContent.response === 'string') {
      content.response = options.captureContent.response;
    }
    if (Object.keys(content).length > 0) trace.content = content;
  }
  return trace;
}

export class LogmothTracer {
  private readonly optionsConfig: LogmothConfig | null | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly namespace: string;
  private readonly flushIntervalMs: number;
  private readonly maxBatchSize: number;
  private readonly maxBatchBytes: number;
  private readonly maxQueueSize: number;
  private readonly requestTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxRetryAfterMs: number;
  private readonly maxBatchesPerFlush: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  private pending: QueuedEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushPromise: Promise<void> | null = null;
  private closed = false;
  private readonly stats: TraceStats = {
    batches: 0,
    accepted: 0,
    duplicates: 0,
    dropped: 0,
    failed: 0,
    retries: 0,
    lastFailure: null,
  };
  private acceptedEvents: TraceAcceptedEvent[] = [];

  constructor(options: LogmothTracerOptions = {}) {
    this.optionsConfig = options.config;
    this.fetchImpl = options.fetchImpl ?? (globalThis.fetch as typeof fetch);
    const namespace = options.namespace ?? LOGMOTH_NAMESPACE;
    this.namespace = NAMESPACE_PATTERN.test(namespace) ? namespace : LOGMOTH_NAMESPACE;
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.maxBatchSize = options.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE;
    this.maxBatchBytes = options.maxBatchBytes ?? DEFAULT_MAX_BATCH_BYTES;
    this.maxQueueSize = options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.maxRetryAfterMs = options.maxRetryAfterMs ?? DEFAULT_MAX_RETRY_AFTER_MS;
    this.maxBatchesPerFlush = options.maxBatchesPerFlush ?? DEFAULT_MAX_BATCHES_PER_FLUSH;
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  private resolveConfig(): LogmothConfig | null {
    if (this.optionsConfig === null) return null;
    if (this.optionsConfig === undefined) return loadLogmothConfigFromEnv();
    return normalizeConfig(this.optionsConfig);
  }

  /** Queue a trace event synchronously. Never awaits network work and never throws. */
  recordTrace(input: TraceRecordInput): TraceQueuedResult {
    try {
      if (this.closed) return { queued: false, requestId: null };
      const config = this.resolveConfig();
      if (!config) return { queued: false, requestId: null };
      const requestId = normalizeRequestId(input?.requestId);
      const attrs = sanitizeAttrs(input?.attrs, requestId);
      const rawTrace = input?.trace && typeof input.trace === 'object' && !Array.isArray(input.trace) ? input.trace : { summary: 'trace' };
      let traceJson: string;
      try {
        traceJson = JSON.stringify(rawTrace) ?? '';
      } catch {
        this.stats.dropped++;
        return { queued: false, requestId };
      }
      if (!traceJson || new TextEncoder().encode(traceJson).length > MAX_TRACE_PAYLOAD_BYTES) {
        this.stats.dropped++;
        return { queued: false, requestId };
      }
      const idempotencyKey = `${requestId}:${randomUUID()}`;
      const event = {
        ts: new Date(this.now()).toISOString(),
        idempotency_key: idempotencyKey,
        attrs,
        payloads: { trace: rawTrace },
      };
      const line = JSON.stringify(event);
      if (this.pending.length >= this.maxQueueSize) {
        this.stats.dropped++;
        return { queued: false, requestId };
      }
      this.pending.push({
        line,
        requestId,
        idempotencyKey,
        bytes: new TextEncoder().encode(line).length + 1,
      });
      if (this.pending.length >= this.maxBatchSize) {
        void this.flush();
      } else {
        this.scheduleFlush();
      }
      return { queued: true, requestId };
    } catch {
      this.stats.dropped++;
      return { queued: false, requestId: null };
    }
  }

  private scheduleFlush(): void {
    if (this.timer || this.closed) return;
    const handle = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.flushIntervalMs);
    (handle as unknown as { unref?: () => void }).unref?.();
    this.timer = handle;
  }

  private takeBatch(): QueuedEvent[] {
    const batch: QueuedEvent[] = [];
    let bytes = 0;
    while (this.pending.length > 0 && batch.length < this.maxBatchSize) {
      const next = this.pending[0];
      if (batch.length > 0 && bytes + next.bytes > this.maxBatchBytes) break;
      this.pending.shift();
      batch.push(next);
      bytes += next.bytes;
    }
    return batch;
  }

  private failBatch(count: number, failure: string): void {
    this.stats.failed += count;
    this.stats.lastFailure = failure;
  }

  private recordAcceptedEvent(requestId: string, eventId: string): void {
    this.acceptedEvents.push({ request_id: requestId, event_id: eventId });
    if (this.acceptedEvents.length > MAX_KEPT_ACCEPTED_EVENTS) {
      this.acceptedEvents = this.acceptedEvents.slice(-MAX_KEPT_ACCEPTED_EVENTS);
    }
  }

  private async sendBatchWithRetry(config: LogmothConfig, batch: QueuedEvent[]): Promise<void> {
    const body = batch.map((item) => item.line).join('\n');
    const url = `${config.instanceUrl}/v1/ns/${this.namespace}/events:batch`;
    let attempt = 0;
    while (true) {
      this.stats.batches++;
      let outcome: 'accepted' | 'retry' | 'rejected' = 'rejected';
      let retryAfterMs: number | null = null;
      let failure = 'rejected';
      try {
        const response = await this.fetchImpl(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.ingestKey}`,
            'Content-Type': 'application/x-ndjson',
          },
          body,
          redirect: 'manual',
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });
        const status = response.status;
        if (status >= 300 && status < 400) {
          failure = 'redirect_rejected';
          outcome = 'rejected';
        } else if (status === 200) {
          const text = await response.text();
          const receipt = parseBatchReceipt(text, batch.length);
          if (receipt) {
            this.stats.accepted += batch.length;
            for (let index = 0; index < batch.length; index++) {
              const entry = receipt[index];
              if (entry.duplicate) this.stats.duplicates++;
              this.recordAcceptedEvent(batch[index].requestId, entry.event_id);
            }
            return;
          }
          failure = 'malformed_receipt';
          outcome = 'retry';
        } else if (status === 429) {
          retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), this.now());
          failure = 'rate_limited';
          outcome = 'retry';
        } else if (status === 408 || status === 500 || status === 502 || status === 503 || status === 504) {
          failure = `http_${status}`;
          outcome = 'retry';
        } else {
          failure = `http_${status}`;
          outcome = 'rejected';
        }
      } catch {
        failure = 'transport_failed';
        outcome = 'retry';
      }
      if (outcome !== 'retry') {
        this.failBatch(batch.length, failure);
        return;
      }
      if (attempt >= this.maxRetries) {
        this.failBatch(batch.length, failure);
        return;
      }
      if (retryAfterMs !== null && retryAfterMs > this.maxRetryAfterMs) {
        this.failBatch(batch.length, 'retry_after_too_long');
        return;
      }
      attempt++;
      this.stats.retries++;
      this.stats.lastFailure = failure;
      const backoff = Math.min(this.maxBackoffMs, this.baseBackoffMs * 2 ** (attempt - 1));
      const delayMs = retryAfterMs !== null ? Math.max(retryAfterMs, backoff) : backoff;
      if (delayMs > 0) await this.sleep(delayMs);
    }
  }

  private async drain(): Promise<void> {
    for (let index = 0; index < this.maxBatchesPerFlush; index++) {
      if (this.pending.length === 0) return;
      const config = this.resolveConfig();
      if (!config) return;
      const batch = this.takeBatch();
      if (batch.length === 0) return;
      await this.sendBatchWithRetry(config, batch);
    }
  }

  /** Flush queued events in bounded batches. Never throws. */
  async flush(): Promise<void> {
    try {
      if (this.flushPromise) {
        try {
          await this.flushPromise;
        } catch {
          // Isolated: flush failures never propagate.
        }
      }
      if (this.pending.length === 0) return;
      const work = this.drain().catch(() => {
        // Isolated: a flush failure never affects the caller.
      });
      this.flushPromise = work;
      try {
        await work;
      } finally {
        if (this.flushPromise === work) this.flushPromise = null;
      }
    } catch {
      // Isolated.
    }
  }

  /** Stop accepting events, flush what is queued within a bound, then drop the rest. */
  async close(closeTimeoutMs?: number): Promise<TraceStats> {
    this.closed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const bound = closeTimeoutMs ?? this.requestTimeoutMs + 1000;
    await Promise.race([
      this.flush(),
      new Promise<void>((resolve) => {
        const handle = setTimeout(resolve, bound);
        (handle as unknown as { unref?: () => void }).unref?.();
      }),
    ]);
    if (this.pending.length > 0) {
      this.stats.dropped += this.pending.length;
      this.pending = [];
    }
    return this.getStats();
  }

  getStats(): TraceStats {
    return { ...this.stats };
  }

  getAcceptedEvents(): TraceAcceptedEvent[] {
    return this.acceptedEvents.map((item) => ({ ...item }));
  }
}

export function createLogmothTracer(options: LogmothTracerOptions = {}): LogmothTracer {
  return new LogmothTracer(options);
}

let sharedTracer: LogmothTracer | null = null;

export function getLogmothTracer(): LogmothTracer {
  if (!sharedTracer) sharedTracer = createLogmothTracer();
  return sharedTracer;
}

/** Optional shutdown hook for long-running servers and scripts. */
export async function closeLogmothTracer(): Promise<TraceStats | null> {
  if (!sharedTracer) return null;
  const stats = await sharedTracer.close();
  sharedTracer = null;
  return stats;
}

/**
 * Run one model or tool call, time it, and queue one trace event without awaiting network I/O.
 * Raw prompt/response content is excluded unless the caller opts in through captureContent.
 */
export async function traceModelCall<T>(
  tracer: LogmothTracer,
  options: TraceModelCallOptions<T>,
  fn: () => Promise<T>
): Promise<T> {
  const requestId = normalizeRequestId(options.requestId);
  const startedAt = Date.now();
  try {
    const result = await fn();
    const durationMs = Math.max(0, Date.now() - startedAt);
    const model = options.resolveModel?.(result) ?? options.model;
    const status = options.resolveStatus?.(result) ?? 'ok';
    try {
      tracer.recordTrace({
        requestId,
        attrs: {
          ...(options.attrs ?? {}),
          request_id: requestId,
          operation: options.operation,
          status,
          duration_ms: durationMs,
          ...(model ? { model } : {}),
        },
        trace: buildTracePayload(options, status, durationMs, model, true),
      });
    } catch {
      // Isolated: tracing must never affect the model call.
    }
    return result;
  } catch (error) {
    const durationMs = Math.max(0, Date.now() - startedAt);
    const errorName = error instanceof Error && error.name ? error.name.slice(0, 64) : 'Error';
    try {
      tracer.recordTrace({
        requestId,
        attrs: {
          ...(options.attrs ?? {}),
          request_id: requestId,
          operation: options.operation,
          status: 'error',
          duration_ms: durationMs,
          ...(options.model ? { model: options.model } : {}),
        },
        trace: { ...buildTracePayload(options, 'error', durationMs, options.model, false), error_type: errorName },
      });
    } catch {
      // Isolated: tracing must never mask the original error.
    }
    throw error;
  }
}

/**
 * Query one trace by request_id with a separate Read key. For checks only; never wire this
 * into application request paths.
 */
export async function queryTraceByRequestId(options: LogmothQueryOptions): Promise<LogmothQueryResult> {
  const origin = validateInstanceOrigin(options?.config?.instanceUrl);
  const readKey = typeof options?.readKey === 'string' ? options.readKey.trim() : '';
  const requestId = typeof options?.requestId === 'string' ? options.requestId.trim() : '';
  if (!origin) return { ok: false, events: [], error: 'invalid_instance_origin' };
  if (!readKey) return { ok: false, events: [], error: 'missing_read_key' };
  if (!requestId) return { ok: false, events: [], error: 'missing_request_id' };
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as typeof fetch);
  if (typeof fetchImpl !== 'function') return { ok: false, events: [], error: 'fetch_unavailable' };
  try {
    const response = await fetchImpl(`${origin}/v1/ns/${LOGMOTH_NAMESPACE}/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${readKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        where: [{ attr: 'request_id', eq: requestId }],
        include: { attrs: '*', payloads: ['trace'] },
        page_size: 5,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
    });
    if (response.status >= 300 && response.status < 400) {
      return { ok: false, events: [], status: response.status, error: 'redirect_rejected' };
    }
    if (response.status !== 200) {
      return { ok: false, events: [], status: response.status, error: `http_${response.status}` };
    }
    const data = (await response.json()) as { events?: unknown };
    const events = Array.isArray(data?.events) ? data.events.filter(isLogmothQueryEvent) : [];
    return { ok: true, events, status: 200 };
  } catch {
    return { ok: false, events: [], error: 'request_failed' };
  }
}

/** Verify a query result by exact opaque event ID, request_id, and payload marker. */
export function verifyTraceQueryResult(events: LogmothQueryEvent[], expected: VerifyTraceExpectation): VerifyTraceResult {
  if (!Array.isArray(events) || events.length === 0) return { verified: false, reason: 'no_events' };
  for (const event of events) {
    const attrsRequestId = event.attrs && typeof event.attrs.request_id === 'string' ? event.attrs.request_id : null;
    if (attrsRequestId !== expected.requestId) continue;
    if (typeof event.event_id !== 'string' || event.event_id.length === 0) {
      return { verified: false, reason: 'missing_event_id' };
    }
    if (expected.expectedEventId !== undefined && event.event_id !== expected.expectedEventId) {
      return { verified: false, reason: 'event_id_mismatch' };
    }
    const trace =
      event.payloads && typeof event.payloads.trace === 'object' && event.payloads.trace !== null
        ? (event.payloads.trace as Record<string, unknown>)
        : null;
    if (!trace) return { verified: false, reason: 'missing_trace_payload' };
    if (expected.expectedTraceMarker !== undefined) {
      let serialized = '';
      try {
        serialized = JSON.stringify(trace) ?? '';
      } catch {
        serialized = '';
      }
      if (!serialized.includes(expected.expectedTraceMarker)) {
        return { verified: false, reason: 'payload_mismatch' };
      }
    }
    return { verified: true, reason: 'matched', matchedEventId: event.event_id };
  }
  return { verified: false, reason: 'request_id_mismatch' };
}
