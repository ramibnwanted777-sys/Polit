import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  classifyMetaApiError,
  disconnectChannelCredentials,
  findConnectionByPageId,
  getChannelCredentials,
  getSanitizedChannelStatus,
  listSanitizedChannelStatuses,
  saveChannelCredentials,
  setChannelAiAutoReply,
  verifyMetaWebhookSignature,
} from './channelAdapters';
import { encryptSecret } from './cryptoVault';
import {
  enableInMemoryServerStoreForTest,
  getServerDoc,
  resetInMemoryServerStoreForTest,
} from './firestoreRest';
import {
  classifyPlatformMetaError,
  getEffectiveMetaCredentials,
  getSanitizedMetaConfig,
  saveMetaPlatformConfig,
  testMetaPlatformConnection,
  verifyMetaAppCredentials,
} from './metaConfigManager';
import { listMessengerStoreSummaries } from './metaDiagnostics';
import {
  consumeOAuthState,
  createOAuthState,
  createPendingPageSession,
  deletePendingPageSession,
  getPendingPageSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
} from './metaOAuth';
import {
  getBusinessMessengerInbox,
  processMetaMessengerWebhookPayload,
  recordAndSendMessengerReply,
  setMessengerConversationAiPaused,
  upsertStoreContext,
} from './messengerService';
import { getAdminAuditLogs, registerOrUpdateBusiness, verifyStoreOwnership } from './superAdminSystem';

test('Facebook Messenger Integration Security, OAuth, Webhook & Send API Suite', async (t) => {
  resetInMemoryServerStoreForTest();
  const prevEncSecret = process.env['API_KEY_ENCRYPTION_SECRET'];
  process.env['API_KEY_ENCRYPTION_SECRET'] = 'test_encryption_secret_min_32_chars_long';
  t.after(() => {
    if (prevEncSecret === undefined) delete process.env['API_KEY_ENCRYPTION_SECRET'];
    else process.env['API_KEY_ENCRYPTION_SECRET'] = prevEncSecret;
  });

  const testUidA = `uid_owner_a_${Date.now()}`;
  const testUidB = `uid_owner_b_${Date.now()}`;
  const testBizId = `biz_msg_test_${Date.now()}`;
  const testPageId = `page_${Date.now()}`;
  const secretPageToken = 'EAAB_MOCK_SECRET_PAGE_TOKEN_DO_NOT_LEAK_12345';
  const appSecret = 'meta_test_app_secret_987654321';

  await t.test('1. OAuth state/nonce CSRF protection & origin check', async () => {
    const prevAppUrl = process.env['APP_URL'];
    process.env['APP_URL'] = 'https://ais-dev-example.run.app/';

    try {
      assert.equal(
        getRedirectUri('/auth/callback'),
        'https://ais-dev-example.run.app/auth/callback'
      );
      assert.equal(isAllowedRequestOrigin('https://ais-dev-example.run.app'), true);
      assert.equal(isAllowedRequestOrigin('https://evil.attacker.com'), false);

      const { state, nonce } = await createOAuthState({
        businessId: testBizId,
        ownerUid: testUidA,
      });

      // Wrong nonce must fail & consume single-use state
      const wrong = await consumeOAuthState(state, 'wrong_nonce_value');
      assert.equal(wrong.valid, false);

      // Reusing consumed state with real nonce must also fail
      const replay = await consumeOAuthState(state, nonce);
      assert.equal(replay.valid, false);

      // Fresh valid state + nonce succeeds once
      const fresh = await createOAuthState({ businessId: testBizId, ownerUid: testUidA });
      const ok = await consumeOAuthState(fresh.state, fresh.nonce);
      assert.equal(ok.valid, true);
      if (ok.valid) {
        assert.equal(ok.businessId, testBizId);
        assert.equal(ok.ownerUid, testUidA);
      }

      const html = renderOAuthCallbackHtml(true);
      assert.ok(html.includes('OAUTH_AUTH_SUCCESS'));
      assert.ok(html.includes('window.location.origin'));
      assert.equal(html.includes(secretPageToken), false);
    } finally {
      if (prevAppUrl === undefined) delete process.env['APP_URL'];
      else process.env['APP_URL'] = prevAppUrl;
    }
  });

  await t.test('2. Pending Page OAuth session keeps Page tokens encrypted', async () => {
    const sid = await createPendingPageSession({
      businessId: testBizId,
      ownerUid: testUidA,
      pages: [
        {
          id: testPageId,
          name: 'Test Boutique Page',
          category: 'Shopping & Retail',
          encryptedAccessToken: await encryptSecret(secretPageToken),
        },
      ],
    });
    const session = await getPendingPageSession(sid);
    assert.ok(session);
    assert.equal(session.pages[0].name, 'Test Boutique Page');
    assert.notEqual(session.pages[0].encryptedAccessToken.ciphertext, secretPageToken);
    await deletePendingPageSession(sid);
    assert.equal(await getPendingPageSession(sid), null);
  });

  await t.test('3. Store ownership enforcement blocks cross-store access', async () => {
    await registerOrUpdateBusiness({
      id: testBizId,
      ownerId: testUidA,
      ownerEmail: 'owner-a@example.com',
      name: 'Owner A Store',
      category: 'Retail',
      language: 'ar',
      currency: 'DZD',
    });

    const ownerCheck = await verifyStoreOwnership({ businessId: testBizId, uid: testUidA });
    assert.equal(ownerCheck.ok, true);

    const intruderCheck = await verifyStoreOwnership({ businessId: testBizId, uid: testUidB });
    assert.equal(intruderCheck.ok, false);
    assert.equal(intruderCheck.status, 403);
  });

  await t.test('4. Token encryption at rest & sanitized status responses + per-business channel isolation', async () => {
    await saveChannelCredentials(testBizId, 'messenger', {
      ownerUid: testUidA,
      pageOrPhoneId: testPageId,
      accountName: 'Test Boutique Page',
      accessToken: secretPageToken,
      webhookVerified: true,
    });

    const otherBizId = `biz_other_iso_${Date.now()}`;
    await saveChannelCredentials(otherBizId, 'instagram', {
      ownerUid: testUidB,
      pageOrPhoneId: 'ig_other_999',
      accountName: 'Other Store IG',
      accessToken: 'IG_SECRET_SHOULD_NOT_APPEAR_FOR_BIZ_A',
      webhookVerified: true,
    });

    // Verify stored Firestore record does not store plaintext Page access token
    const storedDoc = await getServerDoc('channelConnections', `${testBizId}:messenger`);
    const storedRaw = JSON.stringify(storedDoc);
    assert.equal(storedRaw.includes(secretPageToken), false, 'Plaintext token must never appear in stored record');

    // Verify sanitized status omits token fields completely
    const status = await getSanitizedChannelStatus(testBizId, 'messenger');
    assert.equal(status.connected, true);
    assert.equal(status.accountName, 'Test Boutique Page');
    assert.equal(status.pageOrPhoneId, testPageId);
    assert.equal(JSON.stringify(status).includes(secretPageToken), false);

    // Verify listSanitizedChannelStatuses strictly isolates businessId A vs B
    const bizAStatuses = await listSanitizedChannelStatuses(testBizId);
    assert.equal(bizAStatuses.length, 3);
    assert.equal(bizAStatuses.every((s) => s.businessId === testBizId), true);
    const bizAMsg = bizAStatuses.find((s) => s.channel === 'messenger');
    const bizAIg = bizAStatuses.find((s) => s.channel === 'instagram');
    assert.equal(bizAMsg?.connected, true);
    assert.equal(bizAIg?.connected, false);
    assert.equal(JSON.stringify(bizAStatuses).includes('Other Store IG'), false);
    assert.equal(JSON.stringify(bizAStatuses).includes(secretPageToken), false);

    // Verify server decryption & Page ID routing work
    const decrypted = await getChannelCredentials(testBizId, 'messenger');
    assert.equal(decrypted?.accessToken, secretPageToken);
    const routed = await findConnectionByPageId('messenger', testPageId);
    assert.equal(routed?.businessId, testBizId);

    await disconnectChannelCredentials(otherBizId, 'instagram');
  });

  await t.test('5. Meta Webhook HMAC X-Hub-Signature-256 verification', async () => {
    const rawBody = JSON.stringify({ object: 'page', entry: [{ id: testPageId }] });
    const validSig = `sha256=${crypto
      .createHmac('sha256', appSecret)
      .update(rawBody)
      .digest('hex')}`;

    assert.equal(await verifyMetaWebhookSignature(rawBody, validSig, appSecret), true);
    assert.equal(await verifyMetaWebhookSignature(rawBody, 'sha256=deadbeef', appSecret), false);
    assert.equal(await verifyMetaWebhookSignature(`${rawBody} `, validSig, appSecret), false);
    assert.equal(await verifyMetaWebhookSignature(rawBody, validSig, undefined), false);
  });

  await t.test('6. Incoming Messenger webhook routing, deduplication, echo skip, store summaries & Send API', async () => {
    await upsertStoreContext({
      businessId: testBizId,
      ownerUid: testUidA,
      businessName: 'Owner A Store',
      language: 'en',
      products: [
        {
          id: 'prod_1',
          businessId: testBizId,
          name: 'Classic Leather Jacket',
          description: 'Genuine jacket',
          sku: 'JKT-01',
          category: 'Apparel',
          price: 12000,
          stockQuantity: 5,
          available: true,
          sizes: ['M', 'L'],
          colors: ['Black'],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      knowledge: {
        businessId: testBizId,
        businessName: 'Owner A Store',
        description: 'Quality leather apparel',
        contactPhone: '0550000000',
        contactEmail: 'owner@example.com',
        workingHours: '9am - 6pm',
        deliveryPolicy: 'Cash on delivery across all wilayas',
        returnsPolicy: '7-day exchange',
        refundPolicy: 'Full refund on defects',
        customInstructions: '',
        supportedLanguages: ['en', 'ar', 'fr'],
        faqs: [],
        updatedAt: new Date().toISOString(),
      },
      updatedAt: new Date().toISOString(),
    });

    // Turn off global Messenger AI auto-reply during webhook storage test so no external LLM call is required
    await setChannelAiAutoReply(testBizId, 'messenger', false);

    const originalFetch = globalThis.fetch;
    const fetchCalls: { url: string; method?: string; body?: string; auth?: string }[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = (init?.headers as Record<string, string>) || {};
      fetchCalls.push({
        url,
        method: init?.method,
        body: typeof init?.body === 'string' ? init.body : undefined,
        auth: headers['Authorization'] || headers['authorization'],
      });

      if (url.includes('graph.facebook.com') && url.includes('/messages')) {
        return new Response(JSON.stringify({ message_id: 'm_out_mock_001' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('graph.facebook.com')) {
        return new Response(JSON.stringify({ name: 'Karim Customer' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const psid = 'psid_customer_999';
      const mid = `m_in_${Date.now()}`;

      // First incoming message + echo message
      const firstSummary = await processMetaMessengerWebhookPayload({
        object: 'page',
        entry: [
          {
            id: testPageId,
            time: Date.now(),
            messaging: [
              {
                sender: { id: psid },
                recipient: { id: testPageId },
                timestamp: Date.now(),
                message: { mid, text: 'Hello, is the Classic Leather Jacket available?' },
              },
              {
                sender: { id: testPageId },
                recipient: { id: psid },
                timestamp: Date.now(),
                message: { mid: `echo_${mid}`, text: 'Echoed reply', is_echo: true },
              },
            ],
          },
        ],
      });

      assert.equal(firstSummary.processedMessages, 1);
      assert.equal(firstSummary.ignoredEchoes, 1);
      assert.equal(firstSummary.deduplicatedEvents, 0);

      // Replay identical mid -> must deduplicate
      const dupSummary = await processMetaMessengerWebhookPayload({
        object: 'page',
        entry: [
          {
            id: testPageId,
            time: Date.now(),
            messaging: [
              {
                sender: { id: psid },
                recipient: { id: testPageId },
                timestamp: Date.now(),
                message: { mid, text: 'Hello, is the Classic Leather Jacket available?' },
              },
            ],
          },
        ],
      });
      assert.equal(dupSummary.processedMessages, 0);
      assert.equal(dupSummary.deduplicatedEvents, 1);

      const inbox = await getBusinessMessengerInbox(testBizId);
      assert.equal(inbox.conversations.length, 1);
      assert.equal(inbox.conversations[0].customerName, 'Karim Customer');
      assert.equal(inbox.conversations[0].messages.length, 1);

      const storeSummaries = await listMessengerStoreSummaries();
      const bizSummary = storeSummaries.find((s) => s.businessId === testBizId);
      assert.ok(bizSummary);
      assert.equal(bizSummary.conversationCount, 1);
      assert.equal(bizSummary.pageId, testPageId);

      // Pause/resume conversation AI check
      const pausedConv = await setMessengerConversationAiPaused({
        businessId: testBizId,
        conversationId: inbox.conversations[0].id,
        aiPaused: true,
      });
      assert.equal(pausedConv?.aiPaused, true);

      // Manual reply via Meta Send API
      const replyRes = await recordAndSendMessengerReply({
        businessId: testBizId,
        recipientPsid: psid,
        conversationId: inbox.conversations[0].id,
        text: 'Yes, it is in stock for 12,000 DZD!',
        senderType: 'human',
      });
      assert.equal(replyRes.ok, true);
      assert.equal(replyRes.message?.deliveryStatus, 'sent');

      const sendCall = fetchCalls.find((c) => c.url.includes(`/${testPageId}/messages`));
      assert.ok(sendCall, 'Must invoke official Meta Graph v21.0 Page messages endpoint');
      assert.equal(sendCall?.auth, `Bearer ${secretPageToken}`);
      assert.ok(sendCall?.body?.includes(psid));

      // Token expiry classification test (code 190)
      const expiredErr = classifyMetaApiError(400, {
        error: { code: 190, error_subcode: 463, message: 'Error validating access token: Session has expired.' },
      });
      assert.equal(expiredErr.tokenStatus, 'expired');

      const permErr = classifyMetaApiError(403, {
        error: { code: 200, message: 'Requires pages_messaging permission.' },
      });
      assert.equal(permErr.tokenStatus, 'permission_error');
      assert.equal(classifyPlatformMetaError(403, { error: { code: 200 } }).tokenStatus, 'permission_error');
    } finally {
      globalThis.fetch = originalFetch;
      await disconnectChannelCredentials(testBizId, 'messenger');
    }
  });

  await t.test('7. Super Admin Meta API Configuration Vault, Encryption, Test & Dynamic Version', async () => {
    const prevEnv = {
      META_APP_ID: process.env['META_APP_ID'],
      META_APP_SECRET: process.env['META_APP_SECRET'],
      META_WEBHOOK_VERIFY_TOKEN: process.env['META_WEBHOOK_VERIFY_TOKEN'],
      META_GRAPH_API_VERSION: process.env['META_GRAPH_API_VERSION'],
      APP_URL: process.env['APP_URL'],
    };

    const vaultAppSecret = 'meta_vault_super_secret_do_not_expose_777';
    const vaultVerifyToken = 'op_verify_token_super_secret_888';

    resetInMemoryServerStoreForTest();
    process.env['APP_URL'] = 'https://ais-dev-example.run.app';
    process.env['META_APP_ID'] = '999888777666';
    process.env['META_APP_SECRET'] = 'env_secret_fallback_12345';
    process.env['META_WEBHOOK_VERIFY_TOKEN'] = 'env_verify_fallback';
    process.env['META_GRAPH_API_VERSION'] = 'v20.0';

    const originalFetch = globalThis.fetch;

    try {
      // 1. Env fallback works before any vault save
      const envBaseline = await getSanitizedMetaConfig();
      assert.equal(envBaseline.appId, '999888777666');
      assert.equal(envBaseline.appIdSource, 'env');
      assert.equal(envBaseline.graphApiVersion, 'v20.0');
      assert.equal(envBaseline.configStatus, 'configured');
      assert.equal(envBaseline.oauthRedirectUri, 'https://ais-dev-example.run.app/auth/callback');
      assert.equal(
        envBaseline.webhookCallbackUrl,
        'https://ais-dev-example.run.app/api/webhooks/messenger'
      );

      // 2. Validation rejects invalid version and short secret
      const badVer = await saveMetaPlatformConfig({
        graphApiVersion: 'invalid-version',
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(badVer.ok, false);

      const shortSecret = await saveMetaPlatformConfig({
        appSecret: '123',
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(shortSecret.ok, false);

      // 3. Valid vault save encrypts secrets at rest and overrides env
      const saved = await saveMetaPlatformConfig({
        appId: '11223344556677',
        appSecret: vaultAppSecret,
        webhookVerifyToken: vaultVerifyToken,
        graphApiVersion: 'v22.0',
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(saved.ok, true);
      assert.equal(saved.config?.appId, '11223344556677');
      assert.equal(saved.config?.appIdSource, 'vault');
      assert.equal(saved.config?.graphApiVersion, 'v22.0');
      assert.equal(saved.config?.hasAppSecret, true);
      assert.equal(saved.config?.hasWebhookVerifyToken, true);

      const sanitizedJson = JSON.stringify(saved.config);
      assert.equal(sanitizedJson.includes(vaultAppSecret), false, 'Sanitized status must never leak App Secret');
      assert.equal(
        sanitizedJson.includes(vaultVerifyToken),
        false,
        'Sanitized status must never leak Webhook Verify Token'
      );

      const storedMetaDoc = await getServerDoc('platformConfig', 'meta');
      const storedRaw = JSON.stringify(storedMetaDoc);
      assert.equal(storedRaw.includes(vaultAppSecret), false, 'Plaintext App Secret must not exist in stored doc');
      assert.equal(
        storedRaw.includes(vaultVerifyToken),
        false,
        'Plaintext Verify Token must not exist in stored doc'
      );

      const effective = await getEffectiveMetaCredentials();
      assert.equal(effective.appId, '11223344556677');
      assert.equal(effective.appSecret, vaultAppSecret);
      assert.equal(effective.webhookVerifyToken, vaultVerifyToken);
      assert.equal(effective.graphApiVersion, 'v22.0');

      // 4. Updating App ID without re-entering secrets preserves stored encrypted secrets
      const updatedIdOnly = await saveMetaPlatformConfig({
        appId: '22334455667788',
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(updatedIdOnly.ok, true);
      assert.equal((await getEffectiveMetaCredentials()).appSecret, vaultAppSecret);
      assert.equal((await getEffectiveMetaCredentials()).webhookVerifyToken, vaultVerifyToken);

      // 5. Meta connection test (pass + failure) and dynamic graph version check
      const observedRequests: { url: string; method?: string; body?: string }[] = [];
      let failNextMetaTest = false;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const body = typeof init?.body === 'string' ? init.body : undefined;
        observedRequests.push({ url, method: init?.method, body });
        if (url.includes('/oauth/access_token')) {
          assert.equal(init?.method, 'POST', 'client_secret must be sent in POST form body, never URL query string');
          assert.equal(url.includes(vaultAppSecret), false, 'App secret must never appear in request URL');
          if (failNextMetaTest) {
            return new Response(
              JSON.stringify({
                error: { code: 101, message: 'Error validating application. Invalid application ID.' },
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(JSON.stringify({ access_token: 'app_token_temp_123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('graph.facebook.com/v22.0/22334455667788')) {
          return new Response(
            JSON.stringify({ id: '22334455667788', name: 'OrderPilot Live Meta App' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('graph.facebook.com/v22.0/') && url.includes('/messages')) {
          return new Response(JSON.stringify({ message_id: 'm_v22_test_001' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const passTest = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(passTest.ok, true);
      assert.equal(passTest.appName, 'OrderPilot Live Meta App');
      assert.equal(passTest.config.lastTestOk, true);
      assert.equal(passTest.config.configStatus, 'configured');
      assert.ok(
        observedRequests.some((r) => r.url.startsWith('https://graph.facebook.com/v22.0/oauth/access_token')),
        'Meta connection test must use configured v22.0 Graph API version'
      );

      // Verify channelAdapters dynamically uses v22.0 Graph API version too
      await saveChannelCredentials(`${testBizId}_v22`, 'messenger', {
        ownerUid: testUidA,
        pageOrPhoneId: 'page_v22_123',
        accountName: 'V22 Page',
        accessToken: secretPageToken,
      });
      const sendResV22 = await recordAndSendMessengerReply({
        businessId: `${testBizId}_v22`,
        recipientPsid: 'psid_v22_user',
        conversationId: 'conv_v22_test',
        text: 'Testing dynamic v22.0 version',
        senderType: 'human',
      });
      assert.equal(sendResV22.ok, true);
      assert.ok(
        observedRequests.some((r) => r.url === 'https://graph.facebook.com/v22.0/page_v22_123/messages'),
        'channelAdapters must route through configured v22.0 Graph API version'
      );

      // Failure path records error status clearly
      failNextMetaTest = true;
      const failTest = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(failTest.ok, false);
      assert.equal(failTest.config.lastTestOk, false);
      assert.equal(failTest.config.configStatus, 'error');
      assert.ok(failTest.error?.includes('Invalid application ID'));

      // Verify audit logs recorded without exposing secrets
      const logs = await getAdminAuditLogs(20);
      const metaLogs = logs.filter((l) => l.targetType === 'meta_config');
      assert.ok(metaLogs.length >= 2, 'Audit logs must record Meta config updates and tests');
      const allMetaLogText = JSON.stringify(metaLogs);
      assert.equal(allMetaLogText.includes(vaultAppSecret), false);
      assert.equal(allMetaLogText.includes(vaultVerifyToken), false);

      // Clear secret reverts field to env fallback
      const cleared = await saveMetaPlatformConfig({
        clearAppSecret: true,
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(cleared.ok, true);
      assert.equal((await getEffectiveMetaCredentials()).appSecretSource, 'env');
    } finally {
      globalThis.fetch = originalFetch;
      await disconnectChannelCredentials(`${testBizId}_v22`, 'messenger');
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await t.test('8. verifyMetaAppCredentials validates supplied credentials, respects graphApiVersion & scrubs secrets on failure', async () => {
    const originalFetch = globalThis.fetch;
    const suppliedSecretA = 'secret_alpha_distinct_987654';
    const suppliedSecretB = 'secret_beta_distinct_123456';

    // Store completely different saved credentials in DB to ensure verifyMetaAppCredentials ignores stored config
    await saveMetaPlatformConfig({
      appId: '999999999999',
      appSecret: 'stored_platform_secret_should_be_ignored',
      graphApiVersion: 'v19.0',
      adminEmail: 'ramimc679@gmail.com',
      adminUid: 'super_admin_uid',
    });

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const body = typeof init?.body === 'string' ? init.body : '';
        assert.equal(url.includes(suppliedSecretA), false);
        assert.equal(url.includes(suppliedSecretB), false);

        if (url === 'https://graph.facebook.com/v23.0/oauth/access_token') {
          const form = new URLSearchParams(body);
          if (form.get('client_id') === '11111111' && form.get('client_secret') === suppliedSecretA) {
            return new Response(JSON.stringify({ access_token: 'tok_alpha' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (form.get('client_id') === '22222222' && form.get('client_secret') === suppliedSecretB) {
            return new Response(
              JSON.stringify({
                error: { code: 101, message: `Invalid client_secret ${suppliedSecretB} for app 22222222` },
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(JSON.stringify({ error: { code: 1, message: 'Unexpected credentials' } }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://graph.facebook.com/v23.0/11111111?fields=id,name') {
          return new Response(JSON.stringify({ id: '11111111', name: 'Supplied App Alpha' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }) as typeof fetch;

      // Distinct credential set A passes against v23.0
      const resA = await verifyMetaAppCredentials({
        appId: '11111111',
        appSecret: suppliedSecretA,
        graphApiVersion: 'v23.0',
      });
      assert.equal(resA.ok, true);
      assert.equal(resA.appName, 'Supplied App Alpha');

      // Distinct credential set B fails against v23.0 and scrubs secret from returned error
      const resB = await verifyMetaAppCredentials({
        appId: '22222222',
        appSecret: suppliedSecretB,
        graphApiVersion: 'v23.0',
      });
      assert.equal(resB.ok, false);
      assert.equal(resB.error?.includes(suppliedSecretB), false, 'App Secret must be scrubbed from errors');
      assert.ok(resB.error?.includes('[REDACTED]'));

      // Network failure & timeout handling
      globalThis.fetch = (async () => {
        throw new Error(`Socket failed with ${suppliedSecretA}`);
      }) as typeof fetch;
      const netErr = await verifyMetaAppCredentials({
        appId: '11111111',
        appSecret: suppliedSecretA,
      });
      assert.equal(netErr.ok, false);
      assert.equal(netErr.error?.includes(suppliedSecretA), false);

      globalThis.fetch = (async () => {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }) as typeof fetch;
      const timeoutErr = await verifyMetaAppCredentials({
        appId: '11111111',
        appSecret: suppliedSecretA,
      });
      assert.equal(timeoutErr.ok, false);
      assert.match(timeoutErr.error || '', /timed out/i);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test('9. Fail-closed guarantees when Firestore SA or API_KEY_ENCRYPTION_SECRET is absent', async () => {
    const savedEnc = process.env['API_KEY_ENCRYPTION_SECRET'];
    process.env['API_KEY_ENCRYPTION_SECRET'] = 'short';
    await assert.rejects(() => encryptSecret('sensitive_token'), /API_KEY_ENCRYPTION_SECRET/);
    process.env['API_KEY_ENCRYPTION_SECRET'] = savedEnc;

    enableInMemoryServerStoreForTest(false);
    try {
      await assert.rejects(
        () => getSanitizedChannelStatus(testBizId, 'messenger'),
        /FIRESTORE_SERVER_NOT_CONFIGURED/
      );
    } finally {
      enableInMemoryServerStoreForTest(true);
    }
  });
});

