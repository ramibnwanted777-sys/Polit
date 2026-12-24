import test from 'node:test';
import assert from 'node:assert/strict';
import {
  claimWebhookEvent,
  completeWebhookEvent,
  saveChannelCredentials,
  setChannelAiAutoReply,
} from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import {
  getBusinessMessengerInbox,
  processMetaMessengerWebhookPayload,
  upsertStoreContext,
} from './messengerService';
import { registerOrUpdateBusiness } from './superAdminSystem';

test('atomic webhook claim allows only one concurrent processing winner', async () => {
  resetInMemoryServerStoreForTest();
  const eventId = `messenger:mid:claim_test_${Date.now()}`;
  const [a, b] = await Promise.all([claimWebhookEvent(eventId), claimWebhookEvent(eventId)]);
  const winners = [a, b].filter((r) => r.claimed);
  const losers = [a, b].filter((r) => !r.claimed);
  assert.equal(winners.length, 1, 'Exactly one execution must claim the event');
  assert.equal(losers.length, 1);
  assert.equal(losers[0].reason, 'in_flight');

  // A fresh claim while in flight is also rejected.
  const third = await claimWebhookEvent(eventId);
  assert.equal(third.claimed, false);

  // After completion, replays are terminal duplicates.
  await completeWebhookEvent(eventId, { status: 'done', replyDelivery: 'sent' });
  const replay = await claimWebhookEvent(eventId);
  assert.equal(replay.claimed, false);
  assert.equal(replay.reason, 'duplicate');
});

test('a failed claim (no reply sent) can be retried; a stale claim can be taken over', async () => {
  resetInMemoryServerStoreForTest();
  const failedId = `messenger:mid:failed_test_${Date.now()}`;
  const first = await claimWebhookEvent(failedId);
  assert.equal(first.claimed, true);
  await completeWebhookEvent(failedId, { status: 'failed', replyDelivery: 'none', note: 'AI down' });
  const retry = await claimWebhookEvent(failedId);
  assert.equal(retry.claimed, true, 'Failed events without a send must be retryable');

  const staleId = `messenger:mid:stale_test_${Date.now()}`;
  const claimStale = await claimWebhookEvent(staleId, { staleMs: 1 });
  assert.equal(claimStale.claimed, true);
  await new Promise((resolve) => setTimeout(resolve, 15));
  const takeover = await claimWebhookEvent(staleId, { staleMs: 1 });
  assert.equal(takeover.claimed, true, 'A crashed execution claim must expire and be retryable');
});

test('concurrent duplicate webhook deliveries process one message and store it once', async () => {
  resetInMemoryServerStoreForTest();
  const prevSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('graph.facebook.com')) {
      return new Response(JSON.stringify({ name: 'Karim Customer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const bizId = `biz_concurrency_${Date.now()}`;
    const pageId = `page_concurrency_${Date.now()}`;
    const uid = `uid_concurrency_${Date.now()}`;
    await registerOrUpdateBusiness({
      id: bizId,
      ownerId: uid,
      ownerEmail: 'concurrency@example.com',
      name: 'Concurrency Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });
    await saveChannelCredentials(bizId, 'messenger', {
      ownerUid: uid,
      pageOrPhoneId: pageId,
      accountName: 'Concurrency Page',
      accessToken: 'EAAB_MOCK_PAGE_TOKEN_CONCURRENCY',
      webhookVerified: true,
    });
    await setChannelAiAutoReply(bizId, 'messenger', false);
    await upsertStoreContext({
      businessId: bizId,
      ownerUid: uid,
      businessName: 'Concurrency Store',
      language: 'ar',
      products: [],
      knowledge: {
        businessId: bizId,
        businessName: 'Concurrency Store',
        description: '',
        contactPhone: '',
        contactEmail: '',
        workingHours: '',
        deliveryPolicy: '',
        returnsPolicy: '',
        refundPolicy: '',
        customInstructions: '',
        supportedLanguages: ['ar', 'fr', 'en'],
        faqs: [],
        updatedAt: new Date().toISOString(),
      },
      updatedAt: new Date().toISOString(),
    });

    const mid = `m_concurrent_${Date.now()}`;
    const payload = {
      object: 'page',
      entry: [
        {
          id: pageId,
          time: Date.now(),
          messaging: [
            {
              sender: { id: 'psid_concurrent_1' },
              recipient: { id: pageId },
              timestamp: Date.now(),
              message: { mid, text: 'سلام، واش كاين؟' },
            },
          ],
        },
      ],
    };

    // Two concurrent Worker executions for the exact same Meta event.
    const [first, second] = await Promise.all([
      processMetaMessengerWebhookPayload(payload),
      processMetaMessengerWebhookPayload(payload),
    ]);
    const totalProcessed = first.processedMessages + second.processedMessages;
    const totalDedup = first.deduplicatedEvents + second.deduplicatedEvents;
    assert.equal(totalProcessed, 1, 'The message must be processed exactly once');
    assert.equal(totalDedup, 1, 'The duplicate delivery must be deduplicated');

    // A later Meta retry must also be deduplicated.
    const retry = await processMetaMessengerWebhookPayload(payload);
    assert.equal(retry.processedMessages, 0);
    assert.equal(retry.deduplicatedEvents, 1);

    const inbox = await getBusinessMessengerInbox(bizId);
    assert.equal(inbox.conversations.length, 1);
    assert.equal(
      inbox.conversations[0].messages.filter((m) => m.senderType === 'customer').length,
      1,
      'Customer message must be stored only once'
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevSecret;
  }
});
