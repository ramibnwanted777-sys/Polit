import test from 'node:test';
import assert from 'node:assert/strict';

import { reviewPaymentRequest, getAllPaymentRequests } from './superAdminSystem';
import { setServerDoc } from './firestoreRest';
import { resetInMemoryServerStoreForTest } from './firestoreRest';

const baseRequest = (id: string) => ({
  id,
  businessId: `biz_test_${id}`,
  businessName: 'Rami Mc Store',
  ownerId: 'merchant_uid',
  ownerEmail: 'merchant@example.com',
  planId: 'pro',
  planName: 'Pro Pilot',
  billingCycle: 'monthly' as const,
  amount: 7900,
  currency: 'DZD' as const,
  status: 'PENDING' as const,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

test('review can approve a payment request that exists only in the client Firestore collection', async () => {
  resetInMemoryServerStoreForTest();

  const id = 'payreq_client_only_1';
  await setServerDoc('paymentRequests', id, baseRequest(id));

  const result = await reviewPaymentRequest({
    requestId: id,
    status: 'APPROVED',
    adminNotes: 'Verified from client collection',
    durationDays: 30,
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'super_admin_test_uid',
  });

  assert.equal(result.ok, true);
  assert.equal(result.request?.status, 'APPROVED');
  assert.ok(result.subscription);

  const listed = await getAllPaymentRequests();
  assert.ok(listed.some((r) => r.id === id && r.status === 'APPROVED'));
});

test('review can reject a payment request that exists only in the client Firestore collection', async () => {
  resetInMemoryServerStoreForTest();

  const id = 'payreq_client_only_2';
  await setServerDoc('paymentRequests', id, baseRequest(id));

  const result = await reviewPaymentRequest({
    requestId: id,
    status: 'REJECTED',
    adminNotes: 'Receipt unreadable',
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'super_admin_test_uid',
  });

  assert.equal(result.ok, true);
  assert.equal(result.request?.status, 'REJECTED');

  const listed = await getAllPaymentRequests();
  assert.ok(listed.some((r) => r.id === id && r.status === 'REJECTED'));
});

test('review returns not found for an id absent from both collections', async () => {
  resetInMemoryServerStoreForTest();

  const result = await reviewPaymentRequest({
    requestId: 'payreq_missing',
    status: 'APPROVED',
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'super_admin_test_uid',
  });

  assert.equal(result.ok, false);
  assert.match(result.error || '', /not found/i);
});