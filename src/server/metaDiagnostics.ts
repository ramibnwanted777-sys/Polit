import type {
  MetaConnectionDiagnosticStatus,
  MetaMessengerConnectedStoreSummary,
  MessengerDiagnosticCheck,
  MessengerDiagnosticsReport,
} from '../shared/types';
import {
  classifyMetaApiError,
  getChannelCredentials,
  getSanitizedChannelStatus,
  listSanitizedChannelStatuses,
  updateChannelHealth,
} from './channelAdapters';
import {
  classifyPlatformMetaError,
  getEffectiveMetaCredentials,
  verifyMetaAppCredentials,
} from './metaConfigManager';
import { getRegisteredBusiness } from './superAdminSystem';

export const REQUIRED_MESSENGER_PERMISSIONS = [
  'pages_show_list',
  'pages_messaging',
  'pages_manage_metadata',
] as const;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractMetaErrorDetails(rawBody: unknown): {
  code?: number;
  subcode?: number;
  message?: string;
} {
  if (!rawBody || typeof rawBody !== 'object' || !('error' in rawBody)) return {};
  const errObj = (rawBody as { error?: { code?: number; error_subcode?: number; message?: string } }).error;
  return {
    code: errObj?.code !== undefined ? Number(errObj.code) : undefined,
    subcode: errObj?.error_subcode !== undefined ? Number(errObj.error_subcode) : undefined,
    message: errObj?.message ? String(errObj.message) : undefined,
  };
}

export function listMessengerStoreSummaries(): MetaMessengerConnectedStoreSummary[] {
  const statuses = listSanitizedChannelStatuses('messenger');
  return statuses.map((s) => {
    const biz = getRegisteredBusiness(s.businessId);
    return {
      businessId: s.businessId,
      businessName: biz?.name || s.accountName || s.businessId,
      ownerEmail: biz?.ownerEmail,
      connected: s.connected,
      status: s.status,
      pageId: s.pageOrPhoneId,
      pageName: s.accountName,
      tokenStatus: s.tokenStatus,
      webhookVerified: s.webhookVerified,
      lastCheckedAt: s.lastCheckedAt,
      lastError: s.lastError,
    };
  });
}

/**
 * Runs complete, separate A–F Facebook Messenger diagnostics:
 * A. Meta App authentication
 * B. Facebook Page connection
 * C. Page Access Token validity
 * D. Required Messenger permissions
 * E. Webhook verification
 * F. Messenger message sending capability
 *
 * Never marks Messenger as Connected unless Page connection and required permissions are verified.
 */
export async function runMessengerDiagnostics(params: {
  businessId?: string;
  timeoutMs?: number;
}): Promise<MessengerDiagnosticsReport> {
  const testedAt = new Date().toISOString();
  const timeoutMs = params.timeoutMs ?? 10000;
  const effective = getEffectiveMetaCredentials();
  const graphVersion = effective.graphApiVersion || 'v21.0';

  const targetBusinessId = params.businessId?.trim() || undefined;
  const bizRecord = targetBusinessId ? getRegisteredBusiness(targetBusinessId) : undefined;
  const storedCreds = targetBusinessId
    ? getChannelCredentials(targetBusinessId, 'messenger')
    : undefined;
  const storedStatus = targetBusinessId
    ? getSanitizedChannelStatus(targetBusinessId, 'messenger')
    : undefined;

  // A. Meta App Authentication
  const appVerify = await verifyMetaAppCredentials({ timeoutMs });
  const metaAppAuth: MessengerDiagnosticCheck = {
    key: 'metaAppAuth',
    code: 'A',
    title: 'Meta App Authentication',
    status: appVerify.ok
      ? 'passed'
      : appVerify.diagnostics.overallStatus === 'Configuration Missing'
      ? 'missing'
      : 'failed',
    detail: appVerify.ok
      ? `Meta App "${appVerify.appName || effective.appId}" authenticated via Graph ${graphVersion}.`
      : appVerify.error || 'Meta App authentication failed.',
    recommendedFix: appVerify.ok ? undefined : appVerify.diagnostics.recommendedFix,
  };

  let capturedCode: number | undefined = appVerify.diagnostics.metaErrorCode;
  let capturedSubcode: number | undefined = appVerify.diagnostics.metaErrorSubcode;
  let capturedCategory: string | undefined = appVerify.diagnostics.errorCategory;
  let networkErrorOccurred = appVerify.diagnostics.overallStatus === 'Network Error';
  let serviceErrorOccurred = appVerify.diagnostics.overallStatus === 'Meta Service Error';

  // B. Facebook Page Connection
  let pageConnection: MessengerDiagnosticCheck;
  let pageTasks: string[] = [];
  let verifiedPageName = storedStatus?.accountName || '';
  let pageReachable = false;

  if (!targetBusinessId || !storedCreds || !storedCreds.pageOrPhoneId || !storedCreds.accessToken) {
    pageConnection = {
      key: 'pageConnection',
      code: 'B',
      title: 'Facebook Page Connection',
      status: 'missing',
      detail: targetBusinessId
        ? 'No Facebook Page is connected to this store account.'
        : 'No Facebook Page selected or connected for Messenger diagnostics.',
      recommendedFix:
        'Store owner must open Integrations > Facebook Messenger and click "Connect Facebook Page" to authorize a Page via Meta OAuth.',
    };
  } else {
    try {
      const pageUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        storedCreds.pageOrPhoneId
      )}?fields=id,name,tasks`;
      const pageResp = await fetchWithTimeout(
        pageUrl,
        { headers: { Authorization: `Bearer ${storedCreds.accessToken}` } },
        timeoutMs
      );
      const pageBody = (await pageResp.json().catch(() => ({}))) as {
        id?: string;
        name?: string;
        tasks?: string[];
        error?: unknown;
      };

      if (!pageResp.ok || !pageBody.id) {
        const errDetails = extractMetaErrorDetails(pageBody);
        const classified = classifyMetaApiError(pageResp.status, pageBody);
        const platformClassified = classifyPlatformMetaError(pageResp.status, pageBody, graphVersion);
        capturedCode = capturedCode ?? errDetails.code;
        capturedSubcode = capturedSubcode ?? errDetails.subcode;
        capturedCategory = capturedCategory ?? platformClassified.errorCategory;
        if (platformClassified.overallStatus === 'Meta Service Error') serviceErrorOccurred = true;

        updateChannelHealth(targetBusinessId, 'messenger', {
          tokenStatus: classified.tokenStatus,
          lastError: classified.message,
        });

        pageConnection = {
          key: 'pageConnection',
          code: 'B',
          title: 'Facebook Page Connection',
          status: 'failed',
          detail: classified.message,
          recommendedFix:
            classified.tokenStatus === 'expired'
              ? 'Reconnect the Facebook Page via Meta OAuth to issue a fresh Page Access Token.'
              : 'Ensure the Facebook Page still exists and the store owner has Manage/Messaging access on the Page.',
        };
      } else {
        pageReachable = true;
        verifiedPageName = pageBody.name || verifiedPageName || pageBody.id;
        pageTasks = Array.isArray(pageBody.tasks) ? pageBody.tasks : [];
        pageConnection = {
          key: 'pageConnection',
          code: 'B',
          title: 'Facebook Page Connection',
          status: 'passed',
          detail: `Connected to Facebook Page "${verifiedPageName}" (ID: ${pageBody.id}).`,
        };
      }
    } catch (err) {
      networkErrorOccurred = true;
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      const msg = isTimeout
        ? `Timed out checking Facebook Page ${storedCreds.pageOrPhoneId}.`
        : err instanceof Error
        ? `Network error checking Facebook Page: ${err.message}`
        : 'Network error checking Facebook Page.';
      pageConnection = {
        key: 'pageConnection',
        code: 'B',
        title: 'Facebook Page Connection',
        status: 'failed',
        detail: msg,
        recommendedFix: 'Check server connectivity to https://graph.facebook.com and retry.',
      };
    }
  }

  // C. Page Access Token Validity + extract granted scopes via /debug_token or /me/permissions
  let pageAccessToken: MessengerDiagnosticCheck;
  let tokenValid = false;
  let tokenScopes: string[] | null = null;

  if (!storedCreds || !storedCreds.accessToken) {
    pageAccessToken = {
      key: 'pageAccessToken',
      code: 'C',
      title: 'Page Access Token Validity',
      status: 'missing',
      detail: 'No encrypted Facebook Page Access Token is stored for this store.',
      recommendedFix: 'Connect a Facebook Page via Meta OAuth in the Integrations section.',
    };
  } else if (appVerify.ok && appVerify.appAccessToken) {
    try {
      const debugUrl = new URL(`https://graph.facebook.com/${graphVersion}/debug_token`);
      debugUrl.searchParams.set('input_token', storedCreds.accessToken);
      debugUrl.searchParams.set('access_token', appVerify.appAccessToken);

      const debugResp = await fetchWithTimeout(debugUrl.toString(), {}, timeoutMs);
      const debugBody = (await debugResp.json().catch(() => ({}))) as {
        data?: {
          is_valid?: boolean;
          type?: string;
          app_id?: string;
          expires_at?: number;
          scopes?: string[];
          granular_scopes?: { scope?: string }[];
          error?: { code?: number; subcode?: number; message?: string };
        };
        error?: unknown;
      };

      if (!debugResp.ok || !debugBody.data) {
        const errDetails = extractMetaErrorDetails(debugBody);
        capturedCode = capturedCode ?? errDetails.code;
        capturedSubcode = capturedSubcode ?? errDetails.subcode;
        pageAccessToken = {
          key: 'pageAccessToken',
          code: 'C',
          title: 'Page Access Token Validity',
          status: 'failed',
          detail: errDetails.message || `Meta /debug_token returned HTTP ${debugResp.status}.`,
          recommendedFix: 'Verify App ID/Secret match the Facebook Page token and reconnect if needed.',
        };
      } else {
        const info = debugBody.data;
        const rawScopes = [
          ...(Array.isArray(info.scopes) ? info.scopes : []),
          ...(Array.isArray(info.granular_scopes)
            ? info.granular_scopes.map((g) => g?.scope).filter((s): s is string => Boolean(s))
            : []),
        ];
        if (rawScopes.length > 0) {
          tokenScopes = Array.from(new Set(rawScopes));
        }

        if (!info.is_valid) {
          capturedCode = capturedCode ?? info.error?.code ?? 190;
          capturedSubcode = capturedSubcode ?? info.error?.subcode;
          updateChannelHealth(targetBusinessId!, 'messenger', {
            tokenStatus: 'expired',
            lastError: info.error?.message || 'Facebook Page Access Token is invalid or expired.',
          });
          pageAccessToken = {
            key: 'pageAccessToken',
            code: 'C',
            title: 'Page Access Token Validity',
            status: 'failed',
            detail:
              info.error?.message ||
              'Page Access Token failed Meta /debug_token validation (expired or revoked).',
            recommendedFix: 'Click Reconnect Facebook Page in Integrations to generate a valid Page token.',
          };
        } else if (info.app_id && effective.appId && String(info.app_id) !== effective.appId) {
          pageAccessToken = {
            key: 'pageAccessToken',
            code: 'C',
            title: 'Page Access Token Validity',
            status: 'failed',
            detail: `Page token belongs to Meta App ${info.app_id}, which differs from configured App ID ${effective.appId}.`,
            recommendedFix: 'Reconnect the Facebook Page using the currently configured Meta App.',
          };
        } else {
          tokenValid = true;
          const expiryLabel =
            info.expires_at === 0
              ? 'Never expires (long-lived Page token)'
              : info.expires_at
              ? `Expires ${new Date(info.expires_at * 1000).toISOString()}`
              : 'Valid';
          pageAccessToken = {
            key: 'pageAccessToken',
            code: 'C',
            title: 'Page Access Token Validity',
            status: 'passed',
            detail: `Verified via Meta /debug_token (${info.type || 'PAGE'} token · ${expiryLabel}).`,
          };
        }
      }
    } catch (err) {
      networkErrorOccurred = true;
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Timed out validating Page Access Token via Meta /debug_token.'
          : err instanceof Error
          ? `Network error validating Page Access Token: ${err.message}`
          : 'Network error validating Page Access Token.';
      pageAccessToken = {
        key: 'pageAccessToken',
        code: 'C',
        title: 'Page Access Token Validity',
        status: 'failed',
        detail: msg,
        recommendedFix: 'Verify outbound connectivity to Meta Graph API and retry.',
      };
    }
  } else if (pageReachable) {
    // Meta App auth failed, so /debug_token couldn't run; verify token directly via /me
    try {
      const meResp = await fetchWithTimeout(
        `https://graph.facebook.com/${graphVersion}/me?fields=id,name`,
        { headers: { Authorization: `Bearer ${storedCreds.accessToken}` } },
        timeoutMs
      );
      if (meResp.ok) {
        tokenValid = true;
        pageAccessToken = {
          key: 'pageAccessToken',
          code: 'C',
          title: 'Page Access Token Validity',
          status: 'warning',
          detail:
            'Page token responds on /me, but full /debug_token verification requires Check A (Meta App Auth) to pass.',
          recommendedFix: 'Fix Meta App ID & App Secret in Check A so /debug_token can verify app binding.',
        };
      } else {
        const meBody = await meResp.json().catch(() => ({}));
        const classified = classifyMetaApiError(meResp.status, meBody);
        pageAccessToken = {
          key: 'pageAccessToken',
          code: 'C',
          title: 'Page Access Token Validity',
          status: 'failed',
          detail: classified.message,
          recommendedFix: 'Reconnect Facebook Page after fixing Meta App credentials.',
        };
      }
    } catch {
      networkErrorOccurred = true;
      pageAccessToken = {
        key: 'pageAccessToken',
        code: 'C',
        title: 'Page Access Token Validity',
        status: 'failed',
        detail: 'Network error validating Page Access Token.',
      };
    }
  } else {
    pageAccessToken = {
      key: 'pageAccessToken',
      code: 'C',
      title: 'Page Access Token Validity',
      status: 'failed',
      detail: 'Page Access Token could not be verified.',
      recommendedFix: 'Fix Meta App Auth (Check A) and reconnect your Facebook Page.',
    };
  }

  // Fallback to /me/permissions when /debug_token didn't supply scopes
  if (storedCreds?.accessToken && tokenValid && tokenScopes === null) {
    try {
      const permResp = await fetchWithTimeout(
        `https://graph.facebook.com/${graphVersion}/me/permissions`,
        { headers: { Authorization: `Bearer ${storedCreds.accessToken}` } },
        timeoutMs
      );
      if (permResp.ok) {
        const permBody = (await permResp.json().catch(() => ({}))) as {
          data?: { permission?: string; status?: string }[];
        };
        if (Array.isArray(permBody.data)) {
          tokenScopes = permBody.data
            .filter((p) => p?.status === 'granted' && Boolean(p.permission))
            .map((p) => String(p.permission));
        }
      }
    } catch {
      // Handled honestly below as unverifiable permissions
    }
  }

  // D. Required Messenger Permissions
  let messengerPermissions: MessengerDiagnosticCheck;
  let hasSendPermission = false;

  if (!storedCreds || !storedCreds.accessToken) {
    messengerPermissions = {
      key: 'messengerPermissions',
      code: 'D',
      title: 'Required Messenger Permissions',
      status: 'missing',
      detail: `Requires ${REQUIRED_MESSENGER_PERMISSIONS.join(', ')}. Connect a Facebook Page first.`,
      missingPermissions: [...REQUIRED_MESSENGER_PERMISSIONS],
      grantedPermissions: [],
      recommendedFix: 'Connect a Facebook Page via Meta OAuth and approve all requested permissions.',
    };
  } else if (!tokenValid) {
    messengerPermissions = {
      key: 'messengerPermissions',
      code: 'D',
      title: 'Required Messenger Permissions',
      status: 'failed',
      detail: 'Cannot verify Messenger permissions because Page Access Token is invalid.',
      missingPermissions: [...REQUIRED_MESSENGER_PERMISSIONS],
      grantedPermissions: [],
      recommendedFix: 'Reconnect Facebook Page to obtain a valid token with required Messenger permissions.',
    };
  } else if (tokenScopes === null) {
    messengerPermissions = {
      key: 'messengerPermissions',
      code: 'D',
      title: 'Required Messenger Permissions',
      status: 'failed',
      detail:
        'Meta did not return granted permission scopes for this token. Permissions cannot be assumed.',
      missingPermissions: [...REQUIRED_MESSENGER_PERMISSIONS],
      grantedPermissions: [],
      recommendedFix:
        'Ensure Check A (Meta App Auth) passes so /debug_token returns scopes, and reconnect the Facebook Page.',
    };
  } else {
    const grantedSet = new Set(tokenScopes);
    const missing = REQUIRED_MESSENGER_PERMISSIONS.filter((p) => !grantedSet.has(p));
    const hasPageMessagingTask =
      pageTasks.length === 0 ||
      pageTasks.includes('MESSAGING') ||
      pageTasks.includes('MANAGE') ||
      pageTasks.includes('MODERATE');

    if (missing.length > 0) {
      if (targetBusinessId) {
        updateChannelHealth(targetBusinessId, 'messenger', {
          tokenStatus: 'permission_error',
          lastError: `Missing required Meta permissions: ${missing.join(', ')}.`,
        });
      }
      messengerPermissions = {
        key: 'messengerPermissions',
        code: 'D',
        title: 'Required Messenger Permissions',
        status: 'failed',
        detail: `Missing required Messenger permission(s): ${missing.join(', ')}.`,
        grantedPermissions: tokenScopes,
        missingPermissions: missing,
        recommendedFix:
          'Reconnect the Facebook Page and approve pages_show_list, pages_messaging, and pages_manage_metadata (and complete Meta App Review for Live Mode).',
      };
    } else if (!hasPageMessagingTask) {
      if (targetBusinessId) {
        updateChannelHealth(targetBusinessId, 'messenger', {
          tokenStatus: 'permission_error',
          lastError: 'Facebook user lacks MESSAGING or MANAGE task on the selected Page.',
        });
      }
      messengerPermissions = {
        key: 'messengerPermissions',
        code: 'D',
        title: 'Required Messenger Permissions',
        status: 'failed',
        detail: `Token has scopes, but Page role tasks (${pageTasks.join(', ')}) do not allow MESSAGING.`,
        grantedPermissions: tokenScopes,
        missingPermissions: ['PAGE_TASK:MESSAGING'],
        recommendedFix:
          'Grant full Messaging / Page access in Facebook Page Settings > Page Access for the connecting user.',
      };
    } else {
      hasSendPermission = true;
      messengerPermissions = {
        key: 'messengerPermissions',
        code: 'D',
        title: 'Required Messenger Permissions',
        status: 'passed',
        detail: `All required Messenger permissions verified: ${REQUIRED_MESSENGER_PERMISSIONS.join(', ')}.`,
        grantedPermissions: tokenScopes,
        missingPermissions: [],
      };
    }
  }

  // E. Webhook Verification
  let webhookVerification: MessengerDiagnosticCheck;
  const hasVerifyToken = Boolean(effective.webhookVerifyToken);
  const hasAppSecret = Boolean(effective.appSecret);

  if (!hasVerifyToken || !hasAppSecret) {
    const missingItems = [
      !hasAppSecret ? 'Meta App Secret (HMAC signature validation)' : null,
      !hasVerifyToken ? 'Meta Webhook Verify Token' : null,
    ].filter(Boolean);
    webhookVerification = {
      key: 'webhookVerification',
      code: 'E',
      title: 'Webhook Verification',
      status: 'missing',
      detail: `Platform webhook configuration incomplete: missing ${missingItems.join(' and ')}.`,
      recommendedFix:
        'Configure Meta App Secret and Webhook Verify Token in Super Admin > Meta & Facebook API Settings, then verify the Callback URL in Meta Developers.',
    };
  } else if (!targetBusinessId || !storedCreds?.pageOrPhoneId || !storedCreds?.accessToken) {
    webhookVerification = {
      key: 'webhookVerification',
      code: 'E',
      title: 'Webhook Verification',
      status: 'warning',
      detail:
        'Platform Webhook Verify Token is configured, but no Facebook Page is connected to verify Page subscription.',
      recommendedFix: 'Connect a Facebook Page so OrderPilot can subscribe it to Messenger webhooks.',
    };
  } else if (!tokenValid) {
    webhookVerification = {
      key: 'webhookVerification',
      code: 'E',
      title: 'Webhook Verification',
      status: 'failed',
      detail: 'Cannot verify Page webhook subscription because Page Access Token is invalid.',
      recommendedFix: 'Fix the Page Access Token first, then verify subscribed_apps.',
    };
  } else {
    try {
      const subUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        storedCreds.pageOrPhoneId
      )}/subscribed_apps?fields=id,name,subscribed_fields`;
      const subResp = await fetchWithTimeout(
        subUrl,
        { headers: { Authorization: `Bearer ${storedCreds.accessToken}` } },
        timeoutMs
      );
      const subBody = (await subResp.json().catch(() => ({}))) as {
        data?: { id?: string; name?: string; subscribed_fields?: string[] }[];
        error?: unknown;
      };

      if (!subResp.ok) {
        const errDetails = extractMetaErrorDetails(subBody);
        const classified = classifyMetaApiError(subResp.status, subBody);
        capturedCode = capturedCode ?? errDetails.code;
        capturedSubcode = capturedSubcode ?? errDetails.subcode;
        updateChannelHealth(targetBusinessId, 'messenger', {
          webhookVerified: false,
          lastError: classified.message,
        });
        webhookVerification = {
          key: 'webhookVerification',
          code: 'E',
          title: 'Webhook Verification',
          status: 'failed',
          detail: classified.message,
          recommendedFix:
            'Ensure pages_manage_metadata is granted and the Webhook Callback URL is verified in Meta Developers.',
        };
      } else {
        const apps = Array.isArray(subBody.data) ? subBody.data : [];
        const matchedApp =
          apps.find((a) => !effective.appId || String(a.id) === effective.appId) || apps[0];
        const fields = Array.isArray(matchedApp?.subscribed_fields)
          ? matchedApp.subscribed_fields
          : [];
        const hasMessagesField = fields.includes('messages');

        updateChannelHealth(targetBusinessId, 'messenger', {
          webhookVerified: hasMessagesField,
          webhookSubscribedFields: fields,
        });

        if (matchedApp && hasMessagesField) {
          webhookVerification = {
            key: 'webhookVerification',
            code: 'E',
            title: 'Webhook Verification',
            status: 'passed',
            detail: `Webhook Verify Token set and Page subscribed to fields: ${fields.join(', ')}.`,
          };
        } else {
          webhookVerification = {
            key: 'webhookVerification',
            code: 'E',
            title: 'Webhook Verification',
            status: 'failed',
            detail: matchedApp
              ? `App is attached to Page, but "messages" webhook field is not subscribed (found: ${
                  fields.join(', ') || 'none'
                }).`
              : 'Facebook Page is not subscribed to your Meta App webhooks.',
            recommendedFix:
              'Reconnect the Facebook Page (or subscribe messages & messaging_postbacks in Meta Developers > Messenger > Webhooks).',
          };
        }
      }
    } catch (err) {
      networkErrorOccurred = true;
      webhookVerification = {
        key: 'webhookVerification',
        code: 'E',
        title: 'Webhook Verification',
        status: 'failed',
        detail:
          err instanceof Error
            ? `Failed checking Page webhook subscriptions: ${err.message}`
            : 'Failed checking Page webhook subscriptions.',
        recommendedFix: 'Verify Graph API network connectivity and retry.',
      };
    }
  }

  // F. Messenger Message Sending Capability
  let sendingCapability: MessengerDiagnosticCheck;
  if (
    metaAppAuth.status === 'passed' &&
    pageConnection.status === 'passed' &&
    pageAccessToken.status === 'passed' &&
    hasSendPermission &&
    webhookVerification.status === 'passed'
  ) {
    if (targetBusinessId) {
      updateChannelHealth(targetBusinessId, 'messenger', {
        tokenStatus: 'valid',
        lastError: undefined,
        webhookVerified: true,
        accountName: verifiedPageName || undefined,
      });
    }
    sendingCapability = {
      key: 'sendingCapability',
      code: 'F',
      title: 'Messenger Message Sending Capability',
      status: 'passed',
      detail: `Ready to send replies via POST /${graphVersion}/${storedCreds!.pageOrPhoneId}/messages for Page "${verifiedPageName}".`,
    };
  } else {
    const blockers: string[] = [];
    if (metaAppAuth.status !== 'passed') blockers.push('A (Meta App Auth)');
    if (pageConnection.status !== 'passed') blockers.push('B (Page Connection)');
    if (pageAccessToken.status !== 'passed') blockers.push('C (Page Token)');
    if (!hasSendPermission) blockers.push('D (Messenger Permissions)');
    if (webhookVerification.status !== 'passed') blockers.push('E (Webhook Verification)');

    sendingCapability = {
      key: 'sendingCapability',
      code: 'F',
      title: 'Messenger Message Sending Capability',
      status: pageConnection.status === 'missing' ? 'missing' : 'failed',
      detail: `Messenger Send API not verified yet — blocked by check(s): ${blockers.join(', ')}.`,
      recommendedFix:
        messengerPermissions.recommendedFix ||
        pageConnection.recommendedFix ||
        metaAppAuth.recommendedFix ||
        webhookVerification.recommendedFix,
    };
  }

  const messengerConnected =
    metaAppAuth.status === 'passed' &&
    pageConnection.status === 'passed' &&
    pageAccessToken.status === 'passed' &&
    messengerPermissions.status === 'passed' &&
    webhookVerification.status === 'passed' &&
    sendingCapability.status === 'passed';

  let overallStatus: MetaConnectionDiagnosticStatus;
  if (messengerConnected) {
    overallStatus = 'Connected';
  } else if (networkErrorOccurred) {
    overallStatus = 'Network Error';
  } else if (serviceErrorOccurred) {
    overallStatus = 'Meta Service Error';
  } else if (
    messengerPermissions.status === 'failed' &&
    tokenValid &&
    (messengerPermissions.missingPermissions?.length || 0) > 0
  ) {
    overallStatus = 'Permission Required';
  } else if (
    metaAppAuth.status === 'missing' ||
    pageConnection.status === 'missing' ||
    pageAccessToken.status === 'missing' ||
    webhookVerification.status === 'missing'
  ) {
    overallStatus = 'Configuration Missing';
  } else if (appVerify.diagnostics.overallStatus === 'Permission Required') {
    overallStatus = 'Permission Required';
  } else if (
    metaAppAuth.status === 'failed' ||
    pageConnection.status === 'failed' ||
    pageAccessToken.status === 'failed'
  ) {
    overallStatus = 'Invalid Credentials';
  } else {
    overallStatus = 'Permission Required';
  }

  const recommendedFix = messengerConnected
    ? undefined
    : [
        metaAppAuth,
        pageConnection,
        pageAccessToken,
        messengerPermissions,
        webhookVerification,
        sendingCapability,
      ].find((c) => c.status !== 'passed' && c.recommendedFix)?.recommendedFix;

  return {
    overallStatus,
    messengerConnected,
    businessId: targetBusinessId,
    businessName: bizRecord?.name || verifiedPageName || undefined,
    pageId: storedCreds?.pageOrPhoneId || undefined,
    pageName: verifiedPageName || undefined,
    testedAt,
    errorCategory: messengerConnected ? undefined : capturedCategory || overallStatus,
    metaErrorCode: capturedCode,
    metaErrorSubcode: capturedSubcode,
    recommendedFix,
    checks: {
      metaAppAuth,
      pageConnection,
      pageAccessToken,
      messengerPermissions,
      webhookVerification,
      sendingCapability,
    },
  };
}
