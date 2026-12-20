import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { workerApp } from './app';
import { EXPECTED_FIREBASE_PROJECT_ID } from '../shared/firebaseConfig';
import { resetInMemoryServerStoreForTest } from '../server/firestoreRest';
import { saveMetaPlatformConfig } from '../server/metaConfigManager';
import { discoverFreeModels } from '../server/providers';
import {
  createPaymentRequest,
  enforceBusinessSubscription,
  getBusinessSubscription,
  grantAdminRole,
  registerOrUpdateBusiness,
  registerOrUpdateUser,
} from '../server/superAdminSystem';
import { setTokenVerifierForTest } from '../server/adminAuth';
import {
  appendUserSupportMessage,
  createSupportConversation,
  getSupportConversationForUser,
  markSupportConversationReadByUser,
} from '../server/supportService';

test('Cloudflare Worker Route Security, Webhook HMAC, SSRF, Support Isolation & Quota Suite', async (t) => {
  resetInMemoryServerStoreForTest();
  const prevEncSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'worker_test_encryption_secret_min_32_chars';
  t.after(() => {
    if (prevEncSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEncSecret;
  });

  await t.test('1. Worker health, diagnostics & security headers', async () => {
    const healthRes = await workerApp.request('http://localhost/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const healthJson = (await healthRes.json()) as { ok: boolean; runtime: string };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.runtime, 'cloudflare-workers');

    const diagRes = await workerApp.request('http://localhost/api/diagnostics/firebase');
    assert.equal(diagRes.status, 200);
    const diagJson = (await diagRes.json()) as {
      expectedProjectId: string;
      activeProjectId: string;
      apiKey?: string;
    };
    assert.equal(diagJson.expectedProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal(diagJson.activeProjectId, EXPECTED_FIREBASE_PROJECT_ID);
    assert.equal('apiKey' in diagJson, false);

    const notFoundApi = await workerApp.request('http://localhost/api/non-existent-route');
    assert.equal(notFoundApi.status, 404);
  });

  await t.test('2. Unauthenticated access rejected on protected merchant & admin endpoints', async () => {
    const unauthAdminStats = await workerApp.request('http://localhost/api/admin/stats');
    assert.equal(unauthAdminStats.status, 401);

    const unauthAdminPayments = await workerApp.request('http://localhost/api/admin/payment-requests');
    assert.equal(unauthAdminPayments.status, 401);

    const unauthSupport = await workerApp.request('http://localhost/api/support/conversations');
    assert.equal(unauthSupport.status, 401);

    const unauthSub = await workerApp.request('http://localhost/api/subscriptions/biz-1');
    assert.equal(unauthSub.status, 401);

    const unauthQuota = await workerApp.request(
      'http://localhost/api/subscriptions/biz-1/check-quota',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature: 'add_product' }),
      }
    );
    assert.equal(unauthQuota.status, 401);

    const unauthAiStatus = await workerApp.request('http://localhost/api/ai/service-status/biz-1');
    assert.equal(unauthAiStatus.status, 401);

    const invalidBearer = await workerApp.request('http://localhost/api/admin/roles', {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(invalidBearer.status, 401);
  });

  await t.test('3. Meta Webhook GET verify & POST HMAC signature validation', async () => {
    const appSecret = 'worker_meta_secret_987654321';
    const verifyToken = 'worker_verify_token_987654321';

    await saveMetaPlatformConfig({
      appId: '123456789012345',
      appSecret,
      webhookVerifyToken: verifyToken,
      graphApiVersion: 'v21.0',
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'uid_worker_admin',
    });

    // Wrong verify token -> 403
    const badVerify = await workerApp.request(
      'http://localhost/api/webhooks/messenger?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=chal_123'
    );
    assert.equal(badVerify.status, 403);

    // Valid verify token -> 200 challenge
    const okVerify = await workerApp.request(
      `http://localhost/api/webhooks/messenger?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=chal_123`
    );
    assert.equal(okVerify.status, 200);
    assert.equal(await okVerify.text(), 'chal_123');

    // Instagram webhook is now active and requires a valid HMAC signature
    const igHookUnsigned = await workerApp.request('http://localhost/api/webhooks/instagram', {
      method: 'POST',
      body: '{}',
    });
    assert.equal(igHookUnsigned.status, 401);

    const igPayload = JSON.stringify({ object: 'instagram', entry: [] });
    const igDigest = crypto.createHmac('sha256', appSecret).update(igPayload).digest('hex');
    const igHookSigned = await workerApp.request('http://localhost/api/webhooks/instagram', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': `sha256=${igDigest}`,
      },
      body: igPayload,
    });
    assert.equal(igHookSigned.status, 200);
    const igSignedJson = (await igHookSigned.json()) as {
      processed?: boolean;
      status?: string;
      processedMessages?: number;
    };
    assert.equal(igSignedJson.processed, false);
    assert.equal(igSignedJson.status, 'unsupported');
    assert.equal(igSignedJson.processedMessages, 0);

    const payload = JSON.stringify({ object: 'page', entry: [] });

    // Missing or invalid HMAC signature -> 401
    const noSig = await workerApp.request('http://localhost/api/webhooks/messenger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    assert.equal(noSig.status, 401);

    const badSig = await workerApp.request('http://localhost/api/webhooks/messenger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
      },
      body: payload,
    });
    assert.equal(badSig.status, 401);

    // Valid SHA-256 HMAC -> 200
    const digest = crypto.createHmac('sha256', appSecret).update(payload).digest('hex');
    const validSig = await workerApp.request('http://localhost/api/webhooks/messenger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': `sha256=${digest}`,
      },
      body: payload,
    });
    assert.equal(validSig.status, 200);
  });

  await t.test('4. SSRF protection blocks private/loopback/metadata Ollama endpoints', async () => {
    const blockedUrls = [
      'http://127.0.0.1:11434',
      'http://localhost:11434',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.5:11434',
      'http://metadata.google.internal',
    ];
    for (const url of blockedUrls) {
      const res = await discoverFreeModels('biz-ssrf', 'ollama', url);
      assert.equal(res.ok, false, `Expected SSRF block for ${url}`);
      assert.match(res.errorMessage || '', /Invalid or unsafe Ollama endpoint/i);
    }
  });

  await t.test('5. Support ticket cross-user isolation prevents IDOR access', async () => {
    const created = await createSupportConversation({
      businessId: 'biz_1',
      userEmail: 'alice@example.com',
      subject: 'Activation help',
      message: 'Please review my CCP payment receipt.',
    });

    const aliceView = await getSupportConversationForUser(created.id, 'alice@example.com');
    assert.ok(aliceView);
    assert.equal(aliceView.subject, 'Activation help');

    const bobView = await getSupportConversationForUser(created.id, 'bob@example.com');
    assert.equal(bobView, null);

    const bobReply = await appendUserSupportMessage({
      ticketId: created.id,
      userEmail: 'bob@example.com',
      message: 'Injected reply from wrong user',
    });
    assert.equal(bobReply.ok, false);
  });

  await t.test('6. Duplicate trial & quota limits return 402 across product and channel actions', async () => {
    const uid = `uid_quota_${Date.now()}`;
    const email = `quota_${Date.now()}@example.com`;
    const firstBiz = `biz_first_${Date.now()}`;
    const secondBiz = `biz_second_${Date.now()}`;

    await registerOrUpdateBusiness({
      id: firstBiz,
      ownerId: uid,
      ownerEmail: email,
      name: 'First Trial Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });

    // Free trial limits: 20 products, 3 channels (Facebook Page, Instagram, WhatsApp)
    const prodAllowed = await enforceBusinessSubscription(firstBiz, 'add_product', {
      currentProductCount: 19,
    });
    assert.equal(prodAllowed.allowed, true);

    const prodBlocked = await enforceBusinessSubscription(firstBiz, 'add_product', {
      currentProductCount: 20,
    });
    assert.equal(prodBlocked.allowed, false);
    assert.equal(prodBlocked.httpStatus, 402);

    const chanBlocked = await enforceBusinessSubscription(firstBiz, 'channel_connect', {
      currentChannelCount: 3,
    });
    assert.equal(chanBlocked.allowed, false);
    assert.equal(chanBlocked.httpStatus, 402);

    // Second store for same user gets pending_payment (0 days trial) -> 402
    await registerOrUpdateBusiness({
      id: secondBiz,
      ownerId: uid,
      ownerEmail: email,
      name: 'Second Blocked Trial Store',
      category: 'Retail',
      language: 'fr',
      currency: 'DZD',
    });
    const secondCheck = await enforceBusinessSubscription(secondBiz, 'add_product', {
      currentProductCount: 0,
    });
    assert.equal(secondCheck.allowed, false);
    assert.equal(secondCheck.httpStatus, 402);
    assert.equal(secondCheck.reasonCode, 'PAYMENT_REQUIRED');
  });

  await t.test('7. Payment approval, subscriptions, and plans require verified Super Admin, not platform_admin', async () => {
    const id = Date.now();
    const merchantUid = `uid_merchant_rbac_${id}`;
    const merchantEmail = `merchant_rbac_${id}@example.com`;
    const businessId = `biz_rbac_${id}`;
    const staffEmail = `staff_admin_${id}@example.com`;

    setTokenVerifierForTest(async (authHeader) => {
      const token = (authHeader || '').replace(/^Bearer\s+/i, '').trim();
      if (token === 'platform-admin-token') {
        return {
          ok: true,
          user: { uid: `uid_platform_${id}`, email: staffEmail, emailVerified: true, idToken: token },
        };
      }
      if (token === 'super-admin-token') {
        return {
          ok: true,
          user: { uid: 'uid_super_rbac', email: 'ramimc679@gmail.com', emailVerified: true, idToken: token },
        };
      }
      if (token === 'merchant-token') {
        return {
          ok: true,
          user: { uid: merchantUid, email: merchantEmail, emailVerified: true, idToken: token },
        };
      }
      return { ok: false, status: 401, error: 'Unauthenticated test token.' };
    });

    try {
      await registerOrUpdateUser({ uid: merchantUid, email: merchantEmail, displayName: 'Merchant RBAC' });
      await registerOrUpdateBusiness({
        id: businessId,
        ownerId: merchantUid,
        ownerEmail: merchantEmail,
        name: 'RBAC Store',
        category: 'Retail',
        language: 'ar',
        currency: 'DZD',
      });
      const granted = await grantAdminRole({
        email: staffEmail,
        role: 'platform_admin',
        grantedByEmail: 'ramimc679@gmail.com',
        grantedByUid: 'uid_super_rbac',
      });
      assert.equal(granted.ok, true);

      const payReq = await createPaymentRequest({
        businessId,
        businessName: 'RBAC Store',
        ownerId: merchantUid,
        ownerEmail: merchantEmail,
        planId: 'pro',
        billingCycle: 'monthly',
        referenceNumber: `RIP-RBAC-${id}`,
      });

      const asPlatform = { Authorization: 'Bearer platform-admin-token' };
      const asSuper = { Authorization: 'Bearer super-admin-token' };

      const platformSession = await workerApp.request('http://localhost/api/admin/ai/session', {
        headers: asPlatform,
      });
      assert.equal(platformSession.status, 200);
      const platformSessionJson = (await platformSession.json()) as { isAdmin: boolean; isSuperAdmin: boolean };
      assert.equal(platformSessionJson.isAdmin, true);
      assert.equal(platformSessionJson.isSuperAdmin, false);

      const platformReview = await workerApp.request(
        `http://localhost/api/admin/payment-requests/${payReq.id}/review`,
        {
          method: 'POST',
          headers: { ...asPlatform, 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'APPROVED', adminNotes: 'attempt by platform admin' }),
        }
      );
      assert.equal(platformReview.status, 403);
      assert.equal((await getBusinessSubscription(businessId)).status !== 'active', true);

      const platformAssign = await workerApp.request('http://localhost/api/admin/subscriptions/assign', {
        method: 'POST',
        headers: { ...asPlatform, 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId, planId: 'pro', billingCycle: 'monthly' }),
      });
      assert.equal(platformAssign.status, 403);

      const platformStatus = await workerApp.request('http://localhost/api/admin/subscriptions/status', {
        method: 'POST',
        headers: { ...asPlatform, 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId, status: 'active', extendDays: 30 }),
      });
      assert.equal(platformStatus.status, 403);

      const platformPlan = await workerApp.request('http://localhost/api/admin/plans', {
        method: 'POST',
        headers: { ...asPlatform, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'pro', name: 'Hacked', priceMonthly: 1 }),
      });
      assert.equal(platformPlan.status, 403);

      const platformRoles = await workerApp.request('http://localhost/api/admin/roles', {
        headers: asPlatform,
      });
      assert.equal(platformRoles.status, 403);

      // Read-only admin business directory still works for platform admins.
      const platformBusinesses = await workerApp.request('http://localhost/api/admin/businesses', {
        headers: asPlatform,
      });
      assert.equal(platformBusinesses.status, 200);
      const platformBizJson = (await platformBusinesses.json()) as {
        ok: boolean;
        businesses: Array<{ id: string; name: string; subscription?: { businessId: string } }>;
      };
      assert.equal(platformBizJson.ok, true);
      assert.equal(platformBizJson.businesses.some((b) => b.id === businessId), true);

      const superReview = await workerApp.request(
        `http://localhost/api/admin/payment-requests/${payReq.id}/review`,
        {
          method: 'POST',
          headers: { ...asSuper, 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'APPROVED', adminNotes: 'Verified by Super Admin', durationDays: 30 }),
        }
      );
      assert.equal(superReview.status, 200);
      const activeSub = await getBusinessSubscription(businessId);
      assert.equal(activeSub.status, 'active');
      assert.equal(activeSub.planId, 'pro');

      const platformBusinessesAfter = await workerApp.request('http://localhost/api/admin/businesses', {
        headers: asPlatform,
      });
      const afterJson = (await platformBusinessesAfter.json()) as {
        businesses: Array<{ id: string; subscription?: { planId: string } }>;
      };
      assert.equal(
        afterJson.businesses.find((b) => b.id === businessId)?.subscription?.planId,
        'pro'
      );
    } finally {
      setTokenVerifierForTest(null);
    }
  });
});
