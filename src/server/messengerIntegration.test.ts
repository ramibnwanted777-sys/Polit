import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  classifyMetaApiError,
  disconnectChannelCredentials,
  findConnectionByPageId,
  getChannelCredentials,
  getSanitizedChannelStatus,
  saveChannelCredentials,
  setChannelAiAutoReply,
  verifyMetaWebhookSignature,
} from './channelAdapters';
import { decryptSecret, encryptSecret } from './cryptoVault';
import { getServerDoc, resetInMemoryServerStoreForTest } from './firestoreRest';
import {
  getEffectiveMetaCredentials,
  getSanitizedMetaConfig,
  saveMetaPlatformConfig,
  testMetaPlatformConnection,
} from './metaConfigManager';
import { runMessengerDiagnostics } from './metaDiagnostics';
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
import { setWorkerEnv } from './runtimeEnv';
import {
  getAdminAuditLogs,
  registerOrUpdateBusiness,
  verifyStoreOwnership,
} from './superAdminSystem';

test('Facebook Messenger Integration Security, OAuth, Webhook & Send API Suite', async (t) => {
  resetInMemoryServerStoreForTest();
  setWorkerEnv({});

  const testUidA = `uid_owner_a_${Date.now()}`;
  const testUidB = `uid_owner_b_${Date.now()}`;
  const testBizId = `biz_msg_test_${Date.now()}`;
  const testPageId = `page_${Date.now()}`;
  const secretPageToken = 'EAAB_MOCK_SECRET_PAGE_TOKEN_DO_NOT_LEAK_12345';
  const appSecret = 'meta_test_app_secret_987654321';

  await t.test('1. OAuth state/nonce CSRF protection & origin check', async () => {
    const prevAppUrl = process.env['APP_URL'];
    process.env['APP_URL'] = 'https://polit.ramibnwanted777.workers.dev/';

    try {
      assert.equal(
        getRedirectUri('/auth/callback'),
        'https://polit.ramibnwanted777.workers.dev/auth/callback'
      );
      assert.equal(isAllowedRequestOrigin('https://polit.ramibnwanted777.workers.dev'), true);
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

  await t.test('2. Pending Page OAuth session keeps Page tokens AES-256-GCM encrypted', async () => {
    const encryptedToken = await encryptSecret(secretPageToken);
    assert.notEqual(encryptedToken.ciphertext, secretPageToken);
    assert.equal(await decryptSecret(encryptedToken), secretPageToken);

    const sid = await createPendingPageSession({
      businessId: testBizId,
      ownerUid: testUidA,
      pages: [
        {
          id: testPageId,
          name: 'Test Boutique Page',
          category: 'Shopping & Retail',
          encryptedAccessToken: encryptedToken,
        },
      ],
    });
    const session = await getPendingPageSession(sid);
    assert.ok(session);
    assert.equal(session.pages[0].name, 'Test Boutique Page');
    assert.notEqual(session.pages[0].encryptedAccessToken.ciphertext, secretPageToken);
    assert.equal(await decryptSecret(session.pages[0].encryptedAccessToken), secretPageToken);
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

  await t.test('4. Token encryption at rest & sanitized status responses', async () => {
    await saveChannelCredentials(testBizId, 'messenger', {
      ownerUid: testUidA,
      pageOrPhoneId: testPageId,
      accountName: 'Test Boutique Page',
      accessToken: secretPageToken,
      webhookVerified: true,
    });

    // Verify stored server document encrypts Page access token at rest
    const storedDoc = await getServerDoc('_serverChannelConnections', `${testBizId}__messenger`);
    assert.ok(storedDoc, 'Encrypted channel record must exist in server storage');
    assert.equal(
      JSON.stringify(storedDoc).includes(secretPageToken),
      false,
      'Plaintext token must never appear in stored Firestore record'
    );

    // Verify sanitized status omits token fields completely
    const status = await getSanitizedChannelStatus(testBizId, 'messenger');
    assert.equal(status.connected, true);
    assert.equal(status.accountName, 'Test Boutique Page');
    assert.equal(status.pageOrPhoneId, testPageId);
    assert.equal(JSON.stringify(status).includes(secretPageToken), false);

    // Verify server decryption & Page ID routing work
    const decrypted = await getChannelCredentials(testBizId, 'messenger');
    assert.equal(decrypted?.accessToken, secretPageToken);
    const routed = await findConnectionByPageId('messenger', testPageId);
    assert.equal(routed?.businessId, testBizId);
  });

  await t.test('5. Meta Webhook WebCrypto HMAC X-Hub-Signature-256 verification', async () => {
    const rawBody = JSON.stringify({ object: 'page', entry: [{ id: testPageId }] });
    const validSig = `sha256=${crypto
      .createHmac('sha256', appSecret)
      .update(rawBody)
      .digest('hex')}`;

    assert.equal(await verifyMetaWebhookSignature(rawBody, validSig, appSecret), true);
    assert.equal(
      await verifyMetaWebhookSignature(new TextEncoder().encode(rawBody), validSig, appSecret),
      true
    );
    assert.equal(await verifyMetaWebhookSignature(rawBody, 'sha256=deadbeef', appSecret), false);
    assert.equal(await verifyMetaWebhookSignature(`${rawBody} `, validSig, appSecret), false);
    assert.equal(await verifyMetaWebhookSignature(rawBody, validSig, undefined), false);
  });

  await t.test('6. Incoming Messenger webhook routing, deduplication, echo skip, & Send API', async () => {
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
        error: {
          code: 190,
          error_subcode: 463,
          message: 'Error validating access token: Session has expired.',
        },
      });
      assert.equal(expiredErr.tokenStatus, 'expired');

      const permErr = classifyMetaApiError(403, {
        error: { code: 200, message: 'Requires pages_messaging permission.' },
      });
      assert.equal(permErr.tokenStatus, 'permission_error');
    } finally {
      globalThis.fetch = originalFetch;
      await disconnectChannelCredentials(testBizId, 'messenger');
    }
  });

  await t.test('7. Super Admin Meta API Configuration Vault, Encryption, Test & Dynamic Version', async () => {
    resetInMemoryServerStoreForTest();
    setWorkerEnv({});
    const prevEnv = {
      META_APP_ID: process.env['META_APP_ID'],
      META_APP_SECRET: process.env['META_APP_SECRET'],
      META_WEBHOOK_VERIFY_TOKEN: process.env['META_WEBHOOK_VERIFY_TOKEN'],
      META_GRAPH_API_VERSION: process.env['META_GRAPH_API_VERSION'],
      APP_URL: process.env['APP_URL'],
    };

    const vaultAppSecret = 'meta_vault_super_secret_do_not_expose_777';
    const vaultVerifyToken = 'op_verify_token_super_secret_888';

    process.env['APP_URL'] = 'https://polit.ramibnwanted777.workers.dev';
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
      assert.equal(
        envBaseline.oauthRedirectUri,
        'https://polit.ramibnwanted777.workers.dev/auth/callback'
      );
      assert.equal(
        envBaseline.webhookCallbackUrl,
        'https://polit.ramibnwanted777.workers.dev/api/webhooks/messenger'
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

      const storedMetaDoc = await getServerDoc('_serverMetaConfig', 'platform');
      assert.ok(storedMetaDoc);
      const storedRaw = JSON.stringify(storedMetaDoc);
      assert.equal(storedRaw.includes(vaultAppSecret), false, 'Plaintext App Secret must not exist in storage');
      assert.equal(
        storedRaw.includes(vaultVerifyToken),
        false,
        'Plaintext Verify Token must not exist in storage'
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
      const afterUpdate = await getEffectiveMetaCredentials();
      assert.equal(afterUpdate.appSecret, vaultAppSecret);
      assert.equal(afterUpdate.webhookVerifyToken, vaultVerifyToken);

      // 5. Meta connection test (pass + failure) and dynamic graph version check
      const observedUrls: string[] = [];
      let failNextMetaTest = false;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        observedUrls.push(url);
        if (url.includes('/oauth/access_token')) {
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
        return originalFetch(input);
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
        observedUrls.some((u) => u.startsWith('https://graph.facebook.com/v22.0/oauth/access_token')),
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
        observedUrls.some((u) => u === 'https://graph.facebook.com/v22.0/page_v22_123/messages'),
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

  await t.test('8. Detailed Meta Diagnostics & Separate Messenger A-F Checks Suite', async () => {
    resetInMemoryServerStoreForTest();
    setWorkerEnv({});
    const prevEnv = {
      META_APP_ID: process.env['META_APP_ID'],
      META_APP_SECRET: process.env['META_APP_SECRET'],
      META_WEBHOOK_VERIFY_TOKEN: process.env['META_WEBHOOK_VERIFY_TOKEN'],
      META_GRAPH_API_VERSION: process.env['META_GRAPH_API_VERSION'],
      APP_URL: process.env['APP_URL'],
    };

    delete process.env['META_APP_ID'];
    delete process.env['META_APP_SECRET'];
    delete process.env['META_WEBHOOK_VERIFY_TOKEN'];
    delete process.env['META_GRAPH_API_VERSION'];
    process.env['APP_URL'] = 'https://polit.ramibnwanted777.workers.dev';

    const originalFetch = globalThis.fetch;
    const diagBizId = `${testBizId}_diag`;
    const diagPageId = '889900112233';
    const diagPageToken = 'EAAB_DIAG_PAGE_SECRET_TOKEN_XYZ_999';
    const diagAppSecret = 'meta_diag_app_secret_987654321';

    try {
      // 8a. Missing App ID
      process.env['META_APP_SECRET'] = diagAppSecret;
      const missingAppIdRes = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(missingAppIdRes.ok, false);
      assert.equal(missingAppIdRes.diagnostics.overallStatus, 'Configuration Missing');
      assert.equal(missingAppIdRes.diagnostics.appIdCheck.status, 'missing');
      assert.equal(missingAppIdRes.diagnostics.appSecretCheck.status, 'passed');

      // 8b. Missing App Secret
      delete process.env['META_APP_SECRET'];
      process.env['META_APP_ID'] = '123456789012';
      const missingSecretRes = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(missingSecretRes.ok, false);
      assert.equal(missingSecretRes.diagnostics.overallStatus, 'Configuration Missing');
      assert.equal(missingSecretRes.diagnostics.appIdCheck.status, 'passed');
      assert.equal(missingSecretRes.diagnostics.appSecretCheck.status, 'missing');

      // 8c. Unsupported Graph API Version (local preflight check)
      process.env['META_APP_SECRET'] = diagAppSecret;
      process.env['META_GRAPH_API_VERSION'] = 'v12.0';
      const unsupportedLocal = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(unsupportedLocal.ok, false);
      assert.equal(unsupportedLocal.diagnostics.overallStatus, 'Meta Service Error');
      assert.equal(unsupportedLocal.diagnostics.errorCategory, 'Unsupported Graph API Version');
      assert.equal(unsupportedLocal.diagnostics.graphApiCheck.status, 'failed');

      // Restore supported Graph API version
      process.env['META_GRAPH_API_VERSION'] = 'v21.0';
      process.env['META_WEBHOOK_VERIFY_TOKEN'] = 'verify_secret_tok_777';

      // 8d. Valid Meta App authentication
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/oauth/access_token')) {
          return new Response(JSON.stringify({ access_token: 'app_tok_valid_123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/123456789012?fields=id,name')) {
          return new Response(
            JSON.stringify({ id: '123456789012', name: 'OrderPilot Verified App' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input);
      }) as typeof fetch;

      const validRes = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(validRes.ok, true);
      assert.equal(validRes.diagnostics.overallStatus, 'Connected');
      assert.equal(validRes.diagnostics.appIdCheck.status, 'passed');
      assert.equal(validRes.diagnostics.appSecretCheck.status, 'passed');
      assert.equal(validRes.diagnostics.graphApiCheck.status, 'passed');
      assert.equal(validRes.diagnostics.authCheck.status, 'passed');
      assert.ok(validRes.diagnostics.lastSuccessfulTestAt);
      const savedLastSuccess = validRes.diagnostics.lastSuccessfulTestAt;

      // 8e. Invalid credentials (Meta code 101 + subcode) preserves lastSuccessfulTestAt
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error: {
              message: 'Error validating client_secret.',
              type: 'OAuthException',
              code: 101,
              error_subcode: 99,
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const invalidCredRes = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(invalidCredRes.ok, false);
      assert.equal(invalidCredRes.diagnostics.overallStatus, 'Invalid Credentials');
      assert.equal(invalidCredRes.diagnostics.metaErrorCode, 101);
      assert.equal(invalidCredRes.diagnostics.metaErrorSubcode, 99);
      assert.equal(invalidCredRes.diagnostics.lastSuccessfulTestAt, savedLastSuccess);
      assert.ok(invalidCredRes.diagnostics.recommendedFix);

      // 8f. Meta API 5xx Service Error
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error: { message: 'An unexpected error has occurred.', type: 'OAuthException', code: 2 },
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const serviceErrRes = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
      });
      assert.equal(serviceErrRes.ok, false);
      assert.equal(serviceErrRes.diagnostics.overallStatus, 'Meta Service Error');
      assert.equal(serviceErrRes.diagnostics.metaErrorCode, 2);

      // 8g. Network Timeout via AbortController
      globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })) as typeof fetch;

      const timeoutRes = await testMetaPlatformConnection({
        adminEmail: 'ramimc679@gmail.com',
        adminUid: 'super_admin_uid',
        timeoutMs: 25,
      });
      assert.equal(timeoutRes.ok, false);
      assert.equal(timeoutRes.diagnostics.overallStatus, 'Network Error');
      assert.equal(timeoutRes.diagnostics.graphApiCheck.status, 'failed');

      // 8h. Messenger A-F Diagnostics: Missing Messenger Permissions must NEVER mark Connected
      let grantedScopes = ['pages_show_list'];
      let subscribedFields = ['messages', 'messaging_postbacks'];

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/oauth/access_token')) {
          return new Response(JSON.stringify({ access_token: 'app_tok_valid_123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/123456789012?fields=id,name')) {
          return new Response(
            JSON.stringify({ id: '123456789012', name: 'OrderPilot Verified App' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes(`/${diagPageId}?fields=id,name,tasks`)) {
          return new Response(
            JSON.stringify({
              id: diagPageId,
              name: 'Boutique Algeria Page',
              tasks: ['MANAGE', 'MESSAGING'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/debug_token')) {
          return new Response(
            JSON.stringify({
              data: {
                is_valid: true,
                type: 'PAGE',
                app_id: '123456789012',
                expires_at: 0,
                scopes: grantedScopes,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes(`/${diagPageId}/subscribed_apps`)) {
          return new Response(
            JSON.stringify({
              data: [{ id: '123456789012', name: 'OrderPilot', subscribed_fields: subscribedFields }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input);
      }) as typeof fetch;

      await saveChannelCredentials(diagBizId, 'messenger', {
        ownerUid: testUidA,
        pageOrPhoneId: diagPageId,
        accountName: 'Boutique Algeria Page',
        accessToken: diagPageToken,
      });

      const missingPermsReport = await runMessengerDiagnostics({ businessId: diagBizId });
      assert.equal(missingPermsReport.messengerConnected, false);
      assert.equal(missingPermsReport.overallStatus, 'Permission Required');
      assert.equal(missingPermsReport.checks.metaAppAuth.status, 'passed');
      assert.equal(missingPermsReport.checks.pageConnection.status, 'passed');
      assert.equal(missingPermsReport.checks.pageAccessToken.status, 'passed');
      assert.equal(missingPermsReport.checks.messengerPermissions.status, 'failed');
      assert.deepEqual(missingPermsReport.checks.messengerPermissions.missingPermissions, [
        'pages_messaging',
        'pages_manage_metadata',
      ]);
      assert.equal(missingPermsReport.checks.sendingCapability.status, 'failed');
      assert.equal(
        JSON.stringify(missingPermsReport).includes(diagPageToken),
        false,
        'Messenger diagnostics must never expose Page access token'
      );
      assert.equal(
        JSON.stringify(missingPermsReport).includes(diagAppSecret),
        false,
        'Messenger diagnostics must never expose App Secret'
      );

      // Verify sanitized status reflects permission_error (connected: false)
      assert.equal((await getSanitizedChannelStatus(diagBizId, 'messenger')).connected, false);
      assert.equal(
        (await getSanitizedChannelStatus(diagBizId, 'messenger')).tokenStatus,
        'permission_error'
      );

      // 8i. Missing webhook subscription must not mark Messenger Connected
      grantedScopes = ['pages_show_list', 'pages_messaging', 'pages_manage_metadata'];
      subscribedFields = [];
      const missingWebhookReport = await runMessengerDiagnostics({ businessId: diagBizId });
      assert.equal(missingWebhookReport.messengerConnected, false);
      assert.equal(missingWebhookReport.checks.messengerPermissions.status, 'passed');
      assert.equal(missingWebhookReport.checks.webhookVerification.status, 'failed');
      assert.equal(missingWebhookReport.checks.sendingCapability.status, 'failed');

      // 8j. Full verified A-F passes cleanly
      subscribedFields = ['messages', 'messaging_postbacks'];
      const fullVerifiedReport = await runMessengerDiagnostics({ businessId: diagBizId });
      assert.equal(fullVerifiedReport.messengerConnected, true);
      assert.equal(fullVerifiedReport.overallStatus, 'Connected');
      assert.equal(fullVerifiedReport.checks.metaAppAuth.status, 'passed');
      assert.equal(fullVerifiedReport.checks.pageConnection.status, 'passed');
      assert.equal(fullVerifiedReport.checks.pageAccessToken.status, 'passed');
      assert.equal(fullVerifiedReport.checks.messengerPermissions.status, 'passed');
      assert.equal(fullVerifiedReport.checks.webhookVerification.status, 'passed');
      assert.equal(fullVerifiedReport.checks.sendingCapability.status, 'passed');
      assert.equal((await getSanitizedChannelStatus(diagBizId, 'messenger')).connected, true);
    } finally {
      globalThis.fetch = originalFetch;
      await disconnectChannelCredentials(diagBizId, 'messenger');
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
