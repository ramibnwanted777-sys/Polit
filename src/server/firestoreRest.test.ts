import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { workerApp } from '../worker/app';
import {
  createServerDocIfAbsent,
  deleteServerDoc,
  enableInMemoryServerStoreForTest,
  getFirestoreServerDiagnostics,
  getServerDoc,
  listServerCollection,
  resetInMemoryServerStoreForTest,
  setServerDoc,
  testFirestoreServerPersistence,
} from './firestoreRest';
import { setFirestoreGcpFetcherForTest, setWorkerEnv } from './runtimeEnv';
import { setTokenVerifierForTest } from './adminAuth';
import {
  registerOrUpdateBusiness,
  updateSubscriptionStatus,
} from './superAdminSystem';
import { getAdminSystemHealth, resetLastFirestoreProbeForTest } from './systemHealth';

test('Firestore Direct WIF Binding, Fail-Closed Persistence & Subscription Gating', async (t) => {
  const restoreTestState = () => {
    setFirestoreGcpFetcherForTest(null);
    resetInMemoryServerStoreForTest();
    resetLastFirestoreProbeForTest();
    setTokenVerifierForTest(null);
  };

  t.after(restoreTestState);

  await t.test('1. WIF binding fetcher routes Firestore requests correctly (mocked)', async () => {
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
          return new Response(
            JSON.stringify({
              name: 'projects/order-pilot-ai-972df/databases/(default)/documents/_system_health/probe',
            }),
            { status: 200 }
          );
        }

        if (fetchedMethod === 'GET') {
          return new Response(JSON.stringify({ fields: { status: { stringValue: 'ok' } } }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            name: 'projects/order-pilot-ai-972df/databases/(default)/documents/test/doc1',
          }),
          { status: 200 }
        );
      },
    });

    const diag = getFirestoreServerDiagnostics();
    assert.equal(diag.configured, true);
    assert.equal(diag.mode, 'wif_federated_credentials');
    assert.equal(diag.configSource, 'wif_federated_credentials');
    assert.equal(diag.hasWifBinding, true);
    assert.deepEqual(diag.missingSecrets, []);
    assert.equal(diag.wifBindingDetails.binding, 'FIRESTORE_GCP');

    await setServerDoc('testCollection', 'doc1', { status: 'ok', value: 123 });
    assert.match(fetchedUrl, /firestore\.googleapis\.com\/v1\/projects\/order-pilot-ai-972df/);
    assert.equal(fetchedMethod, 'PATCH');
    assert.ok(fetchedBody.includes('status'));

    const doc = await getServerDoc<{ status: string }>('testCollection', 'doc1');
    assert.equal(doc?.status, 'ok');

    const probe = await testFirestoreServerPersistence();
    assert.equal(probe.ok, true);
    assert.equal(probe.authOk, true);
    assert.equal(probe.writeOk, true);
    assert.equal(probe.readOk, true);
    assert.equal(probe.deleteOk, true);
    assert.equal(probe.mode, 'wif_federated_credentials');
  });

  await t.test('2. Fail-closed error when WIF binding is missing and in-memory store disabled', async () => {
    setFirestoreGcpFetcherForTest(null);
    enableInMemoryServerStoreForTest(false);

    const diag = getFirestoreServerDiagnostics();
    assert.equal(diag.configured, false);
    assert.equal(diag.mode, 'unconfigured');
    assert.equal(diag.configSource, 'none');
    assert.deepEqual(diag.missingSecrets, ['FIRESTORE_GCP']);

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

  await t.test('4. setWorkerEnv clears stale FIRESTORE_GCP binding when omitted on a subsequent request', async () => {
    enableInMemoryServerStoreForTest(false);
    setWorkerEnv({
      FIREBASE_PROJECT_ID: 'order-pilot-ai-972df',
      FIRESTORE_GCP: {
        fetch: async () =>
          new Response(JSON.stringify({ fields: { ok: { booleanValue: true } } }), {
            status: 200,
          }),
      },
    });
    assert.equal(getFirestoreServerDiagnostics().hasWifBinding, true);

    // Next request arrives with an env object that lacks FIRESTORE_GCP
    setWorkerEnv({ FIREBASE_PROJECT_ID: 'order-pilot-ai-972df' });
    assert.equal(getFirestoreServerDiagnostics().hasWifBinding, false);
    assert.equal(getFirestoreServerDiagnostics().mode, 'unconfigured');

    await assert.rejects(
      () => getServerDoc('plans', 'starter'),
      /FIRESTORE_WIF_NOT_CONFIGURED/
    );
    resetInMemoryServerStoreForTest();
  });

  await t.test('5. Live probe reports authOk=false on 401/403 and ok=false when cleanup DELETE fails', async () => {
    setFirestoreGcpFetcherForTest({
      fetch: async () => new Response(JSON.stringify({ error: 'UNAUTHENTICATED' }), { status: 401 }),
    });
    const probe401 = await testFirestoreServerPersistence();
    assert.equal(probe401.ok, false);
    assert.equal(probe401.authOk, false);
    assert.equal(probe401.writeOk, false);
    assert.match(probe401.error || '', /401/);

    setFirestoreGcpFetcherForTest({
      fetch: async () => new Response(JSON.stringify({ error: 'PERMISSION_DENIED' }), { status: 403 }),
    });
    const probe403 = await testFirestoreServerPersistence();
    assert.equal(probe403.ok, false);
    assert.equal(probe403.authOk, false);
    assert.equal(probe403.writeOk, false);
    assert.match(probe403.error || '', /403/);

    let savedNonce = '';
    setFirestoreGcpFetcherForTest({
      fetch: async (_input: Request | string, init?: RequestInit) => {
        const method = init?.method || 'GET';
        if (method === 'PATCH') {
          const parsed = JSON.parse(String(init?.body || '{}'));
          savedNonce = parsed.fields?.probeNonce?.stringValue || '';
          return new Response('{}', { status: 200 });
        }
        if (method === 'GET') {
          return new Response(
            JSON.stringify({ fields: { probeNonce: { stringValue: savedNonce } } }),
            { status: 200 }
          );
        }
        return new Response('delete failed', { status: 500 });
      },
    });
    const probeDelFail = await testFirestoreServerPersistence();
    assert.equal(probeDelFail.authOk, true);
    assert.equal(probeDelFail.writeOk, true);
    assert.equal(probeDelFail.readOk, true);
    assert.equal(probeDelFail.deleteOk, false);
    assert.equal(probeDelFail.ok, false);
  });

  await t.test('6. Full CRUD helpers preserve URL, method, headers, body, 404/409/500 via WIF mock', async () => {
    const calls: { url: string; method: string; contentType: string | null; body: string }[] = [];
    setFirestoreGcpFetcherForTest({
      fetch: async (input: Request | string, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.url;
        const method = init?.method || 'GET';
        const headers = new Headers(init?.headers);
        const body = typeof init?.body === 'string' ? init.body : '';
        calls.push({ url, method, contentType: headers.get('content-type'), body });

        if (method === 'POST') {
          return url.includes('exists')
            ? new Response('already exists', { status: 409 })
            : new Response('{}', { status: 200 });
        }
        if (method === 'GET' && url.includes('missing_doc')) {
          return new Response('not found', { status: 404 });
        }
        if (method === 'GET' && url.includes('pageSize=')) {
          return new Response(
            JSON.stringify({
              documents: [
                {
                  name: 'projects/order-pilot-ai-972df/databases/(default)/documents/items/i1',
                  fields: { title: { stringValue: 'Item 1' } },
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (method === 'DELETE' && url.includes('fail_del')) {
          return new Response('server error', { status: 500 });
        }
        return new Response('{}', { status: 200 });
      },
    });

    assert.equal(await createServerDocIfAbsent('items', 'fresh', { name: 'A' }), true);
    assert.equal(await createServerDocIfAbsent('items', 'exists', { name: 'A' }), false);
    assert.equal(await getServerDoc('items', 'missing_doc'), null);
    const list = await listServerCollection<{ title: string }>('items', 50);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'i1');
    assert.equal(list[0].data.title, 'Item 1');
    await deleteServerDoc('items', 'ok_del');
    await assert.rejects(() => deleteServerDoc('items', 'fail_del'), /Firestore DELETE .*\(500\)/);

    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].contentType, 'application/json');
    assert.match(calls[0].url, /\/documents\/items\?documentId=fresh/);
  });

  await t.test('7. getAdminSystemHealth aligns with Direct WIF and never marks legacy SA secrets required', async () => {
    setFirestoreGcpFetcherForTest(null);
    resetInMemoryServerStoreForTest();
    const memReport = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    assert.equal(memReport.firestoreServer.configured, false);
    assert.equal(memReport.firestoreServer.mode, 'in_memory');
    assert.equal(memReport.subscriptionSystem.persistenceMode, 'memory_dev');
    assert.equal(memReport.firestoreServer.status, 'warning');

    const saEmailVar = memReport.workerEnv.variables.find(
      (v) => v.name === 'FIREBASE_SERVICE_ACCOUNT_EMAIL'
    );
    const saKeyVar = memReport.workerEnv.variables.find((v) => v.name === 'FIREBASE_PRIVATE_KEY');
    const wifVar = memReport.workerEnv.variables.find((v) => v.name === 'FIRESTORE_GCP');
    assert.equal(saEmailVar?.required, false);
    assert.equal(saKeyVar?.required, false);
    assert.equal(wifVar?.required, true);
    assert.equal(wifVar?.configured, false);
  });

  await t.test('8. Service account JWT fallback authenticates Firestore REST when WIF binding is absent', async () => {
    const keyPair = (await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair;
    const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
    const b64 = Buffer.from(new Uint8Array(pkcs8)).toString('base64');
    const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)?.join('\n') || b64}\n-----END PRIVATE KEY-----\n`;
    const serviceAccountJson = JSON.stringify({
      type: 'service_account',
      client_email: `sa-test-${Date.now()}@order-pilot-ai-972df.iam.gserviceaccount.com`,
      private_key: pem,
    });

    setFirestoreGcpFetcherForTest(null);
    enableInMemoryServerStoreForTest(false);
    setWorkerEnv({
      FIREBASE_PROJECT_ID: 'order-pilot-ai-972df',
      FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson,
    });

    const originalFetch = globalThis.fetch;
    let tokenRequested = false;
    const seenAuthHeaders: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://oauth2.googleapis.com/token') {
        tokenRequested = true;
        assert.match(String(init?.body || ''), /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer/);
        return new Response(JSON.stringify({ access_token: 'sa-test-access-token', expires_in: 3600 }), {
          status: 200,
        });
      }
      seenAuthHeaders.push(new Headers(init?.headers).get('authorization') || '');
      return new Response(JSON.stringify({ fields: { status: { stringValue: 'ok' } } }), { status: 200 });
    }) as typeof fetch;

    try {
      const diag = getFirestoreServerDiagnostics();
      assert.equal(diag.configured, true);
      assert.equal(diag.mode, 'service_account');
      assert.equal(diag.authMethod, 'service_account');
      assert.deepEqual(diag.missingSecrets, []);

      const doc = await getServerDoc<{ status: string }>('testCollection', 'doc1');
      assert.equal(doc?.status, 'ok');
      assert.equal(tokenRequested, true);
      assert.equal(seenAuthHeaders[0], 'Bearer sa-test-access-token');
    } finally {
      globalThis.fetch = originalFetch;
      setWorkerEnv({});
      resetInMemoryServerStoreForTest();
    }
  });
});
