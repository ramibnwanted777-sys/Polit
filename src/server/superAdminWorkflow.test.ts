import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bootstrapSuperAdmin,
  cancelBusinessSubscription,
  computeTrialExpiryStatus,
  createPaymentRequest,
  enforceBusinessSubscription,
  getAdminDashboardStats,
  getAllAdminRoles,
  getAdminBypassPlan,
  getAllPaymentRequests,
  getAllPlans,
  getBusinessSubscription,
  getBusinessSubscriptionHistory,
  getPlanById,
  grantAdminRole,
  getPlatformSubscriptionSettings,
  listStoreNotifications,
  registerOrUpdateBusiness,
  registerOrUpdateUser,
  reviewPaymentRequest,
  savePlatformSubscriptionSettings,
  setBusinessSuspension,
  updateSubscriptionStatus,
  upsertPlan,
  validatePaymentProofData,
} from './superAdminSystem';
import { getAuthorizedAdminEmails } from './adminAuth';
import { ADMIN_BYPASS_PLAN_ID } from '../shared/aiRouter';
import { resetInMemoryServerStoreForTest } from './firestoreRest';

test('Complete Super Admin & Subscription Management Workflow', async (t) => {
  resetInMemoryServerStoreForTest();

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

  // Step 2: Super Admin opens dashboard and inspects real statistics
  await t.test('2. Admin dashboard statistics aggregation', async () => {
    const stats = await getAdminDashboardStats();
    assert.ok(stats.totalUsers >= 0, 'Total users must reflect actual records');
    assert.ok(stats.totalBusinesses >= 0, 'Total businesses must reflect actual records');
    assert.equal(typeof stats.activeSubscriptions, 'number');
    assert.equal(typeof stats.totalRevenue, 'number');
    assert.equal(typeof stats.platformAiAvailable, 'boolean');
  });

  // Step 3 & 4: New user registration & business creation (7-day default trial)
  const testUserId = `user_test_${Date.now()}`;
  const testUserEmail = `merchant_${Date.now()}@example.com`;
  const testBusinessId = `biz_test_${Date.now()}`;

  await t.test('3 & 4. New user registers and store starts on pending_payment (no free trial)', async () => {
    const defaultSettings = await getPlatformSubscriptionSettings();
    assert.equal(defaultSettings.allowFreeTrial, false);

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
    assert.equal(initialSub.status, 'pending_payment');
    assert.equal(initialSub.trialDurationDays, 0);
  });

  // Step 4b: Trials are removed for every store
  await t.test('4b. Free trials are never granted for second or fresh stores', async () => {
    const secondBizId = `biz_second_${Date.now()}`;
    await registerOrUpdateBusiness({
      id: secondBizId,
      ownerId: testUserId,
      ownerEmail: testUserEmail,
      name: 'Second Store Same User',
      category: 'Electronics',
      description: 'Second store same user',
      language: 'fr',
      currency: 'DZD',
    });

    const secondSub = await getBusinessSubscription(secondBizId);
    assert.equal(secondSub.status, 'pending_payment');
    assert.equal(secondSub.trialDurationDays, 0);

    const quotaBlocked = await enforceBusinessSubscription(secondBizId, 'ai_reply');
    assert.equal(quotaBlocked.allowed, false);
    assert.equal(quotaBlocked.httpStatus, 402);
    assert.equal(quotaBlocked.reasonCode, 'PAYMENT_REQUIRED');

    // Saving trial settings must still keep trials disabled
    const updatedSettings = await savePlatformSubscriptionSettings(
      { trialDurationDays: 10, allowFreeTrial: true },
      'ramimc679@gmail.com',
      'super_admin_test_uid'
    );
    assert.equal(updatedSettings.allowFreeTrial, false);

    const freshBizId = `biz_fresh_${Date.now()}`;
    const freshUid = `user_fresh_${Date.now()}`;
    await registerOrUpdateBusiness({
      id: freshBizId,
      ownerId: freshUid,
      ownerEmail: `fresh_${Date.now()}@example.com`,
      name: 'Fresh Store',
      category: 'Home',
      description: 'Fresh',
      language: 'en',
      currency: 'DZD',
    });
    const freshSub = await getBusinessSubscription(freshBizId);
    assert.equal(freshSub.status, 'pending_payment');
    assert.equal(freshSub.trialDurationDays, 0);

    // Check <=48h expiry warning computation for a legacy trialing record
    const soonStatus = computeTrialExpiryStatus({
      ...freshSub,
      status: 'trialing',
      expiresAt: new Date(Date.now() + 20 * 60 * 60 * 1000).toISOString(),
    });
    assert.equal(soonStatus.trialExpiringSoon, true);
    assert.ok(soonStatus.hoursRemaining <= 24);

    await savePlatformSubscriptionSettings(
      { trialDurationDays: 7, allowFreeTrial: false },
      'ramimc679@gmail.com',
      'super_admin_test_uid'
    );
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

  // Step 6: Payment proof validation, reference uniqueness, and submission
  let createdPaymentRequestId = '';
  const validPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  await t.test('6. Payment validation & customer payment submission', async () => {
    // Reject spoofed magic bytes / unsupported mime
    const badMime = validatePaymentProofData('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==');
    assert.equal(badMime.ok, false);
    const spoofedPng = validatePaymentProofData('data:image/png;base64,SGVsbG9Xb3JsZA==');
    assert.equal(spoofedPng.ok, false);
    assert.equal(validatePaymentProofData(validPng).ok, true);

    const proPlan = (await getPlanById('pro'))!;
    const payReq = await createPaymentRequest({
      businessId: testBusinessId,
      businessName: 'Modern Algeria Boutique',
      ownerId: testUserId,
      ownerEmail: testUserEmail,
      planId: 'pro',
      billingCycle: 'monthly',
      proofData: validPng,
      proofFileName: 'baridimob_receipt_123.png',
      referenceNumber: 'RIP-2026-ALGIERS-8877',
      customerNotes: 'Transferred via BaridiMob by Ahmed',
    });

    assert.ok(payReq.id);
    assert.equal(payReq.status, 'PENDING');
    assert.equal(payReq.amount, proPlan.priceMonthly);
    assert.equal(payReq.currency, 'DZD');
    createdPaymentRequestId = payReq.id;

    // Concurrent pending request for same store must fail
    await assert.rejects(
      () =>
        createPaymentRequest({
          businessId: testBusinessId,
          businessName: 'Modern Algeria Boutique',
          ownerId: testUserId,
          ownerEmail: testUserEmail,
          planId: 'pro',
          billingCycle: 'monthly',
          referenceNumber: 'RIP-2026-ANOTHER-9999',
        }),
      /pending payment request/i
    );

    const pendingList = (await getAllPaymentRequests()).filter((r) => r.id === createdPaymentRequestId);
    assert.equal(pendingList.length, 1);
  });

  // Step 7 & 8: Self-approval blocked, Super Admin approves, double-approval blocked, notification sent
  await t.test('7 & 8. Super Admin review enforces self/double approval guards', async () => {
    // Owner cannot self-approve
    const selfRes = await reviewPaymentRequest({
      requestId: createdPaymentRequestId,
      status: 'APPROVED',
      adminEmail: testUserEmail,
      adminUid: testUserId,
    });
    assert.equal(selfRes.ok, false);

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

    // Double-approval must be rejected
    const doubleRes = await reviewPaymentRequest({
      requestId: createdPaymentRequestId,
      status: 'APPROVED',
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test_uid',
    });
    assert.equal(doubleRes.ok, false);

    // Store owner notification created
    const notifs = await listStoreNotifications(testBusinessId);
    assert.ok(notifs.some((n) => n.category === 'subscription'));
  });

  // Step 9 & 10: Subscription active, quotas enforced across products, team, channels
  await t.test('9 & 10. Subscription active with real quota enforcement', async () => {
    const activeSub = await getBusinessSubscription(testBusinessId);
    assert.equal(activeSub.status, 'active');
    assert.equal(activeSub.planId, 'pro');

    const check = await enforceBusinessSubscription(testBusinessId, 'ai_reply');
    assert.equal(check.allowed, true, 'AI replies must be allowed on active subscription');
    assert.equal(check.planName, 'Pro Pilot');
    assert.equal(check.limits?.messagesPerMonth, 5000);

    // Pro allows 10 team members and 3 channels
    const teamBlocked = await enforceBusinessSubscription(testBusinessId, 'add_team_member', {
      currentTeamCount: 10,
    });
    assert.equal(teamBlocked.allowed, false);
    assert.equal(teamBlocked.reasonCode, 'PLAN_TEAM_LIMIT_REACHED');

    const channelBlocked = await enforceBusinessSubscription(testBusinessId, 'channel_connect', {
      currentChannelCount: 3,
    });
    assert.equal(channelBlocked.allowed, false);
    assert.equal(channelBlocked.reasonCode, 'PLAN_CHANNEL_LIMIT_REACHED');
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

    const reactivateResult = await setBusinessSuspension({
      businessId: testBusinessId,
      suspended: false,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test_uid',
    });
    assert.equal(reactivateResult.ok, true);
    assert.equal((await enforceBusinessSubscription(testBusinessId, 'ai_reply')).allowed, true);
  });

  // Step 13 & 14: Cancellation & expiration preserve records while restricting AI
  await t.test('13 & 14. Cancellation and expiration restrict AI while preserving records & history', async () => {
    const cancelled = await cancelBusinessSubscription({
      businessId: testBusinessId,
      actorEmail: testUserEmail,
      actorUid: testUserId,
      reason: 'Seasonal pause',
    });
    assert.equal(cancelled.status, 'cancelled');

    const checkCancelled = await enforceBusinessSubscription(testBusinessId, 'ai_reply');
    assert.equal(checkCancelled.allowed, false);
    assert.equal(checkCancelled.httpStatus, 402);
    assert.equal(checkCancelled.reasonCode, 'SUBSCRIPTION_CANCELLED');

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

    const subRecord = await getBusinessSubscription(testBusinessId);
    assert.ok(subRecord, 'Business subscription record must not be deleted');
    assert.equal(subRecord.businessId, testBusinessId);

    const history = await getBusinessSubscriptionHistory(testBusinessId);
    assert.ok(history.length >= 3, 'Subscription lifecycle history should record trial, activation, cancel, expire');
  });
});

test('Admin accounts never pay: admin-owned stores bypass subscription payment and quotas', async () => {
  resetInMemoryServerStoreForTest();
  const adminEmail = 'ramimc679@gmail.com';
  const adminUid = 'uid_admin_owner_test';

  await registerOrUpdateUser({ uid: adminUid, email: adminEmail, displayName: 'Platform Admin' });
  await registerOrUpdateBusiness({
    id: 'biz_admin_owned',
    ownerId: adminUid,
    ownerEmail: adminEmail,
    name: 'Admin Store',
    category: 'Retail',
    language: 'ar',
    currency: 'DZD',
  });

  const sub = await getBusinessSubscription('biz_admin_owned');
  assert.equal(sub.status, 'active');
  assert.equal(sub.planId, ADMIN_BYPASS_PLAN_ID);
  assert.equal(sub.pricePaid, 0);
  assert.equal(getAdminBypassPlan().priceMonthly, 0);
  assert.equal((await getPlanById(ADMIN_BYPASS_PLAN_ID))?.aiLimits.messagesPerMonth, -1);

  for (const feature of [
    'ai_reply',
    'add_product',
    'add_team_member',
    'channel_connect',
    'active_conversation',
  ] as const) {
    const check = await enforceBusinessSubscription('biz_admin_owned', feature, {
      currentProductCount: 99999,
      currentTeamCount: 99999,
      currentChannelCount: 99999,
      activeConversationsCount: 99999,
      dailyAiUsed: 999999,
      monthlyAiUsed: 9999999,
    });
    assert.equal(check.allowed, true, `admin store must be allowed for ${feature}`);
    assert.equal(check.usage?.dailyLimit, -1);
  }

  // A granted platform admin also works without payment.
  const grantedEmail = 'granted_admin_test@example.com';
  await grantAdminRole({
    email: grantedEmail,
    role: 'platform_admin',
    grantedByEmail: adminEmail,
    grantedByUid: 'super_admin_test_uid',
  });
  await registerOrUpdateBusiness({
    id: 'biz_granted_admin',
    ownerId: 'uid_granted_admin',
    ownerEmail: grantedEmail,
    name: 'Granted Admin Store',
    category: 'Retail',
    language: 'ar',
    currency: 'DZD',
  });
  assert.equal((await enforceBusinessSubscription('biz_granted_admin', 'ai_reply')).allowed, true);

  // Normal stores still must pay.
  await registerOrUpdateBusiness({
    id: 'biz_normal_user',
    ownerId: 'uid_normal_user',
    ownerEmail: 'normal_user@example.com',
    name: 'Normal Store',
    category: 'Retail',
    language: 'ar',
    currency: 'DZD',
  });
  const blocked = await enforceBusinessSubscription('biz_normal_user', 'ai_reply');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reasonCode, 'PAYMENT_REQUIRED');

  // An explicit admin suspension still blocks the admin store.
  await setBusinessSuspension({
    businessId: 'biz_admin_owned',
    suspended: true,
    reason: 'Test suspension',
    adminEmail,
    adminUid,
  });
  const suspended = await enforceBusinessSubscription('biz_admin_owned', 'ai_reply');
  assert.equal(suspended.allowed, false);
  assert.equal(suspended.reasonCode, 'BUSINESS_SUSPENDED');
});
