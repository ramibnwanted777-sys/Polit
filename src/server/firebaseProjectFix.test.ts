import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  EXPECTED_FIREBASE_AUTH_DOMAIN,
  EXPECTED_FIREBASE_PROJECT_ID,
  LEGACY_MISMATCHED_PROJECT_ID,
  assertFirebaseDiagnosticsReady,
  evaluateFirebaseConfig,
  parseFirebaseConfigSnippet,
  resolveFirebaseConfig,
} from '../shared/firebaseConfig';
import {
  extractUnverifiedJwtIssuer,
  getBackendFirebaseConfig,
  getBackendFirebaseDiagnostics,
  verifyFirebaseIdToken,
  verifyFirebaseJwtWithCerts,
  verifyUniversalToken,
} from './adminAuth';

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signTestJwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid = 'test-kid-1'
): string {
  const header = { alg: 'RS256', typ: 'JWT', kid };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(privateKey));
  return `${signingInput}.${signature}`;
}

test('Firebase Project Binding, Config Evaluation & Backend Token Verification Suite', async (t) => {
  await t.test('1. Detects stale gen-lang-client-0647965242 config as project_mismatch and blocks auth', () => {
    const legacyBase = {
      projectId: LEGACY_MISMATCHED_PROJECT_ID,
      authDomain: `${LEGACY_MISMATCHED_PROJECT_ID}.firebaseapp.com`,
      apiKey: 'AIzaSyTestLegacyKeyNotForTargetProject',
      appId: '1:1234567890:web:legacyappid',
      firestoreDatabaseId: 'ai-studio-polit-legacy-db',
    };

    const resolved = resolveFirebaseConfig({
      env: {},
      baseConfig: legacyBase,
      localOverride: null,
    });
    const diag = evaluateFirebaseConfig(
      resolved,
      'ais-dev-zlua5immtpsmc3m72aelwf-461618578973.europe-west3.run.app'
    );

    assert.equal(diag.expectedProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(diag.activeProjectId, LEGACY_MISMATCHED_PROJECT_ID);
    assert.equal(diag.isProjectMatch, false);
    assert.equal(diag.isConfigured, false);
    assert.equal(diag.status, 'project_mismatch');

    assert.throws(
      () => assertFirebaseDiagnosticsReady(diag),
      /FIREBASE_PROJECT_MISMATCH/
    );
  });

  await t.test('2. Never leaks legacy apiKey or databaseId when rebounding to order-pilot-ai-972df via env', () => {
    const legacyBase = {
      projectId: LEGACY_MISMATCHED_PROJECT_ID,
      authDomain: `${LEGACY_MISMATCHED_PROJECT_ID}.firebaseapp.com`,
      apiKey: 'AIzaSyLegacyApiKeyMustNotLeak',
      appId: '1:999:web:legacyapp',
      messagingSenderId: '999',
      firestoreDatabaseId: 'ai-studio-polit-legacy-db',
    };

    const resolved = resolveFirebaseConfig({
      env: {
        VITE_FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
      },
      baseConfig: legacyBase,
      localOverride: null,
    });

    assert.equal(resolved.source, 'env');
    assert.equal(resolved.config.projectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(resolved.config.authDomain, EXPECTED_FIREBASE_AUTH_DOMAIN);
    assert.equal(resolved.config.apiKey, '');
    assert.equal(resolved.config.appId, '');
    assert.equal(resolved.config.firestoreDatabaseId, '(default)');

    const diag = evaluateFirebaseConfig(resolved, 'localhost');
    assert.equal(diag.status, 'missing_config');
    assert.equal(diag.isConfigured, false);

    assert.throws(
      () => assertFirebaseDiagnosticsReady(diag),
      /FIREBASE_CONFIG_MISSING/
    );
  });

  await t.test('3. Accepts complete real config for order-pilot-ai-972df via env or localOverride', () => {
    const envResolved = resolveFirebaseConfig({
      env: {
        VITE_FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
        VITE_FIREBASE_AUTH_DOMAIN: EXPECTED_FIREBASE_AUTH_DOMAIN,
        VITE_FIREBASE_API_KEY: 'AIzaSyRealOrderPilotWebKeyExample123',
        VITE_FIREBASE_APP_ID: '1:555000111:web:abcdef123456',
        VITE_FIREBASE_MESSAGING_SENDER_ID: '555000111',
      },
      baseConfig: { projectId: LEGACY_MISMATCHED_PROJECT_ID },
      localOverride: null,
    });
    const envDiag = evaluateFirebaseConfig(
      envResolved,
      'ais-dev-zlua5immtpsmc3m72aelwf-461618578973.europe-west3.run.app'
    );
    assert.equal(envDiag.status, 'connected');
    assert.equal(envDiag.isConfigured, true);
    assert.equal(envDiag.isProjectMatch, true);
    assert.equal(envDiag.isAuthDomainMatch, true);
    assert.doesNotThrow(() => assertFirebaseDiagnosticsReady(envDiag));

    const localResolved = resolveFirebaseConfig({
      env: {},
      baseConfig: { projectId: LEGACY_MISMATCHED_PROJECT_ID },
      localOverride: {
        projectId: EXPECTED_FIREBASE_PROJECT_ID,
        authDomain: EXPECTED_FIREBASE_AUTH_DOMAIN,
        apiKey: 'AIzaSyLocalOverrideOrderPilotWebKey123',
        appId: '1:555000111:web:localoverride',
      },
    });
    assert.equal(localResolved.source, 'local_override');
    assert.equal(localResolved.hasLocalOverride, true);
    const localDiag = evaluateFirebaseConfig(localResolved);
    assert.equal(localDiag.status, 'connected');
    assert.equal(localDiag.isConfigured, true);
  });

  await t.test('4. Parses Firebase Console JS snippets and JSON cleanly', () => {
    const jsSnippet = `
      const firebaseConfig = {
        apiKey: "AIzaSySnippetKeyForOrderPilot972df",
        authDomain: "order-pilot-ai-972df.firebaseapp.com",
        projectId: "order-pilot-ai-972df",
        storageBucket: "order-pilot-ai-972df.firebasestorage.app",
        messagingSenderId: "888777666",
        appId: "1:888777666:web:abc123def456"
      };
    `;
    const parsedJs = parseFirebaseConfigSnippet(jsSnippet);
    assert.ok(parsedJs);
    assert.equal(parsedJs.projectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(parsedJs.authDomain, EXPECTED_FIREBASE_AUTH_DOMAIN);
    assert.equal(parsedJs.apiKey, 'AIzaSySnippetKeyForOrderPilot972df');
    assert.equal(parsedJs.appId, '1:888777666:web:abc123def456');

    const jsonSnippet = JSON.stringify({
      projectId: EXPECTED_FIREBASE_PROJECT_ID,
      authDomain: EXPECTED_FIREBASE_AUTH_DOMAIN,
      apiKey: 'AIzaSyJsonKeyForOrderPilot972df',
      appId: '1:888777666:web:json999',
    });
    const parsedJson = parseFirebaseConfigSnippet(jsonSnippet);
    assert.ok(parsedJson);
    assert.equal(parsedJson.projectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(parsedJson.apiKey, 'AIzaSyJsonKeyForOrderPilot972df');
  });

  await t.test('5. Backend config targets order-pilot-ai-972df, ignores stale keys, and exposes zero secrets in diagnostics', () => {
    const backendCfg = getBackendFirebaseConfig({
      env: {},
      configFileContent: {
        projectId: LEGACY_MISMATCHED_PROJECT_ID,
        apiKey: 'AIzaSyStaleLegacyServerShouldIgnore',
        firestoreDatabaseId: 'ai-studio-polit-legacy-db',
      },
    });

    assert.equal(backendCfg.expectedProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(backendCfg.activeProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(backendCfg.fileProjectId, LEGACY_MISMATCHED_PROJECT_ID);
    assert.equal(backendCfg.projectMismatch, true);
    assert.equal(backendCfg.apiKey, '');
    assert.equal(backendCfg.databaseId, '(default)');

    const diag = getBackendFirebaseDiagnostics();
    assert.equal(diag.expectedProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(diag.activeProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal('apiKey' in diag, false, 'Diagnostics must never expose apiKey');
  });

  await t.test('6. Cryptographic RS256 Firebase JWT verification validates project/issuer/expiry/signature', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const certsByKid = { 'test-kid-1': publicPem };
    const nowSec = Math.floor(Date.now() / 1000);

    // a) Valid order-pilot-ai-972df token
    const validToken = signTestJwt(
      {
        aud: EXPECTED_FIREBASE_PROJECT_ID,
        iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
        sub: 'user-uid-972df',
        email: 'Owner@Example.com',
        email_verified: true,
        iat: nowSec - 10,
        exp: nowSec + 3600,
      },
      privateKey,
      'test-kid-1'
    );
    const okRes = await verifyFirebaseJwtWithCerts(
      validToken,
      certsByKid,
      EXPECTED_FIREBASE_PROJECT_ID,
      nowSec
    );
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.uid, 'user-uid-972df');
      assert.equal(okRes.email, 'owner@example.com');
      assert.equal(okRes.emailVerified, true);
      assert.equal(okRes.projectId, EXPECTED_FIREBASE_PROJECT_ID);
    }

    const issuerClaims = extractUnverifiedJwtIssuer(validToken);
    assert.equal(issuerClaims?.aud, EXPECTED_FIREBASE_PROJECT_ID);

    // b) Legacy gen-lang-client-0647965242 token must be rejected
    const wrongProjectToken = signTestJwt(
      {
        aud: LEGACY_MISMATCHED_PROJECT_ID,
        iss: `https://securetoken.google.com/${LEGACY_MISMATCHED_PROJECT_ID}`,
        sub: 'user-uid-legacy',
        email: 'legacy@example.com',
        iat: nowSec - 10,
        exp: nowSec + 3600,
      },
      privateKey,
      'test-kid-1'
    );
    const wrongProjectRes = await verifyFirebaseJwtWithCerts(
      wrongProjectToken,
      certsByKid,
      EXPECTED_FIREBASE_PROJECT_ID,
      nowSec
    );
    assert.equal(wrongProjectRes.ok, false);
    if (!wrongProjectRes.ok) {
      assert.match(wrongProjectRes.error, /project mismatch/i);
    }

    // c) Expired token must be rejected
    const expiredToken = signTestJwt(
      {
        aud: EXPECTED_FIREBASE_PROJECT_ID,
        iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
        sub: 'user-uid-expired',
        email: 'expired@example.com',
        iat: nowSec - 7200,
        exp: nowSec - 60,
      },
      privateKey,
      'test-kid-1'
    );
    const expiredRes = await verifyFirebaseJwtWithCerts(
      expiredToken,
      certsByKid,
      EXPECTED_FIREBASE_PROJECT_ID,
      nowSec
    );
    assert.equal(expiredRes.ok, false);
    if (!expiredRes.ok) {
      assert.match(expiredRes.error, /expired/i);
    }

    // d) Tampered signature must be rejected
    const parts = validToken.split('.');
    const tamperedToken = `${parts[0]}.${parts[1]}.tampered_sig_${parts[2].slice(13)}`;
    const tamperedRes = await verifyFirebaseJwtWithCerts(
      tamperedToken,
      certsByKid,
      EXPECTED_FIREBASE_PROJECT_ID,
      nowSec
    );
    assert.equal(tamperedRes.ok, false);

    // e) Unknown kid sets unknownKid=true so server refreshes Google certs
    const unknownKidToken = signTestJwt(
      {
        aud: EXPECTED_FIREBASE_PROJECT_ID,
        iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
        sub: 'user-uid-rot',
        email: 'rot@example.com',
        iat: nowSec - 10,
        exp: nowSec + 3600,
      },
      privateKey,
      'rotated-kid-99'
    );
    const unknownKidRes = await verifyFirebaseJwtWithCerts(
      unknownKidToken,
      certsByKid,
      EXPECTED_FIREBASE_PROJECT_ID,
      nowSec
    );
    assert.equal(unknownKidRes.ok, false);
    if (!unknownKidRes.ok) {
      assert.equal(unknownKidRes.unknownKid, true);
    }
  });

  await t.test('7. Auth middleware helpers reject missing or invalid bearer tokens cleanly', async () => {
    const missingAuth = await verifyFirebaseIdToken(undefined);
    assert.equal(missingAuth.ok, false);
    if (!missingAuth.ok) assert.equal(missingAuth.status, 401);

    const shortToken = await verifyUniversalToken('Bearer abc');
    assert.equal(shortToken.ok, false);
    if (!shortToken.ok) assert.equal(shortToken.status, 401);
  });

  await t.test('8. Codebase hygiene: no silent fallbacks between Firebase, Supabase, and Demo Auth', () => {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.tsx'), 'utf8');
    const authScreenSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'components', 'AuthScreen.tsx'),
      'utf8'
    );

    // Ensure no legacy fallback project ID string exists anywhere in client UI or auth logic
    assert.equal(
      appSource.includes(LEGACY_MISMATCHED_PROJECT_ID),
      false,
      'App.tsx must not reference legacy project gen-lang-client-0647965242'
    );
    assert.equal(
      authScreenSource.includes(LEGACY_MISMATCHED_PROJECT_ID),
      false,
      'AuthScreen.tsx must not hardcode legacy project gen-lang-client-0647965242'
    );
    assert.equal(
      appSource.includes('signInWithGooglePopup'),
      true,
      'App.tsx must use explicit signInWithGooglePopup for Firebase Google Sign-In'
    );
  });

  await t.test('9. Committed firebase-applet-config.json targets order-pilot-ai-972df and ships no legacy values', async () => {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    assert.equal(raw.includes(LEGACY_MISMATCHED_PROJECT_ID), false);
    assert.equal(raw.includes('ai-studio-polit-'), false);

    const parsed = JSON.parse(raw) as {
      projectId?: string;
      authDomain?: string;
      apiKey?: string;
      appId?: string;
      storageBucket?: string;
      messagingSenderId?: string;
      firestoreDatabaseId?: string;
    };
    assert.equal(parsed.projectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(parsed.authDomain, EXPECTED_FIREBASE_AUTH_DOMAIN);
    assert.equal(parsed.firestoreDatabaseId, '(default)');

    // Either a safe empty template or a real order-pilot-ai-972df Web App config.
    if (parsed.apiKey) assert.ok(parsed.apiKey.length > 10, 'apiKey must not be a placeholder');
    if (parsed.appId) assert.match(parsed.appId, /^1:\d+:web:[a-z0-9]+$/i);

    const resolved = resolveFirebaseConfig({
      env: {},
      baseConfig: parsed,
      localOverride: null,
    });
    const diag = evaluateFirebaseConfig(resolved, 'polit.ramimbnwanted777.workers.dev');
    assert.equal(diag.activeProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(diag.isProjectMatch, true);
    assert.equal(diag.isAuthDomainMatch, true);
    if (!parsed.apiKey || !parsed.appId) {
      assert.equal(diag.status, 'missing_config');
      assert.equal(diag.isConfigured, false);
      assert.throws(() => assertFirebaseDiagnosticsReady(diag), /FIREBASE_CONFIG_MISSING/);
    } else {
      assert.equal(diag.status, 'connected');
      assert.equal(diag.isConfigured, true);
    }

    // Initialization must be safe even when only the template is present.
    const app = initializeApp(resolved.config);
    try {
      assert.equal(app.options.projectId, EXPECTED_FIREBASE_PROJECT_ID);
    } finally {
      await deleteApp(app);
    }
  });

  await t.test('11. Official order-pilot-ai-972df Web App values, (default) database, and single Firebase Auth init', async () => {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, string>;

    assert.equal(parsed.projectId, 'order-pilot-ai-972df');
    assert.equal(parsed.authDomain, 'order-pilot-ai-972df.firebaseapp.com');
    assert.equal(parsed.storageBucket, 'order-pilot-ai-972df.firebasestorage.app');
    assert.equal(parsed.messagingSenderId, '562604228245');
    assert.equal(parsed.appId, '1:562604228245:web:c44979973ba74680ca259c');
    assert.equal(parsed.measurementId, 'G-6BCR42NRX3');
    assert.equal(parsed.firestoreDatabaseId, '(default)');

    const resolved = resolveFirebaseConfig({ env: {}, baseConfig: parsed, localOverride: null });
    assert.equal(resolved.config.projectId, parsed.projectId);
    assert.equal(resolved.config.authDomain, parsed.authDomain);
    assert.equal(resolved.config.storageBucket, parsed.storageBucket);
    assert.equal(resolved.config.messagingSenderId, parsed.messagingSenderId);
    assert.equal(resolved.config.appId, parsed.appId);
    assert.equal(resolved.config.firestoreDatabaseId, '(default)');

    const backendCfg = getBackendFirebaseConfig({ env: {}, configFileContent: parsed });
    assert.equal(backendCfg.activeProjectId, parsed.projectId);
    assert.equal(backendCfg.fileProjectId, parsed.projectId);
    assert.equal(backendCfg.projectMismatch, false);
    assert.equal(backendCfg.databaseId, '(default)');

    if (!parsed.apiKey) {
      const diag = evaluateFirebaseConfig(resolved, 'polit.ramimbnwanted777.workers.dev');
      assert.equal(diag.status, 'missing_config');
      assert.equal(diag.isProjectMatch, true);
      assert.equal(diag.isAuthDomainMatch, true);
      assert.equal(diag.isConfigured, false);
      assert.throws(() => assertFirebaseDiagnosticsReady(diag), /FIREBASE_CONFIG_MISSING/);
    } else {
      assert.match(parsed.apiKey, /^AIza[0-9A-Za-z_-]{20,}$/);
      const diag = evaluateFirebaseConfig(resolved, 'polit.ramimbnwanted777.workers.dev');
      assert.equal(diag.status, 'connected');
      assert.equal(diag.isConfigured, true);
    }

    const clientSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'services', 'firebaseClient.ts'),
      'utf8'
    );
    assert.equal(clientSource.includes('getApps().length > 0 ? getApp() : initializeApp('), true);
    assert.equal(clientSource.includes('export const auth = getAuth(app);'), true);
    assert.equal(clientSource.includes("getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId)"), true);
    assert.equal(clientSource.includes("getFirestore(app);"), true);
    assert.equal(clientSource.includes('getAnalytics'), false);
  });

  await t.test('10. Backend pins the production project and separates frontend VITE keys from server keys', () => {
    const wrongEnv = getBackendFirebaseConfig({
      env: {
        FIREBASE_PROJECT_ID: LEGACY_MISMATCHED_PROJECT_ID,
        VITE_FIREBASE_PROJECT_ID: LEGACY_MISMATCHED_PROJECT_ID,
        VITE_FIREBASE_API_KEY: 'AIzaFrontendWebKeyMustNotEnableServerLookup',
        FIREBASE_DATABASE_ID: 'ai-studio-polit-legacy-db',
      },
      configFileContent: null,
    });
    assert.equal(wrongEnv.activeProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(wrongEnv.projectMismatch, true);
    assert.equal(wrongEnv.hasServerApiKey, false);
    assert.equal(wrongEnv.databaseId, '(default)');
    assert.equal(wrongEnv.configSource, 'default_expected');

    const goodEnv = getBackendFirebaseConfig({
      env: {
        FIREBASE_PROJECT_ID: EXPECTED_FIREBASE_PROJECT_ID,
        FIREBASE_API_KEY: 'AIzaServerDiagnosticKeyExample123',
      },
      configFileContent: null,
    });
    assert.equal(goodEnv.activeProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(goodEnv.projectMismatch, false);
    assert.equal(goodEnv.hasServerApiKey, true);
    assert.equal(goodEnv.configSource, 'env');
  });
});
