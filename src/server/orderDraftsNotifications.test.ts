import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order, Product } from '../shared/types';
import {
  enableInMemoryServerStoreForTest,
  resetInMemoryServerStoreForTest,
  setServerDoc,
} from './firestoreRest';
import { confirmOrderDraftOnce, rejectOrderDraft } from './orderDrafts';
import { deleteStoreNotification, listStoreNotifications } from './superAdminSystem';
import {
  notifyStoreHumanNeeded,
  notifyStoreLowStock,
  notifyStoreReplyFailed,
} from './storeNotifications';

test('confirming an order draft reduces stock exactly once even when repeated', async () => {
  enableInMemoryServerStoreForTest(true);
  resetInMemoryServerStoreForTest();
  const businessId = 'biz_confirm_test';
  const now = new Date().toISOString();
  const order: Order = {
    id: 'ord_draft_1',
    businessId,
    orderCode: 'OP-TEST-1',
    customerName: 'رامي',
    phone: '0796528020',
    address: 'سطيف',
    wilaya: 'سطيف',
    channel: 'messenger',
    items: [{ productId: 'prod_1', productName: 'دمية', sku: 'A', quantity: 3, unitPrice: 450 }],
    subtotal: 1350,
    deliveryFee: 0,
    total: 1350,
    status: 'ready_for_approval',
    conversationId: 'conv_1',
    aiExtracted: true,
    createdAt: now,
    updatedAt: now,
  };
  const product: Product = {
    id: 'prod_1',
    businessId,
    name: 'دمية',
    description: '',
    sku: 'A',
    category: 'Toys',
    price: 450,
    stockQuantity: 10,
    available: true,
    sizes: [],
    colors: [],
    createdAt: now,
    updatedAt: now,
  };
  await setServerDoc(`businesses/${businessId}/orders`, order.id, order);
  await setServerDoc(`businesses/${businessId}/products`, product.id, product);

  const first = await confirmOrderDraftOnce({ businessId, orderId: order.id });
  assert.equal(first.ok, true);
  assert.equal(first.stockReduced, true);
  assert.equal(first.order?.status, 'confirmed');
  assert.equal(first.products?.[0]?.stockQuantity, 7);

  const second = await confirmOrderDraftOnce({ businessId, orderId: order.id });
  assert.equal(second.ok, true);
  assert.equal(second.alreadyConfirmed, true);
  assert.equal(second.stockReduced, false);
  assert.equal(second.products?.length, 0);

  const notes = await listStoreNotifications(businessId);
  const low = notes.filter((n) => n.category === 'low_stock');
  assert.equal(low.length, 0, 'stock 7 is above the low-stock threshold');

  // A rejected draft is not moved into confirmed orders.
  const order2: Order = { ...order, id: 'ord_draft_2', orderCode: 'OP-TEST-2', status: 'ready_for_approval' };
  await setServerDoc(`businesses/${businessId}/orders`, order2.id, order2);
  const rejected = await rejectOrderDraft({ businessId, orderId: order2.id });
  assert.equal(rejected.ok, true);
  assert.equal(rejected.order?.status, 'rejected');
});

test('low stock, human-needed and failed-reply notifications do not duplicate', async () => {
  enableInMemoryServerStoreForTest(true);
  resetInMemoryServerStoreForTest();
  const businessId = 'biz_notif_test';
  const firstLow = await notifyStoreLowStock({
    businessId,
    productId: 'prod_1',
    productName: 'دمية',
    stockQuantity: 2,
    eventKey: 'change_5_to_2',
  });
  const retryLow = await notifyStoreLowStock({
    businessId,
    productId: 'prod_1',
    productName: 'دمية',
    stockQuantity: 2,
    eventKey: 'change_5_to_2',
  });
  assert.equal(firstLow.id, retryLow.id, 'a retry of the same stock change does not duplicate');
  assert.equal(firstLow.targetSection, 'products');
  assert.equal(firstLow.targetId, 'prod_1');
  const nextLow = await notifyStoreLowStock({
    businessId,
    productId: 'prod_1',
    productName: 'دمية',
    stockQuantity: 1,
    eventKey: 'change_2_to_1',
  });
  assert.notEqual(nextLow.id, firstLow.id, 'a later stock change creates a new low-stock alert');
  assert.equal(nextLow.targetSection, 'products');
  assert.equal(nextLow.targetId, 'prod_1');

  const human1 = await notifyStoreHumanNeeded({
    businessId,
    conversationId: 'conv_1',
    customerName: 'رامي',
    messageId: 'msg_1',
  });
  const human2 = await notifyStoreHumanNeeded({
    businessId,
    conversationId: 'conv_1',
    customerName: 'رامي',
    messageId: 'msg_1',
  });
  assert.equal(human1.id, human2.id);
  assert.equal(human1.targetSection, 'inbox');

  const failed1 = await notifyStoreReplyFailed({
    businessId,
    conversationId: 'conv_1',
    customerName: 'رامي',
    code: 'ai_provider_failed',
    messageId: 'msg_2',
  });
  const failed2 = await notifyStoreReplyFailed({
    businessId,
    conversationId: 'conv_1',
    customerName: 'رامي',
    code: 'ai_provider_failed',
    messageId: 'msg_2',
  });
  assert.equal(failed1.id, failed2.id);

  const notes = await listStoreNotifications(businessId);
  assert.equal(notes.length, 4);
  assert.equal(new Set(notes.map((n) => n.id)).size, 4);
});

test('confirming a draft that brings stock low alerts once and never duplicates on retry', async () => {
  enableInMemoryServerStoreForTest(true);
  resetInMemoryServerStoreForTest();
  const businessId = 'biz_confirm_low_test';
  const now = new Date().toISOString();
  const order: Order = {
    id: 'ord_low_1',
    businessId,
    orderCode: 'OP-LOW-1',
    customerName: 'رامي',
    phone: '0796528020',
    address: 'سطيف',
    wilaya: 'سطيف',
    channel: 'messenger',
    items: [{ productId: 'prod_low_1', productName: 'دمية', sku: 'B', quantity: 3, unitPrice: 450 }],
    subtotal: 1350,
    deliveryFee: 0,
    total: 1350,
    status: 'ready_for_approval',
    conversationId: 'conv_low_1',
    aiExtracted: true,
    createdAt: now,
    updatedAt: now,
  };
  const product: Product = {
    id: 'prod_low_1',
    businessId,
    name: 'دمية',
    description: '',
    sku: 'B',
    category: 'Toys',
    price: 450,
    stockQuantity: 6,
    available: true,
    sizes: [],
    colors: [],
    createdAt: now,
    updatedAt: now,
  };
  await setServerDoc(`businesses/${businessId}/orders`, order.id, order);
  await setServerDoc(`businesses/${businessId}/products`, product.id, product);

  const first = await confirmOrderDraftOnce({ businessId, orderId: order.id });
  assert.equal(first.products?.[0]?.stockQuantity, 3);
  const second = await confirmOrderDraftOnce({ businessId, orderId: order.id });
  assert.equal(second.alreadyConfirmed, true);
  assert.equal(second.stockReduced, false);

  const low = (await listStoreNotifications(businessId)).filter((n) => n.category === 'low_stock');
  assert.equal(low.length, 1);
  assert.equal(low[0]?.targetSection, 'products');
  assert.equal(low[0]?.targetId, 'prod_low_1');
});

test('test notification cleanup deletes only the requested store notification', async () => {
  enableInMemoryServerStoreForTest(true);
  resetInMemoryServerStoreForTest();
  const businessId = 'biz_cleanup_test';
  const otherBusinessId = 'biz_cleanup_other';
  const first = await notifyStoreLowStock({
    businessId,
    productId: 'prod_test_cleanup',
    productName: 'Test product',
    stockQuantity: 2,
    eventKey: 'cleanup_event_1',
  });
  const second = await notifyStoreLowStock({
    businessId,
    productId: 'prod_test_cleanup',
    productName: 'Test product',
    stockQuantity: 1,
    eventKey: 'cleanup_event_2',
  });
  assert.equal(await deleteStoreNotification(otherBusinessId, first.id), false);
  assert.equal(await deleteStoreNotification(businessId, first.id), true);
  const remaining = await listStoreNotifications(businessId);
  assert.deepEqual(remaining.map((n) => n.id), [second.id]);
});
