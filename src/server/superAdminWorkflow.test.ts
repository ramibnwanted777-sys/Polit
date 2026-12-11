import test from 'node:test';
import assert from 'node:assert/strict';
import { getAuthorizedAdminEmails } from './adminAuth';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { setWorkerEnv } from './runtimeEnv';
import {
  bootstrapSuperAdmin,
  createPaymentRequest,
  enforceBusinessSubscription,
  getAdminDashboardStats,
  getAllAdminRoles,
  getAllPaymentRequests,
  getAllPlans,
  getBusinessSubscription,
  getPlanById,
  registerOrUpdateBusiness,
  registerOrUpdateUser,
  reviewPaymentRequest,
  setBusinessSuspension,
  updateSubscriptionStatus,
  upsertPlan,
} from './superAdminSystem';

test('Complete Super Admin & Subscription Management Workflow', async (t) => {
  resetInMemoryServerStoreForTest();
  setWorkerEnv({});

  // Step 1: Super Admin identity & bootstrap check
  await t.test('1. Super Admin role bootstrap & verification', async () => {
    const bootstrapRes = await bootstrapSuperAdmin({
      email: 'ramimc679@gmail.com',
      uid: 'super_admin_test_uid',
    });
    assert.equal(bootstrapRes.ok, true, 'Bootstrap should succeed for authorized email');

    const adminEmails = await getAuthorizedAdminEmails();
    assert.equal(adminEmails.has('ramimc679@gmail.com'), true);
    assert.equal(adminEmails.has('ramibusnes@gmail.com'), true);

    const roles = await getAllAdminRoles();
    const superRole = roles.find((r) => r.email === 'ramimc679@gmail.com');
    assert.ok(superRole);
    assert.equal(superRole.role, 'super_admin');
  });

  // Step 3 & 4: New user registration & business creation
  const testUserId = `user_test_${Date.now()}`;
  const testUserEmail = `merchant_${Date.now()}@example.com`;
  const testBusinessId = `biz_test_${Date.now()}`;

  await t.test('2 & 3. New user registers and creates business + initial trial', async () => {
    await registerOrUpdateUser({
      uid: testUserId,
      email: testUserEmail,
      displayName: 'Ahmed Merchant',
      preferredLanguage: 'ar',
    });

    await registerOrUpdateBusiness({
      id: testBusinessId,
      ownerId: testUserId,
      ownerEmail: testUserEmail,
      name: 'Modern Algeria Boutique',
      category: 'Clothing & Fashion',
      description: 'Online store in Algiers',
      language: 'ar',
      currency: 'DZD',
    });

    const initialSub = await getBusinessSubscription(testBusinessId);
    assert.ok(initialSub);
    assert.equal(initialSub.status, 'trialing');
  });

  // Step 4: Super Admin opens dashboard and inspects real statistics
  await t.test('4. Admin dashboard statistics aggregation', async () => {
    const stats = await getAdminDashboardStats();
    assert.ok(stats.totalUsers >= 1, 'Total users must reflect actual records');
    assert.ok(stats.totalBusinesses >= 1, 'Total businesses must reflect actual records');
    assert.equal(typeof stats.activeSubscriptions, 'number');
    assert.equal(typeof stats.totalRevenue, 'number');
    assert.equal(typeof stats.platformAiAvailable, 'boolean');
  });

  // Step 5: User selects subscription plan
  await t.test('5. Customer browses and selects subscription plan', async () => {
    const allPlans = await getAllPlans();
    assert.ok(allPlans.length >= 4, 'Should include FREE, STARTER, PRO, and BUSINESS plans');

    const proPlan = await getPlanById('pro');
    assert.ok(proPlan);
    assert.equal(proPlan.id, 'pro');
    assert.ok(proPlan.priceMonthly > 0);
    assert.equal(proPlan.aiLimits.messagesPerMonth, 5000);
    assert.equal(proPlan.aiLimits.advancedAiAccess, true);
  });

  // Step 6: User submits payment request with reference & proof
  let createdPaymentRequestId = '';
  await t.test('6. Customer submits payment request with proof', async () => {
    const proPlan = (await getPlanById('pro'))!;
    const payReq = await createPaymentRequest({
      businessId: testBusinessId,
      businessName: 'Modern Algeria Boutique',
      ownerId: testUserId,
      ownerEmail: testUserEmail,
      planId: 'pro',
      billingCycle: 'monthly',
      proofData:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      proofFileName: 'baridimob_receipt_123.png',
      referenceNumber: 'RIP-2026-ALGIERS-8877',
      customerNotes: 'Transferred via BaridiMob by Ahmed',
    });

    assert.ok(payReq.id);
    assert.equal(payReq.status, 'PENDING');
    assert.equal(payReq.amount, proPlan.priceMonthly);
    assert.equal(payReq.currency, 'DZD');
    createdPaymentRequestId = payReq.id;

    // Verify it appears in pending requests
    const pendingList = (await getAllPaymentRequests()).filter(
      (r) => r.id === createdPaymentRequestId
    );
    assert.equal(pendingList.length, 1);
  });

  // Step 7 & 8: Super Admin reviews and approves the request
  await t.test('7 & 8. Super Admin reviews and approves payment request', async () => {
    const reviewResult = await reviewPaymentRequest({
      requestId: createdPaymentRequestId,
      status: 'APPROVED',
      adminNotes: 'Transaction confirmed via CCP account #00799999000123456789',
      durationDays: 30,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test_uid',
    });

    assert.equal(reviewResult.ok, true);
    assert.equal(reviewResult.request?.status, 'APPROVED');
    assert.ok(reviewResult.subscription);
  });

  // Step 9 & 10: Subscription active & permissions gained
  await t.test('9 & 10. Subscription becomes active with plan limits', async () => {
    const activeSub = await getBusinessSubscription(testBusinessId);
    assert.equal(activeSub.status, 'active');
    assert.equal(activeSub.planId, 'pro');

    const check = await enforceBusinessSubscription(testBusinessId, 'ai_reply');
    assert.equal(check.allowed, true, 'AI replies must be allowed on active subscription');
    assert.equal(check.planName, 'Pro Pilot');
    assert.equal(check.limits?.messagesPerMonth, 5000);
  });

  // Step 11: Plan editing & admin limits
  await t.test('11. Super Admin edits subscription plan limits', async () => {
    const proPlan = (await getPlanById('pro'))!;
    const originalPrice = proPlan.priceMonthly;
    const originalDaily = proPlan.aiLimits.dailyUsageLimit;
    const updated = await upsertPlan(
      {
        ...proPlan,
        priceMonthly: 8500,
        aiLimits: {
          ...proPlan.aiLimits,
          dailyUsageLimit: 250,
        },
      },
      'ramimc679@gmail.com',
      'super_admin_test_uid'
    );

    assert.equal(updated.priceMonthly, 8500);
    assert.equal(updated.aiLimits.dailyUsageLimit, 250);

    // Restore to maintain idempotency
    await upsertPlan(
      {
        ...proPlan,
        priceMonthly: originalPrice,
        aiLimits: {
          ...proPlan.aiLimits,
          dailyUsageLimit: originalDaily,
        },
      },
      'ramimc679@gmail.com',
      'super_admin_test_uid'
    );
  });

  // Step 12: Business suspension handling (safe retention)
  await t.test('12. Safe suspension preserving all business data', async () => {
    const suspResult = await setBusinessSuspension({
      businessId: testBusinessId,
      suspended: true,
      reason: 'Audit verification in progress',
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test_uid',
    });
    assert.equal(suspResult.ok, true);

    const checkSuspended = await enforceBusinessSubscription(testBusinessId, 'ai_reply');
    assert.equal(checkSuspended.allowed, false);
    assert.equal(checkSuspended.httpStatus, 403);
    assert.equal(checkSuspended.reasonCode, 'BUSINESS_SUSPENDED');

    // Reactivate
    const reactivateResult = await setBusinessSuspension({
      businessId: testBusinessId,
      suspended: false,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test_uid',
    });
    assert.equal(reactivateResult.ok, true);
    assert.equal((await enforceBusinessSubscription(testBusinessId, 'ai_reply')).allowed, true);
  });

  // Step 13 & 14: Subscription expiration restriction without data loss
  await t.test('13 & 14. Expiration enforces restriction while preserving records', async () => {
    await updateSubscriptionStatus({
      businessId: testBusinessId,
      status: 'expired',
      reason: 'Billing period ended',
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test_uid',
    });

    const checkExpired = await enforceBusinessSubscription(testBusinessId, 'ai_reply');
    assert.equal(checkExpired.allowed, false);
    assert.equal(checkExpired.httpStatus, 402);
    assert.equal(checkExpired.reasonCode, 'SUBSCRIPTION_EXPIRED');

    // Confirm all business records still exist safely
    const subRecord = await getBusinessSubscription(testBusinessId);
    assert.ok(subRecord, 'Business subscription record must not be deleted');
    assert.equal(subRecord.businessId, testBusinessId);
  });
});
