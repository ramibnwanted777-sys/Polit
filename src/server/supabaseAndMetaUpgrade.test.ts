import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isSupabaseConfigured,
  loginWithEmail,
  registerWithEmail,
  requestPasswordReset,
  submitStoreActivation,
  updateAccountPassword,
  upsertOrderInSupabase,
  upsertProductInSupabase,
} from '../services/supabaseClient';
import { evaluateResourceUsageThreshold } from '../shared/aiRouter';
import { verifyAdminBearerToken, verifyUniversalToken } from './adminAuth';
import { disconnectChannelCredentials, saveChannelCredentials } from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { saveMetaPlatformConfig } from './metaConfigManager';
import { runMetaFullDiagnostics } from './metaDiagnostics';
import {
  getAppUrl,
  getExpectedOrigin,
  getOAuthCookieOptions,
  getRedirectUri,
  isAllowedRequestOrigin,
} from './metaOAuth';
import { getStorePlatformAiStatus, resetPlatformAiForTest } from './platformAiManager';
import { isSupabaseAdminConfigured, verifySupabaseBearerToken } from './supabaseAdmin';
import {
  activateSubscriptionManual,
  bootstrapSuperAdmin,
  enforceBusinessSubscription,
  registerOrUpdateBusiness,
  updateSubscriptionStatus,
  verifyStoreOwnership,
} from './superAdminSystem';

test('OrderPilot Supabase Integration, Auth/RBAC, Quotas & Meta Diagnostics Suite', async (t) => {
  resetInMemoryServerStoreForTest();
  resetPlatformAiForTest();
  const prevEncSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  t.after(() => {
    if (prevEncSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEncSecret;
  });

  await t.test('1. Missing Supabase credentials fail gracefully without fake creds or crashes', async () => {
    const configured = isSupabaseConfigured();
    const adminConfigured = isSupabaseAdminConfigured();

    // In default workspace without .env credentials, both must report false safely
    if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) {
      assert.equal(configured, false);
      assert.equal(adminConfigured, false);

      const regRes = await registerWithEmail({
        email: 'merchant@example.com',
        password: 'StrongPassword123!',
        fullName: 'Merchant User',
      });
      assert.equal(regRes.user, null);
      assert.ok(regRes.error?.toLowerCase().includes('supabase'));

      const loginRes = await loginWithEmail({
        email: 'merchant@example.com',
        password: 'StrongPassword123!',
      });
      assert.equal(loginRes.user, null);
      assert.ok(loginRes.error);

      const resetRes = await requestPasswordReset('merchant@example.com');
      assert.ok(resetRes.error);

      const pwRes = await updateAccountPassword('NewPassword123!');
      assert.ok(pwRes.error);

      const actRes = await submitStoreActivation({
        storeId: '00000000-0000-0000-0000-000000000001',
        ownerId: '00000000-0000-0000-0000-000000000002',
      });
      assert.equal(actRes.ok, false);

      const prodRes = await upsertProductInSupabase('store-1', {
        id: 'p1',
        businessId: 'store-1',
        name: 'Test Item',
        description: '',
        sku: 'SKU-1',
        category: 'General',
        price: 1000,
        stockQuantity: 10,
        available: true,
        sizes: [],
        colors: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      assert.equal(prodRes.ok, false);

      const ordRes = await upsertOrderInSupabase('store-1', {
        customerName: 'Ali',
        phone: '0550112233',
        total: 1500,
      });
      assert.equal(ordRes.ok, false);
    }
  });

  await t.test('2. Supabase Schema, Migration & Rollback cover all 15 tables and RLS policies', () => {
    const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
    const migrationPath = path.resolve(
      process.cwd(),
      'supabase',
      'migrations',
      '20261211000000_orderpilot_schema.sql'
    );
    const rollbackPath = path.resolve(process.cwd(), 'supabase', 'rollback.sql');

    assert.equal(fs.existsSync(schemaPath), true, 'supabase/schema.sql must exist');
    assert.equal(fs.existsSync(migrationPath), true, 'migration SQL must exist');
    assert.equal(fs.existsSync(rollbackPath), true, 'supabase/rollback.sql must exist');

    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    const requiredTables = [
      'profiles',
      'stores',
      'store_members',
      'activation_requests',
      'subscription_plans',
      'subscriptions',
      'products',
      'orders',
      'conversations',
      'messages',
      'integrations',
      'integration_tokens',
      'ai_usage',
      'platform_settings',
      'audit_logs',
    ];

    for (const table of requiredTables) {
      assert.ok(
        schemaSql.includes(`CREATE TABLE IF NOT EXISTS public.${table}`),
        `Missing table definition: public.${table}`
      );
      assert.ok(
        schemaSql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`),
        `Missing RLS enable statement for public.${table}`
      );
    }

    assert.ok(schemaSql.includes('CREATE OR REPLACE FUNCTION public.is_super_admin(check_uid UUID)'));
    assert.ok(schemaSql.includes('CREATE OR REPLACE FUNCTION public.is_store_member(check_store_id UUID, check_uid UUID)'));
    assert.ok(schemaSql.includes('CREATE OR REPLACE FUNCTION public.handle_new_user()'));
    assert.ok(schemaSql.includes("'PENDING', 'UNDER_REVIEW', 'CONFIGURATION_REQUIRED', 'APPROVED', 'REJECTED', 'SUSPENDED'"));
    // Ensure client-facing order statuses and snake_case columns are present
    assert.ok(schemaSql.includes('customer_address'));
    assert.ok(schemaSql.includes('delivery_area'));
    assert.ok(schemaSql.includes("'ready_for_approval'"));
    assert.ok(schemaSql.includes("'submitted_to_delivery'"));
  });

  await t.test('3. Token Auth, Admin Role Enforcement, Bootstrap & Store Ownership Isolation', async () => {
    const missingTokenRes = await verifyUniversalToken(undefined);
    assert.equal(missingTokenRes.ok, false);
    assert.equal(missingTokenRes.status, 401);

    const shortTokenRes = await verifySupabaseBearerToken('Bearer tiny');
    assert.equal(shortTokenRes.ok, false);
    assert.equal(shortTokenRes.status, 401);

    const adminMissingRes = await verifyAdminBearerToken(undefined);
    assert.equal(adminMissingRes.ok, false);
    assert.equal(adminMissingRes.status, 401);

    const prevSuperEmail = process.env.SUPER_ADMIN_EMAIL;
    const prevSecret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
    process.env.SUPER_ADMIN_EMAIL = 'authorized.admin@example.com';
    process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = 'secret-bootstrap-token-test-999';

    try {
      const rejectedBoot = await bootstrapSuperAdmin({
        email: 'random.attacker@example.com',
        uid: 'uid_attacker',
        bootstrapSecret: 'wrong-secret',
      });
      assert.equal(rejectedBoot.ok, false);

      const allowedBoot = await bootstrapSuperAdmin({
        email: 'authorized.admin@example.com',
        uid: 'uid_super_test',
        bootstrapSecret: 'secret-bootstrap-token-test-999',
      });
      assert.equal(allowedBoot.ok, true);
    } finally {
      if (prevSuperEmail === undefined) delete process.env.SUPER_ADMIN_EMAIL;
      else process.env.SUPER_ADMIN_EMAIL = prevSuperEmail;
      if (prevSecret === undefined) delete process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
      else process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = prevSecret;
    }

    // Store ownership isolation check
    const storeId = `biz_iso_${Date.now()}`;
    const ownerUid = `owner_iso_${Date.now()}`;
    const otherUid = `other_iso_${Date.now()}`;
    await registerOrUpdateBusiness({
      id: storeId,
      ownerId: ownerUid,
      ownerEmail: 'owner@iso.test',
      name: 'Isolation Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });

    const ownerAllowed = await verifyStoreOwnership({ businessId: storeId, uid: ownerUid });
    assert.equal(ownerAllowed.ok, true);

    const otherBlocked = await verifyStoreOwnership({ businessId: storeId, uid: otherUid });
    assert.equal(otherBlocked.ok, false);
    assert.equal(otherBlocked.status, 403);
  });

  await t.test('4. Meta OAuth Dynamic Request Origin & Cookie Options (Proxy HTTPS vs Localhost HTTP)', () => {
    const prevAppUrl = process.env.APP_URL;
    delete process.env.APP_URL;

    try {
      // Local HTTP fallback
      assert.equal(getAppUrl(), 'http://localhost:3000');
      const localCookie = getOAuthCookieOptions();
      assert.equal(localCookie.secure, false);
      assert.equal(localCookie.sameSite, 'lax');

      // Reverse proxy HTTPS headers (production / AI Studio / preview proxy)
      const proxyReq = {
        protocol: 'http',
        secure: false,
        header(name: string) {
          const map: Record<string, string> = {
            'x-forwarded-host': 'pilot-preview.example.run.app',
            'x-forwarded-proto': 'https',
            host: '127.0.0.1:3000',
          };
          return map[name.toLowerCase()];
        },
      };

      assert.equal(getAppUrl(proxyReq), 'https://pilot-preview.example.run.app');
      assert.equal(getExpectedOrigin(proxyReq), 'https://pilot-preview.example.run.app');
      assert.equal(
        getRedirectUri('/auth/callback', proxyReq),
        'https://pilot-preview.example.run.app/auth/callback'
      );
      assert.equal(
        isAllowedRequestOrigin('https://pilot-preview.example.run.app', proxyReq),
        true
      );
      assert.equal(isAllowedRequestOrigin('https://evil.attacker.example', proxyReq), false);

      const httpsCookie = getOAuthCookieOptions(proxyReq, '/auth/callback');
      assert.equal(httpsCookie.secure, true);
      assert.equal(httpsCookie.sameSite, 'none');
      assert.equal(httpsCookie.path, '/auth/callback');
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });

  await t.test('5. Meta Diagnostics (Checks A-G) detects missing config, invalid tokens, permissions, and healthy connections', async () => {
    const prevEnv = {
      META_APP_ID: process.env.META_APP_ID,
      META_APP_SECRET: process.env.META_APP_SECRET,
      META_WEBHOOK_VERIFY_TOKEN: process.env.META_WEBHOOK_VERIFY_TOKEN,
      META_GRAPH_API_VERSION: process.env.META_GRAPH_API_VERSION,
    };

    delete process.env.META_APP_ID;
    delete process.env.META_APP_SECRET;
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
    resetInMemoryServerStoreForTest();

    const originalFetch = globalThis.fetch;
    const testBiz = `biz_diag_${Date.now()}`;

    try {
      // A: Missing config
      const missingReport = await runMetaFullDiagnostics(testBiz);
      assert.equal(missingReport.checks.length, 7);
      assert.equal(missingReport.checks[0].code, 'A');
      assert.equal(missingReport.checks[0].status, 'failed');
      assert.equal(missingReport.checks[0].category, 'Configuration Missing');
      assert.equal(missingReport.overallStatus, 'Configuration Missing');

      // B: Non-numeric App ID
      await saveMetaPlatformConfig({
        appId: 'not-a-numeric-id',
        appSecret: 'valid_test_secret_123456',
        webhookVerifyToken: 'verify_tok_123456',
        graphApiVersion: 'v21.0',
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'uid_diag',
      });
      const invalidIdReport = await runMetaFullDiagnostics(testBiz);
      assert.equal(invalidIdReport.checks[0].status, 'failed');
      assert.equal(invalidIdReport.checks[0].category, 'Invalid Credentials');

      // C: Valid platform config + connected store + expired token (code 190) -> Check D classifies Invalid Credentials
      await saveMetaPlatformConfig({
        appId: '123456789012345',
        appSecret: 'valid_test_secret_123456',
        webhookVerifyToken: 'verify_tok_123456',
        graphApiVersion: 'v21.0',
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'uid_diag',
      });
      await saveChannelCredentials(testBiz, 'messenger', {
        ownerUid: 'uid_diag',
        pageOrPhoneId: '9876543210',
        accountName: 'Diag Boutique',
        accessToken: 'EAAB_DIAG_TOKEN_123456',
        webhookVerified: true,
      });

      let simulateExpiredPageToken = true;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/oauth/access_token')) {
          return new Response(JSON.stringify({ access_token: '123456789012345|mock_app_token' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/123456789012345?')) {
          return new Response(JSON.stringify({ id: '123456789012345', name: 'OrderPilot Meta App' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/9876543210?')) {
          if (simulateExpiredPageToken) {
            return new Response(
              JSON.stringify({
                error: { code: 190, error_subcode: 463, message: 'Session has expired.' },
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(JSON.stringify({ id: '9876543210', name: 'Diag Boutique' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/me/permissions')) {
          return new Response(
            JSON.stringify({
              data: [
                { permission: 'pages_messaging', status: 'granted' },
                { permission: 'pages_show_list', status: 'granted' },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input);
      }) as typeof fetch;

      const expiredReport = await runMetaFullDiagnostics(testBiz);
      assert.equal(expiredReport.checks[0].status, 'passed'); // A
      assert.equal(expiredReport.checks[1].status, 'passed'); // B
      assert.equal(expiredReport.checks[2].status, 'passed'); // C
      assert.equal(expiredReport.checks[3].status, 'failed'); // D
      assert.equal(expiredReport.checks[3].metaErrorCode, 190);
      assert.equal(expiredReport.checks[3].category, 'Invalid Credentials');
      assert.equal(expiredReport.overallStatus, 'Invalid Credentials');

      // D: Healthy connection -> all 7 checks pass, overallStatus Connected
      simulateExpiredPageToken = false;
      const healthyReport = await runMetaFullDiagnostics(testBiz);
      assert.equal(healthyReport.overallStatus, 'Connected');
      assert.equal(
        healthyReport.checks.every((c) => c.status === 'passed'),
        true,
        'All 7 checks (A-G) should pass for healthy configuration'
      );
    } finally {
      globalThis.fetch = originalFetch;
      await disconnectChannelCredentials(testBiz, 'messenger');
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await t.test('6. Resource Usage Thresholds (70% / 85% / 95%) and Subscription Expiry Preservation', async () => {
    assert.equal(evaluateResourceUsageThreshold(0, 100).level, 'ok');
    assert.equal(evaluateResourceUsageThreshold(69, 100).level, 'ok');
    assert.equal(evaluateResourceUsageThreshold(70, 100).level, 'warning_70');
    assert.equal(evaluateResourceUsageThreshold(84, 100).level, 'warning_70');
    assert.equal(evaluateResourceUsageThreshold(85, 100).level, 'high_85');
    assert.equal(evaluateResourceUsageThreshold(94, 100).level, 'high_85');
    assert.equal(evaluateResourceUsageThreshold(95, 100).level, 'critical_95');
    assert.equal(evaluateResourceUsageThreshold(120, 100).percent, 100);

    const unlimited = evaluateResourceUsageThreshold(500, -1);
    assert.equal(unlimited.unlimited, true);
    assert.equal(unlimited.level, 'ok');

    const aiStatus = await getStorePlatformAiStatus(`biz_quota_${Date.now()}`);
    assert.equal(typeof aiStatus.quotaPercent, 'number');
    assert.ok(aiStatus.quotaAlertLevel);

    // Expired subscription restricts AI automation while keeping business intact
    const expiredBiz = `biz_exp_${Date.now()}`;
    await registerOrUpdateBusiness({
      id: expiredBiz,
      ownerId: 'owner_exp',
      ownerEmail: 'exp@example.com',
      name: 'Expired Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });
    await activateSubscriptionManual({
      businessId: expiredBiz,
      planId: 'starter',
      durationDays: 1,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test',
    });
    await updateSubscriptionStatus({
      businessId: expiredBiz,
      status: 'expired',
      reason: 'Subscription cycle ended',
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test',
    });
    const enforcement = await enforceBusinessSubscription(expiredBiz, 'ai_reply');
    assert.equal(enforcement.allowed, false);
    assert.equal(enforcement.httpStatus, 402);
    assert.equal(enforcement.reasonCode, 'SUBSCRIPTION_EXPIRED');
    assert.ok(enforcement.errorMessage?.includes('preserved'));
  });
});
