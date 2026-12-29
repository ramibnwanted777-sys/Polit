import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { workerApp } from '../worker/app';
import { setTokenVerifierForTest } from './adminAuth';
import { resetInMemoryServerStoreForTest, setServerDoc } from './firestoreRest';
import { resetPlatformAiForTest } from './platformAiManager';
import { getStoreContext, resetMessengerServiceForTest } from './messengerService';
import { activateSubscriptionManual } from './superAdminSystem';

const META_APP_ID = '123456789012345';
const META_APP_SECRET = 'meta_oauth_journey_test_secret_32chars';
const META_VERIFY_TOKEN = 'meta_oauth_journey_verify_token_1234';

function cookiePair(setCookie: string | null, name: string): string | null {
  if (!setCookie) return null;
  const match = setCookie.match(new RegExp(`(?:^|,\\s*)${name}=([^;,\\s]+)`));
  return match ? `${name}=${match[1]}` : null;
}

function oauthStateFromUrl(url: string): string {
  return new URL(url).searchParams.get('state') || '';
}

test('Fresh merchant self-service Meta OAuth journey for Facebook Page, Instagram Business, and WhatsApp Business with two isolated stores', async (t) => {
  const prevEnc = process.env['API_KEY_ENCRYPTION_SECRET'];
  const prevEnvAppId = process.env['META_APP_ID'];
  const prevEnvSecret = process.env['META_APP_SECRET'];
  const prevEnvVerify = process.env['META_WEBHOOK_VERIFY_TOKEN'];
  delete process.env['META_APP_ID'];
  delete process.env['META_APP_SECRET'];
  delete process.env['META_WEBHOOK_VERIFY_TOKEN'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'meta_merchant_oauth_journey_test_secret_32';

  resetInMemoryServerStoreForTest();
  resetPlatformAiForTest();
  resetMessengerServiceForTest();

  const stamp = Date.now();
  const merchantA = {
    uid: `uid_meta_a_${stamp}`,
    email: `meta_a_${stamp}@example.com`,
    businessId: `biz_meta_a_${stamp}`,
    name: 'Atlas Meta Store',
  };
  const merchantB = {
    uid: `uid_meta_b_${stamp}`,
    email: `meta_b_${stamp}@example.com`,
    businessId: `biz_meta_b_${stamp}`,
    name: 'Sahara Meta Store',
  };

  const accounts = {
    A: {
      pageId: 'page_A_meta',
      pageName: 'Atlas Page A',
      pageToken: 'page-token-A-secret',
      igId: 'ig_A_meta',
      igUsername: 'atlas_ig',
      waPhoneId: 'wa_phone_A_meta',
      waWabaId: 'waba_A_meta',
      waNumber: '+213555000001',
      waName: 'Atlas WhatsApp',
      userToken: 'meta-user-token-A-secret',
    },
    B: {
      pageId: 'page_B_meta',
      pageName: 'Sahara Page B',
      pageToken: 'page-token-B-secret',
      igId: 'ig_B_meta',
      igUsername: 'sahara_ig',
      waPhoneId: 'wa_phone_B_meta',
      waWabaId: 'waba_B_meta',
      waNumber: '+213555000002',
      waName: 'Sahara WhatsApp',
      userToken: 'meta-user-token-B-secret',
    },
  };

  setTokenVerifierForTest(async (authHeader) => {
    const token = (authHeader || '').replace(/^Bearer\s+/i, '').trim();
    if (token === 'merchant-a-token') {
      return { ok: true, user: { uid: merchantA.uid, email: merchantA.email, emailVerified: true, idToken: token } };
    }
    if (token === 'merchant-b-token') {
      return { ok: true, user: { uid: merchantB.uid, email: merchantB.email, emailVerified: true, idToken: token } };
    }
    if (token === 'super-admin-token') {
      return {
        ok: true,
        user: { uid: 'uid_super_meta_journey', email: 'ramimc679@gmail.com', emailVerified: true, idToken: token },
      };
    }
    return { ok: false, status: 401, error: 'Unauthenticated test token.' };
  });

  const originalFetch = globalThis.fetch;
  const graphRequests: string[] = [];
  let forceConflictForB = false;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes('graph.facebook.com')) {
      return originalFetch(input, init);
    }
    graphRequests.push(`${init?.method || 'GET'} ${url}`);
    const bodyText = typeof init?.body === 'string' ? init.body : '';

    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    if (url.includes('/oauth/access_token')) {
      if (url.includes('fb_exchange_token') || bodyText.includes('fb_exchange_token')) {
        const match = bodyText.match(/fb_exchange_token=([^&]+)/);
        const token = match ? decodeURIComponent(match[1]) : accounts.A.userToken;
        return json({ access_token: token.replace('short-', 'long-') });
      }
      const codeMatch = bodyText.match(/code=([^&]+)/);
      const code = codeMatch ? decodeURIComponent(codeMatch[1]) : '';
      const who = code.includes(merchantB.uid) || code.includes('conflict') ? 'B' : 'A';
      const shortToken = code.includes('declined')
        ? `short-token-declined-${who}`
        : `short-${accounts[who].userToken}`;
      return json({ access_token: shortToken });
    }

    const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization || '');
    const bearer = auth.replace(/^Bearer\s+/i, '');
    const isBToken = bearer.includes('B') || bearer.includes('conflict');
    const isDeclined = bearer.includes('declined');
    const who: 'A' | 'B' = isBToken ? 'B' : 'A';
    const data = accounts[who];

    if (url.includes('/me/permissions')) {
      if (isDeclined) {
        return json({
          data: [
            { permission: 'pages_show_list', status: 'granted' },
            { permission: 'pages_read_engagement', status: 'granted' },
            { permission: 'instagram_basic', status: 'granted' },
            { permission: 'instagram_manage_messages', status: 'declined' },
            { permission: 'pages_manage_metadata', status: 'granted' },
          ],
        });
      }
      return json({
        data: [
          'pages_show_list',
          'pages_messaging',
          'pages_manage_metadata',
          'pages_read_engagement',
          'instagram_basic',
          'instagram_manage_messages',
          'business_management',
          'whatsapp_business_management',
          'whatsapp_business_messaging',
        ].map((permission) => ({ permission, status: 'granted' })),
      });
    }

    if (url.includes('/me/accounts')) {
      const pages = [
        {
          id: data.pageId,
          name: data.pageName,
          category: 'Retail',
          access_token: data.pageToken,
          tasks: ['MANAGE', 'MESSAGING'],
          instagram_business_account: {
            id: data.igId,
            username: data.igUsername,
            name: data.pageName,
          },
        },
      ];
      if (who === 'B' && forceConflictForB) {
        return json({
          data: [
            {
              id: accounts.A.pageId,
              name: accounts.A.pageName,
              category: 'Retail',
              access_token: accounts.A.pageToken,
              tasks: ['MANAGE', 'MESSAGING'],
            },
          ],
        });
      }
      return json({ data: pages });
    }

    if (url.includes('/me/businesses')) {
      return json({
        data: [
          {
            id: `business_${who}`,
            name: `Business ${who}`,
            owned_whatsapp_business_accounts: [
              {
                id: data.waWabaId,
                name: `WABA ${who}`,
                phone_numbers: [
                  {
                    id: data.waPhoneId,
                    display_phone_number: data.waNumber,
                    verified_name: data.waName,
                    quality_rating: 'GREEN',
                  },
                ],
              },
            ],
          },
        ],
      });
    }

    if (url.includes('/subscribed_apps')) {
      return json({ success: true });
    }

    if (url.includes(`/${data.pageId}?fields=id,name`) || url.includes(`/${data.igId}?fields=name,username`)) {
      return json({ id: data.pageId, name: data.pageName, username: data.igUsername });
    }

    if (url.includes(`/${data.waPhoneId}?fields=`)) {
      return json({
        display_phone_number: data.waNumber,
        verified_name: data.waName,
        quality_rating: 'GREEN',
      });
    }

    if (url.includes('/messages') && init?.method === 'POST') {
      return json({ message_id: `msg_${who}_1`, messages: [{ id: `msg_${who}_1` }] });
    }

    return json({ error: { code: 100, message: `Unhandled mocked Graph request: ${url}` } }, 400);
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    setTokenVerifierForTest(null);
    resetMessengerServiceForTest();
    resetPlatformAiForTest();
    resetInMemoryServerStoreForTest();
    if (prevEnc === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEnc;
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    restore('META_APP_ID', prevEnvAppId);
    restore('META_APP_SECRET', prevEnvSecret);
    restore('META_WEBHOOK_VERIFY_TOKEN', prevEnvVerify);
  });

  const headersA = { Authorization: 'Bearer merchant-a-token', 'Content-Type': 'application/json' };
  const headersB = { Authorization: 'Bearer merchant-b-token', 'Content-Type': 'application/json' };
  const headersSuper = { Authorization: 'Bearer super-admin-token', 'Content-Type': 'application/json' };

  const knowledgeFor = (m: typeof merchantA, suffix: string) => ({
    businessId: m.businessId,
    businessName: `${m.name}${suffix}`,
    description: `${m.name}${suffix} description`,
    contactPhone: '+213555019999',
    contactEmail: m.email,
    workingHours: '09:00-18:00',
    deliveryPolicy: 'Home delivery',
    returnsPolicy: '7 days',
    refundPolicy: 'Original condition',
    customInstructions: '',
    supportedLanguages: ['ar', 'en'],
    faqs: [{ id: `faq_${suffix}`, question: 'Delivery?', answer: 'Available' }],
    updatedAt: new Date().toISOString(),
  });

  async function registerAndOnboardMerchant(
    m: typeof merchantA,
    headers: Record<string, string>,
    originalName: string
  ) {
    const userRes = await workerApp.request('http://localhost/api/sync/user', {
      method: 'POST',
      headers,
      body: JSON.stringify({ displayName: originalName, preferredLanguage: 'ar' }),
    });
    assert.equal(userRes.status, 200);
    const bizRes = await workerApp.request('http://localhost/api/sync/business', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: m.businessId,
        ownerId: m.uid,
        ownerEmail: m.email,
        name: originalName,
        category: 'Retail Store',
        description: 'Fresh self-service onboarding',
        language: 'ar',
        currency: 'DZD',
      }),
    });
    assert.equal(bizRes.status, 200);
    const ctxRes = await workerApp.request('http://localhost/api/sync/store-context', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        businessId: m.businessId,
        businessName: originalName,
        language: 'ar',
        products: [],
        knowledge: knowledgeFor(m, ''),
        deliveryAreas: [{ name: 'Algiers', fee: 500, estimatedDays: '1-2' }],
      }),
    });
    assert.equal(ctxRes.status, 200);

    // Test setup: new stores start on pending_payment by design. Activate the plan
    // as a Super Admin would, so channel connection tests cover paid features.
    await activateSubscriptionManual({
      businessId: m.businessId,
      businessName: m.name,
      ownerEmail: m.email,
      planId: 'pro',
      durationDays: 30,
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'uid_super_meta_journey',
    });

    // Merchant edits their own store information without any Super Admin action.
    const editRes = await workerApp.request('http://localhost/api/sync/business', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: m.businessId,
        ownerId: m.uid,
        ownerEmail: m.email,
        name: m.name,
        category: 'Retail Store',
        description: `${m.name} edited by owner`,
        language: 'en',
        currency: 'DZD',
      }),
    });
    assert.equal(editRes.status, 200);
    const editCtx = await workerApp.request('http://localhost/api/sync/store-context', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        businessId: m.businessId,
        businessName: m.name,
        language: 'en',
        products: [],
        knowledge: knowledgeFor(m, ' Edited'),
        deliveryAreas: [{ name: 'Oran', fee: 800, estimatedDays: '2-3' }],
      }),
    });
    assert.equal(editCtx.status, 200);
    const stored = await getStoreContext(m.businessId);
    assert.equal(stored?.businessName, m.name);
    assert.match(stored?.knowledge?.description || '', /Edited description/);
    assert.match(stored?.knowledge?.businessName || '', /Edited/);
  }

  await t.test('1. Fresh merchants register, onboard, and edit their own store without Super Admin', async () => {
    await registerAndOnboardMerchant(merchantA, headersA, 'Fresh Atlas Store');
    await registerAndOnboardMerchant(merchantB, headersB, 'Fresh Sahara Store');

    const dir = await workerApp.request('http://localhost/api/admin/businesses', {
      headers: headersSuper,
    });
    assert.equal(dir.status, 200);
    const json = (await dir.json()) as { businesses: Array<{ id: string; ownerId: string; name: string }> };
    assert.equal(json.businesses.find((b) => b.id === merchantA.businessId)?.ownerId, merchantA.uid);
    assert.equal(json.businesses.find((b) => b.id === merchantB.businessId)?.ownerId, merchantB.uid);
  });

  await t.test('2. Platform Meta setup is one-time for Super Admin; merchant sees exact blocker and never enters App ID/Secret', async () => {
    const before = await workerApp.request(
      `http://localhost/api/integrations/meta/oauth/url?businessId=${merchantA.businessId}&channel=messenger`,
      { headers: headersA }
    );
    assert.equal(before.status, 400);
    const beforeJson = (await before.json()) as { ok: boolean; blockerCode?: string; error: string };
    assert.equal(beforeJson.blockerCode, 'platform_meta_not_configured');
    assert.match(beforeJson.error, /Meta App setup is incomplete/i);
    assert.match(beforeJson.error, /Store Meta App Settings/i);

    const merchantCannotSaveConfig = await workerApp.request('http://localhost/api/admin/meta/config', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ appId: META_APP_ID, appSecret: META_APP_SECRET }),
    });
    assert.equal(merchantCannotSaveConfig.status, 403);

    const saveConfig = await workerApp.request('http://localhost/api/admin/meta/config', {
      method: 'POST',
      headers: headersSuper,
      body: JSON.stringify({
        appId: META_APP_ID,
        appSecret: META_APP_SECRET,
        webhookVerifyToken: META_VERIFY_TOKEN,
        graphApiVersion: 'v21.0',
      }),
    });
    assert.equal(saveConfig.status, 200);
    const saved = (await saveConfig.json()) as { ok: boolean; config: { configStatus: string } };
    assert.equal(saved.ok, true);
    assert.equal(saved.config.configStatus, 'configured');

    // Manual token connection must not be available.
    const manualConnect = await workerApp.request('http://localhost/api/integrations/instagram/connect', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ businessId: merchantA.businessId, accessToken: 'x', pageOrPhoneId: 'y' }),
    });
    assert.equal(manualConnect.status, 410);
  });

  async function runOAuth(
    merchant: typeof merchantA,
    headers: Record<string, string>,
    channel: 'messenger' | 'instagram' | 'whatsapp',
    options: { expectDenied?: boolean; codePrefix?: string } = {}
  ): Promise<{ sessionCookie: string | null; accounts: Array<{ id: string; name: string }> }> {
    const urlRes = await workerApp.request(
      `http://localhost/api/integrations/meta/oauth/url?businessId=${merchant.businessId}&channel=${channel}`,
      { headers }
    );
    assert.equal(urlRes.status, 200, await urlRes.clone().text());
    const urlJson = (await urlRes.json()) as { ok: boolean; url: string; scopes: string[]; channel: string };
    assert.equal(urlJson.ok, true);
    assert.equal(urlJson.channel, channel);
    const state = oauthStateFromUrl(urlJson.url);
    assert.ok(state.length >= 32);
    const nonceCookie = cookiePair(urlRes.headers.get('set-cookie'), 'oauth_state_nonce');
    assert.ok(nonceCookie);

    const callback = await workerApp.request(
      `http://localhost/auth/callback?code=${encodeURIComponent(
        `${options.codePrefix || 'code'}_${merchant.uid}_${channel}`
      )}&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: nonceCookie || '' } }
    );
    const callbackHtml = await callback.text();

    if (options.expectDenied) {
      assert.equal(callback.status, 400);
      assert.match(callbackHtml, /instagram_manage_messages/);
      assert.match(callbackHtml, /OAUTH_AUTH_ERROR/);
      assert.equal(callback.headers.get('set-cookie')?.includes('meta_oauth_session=') || false, false);
      return { sessionCookie: null, accounts: [] };
    }

    assert.equal(callback.status, 200, callbackHtml);
    assert.match(callbackHtml, /OAUTH_AUTH_SUCCESS/);
    const sessionCookie = cookiePair(callback.headers.get('set-cookie'), 'meta_oauth_session');
    assert.ok(sessionCookie);

    const accountsRes = await workerApp.request(
      `http://localhost/api/integrations/meta/oauth/accounts?businessId=${merchant.businessId}&channel=${channel}`,
      { headers: { ...headers, Cookie: sessionCookie || '' } }
    );
    assert.equal(accountsRes.status, 200, await accountsRes.clone().text());
    const accountsText = await accountsRes.clone().text();
    for (const secret of [
      accounts.A.pageToken,
      accounts.B.pageToken,
      accounts.A.userToken,
      accounts.B.userToken,
      META_APP_SECRET,
    ]) {
      assert.equal(accountsText.includes(secret), false, 'Account picker response must never include tokens or app secret');
    }
    const accountsJson = (await accountsRes.json()) as {
      ok: boolean;
      accounts: Array<{ id: string; name: string; channel: string; canMessage: boolean }>;
      permissions: Array<{ name: string; status: string }>;
    };
    assert.equal(accountsJson.ok, true);
    assert.ok(accountsJson.accounts.length >= 1);
    assert.ok(accountsJson.accounts.every((a) => a.channel === channel));
    assert.ok(accountsJson.permissions.length > 0);
    assert.ok(accountsJson.permissions.every((p) => p.status === 'granted'));
    return { sessionCookie, accounts: accountsJson.accounts };
  }

  async function selectAccount(
    merchant: typeof merchantA,
    headers: Record<string, string>,
    channel: 'messenger' | 'instagram' | 'whatsapp',
    accountId: string,
    sessionCookie: string
  ) {
    return workerApp.request('http://localhost/api/integrations/meta/oauth/select-account', {
      method: 'POST',
      headers: { ...headers, Cookie: sessionCookie },
      body: JSON.stringify({ businessId: merchant.businessId, channel, accountId }),
    });
  }

  await t.test('3. Merchant A connects own Facebook Page, Instagram, and WhatsApp through Meta OAuth', async () => {
    const dataA = accounts.A;
    const seededAt = new Date().toISOString();
    for (const [merchant, psid] of [
      [merchantA, 'psid_merchant_a'],
      [merchantB, 'psid_merchant_b'],
    ] as const) {
      await setServerDoc('messengerInboxes', merchant.businessId, {
        businessId: merchant.businessId,
        customers: [],
        conversations: [
          {
            id: `conv_messenger_${merchant.businessId}_${psid}`,
            businessId: merchant.businessId,
            customerId: `cust_${psid}`,
            customerName: 'Seed Customer',
            externalParticipantId: psid,
            channel: 'messenger',
            status: 'open',
            priority: 'normal',
            aiPaused: false,
            unreadCount: 0,
            lastMessage: 'Hello',
            tags: ['messenger'],
            messages: [],
            createdAt: seededAt,
            updatedAt: seededAt,
          },
        ],
        updatedAt: seededAt,
      });
    }

    // Messenger
    const msgOAuth = await runOAuth(merchantA, headersA, 'messenger');
    assert.deepEqual(msgOAuth.accounts.map((a) => a.id), [dataA.pageId]);
    const msgSelect = await selectAccount(merchantA, headersA, 'messenger', dataA.pageId, msgOAuth.sessionCookie);
    assert.equal(msgSelect.status, 200, await msgSelect.clone().text());
    const msgJson = (await msgSelect.json()) as {
      ok: boolean;
      integration: { status: string; accountName: string; webhookVerified: boolean; pageOrPhoneId: string };
      test?: { ok: boolean; delivered: boolean; externalMessageId?: string };
    };
    assert.equal(msgJson.ok, true);
    assert.equal(msgJson.integration.status, 'connected');
    assert.equal(msgJson.integration.accountName, dataA.pageName);
    assert.equal(msgJson.integration.webhookVerified, true);
    assert.equal(msgJson.integration.pageOrPhoneId, dataA.pageId);
    assert.equal(msgJson.test?.ok, true, 'selecting the Page sends a real Messenger test message');
    assert.equal(msgJson.test?.delivered, true);
    assert.match(msgJson.test?.externalMessageId || '', /^msg_/);

    // Instagram
    const igUrl = await workerApp.request(
      `http://localhost/api/integrations/meta/oauth/url?businessId=${merchantA.businessId}&channel=instagram`,
      { headers: headersA }
    );
    const igUrlJson = (await igUrl.json()) as { url: string; scopes: string[] };
    const askedScopes = new URL(igUrlJson.url).searchParams.get('scope') || '';
    assert.match(askedScopes, /instagram_basic/);
    assert.match(askedScopes, /instagram_manage_messages/);
    assert.match(askedScopes, /pages_manage_metadata/);

    const igOAuth = await runOAuth(merchantA, headersA, 'instagram');
    assert.deepEqual(igOAuth.accounts.map((a) => a.id), [dataA.igId]);
    const igSelect = await selectAccount(merchantA, headersA, 'instagram', dataA.igId, igOAuth.sessionCookie);
    assert.equal(igSelect.status, 200, await igSelect.clone().text());
    const igJson = (await igSelect.json()) as {
      ok: boolean;
      integration: { status: string; accountName: string; webhookVerified: boolean };
    };
    assert.equal(igJson.ok, true);
    assert.equal(igJson.integration.status, 'connected');
    assert.match(igJson.integration.accountName, /atlas_ig/);
    assert.equal(igJson.integration.webhookVerified, true);

    // WhatsApp
    const waUrl = await workerApp.request(
      `http://localhost/api/integrations/meta/oauth/url?businessId=${merchantA.businessId}&channel=whatsapp`,
      { headers: headersA }
    );
    const waUrlJson = (await waUrl.json()) as { url: string };
    assert.match(new URL(waUrlJson.url).searchParams.get('scope') || '', /whatsapp_business_messaging/);
    const waOAuth = await runOAuth(merchantA, headersA, 'whatsapp');
    assert.deepEqual(waOAuth.accounts.map((a) => a.id), [dataA.waPhoneId]);
    const waSelect = await selectAccount(merchantA, headersA, 'whatsapp', dataA.waPhoneId, waOAuth.sessionCookie);
    assert.equal(waSelect.status, 200, await waSelect.clone().text());
    const waJson = (await waSelect.json()) as {
      ok: boolean;
      integration: { status: string; accountName: string; webhookVerified: boolean; pageOrPhoneId: string };
    };
    assert.equal(waJson.ok, true);
    assert.equal(waJson.integration.status, 'connected');
    assert.equal(waJson.integration.accountName, dataA.waName);
    assert.equal(waJson.integration.webhookVerified, true);
    assert.equal(waJson.integration.pageOrPhoneId, dataA.waPhoneId);

    // Real status view shows all three connected with no token exposure.
    const statusRes = await workerApp.request(
      `http://localhost/api/integrations/channels/${merchantA.businessId}`,
      { headers: headersA }
    );
    assert.equal(statusRes.status, 200);
    const statusText = await statusRes.clone().text();
    assert.equal(statusText.includes(dataA.pageToken), false);
    assert.equal(statusText.includes(dataA.userToken), false);
    const statusJson = (await statusRes.json()) as {
      channels: Array<{ channel: string; status: string; connected: boolean }>;
    };
    assert.equal(statusJson.channels.find((c) => c.channel === 'messenger')?.status, 'connected');
    assert.equal(statusJson.channels.find((c) => c.channel === 'instagram')?.status, 'connected');
    assert.equal(statusJson.channels.find((c) => c.channel === 'whatsapp')?.status, 'connected');
    assert.ok(statusJson.channels.every((c) => c.connected));
  });

  await t.test('4. Merchant A can test, reconnect, toggle AI, disconnect, and reconnect without admin help', async () => {
    const dataA = accounts.A;

    const testMsg = await workerApp.request('http://localhost/api/integrations/messenger/test', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ businessId: merchantA.businessId }),
    });
    assert.equal(testMsg.status, 200);

    const testIg = await workerApp.request('http://localhost/api/integrations/instagram/test', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ businessId: merchantA.businessId }),
    });
    assert.equal(testIg.status, 200);

    const testWa = await workerApp.request('http://localhost/api/integrations/whatsapp/test', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ businessId: merchantA.businessId }),
    });
    assert.equal(testWa.status, 200);

    // Reconnect Messenger to a fresh token; connection remains real and single.
    const reconnectOAuth = await runOAuth(merchantA, headersA, 'messenger', { codePrefix: 'reconnect' });
    const reconnectSelect = await selectAccount(
      merchantA,
      headersA,
      'messenger',
      reconnectOAuth.accounts[0].id,
      reconnectOAuth.sessionCookie || ''
    );
    assert.equal(reconnectSelect.status, 200);

    const aiToggle = await workerApp.request('http://localhost/api/integrations/instagram/ai-toggle', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ businessId: merchantA.businessId, enabled: false }),
    });
    assert.equal(aiToggle.status, 200);
    const aiToggleJson = (await aiToggle.json()) as { integration: { aiAutoReplyEnabled: boolean } };
    assert.equal(aiToggleJson.integration.aiAutoReplyEnabled, false);

    const disconnectIg = await workerApp.request('http://localhost/api/integrations/instagram/disconnect', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ businessId: merchantA.businessId }),
    });
    assert.equal(disconnectIg.status, 200);
    const disconnectJson = (await disconnectIg.json()) as { integration: { status: string; accountName: string } };
    assert.equal(disconnectJson.integration.status, 'disconnected');
    assert.equal(disconnectJson.integration.accountName, '');

    const testAfterDisconnect = await workerApp.request('http://localhost/api/integrations/instagram/test', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ businessId: merchantA.businessId }),
    });
    assert.equal(testAfterDisconnect.status, 400);

    // Reconnect Instagram after disconnect.
    const igAgain = await runOAuth(merchantA, headersA, 'instagram', { codePrefix: 'reconnect' });
    const igAgainSelect = await selectAccount(
      merchantA,
      headersA,
      'instagram',
      dataA.igId,
      igAgain.sessionCookie || ''
    );
    assert.equal(igAgainSelect.status, 200);
  });

  await t.test('5. Merchant B is fully isolated and can connect only own accounts; conflict and denied permissions are honest', async () => {
    // B cannot read A's channel status or store resources.
    const readA = await workerApp.request(
      `http://localhost/api/integrations/channels/${merchantA.businessId}`,
      { headers: headersB }
    );
    assert.equal(readA.status, 403);
    const oauthA = await workerApp.request(
      `http://localhost/api/integrations/meta/oauth/url?businessId=${merchantA.businessId}&channel=messenger`,
      { headers: headersB }
    );
    assert.equal(oauthA.status, 403);

    const dataB = accounts.B;
    const bMsg = await runOAuth(merchantB, headersB, 'messenger');
    assert.deepEqual(bMsg.accounts.map((a) => a.id), [dataB.pageId]);

    // B cannot reuse A's session cookie for its own store.
    const aOAuth = await runOAuth(merchantA, headersA, 'instagram', { codePrefix: 'isolation' });
    const crossSession = await workerApp.request(
      `http://localhost/api/integrations/meta/oauth/accounts?businessId=${merchantB.businessId}&channel=instagram`,
      { headers: { ...headersB, Cookie: aOAuth.sessionCookie || '' } }
    );
    assert.equal(crossSession.status, 404);
    const crossSelect = await workerApp.request('http://localhost/api/integrations/meta/oauth/select-account', {
      method: 'POST',
      headers: { ...headersB, Cookie: aOAuth.sessionCookie || '' },
      body: JSON.stringify({
        businessId: merchantB.businessId,
        channel: 'instagram',
        accountId: accounts.A.igId,
      }),
    });
    assert.equal(crossSelect.status, 400);

    const bMsgSelect = await selectAccount(merchantB, headersB, 'messenger', dataB.pageId, bMsg.sessionCookie || '');
    assert.equal(bMsgSelect.status, 200);
    const bIgOAuth = await runOAuth(merchantB, headersB, 'instagram');
    const bIgSelect = await selectAccount(merchantB, headersB, 'instagram', dataB.igId, bIgOAuth.sessionCookie || '');
    assert.equal(bIgSelect.status, 200);
    const bWaOAuth = await runOAuth(merchantB, headersB, 'whatsapp');
    const bWaSelect = await selectAccount(merchantB, headersB, 'whatsapp', dataB.waPhoneId, bWaOAuth.sessionCookie || '');
    assert.equal(bWaSelect.status, 200);

    // B's status has B data only; A's has A data only.
    const statusBRes = await workerApp.request(
      `http://localhost/api/integrations/channels/${merchantB.businessId}`,
      { headers: headersB }
    );
    const statusBText = await statusBRes.text();
    assert.equal(statusBText.includes(dataB.pageName), true);
    assert.equal(statusBText.includes(dataB.waName), true);
    assert.equal(statusBText.includes(accounts.A.pageName), false);
    assert.equal(statusBText.includes(accounts.A.waName), false);

    const statusARes = await workerApp.request(
      `http://localhost/api/integrations/channels/${merchantA.businessId}`,
      { headers: headersA }
    );
    const statusAText = await statusARes.text();
    assert.equal(statusAText.includes(accounts.A.pageName), true);
    assert.equal(statusAText.includes(accounts.B.pageName), false);

    // Another merchant cannot claim A's already-connected Page ID.
    forceConflictForB = true;
    const conflictOAuth = await runOAuth(merchantB, headersB, 'messenger', { codePrefix: 'conflict' });
    const conflictSelect = await selectAccount(
      merchantB,
      headersB,
      'messenger',
      accounts.A.pageId,
      conflictOAuth.sessionCookie || ''
    );
    assert.equal(conflictSelect.status, 409);
    const conflictJson = (await conflictSelect.json()) as { error: string };
    assert.match(conflictJson.error, /already connected/i);
    forceConflictForB = false;

    // Declined Meta permission blocks connection with exact reason, no fake success.
    const deniedOAuth = await runOAuth(merchantA, headersA, 'instagram', {
      expectDenied: true,
      codePrefix: 'declined',
    });
    assert.equal(deniedOAuth.sessionCookie, null);
    assert.equal(deniedOAuth.accounts.length, 0);
  });

  await t.test('6. Instagram and WhatsApp webhooks verify HMAC signatures and send endpoints use the right Graph paths', async () => {
    for (const channel of ['instagram', 'whatsapp'] as const) {
      const payload = JSON.stringify({ object: channel === 'instagram' ? 'instagram' : 'whatsapp_business_account', entry: [] });
      const sig = crypto.createHmac('sha256', META_APP_SECRET).update(payload).digest('hex');
      const bad = await workerApp.request(`http://localhost/api/webhooks/${channel}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=deadbeef' },
        body: payload,
      });
      assert.equal(bad.status, 401, await bad.clone().text());
      const good = await workerApp.request(`http://localhost/api/webhooks/${channel}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` },
        body: payload,
      });
      assert.equal(good.status, 200);
    }

    const graphBefore = graphRequests.length;
    const sendIg = await workerApp.request('http://localhost/api/integrations/instagram/send', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        businessId: merchantA.businessId,
        recipientId: 'customer_ig_1',
        text: 'Hello from Instagram',
      }),
    });
    assert.equal(sendIg.status, 200, await sendIg.clone().text());
    const sendWa = await workerApp.request('http://localhost/api/integrations/whatsapp/send', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        businessId: merchantA.businessId,
        recipientId: '+213555001234',
        text: 'Hello from WhatsApp',
      }),
    });
    assert.equal(sendWa.status, 200, await sendWa.clone().text());
    const recent = graphRequests.slice(graphBefore);
    assert.ok(recent.some((r) => r.includes(`/${accounts.A.igId}/messages`)));
    assert.ok(recent.some((r) => r.includes(`/${accounts.A.waPhoneId}/messages`)));

    // B cannot send via A's store.
    const crossSend = await workerApp.request('http://localhost/api/integrations/instagram/send', {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({
        businessId: merchantA.businessId,
        recipientId: 'customer_ig_1',
        text: 'Should fail',
      }),
    });
    assert.equal(crossSend.status, 403);
  });
});
