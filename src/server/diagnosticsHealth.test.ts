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
  type HealthDomainStatus,
} from './systemHealth';

const ALLOWED_STATUSES: HealthDomainStatus[] = [
  'HEALTHY',
  'DEGRADED',
  'UNAVAILABLE',
  'UNCONFIGURED',
  'NOT ENABLED',
];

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
      return new Response(JSON.stringify({ name: 'projects/order-pilot-ai-972df/databases/(default)/documents/test/doc' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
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

    const report = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    assert.equal(report.firestoreServer.status, 'HEALTHY');
    assert.equal(report.firestoreServer.authMethod, 'direct_wif');
    assert.equal(report.firestoreServer.projectId, 'order-pilot-ai-972df');
    assert.equal(report.firestoreServer.databaseId, '(default)');

    // No service account secret may be flagged as required/missing while Direct WIF is active.
    for (const name of ['FIREBASE_SERVICE_ACCOUNT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'FIREBASE_SERVICE_ACCOUNT_JSON']) {
      const v = report.workerEnv.variables.find((x) => x.name === name);
      assert.ok(v, `${name} must be listed in the inventory`);
      assert.equal(v.required, false);
      assert.equal(v.classification, 'not_required_active_auth');
      assert.match(v.note, /Direct WIF/);
      assert.equal(report.workerEnv.missingCriticalSecrets.includes(name), false);
    }
    assert.equal(report.workerEnv.missingCriticalSecrets.includes('API_KEY_ENCRYPTION_SECRET'), false);

    // No undefined/NaN/100%-with-no-samples leaks in the serialized report.
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes('undefined'), false);
    assert.equal(serialized.includes('NaN'), false);
    assert.equal(report.aiProviders.successRate, null);
    assert.equal(report.aiProviders.avgLatencyMs, null);

    // Every one of the eight health domains uses the approved status vocabulary.
    const domains = [
      report.firebaseAuth.status,
      report.firestoreServer.status,
      report.databaseProbe.status,
      report.aiProviders.status,
      report.metaIntegration.status,
      report.subscriptionSystem.status,
      report.webhooks.status,
      report.workerEnv.status,
    ];
    for (const status of domains) {
      assert.ok(ALLOWED_STATUSES.includes(status), `Unexpected domain status: ${status}`);
    }
    assert.ok(['HEALTHY', 'DEGRADED', 'UNAVAILABLE'].includes(report.overallStatus));

    // Probe must be HEALTHY only after live verification, and authOk only after a real accepted request.
    assert.notEqual(report.databaseProbe.status, 'HEALTHY');
    const probe = await runAdminFirestoreLiveProbe();
    assert.equal(probe.ok, true);
    assert.equal(probe.authOk, true);
    assert.equal(probe.writeOk, true);
    assert.equal(probe.readOk, true);
    const after = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    assert.equal(after.databaseProbe.status, 'HEALTHY');
  });

  await t.test('2. WIF probe fails closed on 403 and never reports authOK', async () => {
    setFirestoreGcpFetcherForTest(mockWifFetcher({ rejectAuth: true }));
    resetLastFirestoreProbeForTest();
    const probe = await testFirestoreServerPersistence();
    assert.equal(probe.ok, false);
    assert.equal(probe.authOk, false);
    assert.equal(probe.writeOk, false);
    assert.match(probe.error || '', /WIF authentication failed/);
  });

  await t.test('3. Missing WIF binding is UNCONFIGURED and fail-closed', async () => {
    setFirestoreGcpFetcherForTest(null);
    enableInMemoryServerStoreForTest(false);
    resetLastFirestoreProbeForTest();

    const report = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    assert.equal(report.firestoreServer.configured, false);
    assert.equal(report.firestoreServer.authMethod, 'none');
    assert.equal(report.firestoreServer.status, 'UNCONFIGURED');
    assert.equal(report.databaseProbe.status, 'UNCONFIGURED');
    assert.equal(report.overallStatus, 'UNAVAILABLE');
  });

  await t.test('4. In-memory test store is reported as DEGRADED, never HEALTHY', async () => {
    setFirestoreGcpFetcherForTest(null);
    resetInMemoryServerStoreForTest();
    const report = await getAdminSystemHealth({ runtime: 'cloudflare-workers' });
    assert.equal(report.firestoreServer.mode, 'in_memory');
    assert.equal(report.firestoreServer.authMethod, 'in_memory');
    assert.equal(report.firestoreServer.status, 'DEGRADED');
    assert.equal(report.subscriptionSystem.persistenceMode, 'memory_dev');
  });
});
