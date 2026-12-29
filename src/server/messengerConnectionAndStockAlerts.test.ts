import test from 'node:test';
import assert from 'node:assert/strict';
import type { Product } from '../shared/types';
import { saveChannelCredentials } from './channelAdapters';
import { enableInMemoryServerStoreForTest, resetInMemoryServerStoreForTest, setServerDoc } from './firestoreRest';
import { testMessengerConnectionWithRealMessage } from './messengerConnectionTest';
import { notifyLowStockForStoredProduct } from './stockAlerts';
import { listStoreNotifications } from './superAdminSystem';

function seedMessengerConversation(businessId: string, psid: string) {
  const now = new Date().toISOString();
  return setServerDoc('messengerInboxes', businessId, {
    businessId,
    customers: [],
    conversations: [
      {
        id: `conv_messenger_${businessId}_${psid}`,
        businessId,
        customerId: `cust_${psid}`,
        customerName: 'Test Customer',
        externalParticipantId: psid,
        channel: 'messenger',
        status: 'open',
        priority: 'normal',
        aiPaused: false,
        unreadCount: 0,
        lastMessage: 'Hello',
        tags: ['messenger'],
        messages: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
    updatedAt: now,
  });
}

test('Messenger connection test sends a real message and is green only when Meta returns a message ID', async (t) => {
  enableInMemoryServerStoreForTest(true);
  resetInMemoryServerStoreForTest();
  const prevEncSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (prevEncSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEncSecret;
  });

  const businessId = `biz_delivery_test_${Date.now()}`;
  const psid = '29172283995784650';
  await saveChannelCredentials(businessId, 'messenger', {
    ownerUid: `uid_${businessId}`,
    pageOrPhoneId: '987997537723097',
    accountName: 'Delivery Test Page',
    accessToken: 'EAAB_DELIVERY_TEST_TOKEN_1234567890',
    webhookVerified: true,
  });
  await seedMessengerConversation(businessId, psid);

  let sentText = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/messages')) {
      const body = JSON.parse(String(init?.body || '{}')) as { message?: { text?: string } };
      sentText = body.message?.text || '';
      return new Response(JSON.stringify({ message_id: 'm_delivered_1', recipient_id: psid }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  const delivered = await testMessengerConnectionWithRealMessage({ businessId });
  assert.equal(delivered.ok, true);
  assert.equal(delivered.delivered, true);
  assert.equal(delivered.externalMessageId, 'm_delivered_1');
  assert.match(sentText, /OrderPilot/);

  // Failure path: red with the exact Meta error, never a fake green.
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        error: {
          code: 10,
          message: '(#10) This message is sent outside of the allowed 24-hour window.',
        },
      }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;
  const failed = await testMessengerConnectionWithRealMessage({ businessId });
  assert.equal(failed.ok, false);
  assert.equal(failed.delivered, false);
  assert.match(failed.error || '', /outside of the allowed 24-hour window/);
  assert.match(failed.error || '', /#10/);
});

test('Messenger connection test is red with a clear reason when there is no contact or no message ID', async (t) => {
  enableInMemoryServerStoreForTest(true);
  resetInMemoryServerStoreForTest();
  const prevEncSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (prevEncSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEncSecret;
  });

  const noContactBiz = `biz_no_contact_${Date.now()}`;
  await saveChannelCredentials(noContactBiz, 'messenger', {
    ownerUid: `uid_${noContactBiz}`,
    pageOrPhoneId: '111222333444555',
    accountName: 'Empty Inbox Page',
    accessToken: 'EAAB_EMPTY_INBOX_TOKEN_1234567890',
    webhookVerified: true,
  });
  const noContact = await testMessengerConnectionWithRealMessage({ businessId: noContactBiz });
  assert.equal(noContact.ok, false);
  assert.equal(noContact.delivered, false);
  assert.match(noContact.error || '', /No Messenger customer conversation exists yet/i);

  const noIdBiz = `biz_no_message_id_${Date.now()}`;
  await saveChannelCredentials(noIdBiz, 'messenger', {
    ownerUid: `uid_${noIdBiz}`,
    pageOrPhoneId: '111222333444555',
    accountName: 'No ID Page',
    accessToken: 'EAAB_NO_ID_TOKEN_1234567890',
    webhookVerified: true,
  });
  await seedMessengerConversation(noIdBiz, 'psid_no_id_1');
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ recipient_id: 'psid_no_id_1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
  const noId = await testMessengerConnectionWithRealMessage({ businessId: noIdBiz });
  assert.equal(noId.ok, false);
  assert.equal(noId.delivered, false);
  assert.match(noId.error || '', /no message ID/i);
});

test('stored product stock alerts fire for every low-stock change and skip high stock or mismatches', async () => {
  enableInMemoryServerStoreForTest(true);
  resetInMemoryServerStoreForTest();
  const businessId = `biz_stock_alert_${Date.now()}`;
  const productId = 'prod_stock_1';
  const now = new Date().toISOString();
  const product: Product = {
    id: productId,
    businessId,
    name: 'Product One',
    description: '',
    sku: 'P1',
    category: 'Test',
    price: 100,
    stockQuantity: 8,
    available: true,
    sizes: [],
    colors: [],
    createdAt: now,
    updatedAt: now,
  };
  const collection = `businesses/${businessId}/products`;
  await setServerDoc(collection, productId, product);

  const above = await notifyLowStockForStoredProduct({
    businessId,
    productId,
    expectedStock: 8,
    eventKey: 'e8',
  });
  assert.equal(above.ok, true);
  assert.equal(above.skipped, 'above_threshold');
  assert.equal(above.notification, undefined);

  await setServerDoc(collection, productId, { ...product, stockQuantity: 5 });
  const first = await notifyLowStockForStoredProduct({
    businessId,
    productId,
    expectedStock: 5,
    eventKey: 'e5',
  });
  const retry = await notifyLowStockForStoredProduct({
    businessId,
    productId,
    expectedStock: 5,
    eventKey: 'e5',
  });
  assert.equal(first.ok, true);
  assert.equal(retry.ok, true);
  assert.equal(first.notification?.id, retry.notification?.id, 'same event retry is deduplicated');
  assert.equal(first.notification?.targetSection, 'products');
  assert.equal(first.notification?.targetId, productId);

  await setServerDoc(collection, productId, { ...product, stockQuantity: 2 });
  const next = await notifyLowStockForStoredProduct({
    businessId,
    productId,
    expectedStock: 2,
    eventKey: 'e2',
  });
  assert.equal(next.ok, true);
  assert.notEqual(next.notification?.id, first.notification?.id, 'next stock change creates a new alert');

  const mismatch = await notifyLowStockForStoredProduct({
    businessId,
    productId,
    expectedStock: 5,
    eventKey: 'e_stale',
  });
  assert.equal(mismatch.skipped, 'stock_mismatch');
  assert.equal(mismatch.notification, undefined);

  const low = (await listStoreNotifications(businessId)).filter((n) => n.category === 'low_stock');
  assert.equal(low.length, 2);
  assert.ok(low.every((n) => n.targetSection === 'products' && n.targetId === productId));
});
