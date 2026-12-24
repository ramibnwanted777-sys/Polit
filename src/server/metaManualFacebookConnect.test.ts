import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getChannelCredentials,
  getSanitizedChannelStatus,
  saveChannelCredentials,
} from './channelAdapters';
import { resetInMemoryServerStoreForTest } from './firestoreRest';
import { connectFacebookPageManually } from './metaChannelOAuth';

test('Manual Facebook Page connection verifies the token with Meta and never fakes success', async (t) => {
  resetInMemoryServerStoreForTest();
  const prevEncSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  t.after(() => {
    if (prevEncSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEncSecret;
  });

  const stamp = Date.now();
  const pageId = '123456789012345';
  const token = 'EAAB_MOCK_MANUAL_PAGE_TOKEN_SECRET_1234567890';
  const ownerUid = `uid_manual_owner_${stamp}`;
  const businessId = `biz_manual_${stamp}`;
  const otherBusinessId = `biz_manual_other_${stamp}`;
  const otherOwnerUid = `uid_manual_other_${stamp}`;

  function setFetchMock(
    mode: 'ok' | 'bad-token' | 'subscribe-denied' | 'page-read-denied' | 'user-token'
  ) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/subscribed_apps')) {
        if (mode === 'subscribe-denied') {
          return new Response(
            JSON.stringify({
              error: { code: 200, message: 'Requires pages_manage_metadata permission.' },
            }),
            { status: 403, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/me?fields=id,name')) {
        if (mode === 'bad-token') {
          return new Response(
            JSON.stringify({
              error: { code: 190, message: 'Error validating access token: Invalid OAuth access token.' },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (mode === 'user-token') {
          return new Response(JSON.stringify({ id: '777777777777777', name: 'Personal User' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ id: pageId, name: 'Manual Facebook Shop' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes(`/${pageId}?fields=id,name`)) {
        if (mode === 'bad-token') {
          return new Response(
            JSON.stringify({
              error: { code: 190, message: 'Error validating access token: Invalid OAuth access token.' },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (mode === 'subscribe-denied') {
          return new Response(JSON.stringify({ id: pageId, name: 'Denied Webhook Shop' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (mode === 'page-read-denied' || mode === 'user-token') {
          return new Response(
            JSON.stringify({
              error: {
                code: 100,
                message:
                  "This endpoint requires the 'pages_read_engagement' permission or the Page Public Content Access feature.",
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ id: pageId, name: 'Manual Facebook Shop' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;
  }

  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await t.test('1. Invalid token is rejected and nothing is saved', async () => {
    setFetchMock('bad-token');
    const res = await connectFacebookPageManually({
      businessId,
      ownerUid,
      pageId,
      accessToken: token,
      accountName: 'Typed Name',
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.equal(res.integration.connected, false);
    assert.equal(await getChannelCredentials(businessId, 'messenger'), undefined);
  });

  await t.test('2. Malformed Page ID or short token is rejected', async () => {
    const badId = await connectFacebookPageManually({
      businessId,
      ownerUid,
      pageId: 'not-a-page-id',
      accessToken: token,
    });
    assert.equal(badId.ok, false);
    assert.equal(badId.status, 400);

    const shortToken = await connectFacebookPageManually({
      businessId,
      ownerUid,
      pageId,
      accessToken: 'short',
    });
    assert.equal(shortToken.ok, false);
    assert.equal(shortToken.status, 400);
  });

  await t.test('3. Webhook subscription refusal returns real error and error status', async () => {
    setFetchMock('subscribe-denied');
    const res = await connectFacebookPageManually({
      businessId,
      ownerUid,
      pageId,
      accessToken: token,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.match(res.error || '', /pages_manage_metadata/i);
    assert.equal(res.integration.connected, false);
    assert.equal(res.integration.webhookVerified, false);
    assert.equal(res.integration.status, 'error');
  });

  await t.test('4. Valid Page and token connect with verified webhook and real name', async () => {
    setFetchMock('ok');
    const res = await connectFacebookPageManually({
      businessId,
      ownerUid,
      pageId,
      accessToken: token,
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, 200);
    assert.equal(res.integration.connected, true);
    assert.equal(res.integration.webhookVerified, true);
    assert.equal(res.integration.accountName, 'Manual Facebook Shop');
    assert.equal(res.integration.pageOrPhoneId, pageId);

    const creds = await getChannelCredentials(businessId, 'messenger');
    assert.equal(creds?.accessToken, token);
    assert.equal(creds?.pageOrPhoneId, pageId);
  });

  await t.test('4b. Page token without pages_read_engagement is verified through /me', async () => {
    setFetchMock('page-read-denied');
    const fallbackBusinessId = `biz_manual_fallback_${stamp}`;
    const res = await connectFacebookPageManually({
      businessId: fallbackBusinessId,
      ownerUid,
      pageId,
      accessToken: token,
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, 200);
    assert.equal(res.integration.connected, true);
    assert.equal(res.integration.webhookVerified, true);
    assert.equal(res.integration.accountName, 'Manual Facebook Shop');
  });

  await t.test('4c. User token is rejected because /me returns another id', async () => {
    setFetchMock('user-token');
    const userTokenBusinessId = `biz_manual_usertoken_${stamp}`;
    const res = await connectFacebookPageManually({
      businessId: userTokenBusinessId,
      ownerUid,
      pageId,
      accessToken: token,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.match(res.error || '', /belongs to/i);
    assert.match(res.error || '', /Personal User/);
    assert.match(res.error || '', /777777777777777/);
    assert.equal(await getChannelCredentials(userTokenBusinessId, 'messenger'), undefined);
  });

  await t.test('5. Another store cannot claim the same Facebook Page', async () => {
    setFetchMock('ok');
    await saveChannelCredentials(otherBusinessId, 'instagram', {
      ownerUid: otherOwnerUid,
      pageOrPhoneId: '999999999999',
      accountName: 'Other shop',
      accessToken: 'EAAB_OTHER_STORE_TOKEN_1234567890',
      webhookVerified: true,
    });

    const conflict = await connectFacebookPageManually({
      businessId: otherBusinessId,
      ownerUid: otherOwnerUid,
      pageId,
      accessToken: token,
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.status, 409);
    assert.match(conflict.error || '', /already connected/i);

    // Owner's own connection stays intact.
    const ownerStatus = await getSanitizedChannelStatus(businessId, 'messenger');
    assert.equal(ownerStatus.connected, true);
    assert.equal(ownerStatus.webhookVerified, true);
  });
});
