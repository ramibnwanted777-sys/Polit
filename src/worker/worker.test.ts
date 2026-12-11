import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setTokenVerifierForTest } from '../server/adminAuth';
import { resetInMemoryServerStoreForTest } from '../server/firestoreRest';
import { setWorkerEnv, type WorkerEnv } from '../server/runtimeEnv';
import { registerOrUpdateBusiness } from '../server/superAdminSystem';
import { workerApp } from './app';

const testEnv: WorkerEnv = {
  APP_URL: 'https://polit.ramibnwanted777.workers.dev',
  FIREBASE_PROJECT_ID: 'order-pilot-ai-972df',
  API_KEY_ENCRYPTION_SECRET: 'worker_test_encryption_secret_32chars',
  META_APP_ID: '123456789012345',
  META_APP_SECRET: 'worker_meta_app_secret_987654',
  META_WEBHOOK_VERIFY_TOKEN: 'worker_verify_token_abc123',
};

test('Cloudflare Worker Hono App Routes, Security Isolation & Webhooks Suite', async (t) => {
  resetInMemoryServerStoreForTest();
  setWorkerEnv(testEnv);

  const ownerUid = 'uid_worker_owner_1';
  const intruderUid = 'uid_worker_intruder_2';
  const bizId = 'biz_worker_store_1';

  await registerOrUpdateBusiness({
    id: bizId,
    ownerId: ownerUid,
    ownerEmail: 'merchant@orderpilot.dz',
    name: 'Algeria Worker Store',
    category: 'Fashion',
    language: 'ar',
    currency: 'DZD',
  });

  setTokenVerifierForTest(async (authHeader) => {
    if (authHeader === 'Bearer owner-token') {
      return {
        ok: true,
        user: {
          uid: ownerUid,
          email: 'merchant@orderpilot.dz',
          emailVerified: true,
          idToken: 'owner-token',
        },
      };
    }
    if (authHeader === 'Bearer intruder-token') {
      return {
        ok: true,
        user: {
          uid: intruderUid,
          email: 'intruder@example.com',
          emailVerified: true,
          idToken: 'intruder-token',
        },
      };
    }
    return {
      ok: false,
      status: 401,
      error: 'Authentication required.',
    };
  });

  t.after(() => {
    setTokenVerifierForTest(null);
  });

  await t.test('GET /api/health returns Cloudflare Workers runtime + Firebase target order-pilot-ai-972df', async () => {
    const res = await workerApp.request('/api/health', {}, testEnv);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      runtime: string;
      firebaseProjectId: string;
    };
    assert.equal(body.ok, true);
    assert.equal(body.runtime, 'cloudflare-workers-web-standards');
    assert.equal(body.firebaseProjectId, 'order-pilot-ai-972df');
  });

  await t.test('Protected tenant routes enforce 401 unauthenticated and 403 cross-tenant isolation', async () => {
    const unauthRes = await workerApp.request(
      `/api/integrations/messenger/status?businessId=${bizId}`,
      {},
      testEnv
    );
    assert.equal(unauthRes.status, 401);

    const intruderRes = await workerApp.request(
      `/api/integrations/messenger/status?businessId=${bizId}`,
      {
        headers: { Authorization: 'Bearer intruder-token' },
      },
      testEnv
    );
    assert.equal(intruderRes.status, 403);

    const ownerRes = await workerApp.request(
      `/api/integrations/messenger/status?businessId=${bizId}`,
      {
        headers: { Authorization: 'Bearer owner-token' },
      },
      testEnv
    );
    assert.equal(ownerRes.status, 200);
    const ownerBody = (await ownerRes.json()) as { ok: boolean; integration: { channel: string } };
    assert.equal(ownerBody.ok, true);
    assert.equal(ownerBody.integration.channel, 'messenger');
  });

  await t.test('GET /api/webhooks/messenger handshake verifies token cleanly', async () => {
    const badRes = await workerApp.request(
      '/api/webhooks/messenger?hub.mode=subscribe&hub.verify_token=wrong_tok&hub.challenge=991122',
      {},
      testEnv
    );
    assert.equal(badRes.status, 403);

    const okRes = await workerApp.request(
      '/api/webhooks/messenger?hub.mode=subscribe&hub.verify_token=worker_verify_token_abc123&hub.challenge=991122',
      {},
      testEnv
    );
    assert.equal(okRes.status, 200);
    assert.equal(await okRes.text(), '991122');
  });

  await t.test('POST /api/webhooks/messenger rejects forged HMAC signatures and accepts valid signatures', async () => {
    const payload = JSON.stringify({
      object: 'page',
      entry: [{ id: 'unmapped_page_1', time: Date.now(), messaging: [] }],
    });

    const forgedRes = await workerApp.request(
      '/api/webhooks/messenger',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hub-signature-256': 'sha256=deadbeef',
        },
        body: payload,
      },
      testEnv
    );
    assert.equal(forgedRes.status, 401);

    const sig = `sha256=${crypto
      .createHmac('sha256', String(testEnv.META_APP_SECRET))
      .update(payload)
      .digest('hex')}`;

    const validRes = await workerApp.request(
      '/api/webhooks/messenger',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hub-signature-256': sig,
        },
        body: payload,
      },
      testEnv
    );
    assert.equal(validRes.status, 200);
    const json = (await validRes.json()) as { ok: boolean; processed: boolean };
    assert.equal(json.ok, true);
    assert.equal(json.processed, true);
  });

  await t.test('GET /auth/callback without valid state returns clean HTML error without crashing', async () => {
    const res = await workerApp.request('/auth/callback?error=access_denied', {}, testEnv);
    assert.equal(res.status, 400);
    const html = await res.text();
    assert.ok(html.includes('OAUTH_AUTH_ERROR'));
  });

  await t.test('GET /api/integrations/channels/:businessId enforces ownership and returns sanitized list', async () => {
    const unauth = await workerApp.request(`/api/integrations/channels/${bizId}`, {}, testEnv);
    assert.equal(unauth.status, 401);

    const intruder = await workerApp.request(
      `/api/integrations/channels/${bizId}`,
      { headers: { Authorization: 'Bearer intruder-token' } },
      testEnv
    );
    assert.equal(intruder.status, 403);

    const owner = await workerApp.request(
      `/api/integrations/channels/${bizId}`,
      { headers: { Authorization: 'Bearer owner-token' } },
      testEnv
    );
    assert.equal(owner.status, 200);
    const data = (await owner.json()) as { ok: boolean; channels: { businessId: string; channel: string }[] };
    assert.equal(data.ok, true);
    assert.equal(data.channels.length, 3);
    assert.equal(data.channels.every((ch) => ch.businessId === bizId), true);
  });

  await t.test('AI chat & SVG studio routes require authentication and diagnostics endpoint returns project binding', async () => {
    const unauthChat = await workerApp.request(
      '/api/gemini/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Hello' }),
      },
      testEnv
    );
    assert.equal(unauthChat.status, 401);

    const unauthSvg = await workerApp.request(
      '/api/studio/svg-draft',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Logo' }),
      },
      testEnv
    );
    assert.equal(unauthSvg.status, 401);

    const diagRes = await workerApp.request('/api/diagnostics/firebase', {}, testEnv);
    assert.equal(diagRes.status, 200);
    const diagBody = (await diagRes.json()) as { ok: boolean; expectedProjectId: string };
    assert.equal(diagBody.ok, true);
    assert.equal(diagBody.expectedProjectId, 'order-pilot-ai-972df');
  });
});
