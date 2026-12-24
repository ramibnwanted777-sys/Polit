import test from 'node:test';
import assert from 'node:assert/strict';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import {
  createStoreNotification,
  listStoreNotifications,
  markStoreNotificationRead,
} from './superAdminSystem';

test('persistent store notifications can be marked read one by one and all at once per store', async () => {
  resetInMemoryServerStoreForTest();
  const bizA = 'biz_notif_a';
  const bizB = 'biz_notif_b';
  const n1 = await createStoreNotification({
    businessId: bizA,
    category: 'order_draft',
    title: 'Draft ready',
    body: 'Order draft for Ahmed',
  });
  const n2 = await createStoreNotification({
    businessId: bizA,
    category: 'message',
    title: 'New message',
    body: 'New customer message',
  });
  const other = await createStoreNotification({
    businessId: bizB,
    category: 'message',
    title: 'Other store',
    body: 'Must stay unread',
  });

  let listA = await listStoreNotifications(bizA);
  assert.equal(listA.length, 2);
  assert.equal(listA.every((n) => !n.read), true);

  // Mark one read.
  const updatedOne = await markStoreNotificationRead(bizA, n1.id);
  assert.equal(updatedOne, 1);
  listA = await listStoreNotifications(bizA);
  assert.equal(listA.find((n) => n.id === n1.id)?.read, true);
  assert.equal(listA.find((n) => n.id === n2.id)?.read, false);

  // Mark all read for store A only; store B must stay untouched.
  const updatedAll = await markStoreNotificationRead(bizA);
  assert.equal(updatedAll, 1);
  listA = await listStoreNotifications(bizA);
  assert.equal(listA.every((n) => n.read), true);
  const listB = await listStoreNotifications(bizB);
  assert.equal(listB.find((n) => n.id === other.id)?.read, false);

  // Calling again is idempotent.
  assert.equal(await markStoreNotificationRead(bizA), 0);
});
