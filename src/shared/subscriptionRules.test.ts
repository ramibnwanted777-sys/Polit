import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SUBSCRIPTION_PLANS,
  findPlanById,
  isSubscriptionActive,
  computePaymentAmount,
  computeExpirationDate,
  checkSubscriptionAiQuota,
  canAddProductUnderPlan,
  canInviteTeamMemberUnderPlan,
  validatePaymentRequestInput,
} from './subscriptionRules';

test('DEFAULT_SUBSCRIPTION_PLANS provides 4 tiered plans with realistic limits', () => {
  assert.equal(DEFAULT_SUBSCRIPTION_PLANS.length, 4);
  const ids = DEFAULT_SUBSCRIPTION_PLANS.map((p) => p.id);
  assert.deepEqual(ids, ['free', 'starter', 'pro', 'business']);

  const starter = findPlanById('starter');
  assert.equal(starter.monthlyPrice, 2900);
  assert.equal(starter.aiMessagesPerMonth, 1500);
  assert.equal(starter.productLimit, 100);

  const business = findPlanById('business');
  assert.equal(business.hasAdvancedAi, true);
  assert.equal(business.aiMessagesPerMonth, 25000);
});

test('isSubscriptionActive evaluates status and expiration dates accurately', () => {
  const future = '2027-01-01T00:00:00Z';
  const past = '2025-01-01T00:00:00Z';
  const now = '2026-06-01T00:00:00Z';

  assert.equal(isSubscriptionActive('active', future, now), true);
  assert.equal(isSubscriptionActive('trialing', future, now), true);
  assert.equal(isSubscriptionActive('active', past, now), false);
  assert.equal(isSubscriptionActive('expired', future, now), false);
  assert.equal(isSubscriptionActive('suspended', future, now), false);
  assert.equal(isSubscriptionActive('cancelled', future, now), false);
});

test('computePaymentAmount handles monthly and yearly cycles correctly', () => {
  const pro = findPlanById('pro');
  assert.equal(computePaymentAmount(pro, 'monthly'), 6900);
  assert.equal(computePaymentAmount(pro, 'yearly'), 69000);

  const free = findPlanById('free');
  assert.equal(computePaymentAmount(free, 'monthly'), 0);
  assert.equal(computePaymentAmount(free, 'yearly'), 0);
});

test('computeExpirationDate extends 30 days for monthly and 1 year for yearly', () => {
  const start = '2026-01-01T00:00:00.000Z';
  const monthlyExp = computeExpirationDate(start, 'monthly');
  assert.ok(monthlyExp.startsWith('2026-01-31'));

  const yearlyExp = computeExpirationDate(start, 'yearly');
  assert.ok(yearlyExp.startsWith('2027-01-01'));
});

test('checkSubscriptionAiQuota pauses safely on limit or expiration while keeping manual replies available', () => {
  const now = '2026-06-01T00:00:00Z';
  const future = '2026-07-01T00:00:00Z';

  // Active within limits
  const ok = checkSubscriptionAiQuota({
    status: 'active',
    expirationDate: future,
    monthlyUsed: 200,
    monthlyLimit: 1500,
    dailyUsed: 10,
    dailyLimit: 100,
    nowIso: now,
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.manualMessagingAvailable, true);

  // Daily quota reached
  const dailyHit = checkSubscriptionAiQuota({
    status: 'active',
    expirationDate: future,
    monthlyUsed: 200,
    monthlyLimit: 1500,
    dailyUsed: 100,
    dailyLimit: 100,
    nowIso: now,
  });
  assert.equal(dailyHit.allowed, false);
  assert.equal(dailyHit.reason, 'daily_limit_reached');
  assert.equal(dailyHit.manualMessagingAvailable, true);

  // Monthly quota reached
  const monthlyHit = checkSubscriptionAiQuota({
    status: 'active',
    expirationDate: future,
    monthlyUsed: 1500,
    monthlyLimit: 1500,
    dailyUsed: 10,
    dailyLimit: 100,
    nowIso: now,
  });
  assert.equal(monthlyHit.allowed, false);
  assert.equal(monthlyHit.reason, 'monthly_limit_reached');

  // Suspended account
  const suspended = checkSubscriptionAiQuota({
    status: 'suspended',
    expirationDate: future,
    monthlyUsed: 10,
    monthlyLimit: 1500,
    dailyUsed: 2,
    dailyLimit: 100,
    nowIso: now,
  });
  assert.equal(suspended.allowed, false);
  assert.equal(suspended.reason, 'subscription_suspended');
  assert.equal(suspended.manualMessagingAvailable, true);

  // Expired subscription
  const expired = checkSubscriptionAiQuota({
    status: 'active',
    expirationDate: '2026-05-01T00:00:00Z',
    monthlyUsed: 10,
    monthlyLimit: 1500,
    dailyUsed: 2,
    dailyLimit: 100,
    nowIso: now,
  });
  assert.equal(expired.allowed, false);
  assert.equal(expired.reason, 'subscription_expired');
});

test('canAddProductUnderPlan respects plan product boundaries without wiping records', () => {
  const future = '2027-01-01T00:00:00Z';

  // Allowed under limit
  assert.equal(canAddProductUnderPlan(5, 10, 'active', future).allowed, true);

  // Blocked when limit reached
  const atLimit = canAddProductUnderPlan(10, 10, 'active', future);
  assert.equal(atLimit.allowed, false);
  assert.ok(atLimit.errorAr?.includes('وصلت للحد الأقصى'));

  // Blocked when suspended
  assert.equal(canAddProductUnderPlan(5, 100, 'suspended', future).allowed, false);
});

test('canInviteTeamMemberUnderPlan enforces seat boundaries', () => {
  assert.equal(canInviteTeamMemberUnderPlan(1, 3, 'active').allowed, true);
  assert.equal(canInviteTeamMemberUnderPlan(3, 3, 'active').allowed, false);
  assert.equal(canInviteTeamMemberUnderPlan(1, 3, 'suspended').allowed, false);
});

test('validatePaymentRequestInput checks required payment parameters strictly', () => {
  assert.equal(
    validatePaymentRequestInput({
      businessId: 'biz_1',
      planId: 'starter',
      billingCycle: 'monthly',
      paymentMethod: 'ccp',
    }).valid,
    true
  );

  assert.equal(
    validatePaymentRequestInput({
      businessId: '',
      planId: 'starter',
      billingCycle: 'monthly',
      paymentMethod: 'ccp',
    }).valid,
    false
  );

  assert.equal(
    validatePaymentRequestInput({
      businessId: 'biz_1',
      planId: 'starter',
      billingCycle: 'invalid' as any,
      paymentMethod: 'ccp',
    }).valid,
    false
  );
});
