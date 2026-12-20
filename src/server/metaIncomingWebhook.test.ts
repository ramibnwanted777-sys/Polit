import test from 'node:test';
import assert from 'node:assert/strict';
import { saveChannelCredentials } from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import {
  getBusinessMessengerInbox,
  processMetaChannelWebhookPayload,
} from './messengerService';

test('Instagram and WhatsApp incoming webhooks route real messages to the correct merchant inbox with tenant isolation', async (t) => {
  resetInMemoryServerStoreForTest();
  const prevEncSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'incoming_webhook_test_secret_min_32_chars';
  t.after(() => {
    if (prevEncSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEncSecret;
  });

  const bizA = 'biz_webhook_a';
  const bizB = 'biz_webhook_b';
  const igA = 'ig_account_a';
  const igB = 'ig_account_b';
  const waA = 'wa_phone_a';
  const waB = 'wa_phone_b';

  for (const [businessId, igId, waId] of [
    [bizA, igA, waA],
    [bizB, igB, waB],
  ] as const) {
    await saveChannelCredentials(businessId, 'instagram', {
      accessToken: `token_${businessId}_ig`,
      pageOrPhoneId: igId,
      accountName: `Instagram ${businessId}`,
      webhookVerified: true,
    });
    await saveChannelCredentials(businessId, 'whatsapp', {
      accessToken: `token_${businessId}_wa`,
      pageOrPhoneId: waId,
      accountName: `WhatsApp ${businessId}`,
      webhookVerified: true,
    });
  }

  await t.test('1. Instagram message is stored in merchant A inbox only', async () => {
    const payload = {
      object: 'instagram',
      entry: [
        {
          id: igA,
          time: 1700000000,
          messaging: [
            {
              sender: { id: 'igsid_customer_1' },
              recipient: { id: igA },
              timestamp: 1700000000,
              message: { mid: 'ig_mid_1', text: 'Hello from Instagram' },
            },
          ],
        },
      ],
    };
    const result = await processMetaChannelWebhookPayload('instagram', payload);
    assert.equal(result.status, 'processed');
    assert.equal(result.processed, true);
    assert.equal(result.processedMessages, 1);

    const inboxA = await getBusinessMessengerInbox(bizA);
    const inboxB = await getBusinessMessengerInbox(bizB);
    const conv = inboxA.conversations.find((c) => c.id === `conv_ig_${bizA}_igsid_customer_1`);
    assert.ok(conv);
    assert.equal(conv.channel, 'instagram');
    assert.equal(conv.businessId, bizA);
    assert.equal(conv.messages.length, 1);
    assert.equal(conv.messages[0].text, 'Hello from Instagram');
    assert.equal(conv.messages[0].senderType, 'customer');
    assert.equal(inboxA.customers.some((c) => c.channel === 'instagram' && c.businessId === bizA), true);
    assert.equal(inboxB.conversations.length, 0);
    assert.equal(inboxB.customers.length, 0);
  });

  await t.test('2. Duplicate Instagram event is not stored twice and is not reported as processed', async () => {
    const payload = {
      object: 'instagram',
      entry: [
        {
          id: igA,
          messaging: [
            {
              sender: { id: 'igsid_customer_1' },
              recipient: { id: igA },
              message: { mid: 'ig_mid_1', text: 'Hello from Instagram' },
            },
          ],
        },
      ],
    };
    const result = await processMetaChannelWebhookPayload('instagram', payload);
    assert.equal(result.status, 'deduplicated');
    assert.equal(result.processed, false);
    assert.equal(result.deduplicatedEvents, 1);
    const inboxA = await getBusinessMessengerInbox(bizA);
    const conv = inboxA.conversations.find((c) => c.id === `conv_ig_${bizA}_igsid_customer_1`);
    assert.equal(conv?.messages.length, 1);
  });

  await t.test('3. Instagram read receipt is reported as unsupported, not processed', async () => {
    const payload = {
      object: 'instagram',
      entry: [
        {
          id: igA,
          messaging: [
            {
              sender: { id: 'igsid_customer_1' },
              recipient: { id: igA },
              read: { watermark: 1700000001 },
            },
          ],
        },
      ],
    };
    const result = await processMetaChannelWebhookPayload('instagram', payload);
    assert.equal(result.processed, false);
    assert.equal(result.status, 'unsupported');
    assert.equal(result.unsupportedEvents, 1);
    assert.ok(result.reason);
    const inboxA = await getBusinessMessengerInbox(bizA);
    const conv = inboxA.conversations.find((c) => c.id === `conv_ig_${bizA}_igsid_customer_1`);
    assert.equal(conv?.messages.length, 1);
  });

  await t.test('4. WhatsApp message routes with contact name and phone to the right merchant', async () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba_1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '213555000000', phone_number_id: waB },
                contacts: [{ wa_id: '213555000111', profile: { name: 'Amina' } }],
                messages: [
                  {
                    from: '213555000111',
                    id: 'wamid.msg1',
                    timestamp: '1700000010',
                    type: 'text',
                    text: { body: 'Salam from WhatsApp' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const result = await processMetaChannelWebhookPayload('whatsapp', payload);
    assert.equal(result.status, 'processed');
    assert.equal(result.processed, true);
    assert.equal(result.processedMessages, 1);

    const inboxA = await getBusinessMessengerInbox(bizA);
    const inboxB = await getBusinessMessengerInbox(bizB);
    const conv = inboxB.conversations.find((c) => c.id === `conv_wa_${bizB}_213555000111`);
    assert.ok(conv);
    assert.equal(conv.channel, 'whatsapp');
    assert.equal(conv.businessId, bizB);
    assert.equal(conv.customerName, 'Amina');
    assert.equal(conv.messages[0].text, 'Salam from WhatsApp');
    assert.equal(inboxB.customers.find((c) => c.id === `cust_wa_${bizB}_213555000111`)?.phone, '+213555000111');
    assert.equal(inboxA.conversations.some((c) => c.channel === 'whatsapp'), false);
  });

  await t.test('5. WhatsApp message mixed with status callbacks is partial and status callbacks are not counted as processed', async () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba_2',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: waA },
                messages: [
                  {
                    from: '213555000222',
                    id: 'wamid.msg2',
                    timestamp: '1700000020',
                    type: 'button',
                    button: { text: 'Confirm order', payload: 'confirm' },
                  },
                ],
                statuses: [{ id: 'wamid.old', status: 'read', recipient_id: '213555000222' }],
              },
            },
          ],
        },
      ],
    };
    const result = await processMetaChannelWebhookPayload('whatsapp', payload);
    assert.equal(result.processed, true);
    assert.equal(result.status, 'partial');
    assert.equal(result.processedMessages, 1);
    assert.equal(result.unsupportedEvents, 1);
    const inboxA = await getBusinessMessengerInbox(bizA);
    const conv = inboxA.conversations.find((c) => c.id === `conv_wa_${bizA}_213555000222`);
    assert.equal(conv?.messages.length, 1);
    assert.equal(conv?.messages[0].text, 'Confirm order');
  });

  await t.test('6. Status-only WhatsApp webhook is unsupported and stores nothing', async () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba_3',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: waA },
                statuses: [{ id: 'wamid.status_only', status: 'delivered', recipient_id: '213555000222' }],
              },
            },
          ],
        },
      ],
    };
    const result = await processMetaChannelWebhookPayload('whatsapp', payload);
    assert.equal(result.processed, false);
    assert.equal(result.status, 'unsupported');
    assert.equal(result.processedMessages, 0);
    assert.equal(result.unsupportedEvents, 1);
    assert.ok(result.reason);
    const inboxA = await getBusinessMessengerInbox(bizA);
    const conv = inboxA.conversations.find((c) => c.id === `conv_wa_${bizA}_213555000222`);
    assert.equal(conv?.messages.length, 1);
  });

  await t.test('7. Unknown Instagram and WhatsApp account IDs are unmapped, store nothing, and never claim processed', async () => {
    const igResult = await processMetaChannelWebhookPayload('instagram', {
      object: 'instagram',
      entry: [
        {
          id: 'ig_unknown_merchant',
          messaging: [
            {
              sender: { id: 'igsid_stranger' },
              recipient: { id: 'ig_unknown_merchant' },
              message: { mid: 'ig_mid_unknown', text: 'Who owns this account?' },
            },
          ],
        },
      ],
    });
    assert.equal(igResult.processed, false);
    assert.equal(igResult.status, 'unmapped');
    assert.deepEqual(igResult.unmappedAccounts, ['ig_unknown_merchant']);

    const waResult = await processMetaChannelWebhookPayload('whatsapp', {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'wa_phone_unknown' },
                messages: [
                  {
                    from: '213555999999',
                    id: 'wamid.unknown',
                    timestamp: '1700000030',
                    type: 'text',
                    text: { body: 'Unmapped number' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    assert.equal(waResult.processed, false);
    assert.equal(waResult.status, 'unmapped');
    assert.deepEqual(waResult.unmappedAccounts, ['wa_phone_unknown']);

    const inboxA = await getBusinessMessengerInbox(bizA);
    const inboxB = await getBusinessMessengerInbox(bizB);
    assert.equal(inboxA.conversations.some((c) => c.id.includes('igsid_stranger')), false);
    assert.equal(inboxA.conversations.some((c) => c.id.includes('213555999999')), false);
    assert.equal(inboxB.conversations.some((c) => c.id.includes('igsid_stranger')), false);
    assert.equal(inboxB.conversations.some((c) => c.id.includes('213555999999')), false);
  });

  await t.test('8. Wrong webhook object and echo-only payloads return unsupported with processed=false', async () => {
    const wrong = await processMetaChannelWebhookPayload('instagram', {
      object: 'page',
      entry: [{ id: igA }],
    });
    assert.equal(wrong.processed, false);
    assert.equal(wrong.status, 'unsupported');

    const echo = await processMetaChannelWebhookPayload('instagram', {
      object: 'instagram',
      entry: [
        {
          id: igA,
          messaging: [
            {
              sender: { id: igA },
              recipient: { id: 'igsid_customer_1' },
              message: { mid: 'ig_mid_echo', is_echo: true, text: 'Our own reply' },
            },
          ],
        },
      ],
    });
    assert.equal(echo.processed, false);
    assert.equal(echo.status, 'unsupported');
    assert.equal(echo.ignoredEchoes, 1);
  });
});
