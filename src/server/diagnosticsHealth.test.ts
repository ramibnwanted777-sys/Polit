import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enableInMemoryServerStoreForTest,
  getFirestoreServerDiagnostics,
  resetInMemoryServerStoreForTest,
  testFirestoreServerPersistence,
} from './firestoreRest';
import { setFirestoreGcpFetcherForTest } from './runtimeEnv';
import {
  getAdminSystemHealth,
  resetLastFirestoreProbeForTest,
  runAdminFirestoreLiveProbe,
} from './systemHealth';

function mockWifFetcher(options?: { rejectAuth?: boolean }) {
  let lastProbeNonce = '';
  return {
    fetch: async (_input: Request | string, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (options?.rejectAuth) {
        return new Response(
          JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Permission denied' } }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (method === 'PATCH' && typeof init?.body === 'string') {
        try {
          const parsed = JSON.parse(init.body);
          if (parsed.fields?.probeNonce?.stringValue) {
            lastProbeNonce = parsed.fields.probeNonce.stringValue;
          }
        } catch {}
      }
      if (method === 'GET') {
        return new Response(
          JSON.stringify({ fields: { probeNonce: { stringValue: lastProbeNonce } } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ name: 'projects/order-pilot-ai-972df/databases/(default)/documents/test/doc' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  };
}

test('Diagnostics Health Domains: Direct WIF detection, accurate statuses, and env classification', async (t) => {
  const prevEnc = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'diagnostics_test_encryption_secret_min_32_chars';

  t.after(() => {
    setFirestoreGcpFetcherForTest(null);
    enableInMemoryServerStoreForTest(false);
    resetLastFirestoreProbeForTest();
    if (prevEnc === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEnc;
  });

  await t.test('1. Direct WIF binding reports health, provider, project, database, and no Service Account warnings', async () => {
    setFirestoreGcpFetcherForTest(mockWifFetcher());
    enableInMemoryServerStoreForTest(false);
    resetLastFirestoreProbeForTest();

    const fsDiag = getFirestoreServerDiagnostics();
    assert.equal(fsDiag.configured, true);
    assert.equal(fsDiag.mode, 'wif_federated_credentials');
    assert.equal(fsDiag.authMethod, 'direct_wif');
    assert.equal(fsDiag.provider, 'cloudflare_federated_credentials');
    assert.equal(fsDiag.hasWifBinding, true);
    assert.equal(fsDiag.projectId, 'order-pilot-ai-972df');
    assert.equal(fsDiag.databaseId, '(default)');
    assert.equal(fsDiag.wifBindingDetails.pool, 'cloudflare-pool');
    assert.equal(fsDiag.wifBindingDetails.provider, 'cloudflare-provider');
    assert.equal(fsDiag.wifBindingDetails.workerSubject, 'worker:04357f3184d14f82886e25a7b40aa406');
    assert.deepEqual(fsDiag.missingSecrets, []);

    const report = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    // Binding exists, but auth is not proven until a real request succeeds.
    assert.equal(report.firestoreServer.status, 'warning');
    assert.equal(report.firestoreServer.authenticationVerified, false);
    assert.equal(report.firestoreServer.persistenceVerified, false);
    assert.equal(report.firestoreServer.authMethod, 'direct_wif');
    assert.equal(report.firestoreServer.provider, 'cloudflare_federated_credentials');
    assert.equal(report.firestoreServer.projectId, 'order-pilot-ai-972df');
    assert.equal(report.firestoreServer.databaseId, '(default)');

    // No Service Account secret may be required or flagged while Direct WIF is active.
    for (const name of ['FIREBASE_SERVICE_ACCOUNT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'FIREBASE_SERVICE_ACCOUNT_JSON']) {
      const v = report.workerEnv.variables.find((x) => x.name === name);
      assert.ok(v, `${name} must be listed in the inventory`);
      assert.equal(v.required, false);
      assert.equal(v.classification, 'not_required_active_auth');
      assert.equal(report.workerEnv.missingCriticalSecrets.includes(name), false);
    }
    const wifVar = report.workerEnv.variables.find((v) => v.name === 'FIRESTORE_GCP');
    assert.equal(wifVar?.required, true);
    assert.equal(wifVar?.configured, true);
    assert.equal(wifVar?.classification, 'core_required');
    assert.equal(report.workerEnv.missingCriticalSecrets.includes('API_KEY_ENCRYPTION_SECRET'), false);

    // No undefined/NaN leaks, and no fake 100% success when zero AI calls were recorded.
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes('undefined'), false);
    assert.equal(serialized.includes('NaN'), false);
    assert.equal(report.aiProviders.successRate, null);
    assert.equal(report.aiProviders.avgLatencyMs, null);

    // Probe only becomes healthy after a live accepted write/read/delete cycle.
    assert.notEqual(report.databaseProbe.tested, true);
    const probe = await runAdminFirestoreLiveProbe();
    assert.equal(probe.ok, true);
    assert.equal(probe.authOk, true);
    assert.equal(probe.writeOk, true);
    assert.equal(probe.readOk, true);
    assert.equal(probe.deleteOk, true);
    const after = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    assert.equal(after.databaseProbe.tested, true);
    assert.equal(after.databaseProbe.ok, true);
    assert.equal(after.databaseProbe.lastSuccessAt, after.databaseProbe.checkedAt);
    assert.equal(after.firestoreServer.authenticationVerified, true);
    assert.equal(after.firestoreServer.persistenceVerified, true);
    assert.equal(after.firestoreServer.status, 'healthy');
    assert.equal(after.firestoreServer.lastSuccessfulProbeAt, after.databaseProbe.checkedAt);
  });

  await t.test('2. WIF probe fails closed on 403 and never reports authOk', async () => {
    setFirestoreGcpFetcherForTest(mockWifFetcher({ rejectAuth: true }));
    resetLastFirestoreProbeForTest();
    const probe = await testFirestoreServerPersistence();
    assert.equal(probe.ok, false);
    assert.equal(probe.authOk, false);
    assert.equal(probe.writeOk, false);
    assert.match(probe.error || '', /WIF auth\/permission rejected/);
  });

  await t.test('3. Missing WIF binding is reported as unconfigured/error and fail-closed', async () => {
    setFirestoreGcpFetcherForTest(null);
    enableInMemoryServerStoreForTest(false);
    resetLastFirestoreProbeForTest();

    const report = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    assert.equal(report.firestoreServer.configured, false);
    assert.equal(report.firestoreServer.authMethod, 'none');
    assert.equal(report.firestoreServer.provider, null);
    assert.equal(report.firestoreServer.status, 'error');
    assert.equal(report.overallStatus, 'error');
    const wifVar = report.workerEnv.variables.find((v) => v.name === 'FIRESTORE_GCP');
    assert.equal(wifVar?.configured, false);
    assert.equal(report.workerEnv.missingCriticalSecrets.includes('FIRESTORE_GCP'), true);
  });

  await t.test('4. In-memory test store is reported as degraded warning, never healthy', async () => {
    setFirestoreGcpFetcherForTest(null);
    resetInMemoryServerStoreForTest();
    const report = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    assert.equal(report.firestoreServer.mode, 'in_memory');
    assert.equal(report.firestoreServer.authMethod, 'in_memory');
    assert.equal(report.firestoreServer.configured, false);
    assert.equal(report.firestoreServer.status, 'warning');
    assert.equal(report.subscriptionSystem.persistenceMode, 'memory_dev');
  });

  await t.test('5. Frontend Web App apiKey is separate from optional server FIREBASE_API_KEY', async () => {
    setFirestoreGcpFetcherForTest(mockWifFetcher());
    const prevViteKey = process.env['VITE_FIREBASE_API_KEY'];
    const prevServerKey = process.env['FIREBASE_API_KEY'];
    delete process.env['FIREBASE_API_KEY'];
    process.env['VITE_FIREBASE_API_KEY'] = 'AIzaFrontendWebAppKeyOnlyForTest';
    try {
      const report = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
      const keyVar = report.workerEnv.variables.find((v) => v.name === 'FIREBASE_API_KEY');
      assert.equal(keyVar?.required, false);
      assert.equal(keyVar?.classification, 'feature_dependent');
      assert.equal(keyVar?.configured, false);
      assert.equal(report.firebaseAuth.hasServerApiKey, false);
      assert.equal(report.workerEnv.missingCriticalSecrets.includes('FIREBASE_API_KEY'), false);

      process.env['FIREBASE_API_KEY'] = 'AIzaServerDiagnosticKeyOnlyForTest';
      const withServerKey = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
      const keyVar2 = withServerKey.workerEnv.variables.find((v) => v.name === 'FIREBASE_API_KEY');
      assert.equal(keyVar2?.configured, true);
      assert.equal(withServerKey.firebaseAuth.hasServerApiKey, true);
    } finally {
      if (prevViteKey === undefined) delete process.env['VITE_FIREBASE_API_KEY'];
      else process.env['VITE_FIREBASE_API_KEY'] = prevViteKey;
      if (prevServerKey === undefined) delete process.env['FIREBASE_API_KEY'];
      else process.env['FIREBASE_API_KEY'] = prevServerKey;
    }
  });
});
