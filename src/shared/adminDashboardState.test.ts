import test from 'node:test';
import assert from 'node:assert/strict';

import { applyPaymentReviewToState } from './adminDashboardState';
import type {
  AdminDashboardStats,
  BusinessSubscriptionRecord,
  PaymentRequest,
} from './types';

const now = Date.parse('2026-12-29T12:00:00.000Z');
const future = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
const past = new Date(now - 24 * 60 * 60 * 1000).toISOString();

const stats: AdminDashboardStats = {
  totalUsers: 4,
  totalBusinesses: 2,
  activeBusinesses: 1,
  suspendedBusinesses: 1,
  activeSubscriptions: 0,
  expiredSubscriptions: 1,
  trialingSubscriptions: 0,
  pendingPaymentRequests: 1,
  totalRevenue: 3900,
  currency: 'DZD',
  platformAiAvailable: true,
  totalAiRequests24h: 0,
  totalAiTokens24h: 0,
};

const oldSubscription: BusinessSubscriptionRecord = {
  id: 'sub_biz_1',
  businessId: 'biz_1',
  businessName: 'Store One',
  ownerId: 'owner_1',
  ownerEmail: 'owner@example.com',
  planId: 'starter',
  planName: 'Starter Plan',
  status: 'expired',
  billingCycle: 'monthly',
  startDate: past,
  expiresAt: past,
  pricePaid: 0,
  currency: 'DZD',
  autoRenew: false,
  trialUsed: false,
  trialDurationDays: 0,
  createdAt: past,
  updatedAt: past,
};

const pendingRequest: PaymentRequest = {
  id: 'payreq_1',
  businessId: 'biz_1',
  businessName: 'Store One',
  ownerId: 'owner_1',
  ownerEmail: 'owner@example.com',
  planId: 'pro',
  planName: 'Pro Pilot',
  billingCycle: 'monthly',
  amount: 7900,
  currency: 'DZD',
  status: 'PENDING',
  createdAt: past,
  updatedAt: past,
};

const previousApprovedRequest: PaymentRequest = {
  ...pendingRequest,
  id: 'payreq_0',
  planId: 'starter',
  planName: 'Starter Plan',
  amount: 3900,
  status: 'APPROVED',
};

test('approval updates pending counts, subscription totals, revenue, and business state immediately', () => {
  const approvedRequest: PaymentRequest = {
    ...pendingRequest,
    status: 'APPROVED',
    reviewedBy: 'admin@example.com',
    reviewedAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };
  const activatedSubscription: BusinessSubscriptionRecord = {
    ...oldSubscription,
    planId: 'pro',
    planName: 'Pro Pilot',
    status: 'active',
    startDate: new Date(now).toISOString(),
    expiresAt: future,
    pricePaid: 7900,
    updatedAt: new Date(now).toISOString(),
  };

  const next = applyPaymentReviewToState(
    {
      paymentRequests: [pendingRequest, previousApprovedRequest],
      subscriptions: [oldSubscription],
      businesses: [
        { id: 'biz_1', isSuspended: false, subscription: oldSubscription },
        { id: 'biz_2', isSuspended: true },
      ],
      stats,
    },
    approvedRequest,
    activatedSubscription,
    now
  );

  assert.equal(next.paymentRequests[0].status, 'APPROVED');
  assert.equal(next.stats?.pendingPaymentRequests, 0);
  assert.equal(next.stats?.activeSubscriptions, 1);
  assert.equal(next.stats?.expiredSubscriptions, 0);
  assert.equal(next.stats?.trialingSubscriptions, 0);
  assert.equal(next.stats?.totalRevenue, 3900 + 7900);
  assert.equal(next.subscriptions[0].status, 'active');
  assert.equal(next.subscriptions[0].expiresAt, future);
  assert.equal(next.businesses[0].subscription?.planId, 'pro');
  assert.equal(next.businesses[0].subscription?.status, 'active');
  // The other business is not changed by this approval.
  assert.equal(next.businesses[1].isSuspended, true);
});

test('rejection also decrements the pending count immediately', () => {
  const rejectedRequest: PaymentRequest = {
    ...pendingRequest,
    status: 'REJECTED',
    adminNotes: 'Receipt unreadable',
  };

  const next = applyPaymentReviewToState(
    {
      paymentRequests: [pendingRequest, previousApprovedRequest],
      subscriptions: [oldSubscription],
      businesses: [{ id: 'biz_1', isSuspended: false, subscription: oldSubscription }],
      stats,
    },
    rejectedRequest,
    oldSubscription,
    now
  );

  assert.equal(next.paymentRequests[0].status, 'REJECTED');
  assert.equal(next.stats?.pendingPaymentRequests, 0);
  assert.equal(next.stats?.totalRevenue, 3900);
  assert.equal(next.stats?.activeSubscriptions, 0);
  assert.equal(next.stats?.expiredSubscriptions, 1);
});
