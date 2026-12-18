import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyFirestoreError,
  withBoundedRetry,
} from '../shared/firestoreDiagnostics';
import { buildUserProfileWritePlan } from '../shared/userProfile';
import { probeFirestoreServiceConnectivity } from './adminAuth';

test('Firestore Connectivity, Error Classification, Idempotent User Profile & Security Rules Suite', async (t) => {
  await t.test('1. Classifies all Firestore failure modes accurately without collapsing into generic offline', () => {
    const wrongProj = classifyFirestoreError('FIREBASE_PROJECT_MISMATCH', {
      diagnostics: {
        status: 'project_mismatch',
        activeProjectId: 'wrong-proj-123',
        firestoreDatabaseId: '(default)',
      },
    });
    assert.equal(wrongProj.category, 'wrong_project');
    assert.equal(wrongProj.retryable, false);

    const missingCfg = classifyFirestoreError('FIREBASE_CONFIG_MISSING', {
      diagnostics: {
        status: 'missing_config',
        activeProjectId: 'order-pilot-ai-972df',
        firestoreDatabaseId: '(default)',
      },
    });
    assert.equal(missingCfg.category, 'missing_config');
    assert.equal(missingCfg.retryable, false);

    const dbNotCreated = classifyFirestoreError(
      { code: 'not-found', message: 'Permission denied on the service: firestore.googleapis.com' },
      { databaseId: '(default)' }
    );
    assert.equal(dbNotCreated.category, 'database_not_created');
    assert.equal(dbNotCreated.retryable, false);

    const badDbId = classifyFirestoreError(
      { code: 'not-found', message: 'Database custom-missing-db does not exist' },
      { databaseId: 'custom-missing-db' }
    );
    assert.equal(badDbId.category, 'incorrect_database_id');
    assert.equal(badDbId.retryable, false);

    const permDenied = classifyFirestoreError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { emailVerified: true }
    );
    assert.equal(permDenied.category, 'permission_denied');
    assert.equal(permDenied.retryable, false);

    const unverifiedEmail = classifyFirestoreError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { emailVerified: false }
    );
    assert.equal(unverifiedEmail.category, 'email_not_verified');
    assert.equal(unverifiedEmail.retryable, false);

    const browserOffline = classifyFirestoreError(
      { code: 'unavailable', message: 'Failed to get document because the client is offline.' },
      { isBrowserOnline: false }
    );
    assert.equal(browserOffline.category, 'network_unavailable');
    assert.equal(browserOffline.retryable, true);

    const serviceUnavail = classifyFirestoreError(
      { code: 'unavailable', message: 'Failed to get document because the client is offline.' },
      { isBrowserOnline: true, databaseId: '(default)' }
    );
    assert.equal(serviceUnavail.category, 'service_unavailable');
    assert.equal(serviceUnavail.retryable, true);
  });

  await t.test('2. withBoundedRetry retries transient errors up to cap and halts immediately on fatal errors', async () => {
    let transientAttempts = 0;
    const result = await withBoundedRetry(
      async () => {
        transientAttempts += 1;
        if (transientAttempts < 3) {
          throw Object.assign(new Error('Failed to get document because the client is offline.'), {
            code: 'unavailable',
          });
        }
        return 'ok-recovered';
      },
      {
        maxAttempts: 3,
        baseDelayMs: 5,
        shouldRetry: (err) => classifyFirestoreError(err, { isBrowserOnline: true }).retryable,
      }
    );
    assert.equal(result, 'ok-recovered');
    assert.equal(transientAttempts, 3);

    let permAttempts = 0;
    await assert.rejects(
      () =>
        withBoundedRetry(
          async () => {
            permAttempts += 1;
            throw Object.assign(new Error('Missing or insufficient permissions.'), {
              code: 'permission-denied',
            });
          },
          {
            maxAttempts: 3,
            baseDelayMs: 5,
            shouldRetry: (err) => classifyFirestoreError(err, { emailVerified: true }).retryable,
          }
        ),
      /Missing or insufficient permissions/
    );
    assert.equal(permAttempts, 1, 'Non-retryable permission errors must stop after 1 attempt');
  });

  await t.test('3. Idempotent buildUserProfileWritePlan initializes safely and never overwrites role/status/createdAt', () => {
    const serverTsToken = { _serverTimestamp: true };

    // First-time Google Sign-In
    const firstPlan = buildUserProfileWritePlan({
      user: {
        uid: 'uid_new_user_1',
        email: 'Islambosnaa1@Gmail.com',
        displayName: 'Islam Bosnaa',
        photoURL: 'https://lh3.googleusercontent.com/avatar.png',
        provider: 'google.com',
        preferredLanguage: 'ar',
      },
      existingDoc: null,
      nowTimestamp: serverTsToken,
    });

    assert.equal(firstPlan.mode, 'create');
    assert.equal(firstPlan.resolvedRole, 'STORE_OWNER');
    assert.equal(firstPlan.resolvedAccountStatus, 'active');
    assert.equal(firstPlan.userDocData.uid, 'uid_new_user_1');
    assert.equal(firstPlan.userDocData.email, 'islambosnaa1@gmail.com');
    assert.equal(firstPlan.userDocData.provider, 'google.com');
    assert.equal(firstPlan.userDocData.role, 'STORE_OWNER');
    assert.equal(firstPlan.userDocData.accountStatus, 'active');
    assert.equal(firstPlan.userDocData.status, 'active');
    assert.equal(firstPlan.userDocData.createdAt, serverTsToken);
    assert.equal(firstPlan.userDocData.updatedAt, serverTsToken);

    // Subsequent login for promoted SUPER_ADMIN account must preserve role, accountStatus, createdAt, activeBusinessId
    const secondPlan = buildUserProfileWritePlan({
      user: {
        uid: 'uid_new_user_1',
        email: 'islambosnaa1@gmail.com',
        displayName: 'Islam Bosnaa Updated',
        photoURL: 'https://lh3.googleusercontent.com/avatar-v2.png',
        provider: 'google.com',
        preferredLanguage: 'en',
      },
      existingDoc: {
        uid: 'uid_new_user_1',
        email: 'islambosnaa1@gmail.com',
        displayName: 'Islam Bosnaa',
        role: 'SUPER_ADMIN',
        accountStatus: 'active',
        status: 'active',
        activeBusinessId: 'biz_main_99',
        createdAt: { seconds: 1700000000 },
      },
      nowTimestamp: serverTsToken,
    });

    assert.equal(secondPlan.mode, 'merge_update');
    assert.equal(secondPlan.resolvedRole, 'SUPER_ADMIN');
    assert.equal(secondPlan.resolvedAccountStatus, 'active');
    assert.equal('role' in secondPlan.userDocData, false);
    assert.equal('accountStatus' in secondPlan.userDocData, false);
    assert.equal('status' in secondPlan.userDocData, false);
    assert.equal('createdAt' in secondPlan.userDocData, false);
    assert.equal('activeBusinessId' in secondPlan.userDocData, false);
    assert.equal('suspendedReason' in secondPlan.userDocData, false);
    assert.equal(secondPlan.userDocData.displayName, 'Islam Bosnaa Updated');
    assert.equal(secondPlan.userDocData.updatedAt, serverTsToken);
  });

  await t.test('4. Firestore rules and blueprint enforce owner isolation and forbid privilege escalation', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const draftRules = fs.readFileSync(path.resolve(process.cwd(), 'DRAFT_firestore.rules'), 'utf8');
    const blueprint = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
    ) as {
      entities?: { UserProfile?: { properties?: Record<string, unknown> } };
    };

    assert.equal(rules, draftRules, 'firestore.rules and DRAFT_firestore.rules must stay in sync');
    assert.equal(
      rules.includes("'islambosnaa1@gmail.com'"),
      true,
      'Super admin email allowlist must include islambosnaa1@gmail.com'
    );
    assert.equal(
      rules.includes("isValidUserProfile"),
      true,
      'Self-create user rule must invoke isValidUserProfile'
    );
    assert.equal(
      rules.includes(
        "incoming().diff(existing()).affectedKeys().hasOnly(['displayName', 'preferredLanguage', 'activeBusinessId', 'updatedAt'])"
      ),
      true,
      'User update rule must restrict self-editable keys and protect role/accountStatus/status/createdAt'
    );
    const props = blueprint.entities?.UserProfile?.properties || {};
    for (const key of ['uid', 'displayName', 'preferredLanguage', 'createdAt', 'updatedAt']) {
      assert.ok(key in props, `UserProfile blueprint must declare "${key}"`);
    }
  });

  await t.test('5. Backend probeFirestoreServiceConnectivity classifies REST responses accurately', async () => {
    const originalFetch = globalThis.fetch;
    try {
      // Case A: 403 Permission denied on the service -> api_disabled
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 403,
              status: 'PERMISSION_DENIED',
              message: 'Permission denied on the service.',
              details: [{ reason: 'ACCESS_DENIED' }],
            },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const apiDisabled = await probeFirestoreServiceConnectivity({
        projectId: 'order-pilot-ai-972df',
        databaseId: '(default)',
      });
      assert.equal(apiDisabled.reachable, false);
      assert.equal(apiDisabled.status, 'api_disabled');
      assert.equal(apiDisabled.httpStatus, 403);

      // Case B: 404 Document not found -> Firestore API & DB exist & reachable
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 404,
              status: 'NOT_FOUND',
              message: 'Document "projects/order-pilot-ai-972df/databases/(default)/documents/test/connection" not found.',
            },
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const docMissingButReachable = await probeFirestoreServiceConnectivity({
        projectId: 'order-pilot-ai-972df',
        databaseId: '(default)',
      });
      assert.equal(docMissingButReachable.reachable, true);
      assert.equal(docMissingButReachable.status, 'reachable');

      // Case C: 404 Database does not exist -> database_not_created
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 404,
              status: 'NOT_FOUND',
              message: 'Database "(default)" does not exist.',
            },
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const dbMissing = await probeFirestoreServiceConnectivity({
        projectId: 'order-pilot-ai-972df',
        databaseId: '(default)',
      });
      assert.equal(dbMissing.reachable, false);
      assert.equal(dbMissing.status, 'database_not_created');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test('6. Simulated Auth -> Firestore Profile Lifecycle Harness (first sign-in, refresh restore, update, logout/re-login)', () => {
    // In-memory store representing Firestore users/{uid}
    const store = new Map<string, Record<string, unknown>>();
    const uid = 'google_uid_abc123';

    // Step A: First-time Google Sign-In
    const createdAt = '2026-12-11T05:00:00.000Z';
    const plan1 = buildUserProfileWritePlan({
      user: {
        uid,
        email: 'islambosnaa1@gmail.com',
        displayName: 'Islam Owner',
        photoURL: 'https://example.com/photo.jpg',
        provider: 'google.com',
        preferredLanguage: 'ar',
      },
      existingDoc: store.get(uid) || null,
      nowTimestamp: createdAt,
    });
    store.set(uid, { ...(store.get(uid) || {}), ...plan1.userDocData });
    assert.equal(store.get(uid)?.role, 'STORE_OWNER');
    assert.equal(store.get(uid)?.accountStatus, 'active');

    // Simulate admin granting SUPER_ADMIN out-of-band in Firestore
    store.set(uid, { ...store.get(uid), role: 'SUPER_ADMIN', activeBusinessId: 'biz_dz_1' });

    // Step B: Browser refresh / session restore + re-login
    const plan2 = buildUserProfileWritePlan({
      user: {
        uid,
        email: 'islambosnaa1@gmail.com',
        displayName: 'Islam Owner',
        provider: 'google.com',
        preferredLanguage: 'fr',
      },
      existingDoc: store.get(uid) || null,
      nowTimestamp: '2026-12-11T05:10:00.000Z',
    });
    store.set(uid, { ...(store.get(uid) || {}), ...plan2.userDocData });
    assert.equal(store.get(uid)?.role, 'SUPER_ADMIN', 'Re-login must preserve elevated role');
    assert.equal(store.get(uid)?.createdAt, createdAt, 'Re-login must preserve original createdAt');
    assert.equal(store.get(uid)?.activeBusinessId, 'biz_dz_1', 'Re-login must preserve activeBusinessId');
    assert.equal(store.get(uid)?.preferredLanguage, 'fr');
  });
});
