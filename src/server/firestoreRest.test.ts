import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { workerApp } from '../worker/app';
import {
  clearFirestoreAccessTokenCache,
  createServiceAccountJwtAssertion,
  enableInMemoryServerStoreForTest,
  getGoogleServiceAccountAccessToken,
  getServerDoc,
  normalizeServiceAccountPrivateKey,
  resetInMemoryServerStoreForTest,
  resolveServiceAccountConfig,
  setServerDoc,
  testFirestoreServerPersistence,
} from './firestoreRest';
import { setTokenVerifierForTest } from './adminAuth';
import {
  registerOrUpdateBusiness,
  updateSubscriptionStatus,
} from './superAdminSystem';
import { resetLastFirestoreProbeForTest } from './systemHealth';

function generateTestPkcs8RsaKeypair(): { privateKeyPem: string; publicKeyDer: Buffer } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return {
    privateKeyPem: String(privateKey),
    publicKeyDer: publicKey as Buffer,
  };
}

test('Firestore Service-Account Auth, Fail-Closed Persistence, System Health Redaction & Expired Billing Gating', async (t) => {
  const envBackup: Record<string, string | undefined> = {
    FIREBASE_SERVICE_ACCOUNT_EMAIL: process.env['FIREBASE_SERVICE_ACCOUNT_EMAIL'],
    FIREBASE_PRIVATE_KEY: process.env['FIREBASE_PRIVATE_KEY'],
    FIREBASE_SERVICE_ACCOUNT_JSON: process.env['FIREBASE_SERVICE_ACCOUNT_JSON'],
    API_KEY_ENCRYPTION_SECRET: process.env['API_KEY_ENCRYPTION_SECRET'],
    GEMINI_API_KEY: process.env['GEMINI_API_KEY'],
    SUPER_ADMIN_EMAIL: process.env['SUPER_ADMIN_EMAIL'],
    META_APP_SECRET: process.env['META_APP_SECRET'],
    META_WEBHOOK_VERIFY_TOKEN: process.env['META_WEBHOOK_VERIFY_TOKEN'],
  };

  const restoreEnv = () => {
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearFirestoreAccessTokenCache();
    resetInMemoryServerStoreForTest();
    resetLastFirestoreProbeForTest();
    setTokenVerifierForTest(null);
  };

  t.after(restoreEnv);

  await t.test('1. normalizeServiceAccountPrivateKey handles escaped newlines, quotes, and invalid keys', () => {
    const { privateKeyPem } = generateTestPkcs8RsaKeypair();

    // Escaped \\n inside double quotes (common Wrangler / CI paste mistake)
    const escapedQuoted = `"${privateKeyPem.replace(/\n/g, '\\n')}"`;
    const okRes = normalizeServiceAccountPrivateKey(escapedQuoted);
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.match(okRes.pem, /^-----BEGIN PRIVATE KEY-----\n/);
      assert.match(okRes.pem, /\n-----END PRIVATE KEY-----$/);
    }

    // Legacy PKCS#1 rejected clearly
    const pkcs1 = normalizeServiceAccountPrivateKey(
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----'
    );
    assert.equal(pkcs1.ok, false);
    if (!pkcs1.ok) assert.match(pkcs1.error, /PKCS#1/i);

    // Truncated / missing PEM header rejected cleanly
    const malformed = normalizeServiceAccountPrivateKey('not-a-valid-pem');
    assert.equal(malformed.ok, false);
  });

  await t.test('2. resolveServiceAccountConfig supports split env, JSON secret, project_id check & missing list', () => {
    const { privateKeyPem } = generateTestPkcs8RsaKeypair();

    const splitOk = resolveServiceAccountConfig({
      email: 'firebase-adminsdk@order-pilot-ai-972df.iam.gserviceaccount.com',
      privateKey: privateKeyPem,
      expectedProjectId: 'order-pilot-ai-972df',
    });
    assert.equal(splitOk.configured, true);
    assert.equal(splitOk.source, 'split_env');

    const jsonOk = resolveServiceAccountConfig({
      email: '',
      privateKey: '',
      json: JSON.stringify({
        project_id: 'order-pilot-ai-972df',
        client_email: 'sa@order-pilot-ai-972df.iam.gserviceaccount.com',
        private_key: privateKeyPem,
      }),
      expectedProjectId: 'order-pilot-ai-972df',
    });
    assert.equal(jsonOk.configured, true);
    assert.equal(jsonOk.source, 'service_account_json');

    const mismatch = resolveServiceAccountConfig({
      email: '',
      privateKey: '',
      json: JSON.stringify({
        project_id: 'wrong-firebase-project',
        client_email: 'sa@wrong-firebase-project.iam.gserviceaccount.com',
        private_key: privateKeyPem,
      }),
      expectedProjectId: 'order-pilot-ai-972df',
    });
    assert.equal(mismatch.configured, false);
    assert.equal(mismatch.projectMismatch, true);

    const missing = resolveServiceAccountConfig({
      email: '',
      privateKey: '',
      json: '',
      expectedProjectId: 'order-pilot-ai-972df',
    });
    assert.equal(missing.configured, false);
    assert.deepEqual(missing.missingSecrets, [
      'FIREBASE_SERVICE_ACCOUNT_EMAIL',
      'FIREBASE_PRIVATE_KEY',
    ]);
  });

  await t.test('3. createServiceAccountJwtAssertion signs valid RS256 OAuth2 assertion', async () => {
    const { privateKeyPem, publicKeyDer } = generateTestPkcs8RsaKeypair();
    const email = 'firebase-adminsdk@order-pilot-ai-972df.iam.gserviceaccount.com';
    const jwt = await createServiceAccountJwtAssertion(email, privateKeyPem, 1_750_000_000);
    const parts = jwt.split('.');
    assert.equal(parts.length, 3);

    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      iss: string;
      scope: string;
      aud: string;
      iat: number;
      exp: number;
    };
    assert.equal(claims.iss, email);
    assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
    assert.equal(claims.scope, 'https://www.googleapis.com/auth/datastore');
    assert.equal(claims.exp - claims.iat, 3600);

    const pubKey = crypto.createPublicKey({ key: publicKeyDer, format: 'der', type: 'spki' });
    const sigOk = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      pubKey,
      Buffer.from(parts[2], 'base64url')
    );
    assert.equal(sigOk, true);
  });

  await t.test('4. Token caching, concurrent dedup & 401 refresh retry on Firestore REST requests', async (st) => {
    const { privateKeyPem } = generateTestPkcs8RsaKeypair();
    process.env['FIREBASE_SERVICE_ACCOUNT_EMAIL'] =
      'firebase-adminsdk@order-pilot-ai-972df.iam.gserviceaccount.com';
    process.env['FIREBASE_PRIVATE_KEY'] = privateKeyPem;
    clearFirestoreAccessTokenCache();
    enableInMemoryServerStoreForTest(false);

    const origFetch = globalThis.fetch;
    let oauthCalls = 0;
    let patchCalls = 0;
    const authHeadersSeen: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://oauth2.googleapis.com/token') {
        oauthCalls += 1;
        const token = oauthCalls === 1 ? 'access-token-v1' : 'access-token-v2';
        return new Response(JSON.stringify({ access_token: token, expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('firestore.googleapis.com')) {
        patchCalls += 1;
        const auth = new Headers(init?.headers).get('Authorization') || '';
        authHeadersSeen.push(auth);
        // Simulate stale token on first Firestore PATCH -> 401, then succeed on refreshed v2 token
        if (patchCalls === 1) {
          return new Response('{"error":{"code":401,"message":"Invalid token"}}', { status: 401 });
        }
        return new Response(JSON.stringify({ name: 'projects/order-pilot-ai-972df/databases/(default)/documents/test/doc1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    st.after(() => {
      globalThis.fetch = origFetch;
      restoreEnv();
    });

    // Concurrent calls should only perform ONE OAuth2 token exchange
    const [t1, t2, t3] = await Promise.all([
      getGoogleServiceAccountAccessToken(),
      getGoogleServiceAccountAccessToken(),
      getGoogleServiceAccountAccessToken(),
    ]);
    assert.equal(t1, 'access-token-v1');
    assert.equal(t2, 'access-token-v1');
    assert.equal(t3, 'access-token-v1');
    assert.equal(oauthCalls, 1);

    // setServerDoc hits 401 with v1, automatically exchanges for v2, and succeeds
    await setServerDoc('diagCollection', 'doc1', { status: 'ok', count: 42 });
    assert.equal(oauthCalls, 2);
    assert.equal(patchCalls, 2);
    assert.deepEqual(authHeadersSeen, ['Bearer access-token-v1', 'Bearer access-token-v2']);
  });

  await t.test('5. Fail-closed FIRESTORE_SERVER_NOT_CONFIGURED when secrets missing in production mode', async () => {
    delete process.env['FIREBASE_SERVICE_ACCOUNT_EMAIL'];
    delete process.env['FIREBASE_PRIVATE_KEY'];
    delete process.env['FIREBASE_SERVICE_ACCOUNT_JSON'];
    clearFirestoreAccessTokenCache();
    enableInMemoryServerStoreForTest(false);

    await assert.rejects(
      () => getServerDoc('plans', 'starter'),
      /FIRESTORE_SERVER_NOT_CONFIGURED/
    );
    await assert.rejects(
      () => setServerDoc('plans', 'starter', { id: 'starter' }),
      /FIRESTORE_SERVER_NOT_CONFIGURED/
    );

    const probe = await testFirestoreServerPersistence();
    assert.equal(probe.ok, false);
    assert.equal(probe.configured, false);
    assert.equal(probe.mode, 'unconfigured');
    assert.ok(probe.missingSecrets && probe.missingSecrets.includes('FIREBASE_SERVICE_ACCOUNT_EMAIL'));

    // Restore test memory store for remaining route unit tests
    resetInMemoryServerStoreForTest();
  });

  await t.test('6. /api/admin/system-health enforces admin auth and never exposes env secret values', async (st) => {
    resetInMemoryServerStoreForTest();
    const CANARY_ENC = 'canary_encryption_secret_value_do_not_leak_999';
    const CANARY_GEMINI = 'AIzaCanaryGeminiKeyDoNotLeak_999';
    const CANARY_META = 'canary_meta_app_secret_do_not_leak_999';
    const CANARY_SA_EMAIL = 'canary-sa@order-pilot-ai-972df.iam.gserviceaccount.com';
    const { privateKeyPem } = generateTestPkcs8RsaKeypair();

    process.env['API_KEY_ENCRYPTION_SECRET'] = CANARY_ENC;
    process.env['GEMINI_API_KEY'] = CANARY_GEMINI;
    process.env['META_APP_SECRET'] = CANARY_META;
    process.env['FIREBASE_SERVICE_ACCOUNT_EMAIL'] = CANARY_SA_EMAIL;
    process.env['FIREBASE_PRIVATE_KEY'] = privateKeyPem;
    process.env['SUPER_ADMIN_EMAIL'] = 'superadmin@orderpilot.ai';

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'canary-oauth-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('firestore.googleapis.com')) {
        return new Response(JSON.stringify({ documents: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('www.googleapis.com/robot/v1/metadata/x509')) {
        return new Response(JSON.stringify({ kid1: 'cert1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'cache-control': 'max-age=3600' },
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    st.after(() => {
      globalThis.fetch = origFetch;
      restoreEnv();
    });

    // Non-admin rejected with 403
    setTokenVerifierForTest(async () => ({
      ok: true,
      user: {
        uid: 'merchant_uid_1',
        email: 'merchant@store.com',
        emailVerified: true,
        idToken: 'fake-merchant-token-1234567890',
      },
    }));
    const nonAdminRes = await workerApp.request('http://localhost/api/admin/system-health', {
      headers: { Authorization: 'Bearer fake-merchant-token-1234567890' },
    });
    assert.equal(nonAdminRes.status, 403);

    // Super Admin receives full structured report with ZERO leaked secrets
    setTokenVerifierForTest(async () => ({
      ok: true,
      user: {
        uid: 'superadmin_uid_1',
        email: 'superadmin@orderpilot.ai',
        emailVerified: true,
        idToken: 'fake-admin-token-1234567890',
      },
    }));
    const adminRes = await workerApp.request('http://localhost/api/admin/system-health', {
      headers: { Authorization: 'Bearer fake-admin-token-1234567890' },
    });
    assert.equal(adminRes.status, 200);
    const rawBody = await adminRes.text();
    const report = JSON.parse(rawBody) as {
      ok: boolean;
      firestoreServer: { configured: boolean };
      aiProviders: { encryptionSecretValid: boolean; geminiEnvConfigured: boolean };
      workerEnv: { variables: { name: string; configured: boolean }[] };
    };

    assert.equal(report.ok, true);
    assert.equal(report.firestoreServer.configured, true);
    assert.equal(report.aiProviders.encryptionSecretValid, true);
    assert.equal(report.aiProviders.geminiEnvConfigured, true);

    assert.equal(rawBody.includes(CANARY_ENC), false);
    assert.equal(rawBody.includes(CANARY_GEMINI), false);
    assert.equal(rawBody.includes(CANARY_META), false);
    assert.equal(rawBody.includes(CANARY_SA_EMAIL), false);
    assert.equal(rawBody.includes('BEGIN PRIVATE KEY'), false);
  });

  await t.test('7. Expired subscription blocks all paid AI/channel features (402) while preserving human replies and Support access', async () => {
    delete process.env['FIREBASE_SERVICE_ACCOUNT_EMAIL'];
    delete process.env['FIREBASE_PRIVATE_KEY'];
    delete process.env['FIREBASE_SERVICE_ACCOUNT_JSON'];
    clearFirestoreAccessTokenCache();
    resetInMemoryServerStoreForTest();
    process.env['API_KEY_ENCRYPTION_SECRET'] = 'worker_test_encryption_secret_min_32_chars';
    const uid = `uid_exp_${Date.now()}`;
    const email = `expired_${Date.now()}@store.dz`;
    const bizId = `biz_exp_${Date.now()}`;

    setTokenVerifierForTest(async () => ({
      ok: true,
      user: {
        uid,
        email,
        emailVerified: true,
        idToken: 'merchant-expired-token-1234567890',
      },
    }));

    await registerOrUpdateBusiness({
      id: bizId,
      ownerId: uid,
      ownerEmail: email,
      name: 'Expired Store DZ',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });

    await updateSubscriptionStatus({
      businessId: bizId,
      status: 'expired',
      adminEmail: 'superadmin@orderpilot.ai',
      adminUid: 'superadmin_uid_1',
      reason: 'Unit test expired subscription',
    });

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer merchant-expired-token-1234567890',
    };

    // All paid AI routes (with explicit businessId AND omitted businessId) return 402
    const chatExplicit = await workerApp.request('http://localhost/api/gemini/chat', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ businessId: bizId, message: 'Salam', history: [] }),
    });
    assert.equal(chatExplicit.status, 402);

    const chatOmitted = await workerApp.request('http://localhost/api/gemini/chat', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: 'Salam without businessId', history: [] }),
    });
    assert.equal(chatOmitted.status, 402);

    const chatStream = await workerApp.request('http://localhost/api/gemini/chat/stream', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ businessId: bizId, message: 'Salam stream', history: [] }),
    });
    assert.equal(chatStream.status, 402);

    const voiceTranscribe = await workerApp.request('http://localhost/api/voice/transcribe', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ businessId: bizId, audioBase64: 'AAAA', mimeType: 'audio/webm' }),
    });
    assert.equal(voiceTranscribe.status, 402);

    const voiceTts = await workerApp.request('http://localhost/api/voice/tts', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ businessId: bizId, text: 'Salam alikom' }),
    });
    assert.equal(voiceTts.status, 402);

    const svgDraft = await workerApp.request('http://localhost/api/studio/svg-draft', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ businessId: bizId, prompt: 'Store promo banner' }),
    });
    assert.equal(svgDraft.status, 402);

    const aiToggle = await workerApp.request('http://localhost/api/integrations/messenger/ai-toggle', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ businessId: bizId, enabled: true }),
    });
    assert.equal(aiToggle.status, 402);

    const aiSend = await workerApp.request('http://localhost/api/integrations/messenger/send', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        businessId: bizId,
        recipientId: 'psid_123',
        text: 'AI reply',
        senderType: 'ai',
      }),
    });
    assert.equal(aiSend.status, 402);

    // Manual human reply is NOT blocked with 402
    const humanSend = await workerApp.request('http://localhost/api/integrations/messenger/send', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        businessId: bizId,
        recipientId: 'psid_123',
        text: 'Manual human reply',
        senderType: 'human',
      }),
    });
    assert.notEqual(humanSend.status, 402);

    // Support ticket creation & listing remain accessible even when expired!
    const createSupport = await workerApp.request('http://localhost/api/support/conversations', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        businessId: bizId,
        businessName: 'Expired Store DZ',
        subject: 'Renewal receipt inquiry',
        category: 'billing',
        message: 'I uploaded my CCP receipt, please activate.',
      }),
    });
    assert.equal(createSupport.status, 200);
    const listSupport = await workerApp.request('http://localhost/api/support/conversations', {
      headers: { Authorization: 'Bearer merchant-expired-token-1234567890' },
    });
    assert.equal(listSupport.status, 200);
  });
});
