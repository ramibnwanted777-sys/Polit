import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  AGENTMAIL_INBOX_CLIENT_ID,
  AgentMailWebhookError,
  createAgentMailClient,
  createAgentMailInbox,
  handleAgentMailWebhook,
  replyToAgentMailMessage,
  sendAgentMailEmail,
  verifyAgentMailWebhookSignature,
} from './agentMail';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { workerApp } from '../worker/app';

const TEST_API_KEY = 'am_test_key_for_unit_tests_only';
const SIGNING_SECRET = `whsec_${Buffer.from('agentmail-unit-test-signing-key-32b').toString('base64')}`;

interface CapturedCall {
  url: string;
  method: string;
  headers: Headers;
  body: Record<string, unknown> | undefined;
}

function installMockFetch(
  responder: (call: CapturedCall) => Response | Promise<Response>
): { calls: CapturedCall[]; restore: () => void } {
  const originalFetch = globalThis.fetch;
  const calls: CapturedCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    let parsedBody: Record<string, unknown> | undefined;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        parsedBody = undefined;
      }
    }
    const call: CapturedCall = {
      url,
      method: (init?.method || 'GET').toUpperCase(),
      headers: new Headers(init?.headers),
      body: parsedBody,
    };
    calls.push(call);
    return responder(call);
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function signWebhookHeaders(
  secret: string,
  body: string,
  eventId: string,
  timestampSeconds = Math.floor(Date.now() / 1000)
): Record<string, string> {
  const rawKey = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  const key = Buffer.from(rawKey, 'base64');
  const signature = crypto
    .createHmac('sha256', key)
    .update(`${eventId}.${timestampSeconds}.${body}`)
    .digest('base64');
  return {
    'content-type': 'application/json',
    'svix-id': eventId,
    'svix-timestamp': String(timestampSeconds),
    'svix-signature': `v1,${signature}`,
  };
}

function makeReceivedPayload(eventId: string, messageId: string): string {
  return JSON.stringify({
    event_type: 'message.received',
    event_id: eventId,
    message: {
      inbox_id: 'agent-test@agentmail.to',
      message_id: messageId,
      thread_id: 'thr_test_1',
      from_: ['customer@example.com'],
      to: ['agent-test@agentmail.to'],
      subject: 'Order question',
      text: 'Can you help with my order?',
      extracted_text: 'Can you help with my order?',
    },
  });
}

test('AgentMail configuration, SDK inbox send/reply, signed webhook, dedupe, and Worker route', async (t) => {
  const previousKey = process.env['AGENTMAIL_API_KEY'];
  const previousSecret = process.env['AGENTMAIL_WEBHOOK_SECRET'];
  t.after(() => {
    if (previousKey === undefined) delete process.env['AGENTMAIL_API_KEY'];
    else process.env['AGENTMAIL_API_KEY'] = previousKey;
    if (previousSecret === undefined) delete process.env['AGENTMAIL_WEBHOOK_SECRET'];
    else process.env['AGENTMAIL_WEBHOOK_SECRET'] = previousSecret;
  });

  await t.test('requires AGENTMAIL_API_KEY and declares it empty in .env.example', () => {
    delete process.env['AGENTMAIL_API_KEY'];
    assert.throws(() => createAgentMailClient(), /AGENTMAIL_API_KEY is not set/);
    const envExample = fs.readFileSync('.env.example', 'utf8');
    assert.match(envExample, /^AGENTMAIL_API_KEY=$/m);
    assert.match(envExample, /^AGENTMAIL_WEBHOOK_SECRET=$/m);
  });

  await t.test('creates an inbox, sends an email, and replies through the AgentMail SDK', async () => {
    process.env['AGENTMAIL_API_KEY'] = TEST_API_KEY;
    const mock = installMockFetch((call) => {
      if (call.method === 'POST' && call.url.endsWith('/v0/inboxes')) {
        return jsonResponse({
          pod_id: 'pod_test',
          inbox_id: 'agent-test@agentmail.to',
          email: 'agent-test@agentmail.to',
          aliases: [],
          display_name: call.body?.display_name,
          client_id: call.body?.client_id,
          updated_at: '2026-12-24T00:00:00Z',
          created_at: '2026-12-24T00:00:00Z',
        });
      }
      if (call.method === 'POST' && call.url.endsWith('/messages/send')) {
        return jsonResponse({ message_id: 'msg_sent_1', thread_id: 'thr_sent_1' });
      }
      if (call.method === 'POST' && call.url.endsWith('/messages/msg_in_1/reply')) {
        return jsonResponse({ message_id: 'msg_reply_1', thread_id: 'thr_in_1' });
      }
      return jsonResponse({ message: 'unexpected request' }, 500);
    });

    try {
      const inbox = await createAgentMailInbox({ displayName: 'OrderPilot Support' });
      assert.equal(inbox.inboxId, 'agent-test@agentmail.to');
      assert.equal(inbox.email, 'agent-test@agentmail.to');

      const sent = await sendAgentMailEmail({
        inboxId: inbox.inboxId,
        to: 'customer@example.com',
        subject: 'Hello from OrderPilot',
        text: 'Your order is confirmed.',
        idempotencyKey: 'send-test-1',
      });
      assert.equal(sent.messageId, 'msg_sent_1');
      assert.equal(sent.inboxId, inbox.inboxId);

      const reply = await replyToAgentMailMessage({
        inboxId: inbox.inboxId,
        messageId: 'msg_in_1',
        text: 'Thanks for your reply.',
      });
      assert.equal(reply.messageId, 'msg_reply_1');

      assert.equal(mock.calls.length, 3);
      assert.equal(mock.calls[0]?.url, 'https://api.agentmail.to/v0/inboxes');
      assert.equal(mock.calls[0]?.body?.['client_id'], AGENTMAIL_INBOX_CLIENT_ID);
      const sendCall = mock.calls[1]!;
      assert.match(sendCall.url, /\/v0\/inboxes\/agent-test%40agentmail\.to\/messages\/send$/);
      assert.equal(sendCall.headers.get('authorization'), `Bearer ${TEST_API_KEY}`);
      assert.equal(sendCall.headers.get('idempotency-key'), 'send-test-1');
      assert.deepEqual(sendCall.body?.['to'], ['customer@example.com']);
      assert.equal(sendCall.body?.['subject'], 'Hello from OrderPilot');
      assert.equal(sendCall.body?.['text'], 'Your order is confirmed.');
      const replyCall = mock.calls[2]!;
      assert.match(replyCall.url, /\/messages\/msg_in_1\/reply$/);
      assert.equal(replyCall.body?.['text'], 'Thanks for your reply.');
    } finally {
      mock.restore();
    }
  });

  await t.test('rejects tampered, stale, and wrongly signed webhook payloads', async () => {
    const body = makeReceivedPayload('evt_sig_1', 'msg_sig_1');
    const headers = signWebhookHeaders(SIGNING_SECRET, body, 'evt_sig_1');
    assert.equal(await verifyAgentMailWebhookSignature(body, headers, SIGNING_SECRET), true);
    assert.equal(
      await verifyAgentMailWebhookSignature(`${body} `, headers, SIGNING_SECRET),
      false
    );
    assert.equal(
      await verifyAgentMailWebhookSignature(
        body,
        headers,
        `whsec_${Buffer.from('a-different-signing-secret-value').toString('base64')}`
      ),
      false
    );
    const staleHeaders = signWebhookHeaders(
      SIGNING_SECRET,
      body,
      'evt_sig_1',
      Math.floor(Date.now() / 1000) - 3600
    );
    assert.equal(
      await verifyAgentMailWebhookSignature(body, staleHeaders, SIGNING_SECRET),
      false
    );
    const multipleSignatures = {
      ...headers,
      'svix-signature': `v1,invalid-signature ${headers['svix-signature']}`,
    };
    assert.equal(
      await verifyAgentMailWebhookSignature(body, multipleSignatures, SIGNING_SECRET),
      true
    );
  });

  await t.test('replies once to a verified message.received event and deduplicates retries', async () => {
    resetInMemoryServerStoreForTest();
    process.env['AGENTMAIL_API_KEY'] = TEST_API_KEY;
    process.env['AGENTMAIL_WEBHOOK_SECRET'] = SIGNING_SECRET;
    const mock = installMockFetch(() =>
      jsonResponse({ message_id: 'msg_reply_webhook', thread_id: 'thr_test_1' })
    );
    try {
      const body = makeReceivedPayload('evt_webhook_1', 'msg_in_1');
      const headers = signWebhookHeaders(SIGNING_SECRET, body, 'evt_webhook_1');

      const first = await handleAgentMailWebhook({ rawBody: body, headers });
      assert.equal(first.status, 'replied');
      assert.equal(first.httpStatus, 200);
      assert.equal(first.replyMessageId, 'msg_reply_webhook');
      assert.equal(mock.calls.length, 1);
      assert.match(mock.calls[0]!.url, /\/messages\/msg_in_1\/reply$/);
      assert.equal(mock.calls[0]!.headers.get('idempotency-key'), 'agentmail-evt_webhook_1');
      assert.match(String(mock.calls[0]!.body?.['text']), /Thank you for contacting OrderPilot AI/);

      const duplicate = await handleAgentMailWebhook({ rawBody: body, headers });
      assert.equal(duplicate.status, 'duplicate');
      assert.equal(mock.calls.length, 1);

      const badHeaders = { ...headers, 'svix-signature': 'v1,not-a-valid-signature' };
      await assert.rejects(
        () => handleAgentMailWebhook({ rawBody: body, headers: badHeaders }),
        (err: unknown) => err instanceof AgentMailWebhookError && err.statusCode === 401
      );
      assert.equal(mock.calls.length, 1);
    } finally {
      mock.restore();
    }
  });

  await t.test('Cloudflare Worker route verifies signatures and processes replies', async () => {
    resetInMemoryServerStoreForTest();
    process.env['AGENTMAIL_API_KEY'] = TEST_API_KEY;
    process.env['AGENTMAIL_WEBHOOK_SECRET'] = SIGNING_SECRET;
    const mock = installMockFetch(() =>
      jsonResponse({ message_id: 'msg_worker_reply', thread_id: 'thr_worker_1' })
    );
    try {
      const body = makeReceivedPayload('evt_worker_1', 'msg_worker_in');
      const headers = signWebhookHeaders(SIGNING_SECRET, body, 'evt_worker_1');
      const res = await workerApp.request('http://localhost/api/webhooks/agentmail', {
        method: 'POST',
        headers,
        body,
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as { status?: string; replyMessageId?: string };
      assert.equal(json.status, 'replied');
      assert.equal(json.replyMessageId, 'msg_worker_reply');
      assert.equal(mock.calls.length, 1);

      const unsigned = await workerApp.request('http://localhost/api/webhooks/agentmail', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: makeReceivedPayload('evt_worker_2', 'msg_worker_in_2'),
      });
      assert.equal(unsigned.status, 401);
      assert.equal(mock.calls.length, 1);
    } finally {
      mock.restore();
    }
  });
});
