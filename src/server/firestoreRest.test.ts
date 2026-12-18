import test from 'node:test';
import assert from 'node:assert/strict';
import { workerApp } from '../worker/app';
import {
  enableInMemoryServerStoreForTest,
  getFirestoreServerDiagnostics,
  getServerDoc,
  resetInMemoryServerStoreForTest,
  setServerDoc,
  testFirestoreServerPersistence,
} from './firestoreRest';
import { setFirestoreGcpFetcherForTest } from './runtimeEnv';
import { setTokenVerifierForTest } from './adminAuth';
import {
  registerOrUpdateBusiness,
  updateSubscriptionStatus,
} from './superAdminSystem';
import { resetLastFirestoreProbeForTest } from './systemHealth';

test('Firestore Direct WIF Binding, Fail-Closed Persistence & Subscription Gating', async (t) => {
  const restoreTestState = () => {
    setFirestoreGcpFetcherForTest(null);
    resetInMemoryServerStoreForTest();
    resetLastFirestoreProbeForTest();
    setTokenVerifierForTest(null);
  };

  t.after(restoreTestState);

  await t.test('1. WIF binding fetcher routes Firestore requests correctly', async () => {
    let fetchedUrl = '';
    let fetchedMethod = '';
    let fetchedBody = '';

    let lastNonce = 'test_nonce';
    setFirestoreGcpFetcherForTest({
      fetch: async (input: Request | string, init?: RequestInit) => {
        fetchedUrl = typeof input === 'string' ? input : input.url;
        fetchedMethod = init?.method || 'GET';
        fetchedBody = typeof init?.body === 'string' ? init.body : '';

        if (fetchedBody.includes('probeNonce')) {
          try {
            const parsed = JSON.parse(fetchedBody);
            if (parsed.fields?.probeNonce?.stringValue) {
              lastNonce = parsed.fields.probeNonce.stringValue;
            }
          } catch {}
        }

        if (fetchedUrl.includes('_system_health')) {
          if (fetchedMethod === 'GET') {
            return new Response(
              JSON.stringify({
                fields: {
                  probeNonce: { stringValue: lastNonce },
                  checkedAt: { stringValue: new Date().toISOString() },
                  projectId: { stringValue: 'order-pilot-ai-972df' },
                },
              }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify({ name: 'projects/order-pilot-ai-972df/databases/(default)/documents/_system_health/probe' }), { status: 200 });
        }

        if (fetchedMethod === 'GET') {
          return new Response(JSON.stringify({ fields: { status: { stringValue: 'ok' } } }), { status: 200 });
        }
        return new Response(JSON.stringify({ name: 'projects/order-pilot-ai-972df/databases/(default)/documents/test/doc1' }), { status: 200 });
      },
    });

    const diag = getFirestoreServerDiagnostics();
    assert.equal(diag.configured, true);
    assert.equal(diag.mode, 'wif_federated_credentials');
    assert.equal(diag.hasWifBinding, true);

    await setServerDoc('testCollection', 'doc1', { status: 'ok', value: 123 });
    assert.match(fetchedUrl, /firestore\.googleapis\.com\/v1\/projects\/order-pilot-ai-972df/);
    assert.equal(fetchedMethod, 'PATCH');
    assert.ok(fetchedBody.includes('status'));

    const doc = await getServerDoc<{ status: string }>('testCollection', 'doc1');
    assert.equal(doc?.status, 'ok');

    const probe = await testFirestoreServerPersistence();
    assert.equal(probe.ok, true);
    assert.equal(probe.mode, 'wif_federated_credentials');
  });

  await t.test('2. Fail-closed error when WIF binding is missing and in-memory store disabled', async () => {
    setFirestoreGcpFetcherForTest(null);
    enableInMemoryServerStoreForTest(false);

    const diag = getFirestoreServerDiagnostics();
    assert.equal(diag.configured, false);
    assert.equal(diag.mode, 'unconfigured');

    await assert.rejects(
      () => getServerDoc('plans', 'starter'),
      /FIRESTORE_WIF_NOT_CONFIGURED/
    );

    const probe = await testFirestoreServerPersistence();
    assert.equal(probe.ok, false);
    assert.equal(probe.mode, 'unconfigured');

    resetInMemoryServerStoreForTest();
  });

  await t.test('3. Expired subscription blocks paid features (402) while preserving support access', async () => {
    setFirestoreGcpFetcherForTest(null);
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

    const chatExplicit = await workerApp.request('http://localhost/api/gemini/chat', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ businessId: bizId, message: 'Salam', history: [] }),
    });
    assert.equal(chatExplicit.status, 402);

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
  });
});
