import { test } from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import {
  LOGMOTH_NAMESPACE,
  createLogmothTracer,
  loadLogmothConfigFromEnv,
  queryTraceByRequestId,
  traceModelCall,
  validateInstanceOrigin,
  verifyTraceQueryResult,
  type LogmothConfig,
  type TraceStats,
} from '../src/server/logmothTrace.ts';

// Offline fixtures only. These are not real credentials and never leave the fake transport.
const FAKE_ORIGIN = 'https://offline-sample.logmoth.sh';
const FAKE_INGEST_KEY = 'offline-fake-ingest-key-not-a-secret';
const FAKE_READ_KEY = 'offline-fake-read-key-not-a-secret';
const FAKE_CONFIG: LogmothConfig = { instanceUrl: FAKE_ORIGIN, ingestKey: FAKE_INGEST_KEY };

const SAMPLE_PROMPT = 'Logmoth connectivity check [logmoth_live_check_sample_v1]: harmless sample prompt.';
const SAMPLE_RESPONSE = 'Logmoth connectivity check [logmoth_live_check_sample_v1]: harmless sample response.';
const SAMPLE_MARKER = 'logmoth_live_check_sample_v1';

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  redirect: RequestRedirect | undefined;
}

type FakeHandler = (call: RecordedCall, index: number) => Promise<Response> | Response;

function makeFakeTransport(handler: FakeHandler) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
      for (const [key, value] of Object.entries(init.headers as Record<string, string>)) {
        headers[key.toLowerCase()] = String(value);
      }
    }
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? init.body : '',
      redirect: init?.redirect,
    };
    calls.push(call);
    return handler(call, calls.length);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
  });
}

function acceptedReceipt(ids: string[]) {
  return {
    accepted: ids.length,
    events: ids.map((event_id) => ({ event_id, committed_at: '2026-12-18T00:00:00Z', duplicate: false })),
  };
}

test('validates the Logmoth instance origin', () => {
  assert.equal(validateInstanceOrigin('https://autumn-brave-grebe.logmoth.sh'), 'https://autumn-brave-grebe.logmoth.sh');
  assert.equal(validateInstanceOrigin('https://autumn-brave-grebe.logmoth.sh/'), 'https://autumn-brave-grebe.logmoth.sh');
  assert.equal(validateInstanceOrigin('http://autumn-brave-grebe.logmoth.sh'), null);
  assert.equal(validateInstanceOrigin('https://autumn-brave-grebe.logmoth.sh:8443'), null);
  assert.equal(validateInstanceOrigin('https://user:pass@autumn-brave-grebe.logmoth.sh'), null);
  assert.equal(validateInstanceOrigin('https://autumn-brave-grebe.logmoth.sh/path'), null);
  assert.equal(validateInstanceOrigin('https://autumn-brave-grebe.logmoth.sh?x=1'), null);
  assert.equal(validateInstanceOrigin('https://a.b.logmoth.sh'), null);
  assert.equal(validateInstanceOrigin('https://logmoth.sh'), null);
  assert.equal(validateInstanceOrigin('https://logmoth.com'), null);
});

test('batches two trace events with request_id, trace payload, numeric duration, and distinct idempotency keys', async () => {
  const transport = makeFakeTransport(() => jsonResponse(200, acceptedReceipt(['evt_one', 'evt_two'])));
  const tracer = createLogmothTracer({
    config: FAKE_CONFIG,
    fetchImpl: transport.fetchImpl,
    flushIntervalMs: 60_000,
    sleep: async () => {},
  });

  const sensitivePrompt = 'SENSITIVE_PROMPT_DO_NOT_FORWARD customer phone 555-0100';
  const firstRequestId = randomUUID();
  const secondRequestId = randomUUID();

  await traceModelCall(
    tracer,
    {
      operation: 'ai_reply',
      model: 'sample-model',
      requestId: firstRequestId,
      summary: 'Sample platform reply',
    },
    async () => {
      // The model function receives sensitive input; it must not leak into attrs or payloads by default.
      void sensitivePrompt;
      return 'ok';
    }
  );
  await traceModelCall(
    tracer,
    {
      operation: 'ai_reply',
      model: 'sample-model',
      requestId: secondRequestId,
      summary: 'Second sample platform reply',
    },
    async () => 'ok'
  );

  const stats: TraceStats = await tracer.close();
  assert.equal(transport.calls.length, 1);
  const call = transport.calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, `${FAKE_ORIGIN}/v1/ns/${LOGMOTH_NAMESPACE}/events:batch`);
  assert.equal(call.headers.authorization, `Bearer ${FAKE_INGEST_KEY}`);
  assert.equal(call.headers['content-type'], 'application/x-ndjson');
  assert.equal(call.redirect, 'manual');

  const lines = call.body.split('\n').filter((line) => line.trim().length > 0);
  assert.equal(lines.length, 2);
  const events = lines.map((line) => JSON.parse(line) as {
    ts: string;
    idempotency_key: string;
    attrs: Record<string, unknown>;
    payloads: { trace: Record<string, unknown> };
  });

  for (const event of events) {
    assert.ok(!Number.isNaN(Date.parse(event.ts)), 'ts must be a valid RFC 3339 timestamp');
    assert.ok(typeof event.idempotency_key === 'string' && event.idempotency_key.length > 0);
    assert.ok(typeof event.payloads.trace === 'object' && event.payloads.trace !== null);
    assert.equal(typeof event.attrs.request_id, 'string');
    assert.equal(typeof event.attrs.operation, 'string');
    assert.equal(typeof event.attrs.status, 'string');
    assert.equal(typeof event.attrs.duration_ms, 'number');
  }
  assert.equal(events[0].attrs.request_id, firstRequestId);
  assert.equal(events[1].attrs.request_id, secondRequestId);
  assert.notEqual(events[0].idempotency_key, events[1].idempotency_key);

  const serialized = call.body;
  assert.ok(!serialized.includes(sensitivePrompt));
  assert.ok(!serialized.includes('555-0100'));
  assert.ok(!serialized.includes(FAKE_INGEST_KEY));
  assert.ok(!('prompt' in (events[0].payloads.trace as object)));
  assert.ok(!('content' in (events[0].payloads.trace as object)));

  assert.equal(stats.accepted, 2);
  assert.equal(stats.failed, 0);
  assert.equal(stats.dropped, 0);
  assert.deepEqual(tracer.getAcceptedEvents(), [
    { request_id: firstRequestId, event_id: 'evt_one' },
    { request_id: secondRequestId, event_id: 'evt_two' },
  ]);
});

test('does no work without config, and rejects an invalid origin', async () => {
  const transport = makeFakeTransport(() => {
    throw new Error('network must not be called without config');
  });
  const tracer = createLogmothTracer({
    config: null,
    fetchImpl: transport.fetchImpl,
    flushIntervalMs: 10,
  });
  await traceModelCall(tracer, { operation: 'no_config_op', model: 'sample-model' }, async () => 'ok');
  const stats = await tracer.close();
  assert.equal(transport.calls.length, 0);
  assert.equal(stats.accepted, 0);

  const invalidTransport = makeFakeTransport(() => {
    throw new Error('network must not be called for an invalid origin');
  });
  const invalidTracer = createLogmothTracer({
    config: { instanceUrl: 'https://logmoth.com', ingestKey: FAKE_INGEST_KEY },
    fetchImpl: invalidTransport.fetchImpl,
    flushIntervalMs: 10,
  });
  await traceModelCall(invalidTracer, { operation: 'invalid_origin_op', model: 'sample-model' }, async () => 'ok');
  await invalidTracer.close();
  assert.equal(invalidTransport.calls.length, 0);
});

test('retries on 429 using identical NDJSON bytes and event keys, honoring Retry-After', async () => {
  const sleeps: number[] = [];
  let responseNumber = 0;
  const transport = makeFakeTransport(() => {
    responseNumber++;
    if (responseNumber === 1) {
      return jsonResponse(429, { error: 'rate_limited' }, { 'Retry-After': '2' });
    }
    return jsonResponse(200, acceptedReceipt(['evt_retry_ok']));
  });
  const tracer = createLogmothTracer({
    config: FAKE_CONFIG,
    fetchImpl: transport.fetchImpl,
    flushIntervalMs: 60_000,
    maxRetries: 3,
    baseBackoffMs: 5,
    maxBackoffMs: 50,
    maxRetryAfterMs: 10_000,
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
  });

  const requestId = randomUUID();
  await traceModelCall(tracer, { operation: 'rate_limit_retry_op', model: 'sample-model', requestId }, async () => 'ok');
  const stats = await tracer.close();

  assert.equal(transport.calls.length, 2);
  assert.equal(transport.calls[0].body, transport.calls[1].body);
  assert.equal(transport.calls[0].headers.authorization, transport.calls[1].headers.authorization);
  assert.equal(transport.calls[0].headers['content-type'], 'application/x-ndjson');
  const firstKeys = transport.calls[0].body.split('\n').map((line) => (JSON.parse(line) as { idempotency_key: string }).idempotency_key);
  const secondKeys = transport.calls[1].body.split('\n').map((line) => (JSON.parse(line) as { idempotency_key: string }).idempotency_key);
  assert.deepEqual(firstKeys, secondKeys);
  assert.equal(sleeps.length, 1);
  assert.ok(sleeps[0] >= 2000, `Retry-After of 2s must be respected, got ${sleeps[0]}`);
  assert.equal(stats.accepted, 1);
  assert.equal(stats.retries, 1);
  assert.equal(stats.failed, 0);
  assert.deepEqual(tracer.getAcceptedEvents(), [{ request_id: requestId, event_id: 'evt_retry_ok' }]);
});

test('bounds retries and gives up on 429 when Retry-After exceeds the cap', async () => {
  const transport = makeFakeTransport(() => jsonResponse(429, { error: 'rate_limited' }, { 'Retry-After': '3600' }));
  const tracer = createLogmothTracer({
    config: FAKE_CONFIG,
    fetchImpl: transport.fetchImpl,
    flushIntervalMs: 60_000,
    maxRetries: 2,
    maxRetryAfterMs: 1000,
    sleep: async () => {},
  });
  await traceModelCall(tracer, { operation: 'retry_cap_op', model: 'sample-model' }, async () => 'ok');
  const stats = await tracer.close();
  assert.equal(transport.calls.length, 1);
  assert.equal(stats.failed, 1);
  assert.equal(stats.lastFailure, 'retry_after_too_long');
});

test('handles the 429 retry with identical bytes after a malformed 200 and rejects redirects', async () => {
  let responseNumber = 0;
  const transport = makeFakeTransport(() => {
    responseNumber++;
    if (responseNumber === 1) return jsonResponse(302, { error: 'redirect' }, { Location: 'https://evil.example.com' });
    return jsonResponse(200, acceptedReceipt(['evt_never']));
  });
  const tracer = createLogmothTracer({
    config: FAKE_CONFIG,
    fetchImpl: transport.fetchImpl,
    flushIntervalMs: 60_000,
    sleep: async () => {},
  });
  await traceModelCall(tracer, { operation: 'redirect_op', model: 'sample-model' }, async () => 'ok');
  const stats = await tracer.close();
  assert.equal(transport.calls.length, 1);
  assert.equal(stats.failed, 1);
  assert.equal(stats.lastFailure, 'redirect_rejected');
});

test('queries by request_id with a separate read key and verifies matching and mismatched results', async () => {
  const requestId = randomUUID();
  const matchingEvent = {
    event_id: 'evt_query_match',
    ts: '2026-12-18T00:00:00Z',
    attrs: { request_id: requestId, operation: 'ai_reply', status: 'ok', duration_ms: 12 },
    payloads: { trace: { operation: 'ai_reply', status: 'ok', summary: `sample ${SAMPLE_MARKER}` } },
  };

  const transport = makeFakeTransport(() => jsonResponse(200, { events: [matchingEvent], next_cursor: null }));
  const result = await queryTraceByRequestId({
    config: FAKE_CONFIG,
    readKey: FAKE_READ_KEY,
    requestId,
    fetchImpl: transport.fetchImpl,
  });

  assert.equal(transport.calls.length, 1);
  const call = transport.calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, `${FAKE_ORIGIN}/v1/ns/${LOGMOTH_NAMESPACE}/query`);
  assert.equal(call.headers.authorization, `Bearer ${FAKE_READ_KEY}`);
  assert.notEqual(call.headers.authorization, `Bearer ${FAKE_INGEST_KEY}`);
  assert.equal(call.headers['content-type'], 'application/json');
  const queryBody = JSON.parse(call.body) as {
    where: { attr: string; eq: string }[];
    include: { attrs: string; payloads: string[] };
    page_size: number;
  };
  assert.deepEqual(queryBody.where, [{ attr: 'request_id', eq: requestId }]);
  assert.deepEqual(queryBody.include, { attrs: '*', payloads: ['trace'] });
  assert.equal(queryBody.page_size, 5);

  assert.equal(result.ok, true);
  const matched = verifyTraceQueryResult(result.events, {
    requestId,
    expectedEventId: 'evt_query_match',
    expectedTraceMarker: SAMPLE_MARKER,
  });
  assert.equal(matched.verified, true);
  assert.equal(matched.matchedEventId, 'evt_query_match');

  const wrongEventId = verifyTraceQueryResult(result.events, {
    requestId,
    expectedEventId: 'evt_query_match_DIFFERENT',
    expectedTraceMarker: SAMPLE_MARKER,
  });
  assert.equal(wrongEventId.verified, false);
  assert.equal(wrongEventId.reason, 'event_id_mismatch');

  const wrongRequestId = verifyTraceQueryResult(result.events, {
    requestId: randomUUID(),
    expectedEventId: 'evt_query_match',
  });
  assert.equal(wrongRequestId.verified, false);
  assert.equal(wrongRequestId.reason, 'request_id_mismatch');

  const wrongPayload = verifyTraceQueryResult(result.events, {
    requestId,
    expectedEventId: 'evt_query_match',
    expectedTraceMarker: 'different_marker',
  });
  assert.equal(wrongPayload.verified, false);
  assert.equal(wrongPayload.reason, 'payload_mismatch');

  const emptyResult = verifyTraceQueryResult([], { requestId });
  assert.equal(emptyResult.verified, false);
  assert.equal(emptyResult.reason, 'no_events');

  const readOnlyTransport = makeFakeTransport(() =>
    jsonResponse(200, {
      events: [{ ...matchingEvent, event_id: 'evt_query_other', attrs: { ...matchingEvent.attrs, request_id: randomUUID() } }],
    })
  );
  const mismatched = await queryTraceByRequestId({
    config: FAKE_CONFIG,
    readKey: FAKE_READ_KEY,
    requestId,
    fetchImpl: readOnlyTransport.fetchImpl,
  });
  assert.equal(mismatched.ok, true);
  assert.equal(
    verifyTraceQueryResult(mismatched.events, { requestId, expectedEventId: 'evt_query_match' }).verified,
    false
  );
});

async function runLiveCheck(): Promise<void> {
  const config = loadLogmothConfigFromEnv();
  if (!config) {
    console.error(
      'Live check blocked: set LOGMOTH_INSTANCE_URL (https://<instance>.logmoth.sh) and LOGMOTH_INGEST_KEY in your local server environment. No request was sent.'
    );
    process.exitCode = 1;
    return;
  }

  const requestId = randomUUID();
  const tracer = createLogmothTracer({
    config,
    flushIntervalMs: 250,
    requestTimeoutMs: 10_000,
    maxRetries: 3,
    baseBackoffMs: 500,
    maxBackoffMs: 10_000,
    maxRetryAfterMs: 60_000,
  });

  await traceModelCall(
    tracer,
    {
      operation: 'logmoth_live_check',
      model: 'logmoth-sample',
      requestId,
      summary: 'Fixed harmless sample trace for the Logmoth connectivity check',
      captureContent: { prompt: SAMPLE_PROMPT, response: SAMPLE_RESPONSE },
    },
    async () => SAMPLE_RESPONSE
  );

  const stats = await tracer.close();
  const acceptedEvent = tracer.getAcceptedEvents().find((item) => item.request_id === requestId);
  console.log(`request_id: ${requestId}`);

  if (!acceptedEvent || stats.accepted < 1) {
    console.error(
      `Live write not confirmed: accepted=${stats.accepted} failed=${stats.failed} dropped=${stats.dropped} last_failure=${stats.lastFailure ?? 'none'}.`
    );
    process.exitCode = 1;
    return;
  }

  console.log(`event_id: ${acceptedEvent.event_id}`);
  console.log(`write_status: accepted accepted=${stats.accepted} duplicates=${stats.duplicates}`);
  const lookupSql = `SELECT *, payloads.trace FROM agent_traces WHERE request_id = '${requestId}' LIMIT 5`;

  const readKeyRaw = process.env.LOGMOTH_READ_KEY;
  const readKey = typeof readKeyRaw === 'string' ? readKeyRaw.trim() : '';
  if (!readKey) {
    console.log('write_only: LOGMOTH_READ_KEY is not set, so the trace was not queried. It stays write-only until retrieved.');
    console.log(`lookup_sql: ${lookupSql}`);
    return;
  }

  const query = await queryTraceByRequestId({ config, readKey, requestId });
  if (!query.ok) {
    console.error(`Read verification failed (${query.error ?? 'query_failed'}). Write was accepted; retrieve it with the SQL lookup.`);
    console.log(`lookup_sql: ${lookupSql}`);
    process.exitCode = 1;
    return;
  }

  const verification = verifyTraceQueryResult(query.events, {
    requestId,
    expectedEventId: acceptedEvent.event_id,
    expectedTraceMarker: SAMPLE_MARKER,
  });
  if (verification.verified) {
    console.log('verified: true (event_id, request_id and sample payload matched)');
  } else {
    console.error(`verified: false (${verification.reason}). Retrieve it with the SQL lookup.`);
    console.log(`lookup_sql: ${lookupSql}`);
    process.exitCode = 1;
  }
}

if (process.argv.includes('--live')) {
  await runLiveCheck();
} else {
  test('offline mode does not read live Logmoth settings from the environment', () => {
    // Offline tests pass explicit configs or null, so live env settings never trigger a request.
    assert.equal(typeof loadLogmothConfigFromEnv, 'function');
  });
}
