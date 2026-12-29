import test from 'node:test';
import assert from 'node:assert/strict';

import { getBusinessSubscription } from './superAdminSystem';
import { getServerDoc, resetInMemoryServerStoreForTest, setServerDoc } from './firestoreRest';

test('server subscription is source of truth and syncs a stale client record', async () => {
  resetInMemoryServerStoreForTest();

  const businessId = 'biz_sync_test';
  const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const now = new Date().toISOString();

  await setServerDoc('serverSubscriptions', businessId, {
    id: `sub_${businessId}`,
    businessId,
    businessName: 'Rami Mc Store',
    ownerId: 'merchant_uid',
    ownerEmail: 'merchant@example.com',
    planId: 'business',
    planName: 'Enterprise Business',
    status: 'active',
    billingCycle: 'monthly',
    startDate: now,
    expiresAt: future,
    pricePaid: 14900,
    currency: 'DZD',
    autoRenew: false,
    trialUsed: false,
    trialDurationDays: 0,
    createdAt: now,
    updatedAt: now,
  });

  // Stale client Firestore record still says expired.
  await setServerDoc('businessSubscriptions', businessId, {
    id: `sub_${businessId}`,
    businessId,
    businessName: 'Rami Mc Store',
    ownerId: 'merchant_uid',
    ownerEmail: 'merchant@example.com',
    planId: 'free',
    planName: 'Free Starter',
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
  });

  const sub = await getBusinessSubscription(businessId);
  assert.equal(sub.status, 'active');
  assert.equal(sub.planName, 'Enterprise Business');
  assert.equal(sub.expiresAt, future);

  const clientRecord = await getServerDoc<any>('businessSubscriptions', businessId);
  assert.equal(clientRecord?.status, 'active');
  assert.equal(clientRecord?.expiresAt, future);
});