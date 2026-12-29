import test from 'node:test';
import assert from 'node:assert/strict';

import {
  activateSubscriptionManual,
  createPaymentRequest,
  getAllPaymentRequests,
  getBusinessSubscription,
  listStoreNotifications,
  registerOrUpdateBusiness,
  reviewPaymentRequest,
} from './superAdminSystem';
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

async function registerStore(businessId: string, language: 'ar' | 'fr' | 'en') {
  await registerOrUpdateBusiness({
    id: businessId,
    ownerId: `owner_${businessId}`,
    ownerEmail: `owner_${businessId}@example.com`,
    name: `Store ${businessId}`,
    category: 'Retail',
    language,
    currency: 'DZD',
  });
}

test('approval notification is localized in Arabic and French', async () => {
  resetInMemoryServerStoreForTest();

  const cases: Array<{ language: 'ar' | 'fr'; title: string; bodyPart: string }> = [
    { language: 'ar', title: 'تم تأكيد الدفع وتفعيل الاشتراك', bodyPart: 'تمت الموافقة على دفعك' },
    { language: 'fr', title: 'Paiement approuvé', bodyPart: 'Votre paiement pour' },
  ];

  for (const item of cases) {
    const businessId = `biz_approve_${item.language}`;
    await registerStore(businessId, item.language);
    const request = await createPaymentRequest({
      businessId,
      businessName: `Store ${businessId}`,
      ownerId: `owner_${businessId}`,
      ownerEmail: `owner_${businessId}@example.com`,
      planId: 'pro',
      billingCycle: 'monthly',
    });
    const result = await reviewPaymentRequest({
      requestId: request.id,
      status: 'APPROVED',
      durationDays: 30,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test_uid',
    });
    assert.equal(result.ok, true);

    const notification = (await listStoreNotifications(businessId)).find(
      (n) => n.category === 'subscription'
    );
    assert.ok(notification, `missing approval notification for ${item.language}`);
    assert.equal(notification.title, item.title);
    assert.match(notification.body, new RegExp(item.bodyPart));
  }
});

test('rejection notification is localized in Arabic and French', async () => {
  resetInMemoryServerStoreForTest();

  const cases: Array<{ language: 'ar' | 'fr'; title: string; bodyPart: string }> = [
    { language: 'ar', title: 'تم رفض إثبات الدفع', bodyPart: 'تم رفض طلب الدفع' },
    { language: 'fr', title: 'Paiement refusé', bodyPart: 'Votre demande de paiement' },
  ];

  for (const item of cases) {
    const businessId = `biz_reject_${item.language}`;
    await registerStore(businessId, item.language);
    const request = await createPaymentRequest({
      businessId,
      businessName: `Store ${businessId}`,
      ownerId: `owner_${businessId}`,
      ownerEmail: `owner_${businessId}@example.com`,
      planId: 'pro',
      billingCycle: 'monthly',
    });
    const result = await reviewPaymentRequest({
      requestId: request.id,
      status: 'REJECTED',
      adminNotes: 'Receipt unreadable',
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_test_uid',
    });
    assert.equal(result.ok, true);

    const notification = (await listStoreNotifications(businessId)).find(
      (n) => n.category === 'subscription'
    );
    assert.ok(notification, `missing rejection notification for ${item.language}`);
    assert.equal(notification.title, item.title);
    assert.match(notification.body, new RegExp(item.bodyPart));
    assert.match(notification.body, /Receipt unreadable/);
  }
});

test('renewal only stacks days on an explicit extension', async () => {
  resetInMemoryServerStoreForTest();
  const businessId = 'biz_renewal_guard';
  await registerStore(businessId, 'ar');

  const first = await activateSubscriptionManual({
    businessId,
    businessName: 'Store renewal guard',
    planId: 'pro',
    durationDays: 30,
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'super_admin_test_uid',
  });
  const firstExpiry = new Date(first.expiresAt).getTime();
  const beforeRenewal = Date.now();

  // Regular renewal starts a fresh period from now and does not add 30 days on top.
  const renewed = await activateSubscriptionManual({
    businessId,
    businessName: 'Store renewal guard',
    planId: 'pro',
    durationDays: 30,
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'super_admin_test_uid',
  });
  const renewedExpiry = new Date(renewed.expiresAt).getTime();
  assert.ok(renewedExpiry >= beforeRenewal + 30 * 24 * 60 * 60 * 1000 - 1000);
  assert.ok(renewedExpiry < firstExpiry + 24 * 60 * 60 * 1000);

  // An explicit extension stacks the new days on the current unexpired period.
  const extended = await activateSubscriptionManual({
    businessId,
    businessName: 'Store renewal guard',
    planId: 'pro',
    durationDays: 30,
    explicitExtension: true,
    adminEmail: 'ramimc679@gmail.com',
    adminUid: 'super_admin_test_uid',
  });
  const extendedExpiry = new Date(extended.expiresAt).getTime();
  assert.ok(extendedExpiry >= renewedExpiry + 30 * 24 * 60 * 60 * 1000 - 1000);

  const stored = await getBusinessSubscription(businessId);
  assert.equal(stored.expiresAt, extended.expiresAt);
});