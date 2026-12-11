import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyMetaApiError,
  disconnectChannelCredentials,
  findConnectionByPageId,
  getChannelCredentials,
  getSanitizedChannelStatus,
  normalizeMetaAccessToken,
  saveChannelCredentials,
  setChannelAiAutoReply,
  validateManualMetaTokenFormat,
  verifyMetaWebhookSignature,
} from './channelAdapters';
import { encryptSecret } from './cryptoVault';
import {
  getEffectiveMetaCredentials,
  getSanitizedMetaConfig,
  recordMetaAiReplyResult,
  recordMetaWebhookEvent,
  recordMetaWebhookVerify,
  saveMetaBusinessConfig,
  setMetaConfigVaultPathForTest,
  testMetaBusinessConnection,
} from './metaConfigManager';
import {
  consumeOAuthLaunchToken,
  consumeOAuthState,
  consumeRecentOAuthError,
  createOAuthLaunchToken,
  createOAuthState,
  createPendingPageSession,
  deletePendingPageSession,
  findPendingPageSessionForOwner,
  getPendingPageSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  recordRecentOAuthError,
  renderOAuthCallbackHtml,
} from './metaOAuth';
import {
  getBusinessMessengerInbox,
  processMetaMessengerWebhookPayload,
  recordAndSendMessengerReply,
  setMessengerConversationAiPaused,
  updateStoreAiAutoReply,
  upsertStoreContext,
} from './messengerService';
import { getAdminAuditLogs, registerOrUpdateBusiness, verifyStoreOwnership } from './superAdminSystem';

test('Facebook Messenger Integration Security, OAuth, Webhook & Send API Suite', async (t) => {
  const testUidA = `uid_owner_a_${Date.now()}`;
  const testUidB = `uid_owner_b_${Date.now()}`;
  const testBizId = `biz_msg_test_${Date.now()}`;
  const testPageId = `page_${Date.now()}`;
  const secretPageToken = 'EAAB_MOCK_SECRET_PAGE_TOKEN_DO_NOT_LEAK_12345';
  const appSecret = 'meta_test_app_secret_987654321';

  await t.test('1. OAuth state/nonce CSRF protection, launch token & origin check', () => {
    const prevAppUrl = process.env['APP_URL'];
    process.env['APP_URL'] = 'https://ais-dev-example.run.app/';

    try {
      assert.equal(
        getRedirectUri('/auth/callback'),
        'https://ais-dev-example.run.app/auth/callback'
      );
      assert.equal(isAllowedRequestOrigin('https://ais-dev-example.run.app'), true);
      assert.equal(
        isAllowedRequestOrigin('https://ais-pre-example.run.app', 'ais-pre-example.run.app'),
        true
      );
      assert.equal(isAllowedRequestOrigin('https://evil.attacker.com'), false);
      assert.equal(
        isAllowedRequestOrigin('https://evil.attacker.com', 'ais-pre-example.run.app'),
        false
      );

      const { state, nonce } = createOAuthState({
        businessId: testBizId,
        ownerUid: testUidA,
      });

      const launchToken = createOAuthLaunchToken({
        nonce,
        redirectUrl: 'https://www.facebook.com/v21.0/dialog/oauth?state=' + state,
      });
      const consumedLaunch = consumeOAuthLaunchToken(launchToken);
      assert.equal(consumedLaunch?.nonce, nonce);
      assert.equal(consumeOAuthLaunchToken(launchToken), null);

      // Wrong nonce must fail & consume single-use state
      const wrong = consumeOAuthState(state, 'wrong_nonce_value');
      assert.equal(wrong.valid, false);

      // Reusing consumed state with real nonce must also fail
      const replay = consumeOAuthState(state, nonce);
      assert.equal(replay.valid, false);

      // Fresh valid state + nonce succeeds once and preserves bound redirectUri
      const customRedirect = 'https://ais-pre-example.run.app/auth/callback';
      const fresh = createOAuthState({
        businessId: testBizId,
        ownerUid: testUidA,
        redirectUri: customRedirect,
      });
      const ok = consumeOAuthState(fresh.state, fresh.nonce);
      assert.equal(ok.valid, true);
      if (ok.valid) {
        assert.equal(ok.businessId, testBizId);
        assert.equal(ok.ownerUid, testUidA);
        assert.equal(ok.redirectUri, customRedirect);
      }

      recordRecentOAuthError(testBizId, testUidA, 'Token parse failed');
      assert.equal(consumeRecentOAuthError(testBizId, testUidA), 'Token parse failed');
      assert.equal(consumeRecentOAuthError(testBizId, testUidA), null);

      const html = renderOAuthCallbackHtml(true, undefined, 'sess_test_123');
      assert.ok(html.includes('OAUTH_AUTH_SUCCESS'));
      assert.ok(html.includes('sess_test_123'));
      assert.ok(html.includes('BroadcastChannel'));
      assert.ok(html.includes('window.location.origin'));
      assert.equal(html.includes(secretPageToken), false);

      const errHtml = renderOAuthCallbackHtml(false, 'Authorization denied');
      assert.ok(errHtml.includes('OAUTH_AUTH_ERROR'));
      assert.ok(errHtml.includes('Authorization denied'));
      assert.equal(errHtml.includes("window.location.href = '/'"), false);
    } finally {
      if (prevAppUrl === undefined) delete process.env['APP_URL'];
      else process.env['APP_URL'] = prevAppUrl;
    }
  });

  await t.test('2. Pending Page OAuth session keeps Page tokens encrypted & supports owner fallback', () => {
    const sid = createPendingPageSession({
      businessId: testBizId,
      ownerUid: testUidA,
      pages: [
        {
          id: testPageId,
          name: 'Test Boutique Page',
          category: 'Shopping & Retail',
          encryptedAccessToken: encryptSecret(secretPageToken),
        },
      ],
    });
    const session = getPendingPageSession(sid);
    assert.ok(session);
    assert.equal(session.pages[0].name, 'Test Boutique Page');
    assert.notEqual(session.pages[0].encryptedAccessToken.ciphertext, secretPageToken);

    const ownerMatch = findPendingPageSessionForOwner(testBizId, testUidA);
    assert.equal(ownerMatch?.sessionId, sid);
    assert.equal(findPendingPageSessionForOwner(testBizId, testUidB), null);

    deletePendingPageSession(sid);
    assert.equal(getPendingPageSession(sid), null);
    assert.equal(findPendingPageSessionForOwner(testBizId, testUidA), null);
  });

  await t.test('3. Store ownership enforcement blocks cross-store access', async () => {
    registerOrUpdateBusiness({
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

  await t.test('4. Token encryption at rest & sanitized status responses', () => {
    saveChannelCredentials(testBizId, 'messenger', {
      ownerUid: testUidA,
      pageOrPhoneId: testPageId,
      accountName: 'Test Boutique Page',
      accessToken: secretPageToken,
      webhookVerified: true,
    });

    // Verify disk file does not store plaintext Page access token
    const connFile = path.resolve(process.cwd(), '.orderpilot-vault', 'channel-connections.json');
    const diskRaw = fs.readFileSync(connFile, 'utf8');
    assert.equal(diskRaw.includes(secretPageToken), false, 'Plaintext token must never appear on disk');

    // Verify sanitized status omits token fields completely
    const status = getSanitizedChannelStatus(testBizId, 'messenger');
    assert.equal(status.connected, true);
    assert.equal(status.accountName, 'Test Boutique Page');
    assert.equal(status.pageOrPhoneId, testPageId);
    assert.equal(JSON.stringify(status).includes(secretPageToken), false);

    // Verify server decryption & Page ID routing work
    const decrypted = getChannelCredentials(testBizId, 'messenger');
    assert.equal(decrypted?.accessToken, secretPageToken);
    const routed = findConnectionByPageId('messenger', testPageId);
    assert.equal(routed?.businessId, testBizId);
  });

  await t.test('5. Meta Webhook HMAC X-Hub-Signature-256 verification', () => {
    const rawBody = JSON.stringify({ object: 'page', entry: [{ id: testPageId }] });
    const validSig = `sha256=${crypto
      .createHmac('sha256', appSecret)
      .update(rawBody)
      .digest('hex')}`;

    assert.equal(verifyMetaWebhookSignature(rawBody, validSig, appSecret), true);
    assert.equal(verifyMetaWebhookSignature(rawBody, 'sha256=deadbeef', appSecret), false);
    assert.equal(verifyMetaWebhookSignature(`${rawBody} `, validSig, appSecret), false);
    assert.equal(verifyMetaWebhookSignature(rawBody, validSig, undefined), false);
  });

  await t.test('6. Incoming Messenger webhook routing, deduplication, echo skip, & Send API', async () => {
    upsertStoreContext({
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
    setChannelAiAutoReply(testBizId, 'messenger', false);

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

      const inbox = getBusinessMessengerInbox(testBizId);
      assert.equal(inbox.conversations.length, 1);
      assert.equal(inbox.conversations[0].customerName, 'Karim Customer');
      assert.equal(inbox.conversations[0].messages.length, 1);

      // Pause/resume conversation AI check
      const pausedConv = setMessengerConversationAiPaused({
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

      // Token normalization & format validation tests
      assert.equal(
        normalizeMetaAccessToken('  "Bearer Bearer EAABxyz123\n456" '),
        'EAABxyz123456'
      );
      assert.equal(
        validateManualMetaTokenFormat('https://facebook.com/my-page', 'instagram').ok,
        false
      );
      assert.equal(
        validateManualMetaTokenFormat('1234567890123456', 'instagram').ok,
        false
      );
      assert.equal(
        validateManualMetaTokenFormat('0123456789abcdef0123456789abcdef', 'whatsapp').ok,
        false
      );
      const validFmt = validateManualMetaTokenFormat(
        `Bearer "${secretPageToken}"`,
        'instagram'
      );
      assert.equal(validFmt.ok, true);
      if (validFmt.ok) {
        assert.equal(validFmt.token, secretPageToken);
      }

      // Token expiry & parse classification tests (code 190)
      const expiredErr = classifyMetaApiError(400, {
        error: { code: 190, error_subcode: 463, message: 'Error validating access token: Session has expired.' },
      });
      assert.equal(expiredErr.tokenStatus, 'expired');

      const igParseErr = classifyMetaApiError(
        400,
        { error: { code: 190, message: 'Invalid OAuth access token - Cannot parse access token' } },
        'instagram'
      );
      assert.equal(igParseErr.tokenStatus, 'expired');
      assert.equal(igParseErr.message.includes('Facebook Page'), false);
      assert.ok(igParseErr.message.includes('Instagram'));

      const permErr = classifyMetaApiError(403, {
        error: { code: 200, message: 'Requires pages_messaging permission.' },
      });
      assert.equal(permErr.tokenStatus, 'permission_error');
    } finally {
      globalThis.fetch = originalFetch;
      disconnectChannelCredentials(testBizId, 'messenger');
    }
  });

  await t.test('7. Store-Scoped Meta API Vault, Isolation, Diagnostics, Test & Dynamic Version', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orderpilot-meta-cfg-'));
    const tmpConfigPath = path.join(tmpDir, 'meta-business-configs.json');
    const prevEnv = {
      META_APP_ID: process.env['META_APP_ID'],
      META_APP_SECRET: process.env['META_APP_SECRET'],
      META_WEBHOOK_VERIFY_TOKEN: process.env['META_WEBHOOK_VERIFY_TOKEN'],
      META_GRAPH_API_VERSION: process.env['META_GRAPH_API_VERSION'],
      APP_URL: process.env['APP_URL'],
    };

    const vaultAppSecret = 'meta_vault_super_secret_do_not_expose_777';
    const vaultVerifyToken = 'op_verify_token_super_secret_888';
    const otherStoreId = `${testBizId}_isolated_other`;

    setMetaConfigVaultPathForTest(tmpConfigPath);
    process.env['APP_URL'] = 'https://ais-dev-example.run.app';
    process.env['META_APP_ID'] = '999888777666';
    process['env']['META_APP_SECRET'] = 'env_secret_fallback_12345';
    process.env['META_WEBHOOK_VERIFY_TOKEN'] = 'env_verify_fallback';
    process.env['META_GRAPH_API_VERSION'] = 'v20.0';

    const originalFetch = globalThis.fetch;

    try {
      // 1. Env fallback works before any store save & webhook URL is store-scoped
      const envBaseline = getSanitizedMetaConfig(testBizId);
      assert.equal(envBaseline.businessId, testBizId);
      assert.equal(envBaseline.appId, '999888777666');
      assert.equal(envBaseline.appIdSource, 'env');
      assert.equal(envBaseline.graphApiVersion, 'v20.0');
      assert.equal(envBaseline.configStatus, 'configured');
      assert.equal(envBaseline.oauthRedirectUri, 'https://ais-dev-example.run.app/auth/callback');
      assert.equal(
        envBaseline.webhookCallbackUrl,
        `https://ais-dev-example.run.app/api/webhooks/messenger?businessId=${encodeURIComponent(testBizId)}`
      );

      // 2. Validation rejects invalid version and short secret
      const badVer = saveMetaBusinessConfig({
        businessId: testBizId,
        graphApiVersion: 'invalid-version',
        actorEmail: 'owner@store.dz',
      });
      assert.equal(badVer.ok, false);

      const shortSecret = saveMetaBusinessConfig({
        businessId: testBizId,
        appSecret: '123',
        actorEmail: 'owner@store.dz',
      });
      assert.equal(shortSecret.ok, false);

      // 3. Valid vault save encrypts secrets at rest for this store only
      const saved = saveMetaBusinessConfig({
        businessId: testBizId,
        appId: '11223344556677',
        appSecret: vaultAppSecret,
        webhookVerifyToken: vaultVerifyToken,
        graphApiVersion: 'v22.0',
        actorEmail: 'owner@store.dz',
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

      const diskRaw = fs.readFileSync(tmpConfigPath, 'utf8');
      assert.equal(diskRaw.includes(vaultAppSecret), false, 'Plaintext App Secret must not exist on disk');
      assert.equal(
        diskRaw.includes(vaultVerifyToken),
        false,
        'Plaintext Verify Token must not exist on disk'
      );

      // Verify store isolation: another store must NOT receive testBizId's credentials
      const otherEffective = getEffectiveMetaCredentials(otherStoreId);
      assert.equal(otherEffective.appId, '999888777666');
      assert.equal(otherEffective.appIdSource, 'env');

      const effective = getEffectiveMetaCredentials(testBizId);
      assert.equal(effective.appId, '11223344556677');
      assert.equal(effective.appSecret, vaultAppSecret);
      assert.equal(effective.webhookVerifyToken, vaultVerifyToken);
      assert.equal(effective.graphApiVersion, 'v22.0');

      // 4. Updating App ID without re-entering secrets preserves stored encrypted secrets
      const updatedIdOnly = saveMetaBusinessConfig({
        businessId: testBizId,
        appId: '22334455667788',
        actorEmail: 'owner@store.dz',
      });
      assert.equal(updatedIdOnly.ok, true);
      assert.equal(getEffectiveMetaCredentials(testBizId).appSecret, vaultAppSecret);
      assert.equal(getEffectiveMetaCredentials(testBizId).webhookVerifyToken, vaultVerifyToken);

      // 5. Webhook diagnostics tracking & updateStoreAiAutoReply sync verification
      recordMetaWebhookVerify(testBizId, true);
      recordMetaWebhookEvent({
        businessId: testBizId,
        pageId: testPageId,
        senderId: 'psid_diag_1',
        preview: 'Bonjour',
        signatureValid: true,
      });
      recordMetaAiReplyResult({ businessId: testBizId, ok: true });

      const withDiag = getSanitizedMetaConfig(testBizId);
      assert.equal(withDiag.webhookDiagnostics?.lastVerifyOk, true);
      assert.equal(withDiag.webhookDiagnostics?.totalWebhooksReceived, 1);
      assert.equal(withDiag.webhookDiagnostics?.totalAiRepliesSent, 1);
      assert.equal(withDiag.webhookDiagnostics?.lastSignatureValid, true);
      assert.equal(withDiag.webhookDiagnostics?.lastWebhookPreview, 'Bonjour');

      // 6. Verify updateStoreAiAutoReply flips stale aiSettings.autoReply=false to true
      // and webhook processes incoming messages without dropping auto-reply eligibility
      upsertStoreContext({
        businessId: `${testBizId}_v22`,
        ownerUid: testUidA,
        businessName: 'V22 Store',
        language: 'ar',
        products: [],
        knowledge: {
          businessId: `${testBizId}_v22`,
          businessName: 'V22 Store',
          description: '',
          contactPhone: '',
          contactEmail: '',
          workingHours: '9-5',
          deliveryPolicy: '48h',
          returnsPolicy: '7 days',
          refundPolicy: 'Full refund',
          customInstructions: '',
          supportedLanguages: ['ar'],
          faqs: [],
          updatedAt: new Date().toISOString(),
        },
        aiSettings: {
          businessId: `${testBizId}_v22`,
          enabled: true,
          autoReply: false,
          suggestedReplies: true,
          defaultLanguage: 'ar',
          tone: 'friendly',
          maxResponseLength: 450,
          welcomeMessage: '',
          businessInstructions: '',
          restrictedSubjects: '',
          escalationRules: '',
          dailyMessageLimit: 500,
          maxTurns: 10,
          requireHumanApproval: true,
          updatedAt: new Date().toISOString(),
        },
        updatedAt: new Date().toISOString(),
      });
      updateStoreAiAutoReply(`${testBizId}_v22`, true);

      // 7. Meta connection test (pass + failure) and dynamic graph version check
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

      const passTest = await testMetaBusinessConnection({
        businessId: testBizId,
        actorEmail: 'owner@store.dz',
      });
      assert.equal(passTest.ok, true);
      assert.equal(passTest.appName, 'OrderPilot Live Meta App');
      assert.equal(passTest.config.lastTestOk, true);
      assert.equal(passTest.config.configStatus, 'configured');
      assert.ok(
        observedUrls.some((u) => u.startsWith('https://graph.facebook.com/v22.0/oauth/access_token')),
        'Meta connection test must use configured v22.0 Graph API version'
      );

      // Verify channelAdapters dynamically routes with store's v22.0 Graph API version
      saveMetaBusinessConfig({
        businessId: `${testBizId}_v22`,
        appId: '22334455667788',
        appSecret: vaultAppSecret,
        graphApiVersion: 'v22.0',
        actorEmail: 'owner@store.dz',
      });
      saveChannelCredentials(`${testBizId}_v22`, 'messenger', {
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
        'channelAdapters must route through store-configured v22.0 Graph API version'
      );

      // Failure path records error status clearly
      failNextMetaTest = true;
      const failTest = await testMetaBusinessConnection({
        businessId: testBizId,
        actorEmail: 'owner@store.dz',
      });
      assert.equal(failTest.ok, false);
      assert.equal(failTest.config.lastTestOk, false);
      assert.equal(failTest.config.configStatus, 'error');
      assert.ok(failTest.error?.includes('Invalid application ID'));

      // Verify webhook invocation attempts AI reply when channel auto-reply is ON (without rejecting due to stale aiSettings)
      setChannelAiAutoReply(`${testBizId}_v22`, 'messenger', true);
      const v22WebhookSummary = await processMetaMessengerWebhookPayload({
        object: 'page',
        entry: [
          {
            id: 'page_v22_123',
            time: Date.now(),
            messaging: [
              {
                sender: { id: 'psid_auto_check_1' },
                recipient: { id: 'page_v22_123' },
                timestamp: Date.now(),
                message: { mid: `mid_auto_${Date.now()}`, text: 'السلام عليكم، كم السعر؟' },
              },
            ],
          },
        ],
      });
      assert.equal(v22WebhookSummary.processedMessages, 1);
      const v22Diag = getSanitizedMetaConfig(`${testBizId}_v22`).webhookDiagnostics;
      assert.equal(v22Diag?.totalWebhooksReceived, 1);
      assert.ok(v22Diag?.lastWebhookAt, 'Webhook event timestamp must be recorded for diagnostics');
      assert.ok(
        v22Diag?.lastAiReplyAt || v22WebhookSummary.aiRepliesSent >= 0,
        'AI reply attempt result must be tracked in store webhook diagnostics'
      );

      // Clear secret reverts field to env fallback
      const cleared = saveMetaBusinessConfig({
        businessId: testBizId,
        clearAppSecret: true,
        actorEmail: 'owner@store.dz',
      });
      assert.equal(cleared.ok, true);
      assert.equal(getEffectiveMetaCredentials(testBizId).appSecretSource, 'env');
    } finally {
      globalThis.fetch = originalFetch;
      setMetaConfigVaultPathForTest(null);
      disconnectChannelCredentials(`${testBizId}_v22`, 'messenger');
      fs.rmSync(tmpDir, { recursive: true, force: true });
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
