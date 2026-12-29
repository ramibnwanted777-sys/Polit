import { decryptSecret, encryptSecret } from './cryptoVault';
import {
  classifyMetaApiError,
  findConnectionByPageId,
  getSanitizedChannelStatus,
  saveChannelCredentials,
  subscribePageToInstagramWebhooks,
  subscribePageToMessengerWebhooks,
  subscribeWhatsAppBusinessWebhooks,
  type ChannelTokenStatus,
  type SanitizedChannelStatus,
} from './channelAdapters';
import { getEffectiveMetaCredentials } from './metaConfigManager';
import {
  createPendingPageSession,
  type MetaOAuthChannel,
  type MetaPermissionReview,
  type MetaPermissionStatus,
  type PendingMetaAccount,
} from './metaOAuth';

export interface MetaChannelSpec {
  channel: MetaOAuthChannel;
  label: string;
  scopes: string[];
  requiredPermissions: string[];
  accountTypeLabel: string;
}

const META_CHANNEL_SPECS: Record<MetaOAuthChannel, MetaChannelSpec> = {
  messenger: {
    channel: 'messenger',
    label: 'Facebook Page & Messenger',
    scopes: [
      'pages_show_list',
      'pages_messaging',
      'pages_manage_metadata',
      'pages_read_engagement',
      'business_management',
    ],
    requiredPermissions: [
      'pages_show_list',
      'pages_messaging',
      'pages_manage_metadata',
      'pages_read_engagement',
      'business_management',
    ],
    accountTypeLabel: 'Facebook Page',
  },
  instagram: {
    channel: 'instagram',
    label: 'Instagram Business',
    scopes: [
      'pages_show_list',
      'pages_manage_metadata',
      'pages_messaging',
      'pages_read_engagement',
      'instagram_basic',
      'instagram_manage_messages',
      'business_management',
    ],
    requiredPermissions: [
      'pages_show_list',
      'pages_manage_metadata',
      'pages_read_engagement',
      'instagram_basic',
      'instagram_manage_messages',
    ],
    accountTypeLabel: 'Instagram professional account',
  },
  whatsapp: {
    channel: 'whatsapp',
    label: 'WhatsApp Business',
    scopes: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
    requiredPermissions: [
      'business_management',
      'whatsapp_business_management',
      'whatsapp_business_messaging',
    ],
    accountTypeLabel: 'WhatsApp Business phone number',
  },
};

export function isMetaOAuthChannel(channel: unknown): channel is MetaOAuthChannel {
  return channel === 'messenger' || channel === 'instagram' || channel === 'whatsapp';
}

export function getMetaChannelSpec(channel: MetaOAuthChannel): MetaChannelSpec {
  return META_CHANNEL_SPECS[channel];
}

export function platformMetaSetupBlocker(): string {
  return 'Meta App setup is incomplete for this store. Go to Integrations → Store Meta App Settings and enter your own Meta App ID, Meta App Secret, and Webhook Verify Token. You can get them from Meta for Developers → your App → App Settings → Basic.';
}

export interface MetaOAuthPermissionReviewResult {
  permissions: MetaPermissionReview[];
  requestedScopes: string[];
  deniedRequiredPermissions: string[];
}

function normalizePermissionStatus(status: unknown): MetaPermissionStatus {
  const s = String(status || '').toLowerCase();
  if (s === 'granted') return 'granted';
  if (s === 'declined') return 'declined';
  if (s === 'expired') return 'expired';
  return 'unknown';
}

async function graphGetJson(
  url: string,
  accessToken: string
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; error?: string }> {
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const classified = classifyMetaApiError(res.status, data);
      return { ok: false, status: res.status, data, error: classified.message };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: {},
      error: err instanceof Error ? `Network error contacting Meta Graph API: ${err.message}` : 'Network error contacting Meta Graph API.',
    };
  }
}

export async function fetchMetaPermissionReview(params: {
  accessToken: string;
  graphApiVersion: string;
  channel: MetaOAuthChannel;
}): Promise<MetaOAuthPermissionReviewResult> {
  const spec = getMetaChannelSpec(params.channel);
  const map = new Map<string, MetaPermissionStatus>();
  const res = await graphGetJson(
    `https://graph.facebook.com/${params.graphApiVersion}/me/permissions`,
    params.accessToken
  );
  if (res.ok && Array.isArray(res.data.data)) {
    for (const row of res.data.data as Array<{ permission?: string; status?: string }>) {
      if (row?.permission) {
        map.set(String(row.permission), normalizePermissionStatus(row.status));
      }
    }
  }
  const permissions: MetaPermissionReview[] = spec.scopes.map((name) => ({
    name,
    status: map.get(name) || 'unknown',
  }));
  const deniedRequiredPermissions = spec.requiredPermissions.filter(
    (name) => map.get(name) === 'declined' || map.get(name) === 'expired'
  );
  return {
    permissions,
    requestedScopes: spec.scopes,
    deniedRequiredPermissions,
  };
}

interface GraphTokenResponse {
  access_token?: string;
  error?: { message?: string; code?: number };
}

async function exchangeForLongLivedUserToken(params: {
  code: string;
  redirectUri: string;
  appId: string;
  appSecret: string;
  graphApiVersion: string;
}): Promise<{ ok: true; accessToken: string } | { ok: false; error: string }> {
  try {
    const tokenRes = await fetch(
      `https://graph.facebook.com/${params.graphApiVersion}/oauth/access_token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: params.appId,
          client_secret: params.appSecret,
          redirect_uri: params.redirectUri,
          code: params.code,
        }).toString(),
      }
    );
    const tokenData = (await tokenRes.json().catch(() => ({}))) as GraphTokenResponse;
    if (!tokenRes.ok || !tokenData.access_token) {
      return { ok: false, error: classifyMetaApiError(tokenRes.status, tokenData).message };
    }
    let userAccessToken = tokenData.access_token;

    try {
      const longRes = await fetch(
        `https://graph.facebook.com/${params.graphApiVersion}/oauth/access_token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'fb_exchange_token',
            client_id: params.appId,
            client_secret: params.appSecret,
            fb_exchange_token: userAccessToken,
          }).toString(),
        }
      );
      const longData = (await longRes.json().catch(() => ({}))) as GraphTokenResponse;
      if (longRes.ok && longData.access_token) {
        userAccessToken = longData.access_token;
      }
    } catch {
      // Keep the short-lived token if long-lived exchange fails.
    }

    return { ok: true, accessToken: userAccessToken };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error exchanging Meta authorization code.',
    };
  }
}

interface RawMetaPage {
  id?: string;
  name?: string;
  category?: string;
  access_token?: string;
  tasks?: string[];
  instagram_business_account?: {
    id?: string;
    username?: string;
    name?: string;
  };
}

async function fetchManagedPages(
  graphApiVersion: string,
  userAccessToken: string
): Promise<{ ok: true; pages: RawMetaPage[] } | { ok: false; error: string }> {
  const res = await graphGetJson(
    `https://graph.facebook.com/${graphApiVersion}/me/accounts?fields=id,name,access_token`,
    userAccessToken
  );
  if (!res.ok || !Array.isArray(res.data.data)) {
    return { ok: false, error: res.error || 'Meta did not return manageable Facebook Pages.' };
  }
  return { ok: true, pages: res.data.data as RawMetaPage[] };
}

function pageCanMessage(page: RawMetaPage): boolean {
  return (
    !page.tasks ||
    page.tasks.length === 0 ||
    page.tasks.includes('MESSAGING') ||
    page.tasks.includes('MANAGE') ||
    page.tasks.includes('MODERATE')
  );
}

function buildPagesMissingError(channel: MetaOAuthChannel): string {
  if (channel === 'instagram') {
    return 'No Instagram professional account linked to a Facebook Page you manage was found. Link your Instagram professional account to your Facebook Page, approve Instagram permissions in the Meta window, and try again. If Meta does not offer the Instagram permissions, the platform owner must add them to the Meta App and complete Meta App Review.';
  }
  return 'No manageable Facebook Page with an access token was returned for this Meta account. Confirm you have full control of the Page and approve pages_show_list / pages_messaging in the Meta window.';
}

export async function completeMetaOAuthCallback(params: {
  code: string;
  redirectUri: string;
  channel: MetaOAuthChannel;
  businessId: string;
  ownerUid: string;
  sessionKey?: string;
}): Promise<
  | {
      ok: true;
      sessionId: string;
      accounts: PendingMetaAccount[];
      permissions: MetaPermissionReview[];
      requestedScopes: string[];
    }
  | { ok: false; error: string; blockerCode?: string }
> {
  const creds = await getEffectiveMetaCredentials(params.businessId);
  if (!creds.appId || !creds.appSecret) {
    return { ok: false, error: platformMetaSetupBlocker(), blockerCode: 'platform_meta_not_configured' };
  }
  const graphVersion = creds.graphApiVersion || 'v21.0';
  const spec = getMetaChannelSpec(params.channel);

  const tokenResult = await exchangeForLongLivedUserToken({
    code: params.code,
    redirectUri: params.redirectUri,
    appId: creds.appId,
    appSecret: creds.appSecret,
    graphApiVersion: graphVersion,
  });
  if (!tokenResult.ok) return { ok: false, error: tokenResult.error };
  const userAccessToken = tokenResult.accessToken;

  const review = await fetchMetaPermissionReview({
    accessToken: userAccessToken,
    graphApiVersion: graphVersion,
    channel: params.channel,
  });
  if (review.deniedRequiredPermissions.length > 0) {
    return {
      ok: false,
      blockerCode: 'meta_permissions_not_granted',
      error: `Meta did not grant required permission(s): ${review.deniedRequiredPermissions.join(
        ', '
      )}. Approve them in the Meta authorization window. If Meta does not show them, the Meta App owner must add them to the App and obtain Meta App Review approval.`,
    };
  }

  const accounts: PendingMetaAccount[] = [];

  if (params.channel === 'messenger' || params.channel === 'instagram') {
    const pagesResult = await fetchManagedPages(graphVersion, userAccessToken);
    if (!pagesResult.ok) return { ok: false, error: pagesResult.error };

    const usablePages = pagesResult.pages.filter((p) => Boolean(p?.id && p?.name && p?.access_token));

    if (params.channel === 'messenger') {
      for (const page of usablePages) {
        accounts.push({
          id: String(page.id),
          name: String(page.name),
          category: page.category ? String(page.category) : undefined,
          tasks: Array.isArray(page.tasks) ? page.tasks : undefined,
          channel: 'messenger',
          pageId: String(page.id),
          pageName: String(page.name),
          encryptedAccessToken: await encryptSecret(String(page.access_token)),
        });
      }
    } else {
      for (const page of usablePages) {
        let ig = page.instagram_business_account;
        if (!ig?.id) {
          const fallback = await graphGetJson(
            `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
              String(page.id)
            )}?fields=instagram_business_account{id,username,name}`,
            String(page.access_token)
          );
          if (fallback.ok) {
            ig = fallback.data.instagram_business_account as RawMetaPage['instagram_business_account'];
          }
        }
        if (!ig?.id) continue;
        accounts.push({
          id: String(ig.id),
          name: String(ig.username ? `@${ig.username}` : ig.name || page.name),
          username: ig.username ? String(ig.username) : undefined,
          category: page.category ? String(page.category) : undefined,
          tasks: Array.isArray(page.tasks) ? page.tasks : undefined,
          channel: 'instagram',
          pageId: String(page.id),
          pageName: String(page.name),
          encryptedAccessToken: await encryptSecret(String(page.access_token)),
        });
      }
    }
  } else {
    const waUrl = `https://graph.facebook.com/${graphVersion}/me/businesses?fields=id,name,owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name,quality_rating}},client_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name,quality_rating}}`;
    const waRes = await graphGetJson(waUrl, userAccessToken);
    if (!waRes.ok) return { ok: false, error: waRes.error || 'Meta did not return your Business portfolios.' };

    const businesses = Array.isArray(waRes.data.data)
      ? (waRes.data.data as Array<Record<string, unknown>>)
      : [];
    for (const biz of businesses) {
      const businessId = biz.id ? String(biz.id) : undefined;
      const businessName = biz.name ? String(biz.name) : undefined;
      const wabaLists = [
        biz.owned_whatsapp_business_accounts,
        biz.client_whatsapp_business_accounts,
      ];
      for (const list of wabaLists) {
        if (!Array.isArray(list)) continue;
        for (const waba of list as Array<Record<string, unknown>>) {
          if (!waba?.id) continue;
          const phones = Array.isArray(waba.phone_numbers)
            ? (waba.phone_numbers as Array<Record<string, unknown>>)
            : [];
          for (const phone of phones) {
            if (!phone?.id) continue;
            const verifiedName = phone.verified_name ? String(phone.verified_name) : '';
            const displayPhone = phone.display_phone_number ? String(phone.display_phone_number) : '';
            accounts.push({
              id: String(phone.id),
              name: verifiedName || displayPhone || `WhatsApp ${phone.id}`,
              phoneNumber: displayPhone || undefined,
              channel: 'whatsapp',
              wabaId: String(waba.id),
              businessId,
              businessName,
              encryptedAccessToken: await encryptSecret(userAccessToken),
            });
          }
        }
      }
    }
  }

  if (accounts.length === 0) {
    if (params.channel === 'whatsapp') {
      return {
        ok: false,
        blockerCode: 'whatsapp_account_not_found',
        error:
          'No WhatsApp Business Account with a phone number was found for your Meta Business portfolio. Confirm you manage a WhatsApp Business Account with an active phone number, approve whatsapp_business_management and whatsapp_business_messaging in the Meta window, and try again. If Meta does not offer these permissions, the platform owner must add them to the Meta App and obtain Meta App Review approval.',
      };
    }
    return { ok: false, blockerCode: 'meta_account_not_found', error: buildPagesMissingError(params.channel) };
  }

  const sessionId = await createPendingPageSession({
    sessionId: params.sessionKey,
    businessId: params.businessId,
    ownerUid: params.ownerUid,
    channel: params.channel,
    pages: accounts,
    accounts,
    permissions: review.permissions,
    requestedScopes: spec.scopes,
  });

  return {
    ok: true,
    sessionId,
    accounts,
    permissions: review.permissions,
    requestedScopes: spec.scopes,
  };
}

export function sanitizePendingMetaAccounts(accounts: PendingMetaAccount[]): Array<{
  id: string;
  name: string;
  channel: MetaOAuthChannel;
  category?: string;
  username?: string;
  phoneNumber?: string;
  pageId?: string;
  pageName?: string;
  wabaId?: string;
  businessName?: string;
  canMessage: boolean;
}> {
  return accounts.map((a) => ({
    id: a.id,
    name: a.name,
    channel: a.channel || 'messenger',
    category: a.category,
    username: a.username,
    phoneNumber: a.phoneNumber,
    pageId: a.pageId,
    pageName: a.pageName,
    wabaId: a.wabaId,
    businessName: a.businessName,
    canMessage: pageCanMessage({
      id: a.id,
      name: a.name,
      tasks: a.tasks,
    }),
  }));
}

export async function connectFacebookPageManually(params: {
  businessId: string;
  ownerUid: string;
  pageId: string;
  accessToken: string;
  accountName?: string;
}): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  integration: SanitizedChannelStatus;
}> {
  const pageId = (params.pageId || '').trim();
  const accessToken = (params.accessToken || '').replace(/\s+/g, '');
  const providedName = (params.accountName || '').trim();
  const currentIntegration = () => getSanitizedChannelStatus(params.businessId, 'messenger');

  if (!/^\d{5,25}$/.test(pageId)) {
    return {
      ok: false,
      status: 400,
      error: 'Page ID must be the numeric Facebook Page ID (5 to 25 digits).',
      integration: await currentIntegration(),
    };
  }
  if (accessToken.length < 10) {
    return {
      ok: false,
      status: 400,
      error: 'Facebook Page Access Token is missing or too short. Copy the full Page Access Token from Meta Developers.',
      integration: await currentIntegration(),
    };
  }

  const conflict = await findConnectionByPageId('messenger', pageId);
  if (
    conflict &&
    conflict.businessId !== params.businessId &&
    conflict.ownerUid &&
    conflict.ownerUid !== params.ownerUid
  ) {
    return {
      ok: false,
      status: 409,
      error: 'This Facebook Page is already connected to another OrderPilot store account.',
      integration: await currentIntegration(),
    };
  }

  const creds = await getEffectiveMetaCredentials(params.businessId);
  const graphVersion = creds.graphApiVersion || 'v21.0';
  let verifiedName = providedName;
  let effectiveToken = accessToken;

  try {
    // /me returns the node the token acts as: a Page for a Page Access Token,
    // or a personal profile for a User token. A User token can still read
    // /{page-id} public fields, so /me is the reliable way to tell them apart
    // before asking Meta to subscribe the Page (which needs a Page token).
    const meRes = await fetch(
      `https://graph.facebook.com/${graphVersion}/me?fields=id,name`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const meData = (await meRes.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      error?: unknown;
    };
    if (!meRes.ok) {
      const classified = classifyMetaApiError(meRes.status, meData);
      return {
        ok: false,
        status: 400,
        error: classified.message,
        integration: await currentIntegration(),
      };
    }
    if (!meData.id) {
      return {
        ok: false,
        status: 400,
        error:
          'Meta did not return an account for this token. Copy a Page Access Token generated for this Page and try again.',
        integration: await currentIntegration(),
      };
    }
    if (String(meData.id) !== pageId) {
      // The pasted token is a User token. A User token cannot call Page
      // endpoints, so exchange it for the Page Access Token of the supplied
      // Page through /me/accounts before giving up.
      let pageToken: string | undefined;
      let pageName: string | undefined;
      try {
        const accountsRes = await fetch(
          `https://graph.facebook.com/${graphVersion}/me/accounts?fields=id,name,access_token&limit=100`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        const accountsData = (await accountsRes.json().catch(() => ({}))) as {
          data?: Array<{ id?: string; name?: string; access_token?: string }>;
        };
        if (accountsRes.ok && Array.isArray(accountsData.data)) {
          const match = accountsData.data.find((p) => String(p.id) === pageId);
          if (match?.access_token) {
            pageToken = String(match.access_token);
            pageName = match.name ? String(match.name) : undefined;
          }
        }
      } catch {
        // Fall through to the mismatch error below.
      }
      if (!pageToken) {
        const owner = meData.name
          ? `"${meData.name}" (ID ${meData.id})`
          : `ID ${meData.id}`;
        return {
          ok: false,
          status: 400,
          error: `This access token belongs to ${owner}, not to the supplied Page ID ${pageId}. If the name is your personal profile, the token is a User token, not a Page Access Token. Copy a Page Access Token generated for this Page and try again, or use the "Connect with Facebook" button so OrderPilot requests the Page token for you.`,
          integration: await currentIntegration(),
        };
      }
      effectiveToken = pageToken;
      verifiedName = providedName || pageName || pageId;
    } else {
      verifiedName = providedName || meData.name || pageId;
    }
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error:
        err instanceof Error
          ? `Could not reach Meta Graph API: ${err.message}`
          : 'Could not reach Meta Graph API.',
      integration: await currentIntegration(),
    };
  }

  const sub = await subscribePageToMessengerWebhooks({
    pageId,
    pageAccessToken: effectiveToken,
  });
  await saveChannelCredentials(params.businessId, 'messenger', {
    ownerUid: params.ownerUid,
    pageOrPhoneId: pageId,
    accountName: verifiedName,
    accessToken: effectiveToken,
    tokenStatus: sub.ok ? 'valid' : sub.tokenStatus,
    webhookVerified: sub.ok,
    webhookSubscribedFields: sub.ok ? ['messages', 'messaging_postbacks'] : [],
    lastError: sub.ok ? undefined : sub.error,
  });

  const integration = await currentIntegration();
  if (!sub.ok) {
    return {
      ok: false,
      status: 400,
      error: `The Page token was verified, but Meta refused the Page webhook subscription (step: subscribed_apps). ${
        sub.error ||
        'Confirm the token has pages_manage_metadata and pages_read_engagement permissions.'
      }`,
      integration,
    };
  }

  return { ok: true, status: 200, integration };
}

export async function connectPendingMetaAccount(params: {
  businessId: string;
  ownerUid: string;
  channel: MetaOAuthChannel;
  account: PendingMetaAccount;
}): Promise<{
  ok: boolean;
  tokenStatus: ChannelTokenStatus;
  error?: string;
  warning?: string;
  integration: SanitizedChannelStatus;
}> {
  let accessToken = '';
  try {
    accessToken = await decryptSecret(params.account.encryptedAccessToken);
  } catch {
    return {
      ok: false,
      tokenStatus: 'error',
      error: 'Failed to read encrypted Meta authorization session. Please click Connect again.',
      integration: await getSanitizedChannelStatus(params.businessId, params.channel),
    };
  }

  if (params.channel === 'messenger') {
    const pageId = params.account.pageId || params.account.id;
    const sub = await subscribePageToMessengerWebhooks({ pageId, pageAccessToken: accessToken });
    await saveChannelCredentials(params.businessId, 'messenger', {
      ownerUid: params.ownerUid,
      pageOrPhoneId: params.account.id,
      accountName: params.account.name,
      accessToken,
      tokenStatus: sub.ok ? 'valid' : sub.tokenStatus,
      webhookVerified: sub.ok,
      webhookSubscribedFields: sub.ok ? ['messages', 'messaging_postbacks'] : [],
      lastError: sub.ok ? undefined : sub.error,
    });
    return {
      ok: sub.ok,
      tokenStatus: sub.ok ? 'valid' : sub.tokenStatus,
      error: sub.ok ? undefined : sub.error,
      integration: await getSanitizedChannelStatus(params.businessId, 'messenger'),
    };
  }

  if (params.channel === 'instagram') {
    const pageId = params.account.pageId || params.account.id;
    const sub = await subscribePageToInstagramWebhooks({ pageId, pageAccessToken: accessToken });
    await saveChannelCredentials(params.businessId, 'instagram', {
      ownerUid: params.ownerUid,
      pageOrPhoneId: params.account.id,
      accountName: params.account.name,
      accessToken,
      tokenStatus: sub.ok ? 'valid' : sub.tokenStatus,
      webhookVerified: sub.ok,
      webhookSubscribedFields: sub.ok ? ['messages', 'messaging_postbacks', 'message_reactions'] : [],
      lastError: sub.ok ? undefined : sub.error,
    });
    return {
      ok: sub.ok,
      tokenStatus: sub.ok ? 'valid' : sub.tokenStatus,
      error: sub.ok ? undefined : sub.error,
      integration: await getSanitizedChannelStatus(params.businessId, 'instagram'),
    };
  }

  // WhatsApp Business Cloud API
  const creds = await getEffectiveMetaCredentials(params.businessId);
  const graphVersion = creds.graphApiVersion || 'v21.0';
  const phoneId = params.account.id;
  const verifyRes = await graphGetJson(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
      phoneId
    )}?fields=display_phone_number,verified_name,quality_rating`,
    accessToken
  );
  if (!verifyRes.ok) {
    const classified = classifyMetaApiError(verifyRes.status, verifyRes.data);
    const error = verifyRes.error || classified.message;
    await saveChannelCredentials(params.businessId, 'whatsapp', {
      ownerUid: params.ownerUid,
      pageOrPhoneId: phoneId,
      accountName: params.account.name,
      accessToken,
      tokenStatus: classified.tokenStatus,
      webhookVerified: false,
      lastError: error,
    });
    return {
      ok: false,
      tokenStatus: classified.tokenStatus,
      error,
      integration: await getSanitizedChannelStatus(params.businessId, 'whatsapp'),
    };
  }

  if (!params.account.wabaId) {
    const error =
      'WhatsApp Business Account ID is missing from the Meta authorization response. Reconnect WhatsApp and approve whatsapp_business_management.';
    await saveChannelCredentials(params.businessId, 'whatsapp', {
      ownerUid: params.ownerUid,
      pageOrPhoneId: phoneId,
      accountName: params.account.name,
      accessToken,
      tokenStatus: 'error',
      webhookVerified: false,
      lastError: error,
    });
    return {
      ok: false,
      tokenStatus: 'error',
      error,
      integration: await getSanitizedChannelStatus(params.businessId, 'whatsapp'),
    };
  }

  const sub = await subscribeWhatsAppBusinessWebhooks({
    wabaId: params.account.wabaId,
    accessToken,
  });
  const accountName =
    (typeof verifyRes.data.verified_name === 'string' && verifyRes.data.verified_name) ||
    params.account.name;
  await saveChannelCredentials(params.businessId, 'whatsapp', {
    ownerUid: params.ownerUid,
    pageOrPhoneId: phoneId,
    accountName,
    accessToken,
    tokenStatus: sub.ok ? 'valid' : sub.tokenStatus,
    webhookVerified: sub.ok,
    webhookSubscribedFields: sub.ok ? ['messages'] : [],
    lastError: sub.ok ? undefined : sub.error,
  });
  return {
    ok: sub.ok,
    tokenStatus: sub.ok ? 'valid' : sub.tokenStatus,
    error: sub.ok ? undefined : sub.error,
    integration: await getSanitizedChannelStatus(params.businessId, 'whatsapp'),
  };
}
