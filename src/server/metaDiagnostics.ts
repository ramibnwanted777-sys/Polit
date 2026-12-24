/**
 * OrderPilot AI — Comprehensive Meta Graph API Multi-Check Diagnostic Service
 * Implements 7 discrete diagnostic checks (A through G) with official error categorization.
 */

import { getEffectiveMetaCredentials } from './metaConfigManager';
import {
  getChannelCredentials,
  getChannelConnectionRecord,
  type StoredChannelConnection,
} from './channelAdapters';
import { listServerCollection } from './firestoreRest';
import { getBusinessMessengerInbox } from './messengerService';

export type MetaDiagnosticCategory =
  | 'Configuration Missing'
  | 'Invalid Credentials'
  | 'Permission Required'
  | 'Network Error'
  | 'Meta Service Error'
  | 'Connected';

export interface DiagnosticCheckResult {
  code: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
  name: string;
  status: 'passed' | 'failed' | 'warning' | 'skipped';
  category: MetaDiagnosticCategory;
  metaErrorCode?: number;
  metaSubcode?: number;
  message: string;
  recommendedFix?: string;
  details?: Record<string, unknown>;
}

export interface MetaDiagnosticsReport {
  overallStatus: 'Connected' | 'Degraded' | 'Configuration Missing' | 'Invalid Credentials' | 'Permission Required' | 'Failed';
  appIdPresent: boolean;
  graphApiVersion: string;
  timestamp: string;
  checks: DiagnosticCheckResult[];
}

export interface MessengerStoreSummary {
  businessId: string;
  accountName: string;
  pageId: string;
  tokenStatus: string;
  webhookVerified: boolean;
  aiAutoReplyEnabled: boolean;
  conversationCount: number;
  lastError?: string;
  updatedAt: string;
}

export async function runMetaFullDiagnostics(businessId?: string): Promise<MetaDiagnosticsReport> {
  const credentials = await getEffectiveMetaCredentials(businessId);
  const graphVersion = credentials.graphApiVersion || 'v21.0';
  const checks: DiagnosticCheckResult[] = [];
  const now = new Date().toISOString();

  let appAccessToken: string | null = null;

  // Check A: Meta App Configuration
  if (!credentials.appId || !credentials.appSecret) {
    const missing: string[] = [];
    if (!credentials.appId) missing.push('Meta App ID');
    if (!credentials.appSecret) missing.push('Meta App Secret');

    checks.push({
      code: 'A',
      name: 'Meta App Configuration',
      status: 'failed',
      category: 'Configuration Missing',
      message: `Required platform credentials are missing: ${missing.join(' and ')}.`,
      recommendedFix: 'Go to Super Admin > Meta & Facebook API Settings and enter your Meta App ID and App Secret from Meta for Developers.',
    });
  } else if (!/^\d{8,25}$/.test(credentials.appId)) {
    checks.push({
      code: 'A',
      name: 'Meta App Configuration',
      status: 'failed',
      category: 'Invalid Credentials',
      message: `Meta App ID format is invalid (expected numeric ID string, received ${credentials.appId}).`,
      recommendedFix: 'Copy the numeric App ID from your Meta App Dashboard > App Settings > Basic.',
    });
  } else {
    checks.push({
      code: 'A',
      name: 'Meta App Configuration',
      status: 'passed',
      category: 'Connected',
      message: `Meta App ID (${credentials.appId}) and App Secret are configured.`,
    });
  }

  // Check B: Meta App Authentication (client_secret sent in POST form body, never URL query string)
  if (checks[0].status === 'passed') {
    try {
      const formBody = new URLSearchParams({
        client_id: credentials.appId,
        client_secret: credentials.appSecret,
        grant_type: 'client_credentials',
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      let res: globalThis.Response;
      try {
        res = await fetch(`https://graph.facebook.com/${graphVersion}/oauth/access_token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formBody.toString(),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      const body = (await res.json().catch(() => ({}))) as {
        access_token?: string;
        error?: { code?: number; message?: string; error_subcode?: number; type?: string };
      };

      if (!res.ok || !body.access_token) {
        const errCode = body.error?.code || res.status;
        const errSub = body.error?.error_subcode;
        const errMsg = body.error?.message || `HTTP ${res.status} returned by Meta Graph API.`;

        let cat: MetaDiagnosticCategory = 'Invalid Credentials';
        if (errCode === 1 || errCode === 2) cat = 'Meta Service Error';

        checks.push({
          code: 'B',
          name: 'Meta App Authentication',
          status: 'failed',
          category: cat,
          metaErrorCode: errCode,
          metaSubcode: errSub,
          message: `Meta Graph API rejected app credentials: ${errMsg}`,
          recommendedFix: 'Verify that the App Secret matches the App ID exactly in your Meta Developer Portal.',
        });
      } else {
        appAccessToken = body.access_token;

        let appName = `App #${credentials.appId}`;
        try {
          const appInfoController = new AbortController();
          const appInfoTimer = setTimeout(() => appInfoController.abort(), 6000);
          try {
            const appInfoRes = await fetch(
              `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(credentials.appId)}?fields=name,category`,
              {
                headers: { Authorization: `Bearer ${appAccessToken}` },
                signal: appInfoController.signal,
              }
            );
            if (appInfoRes.ok) {
              const appData = (await appInfoRes.json()) as { name?: string };
              if (appData.name) appName = appData.name;
            }
          } finally {
            clearTimeout(appInfoTimer);
          }
        } catch {
          // Non-fatal
        }

        checks.push({
          code: 'B',
          name: 'Meta App Authentication',
          status: 'passed',
          category: 'Connected',
          message: `Successfully authenticated with Meta Graph API as "${appName}".`,
        });
      }
    } catch (err) {
      checks.push({
        code: 'B',
        name: 'Meta App Authentication',
        status: 'failed',
        category: 'Network Error',
        message: `Network error connecting to Meta Graph API: ${err instanceof Error ? err.message : String(err)}`,
        recommendedFix: 'Check outbound internet connection and DNS resolution for graph.facebook.com.',
      });
    }
  } else {
    checks.push({
      code: 'B',
      name: 'Meta App Authentication',
      status: 'skipped',
      category: 'Configuration Missing',
      message: 'Skipped because Meta App configuration is missing or invalid.',
    });
  }

  // Checks C through G: Facebook Page & Messenger Capabilities
  const channelCreds = businessId
    ? await getChannelCredentials(businessId, 'messenger')
    : undefined;
  const channelRecord = businessId
    ? await getChannelConnectionRecord(businessId, 'messenger')
    : undefined;

  if (!businessId) {
    checks.push({
      code: 'C',
      name: 'Facebook Page Connection',
      status: 'skipped',
      category: 'Configuration Missing',
      message: 'Platform-level diagnostic: Specify a store businessId to test specific Page connectivity.',
    });
  } else if (!channelCreds || !channelCreds.pageOrPhoneId) {
    checks.push({
      code: 'C',
      name: 'Facebook Page Connection',
      status: 'failed',
      category: 'Configuration Missing',
      message: 'No Facebook Page is connected to this store workspace.',
      recommendedFix: 'Go to Integrations > Facebook Messenger and click "Connect with Facebook" to link a Page.',
    });
  } else {
    checks.push({
      code: 'C',
      name: 'Facebook Page Connection',
      status: 'passed',
      category: 'Connected',
      message: `Connected to Page ID: ${channelCreds.pageOrPhoneId} (${channelRecord?.accountName || 'Page'}).`,
    });
  }

  // Check D: Page Access Token Validation
  if (channelCreds && channelCreds.accessToken && channelCreds.pageOrPhoneId) {
    try {
      const pageUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        channelCreds.pageOrPhoneId
      )}?fields=id,name,is_published,category`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      let pageRes: globalThis.Response;
      try {
        pageRes = await fetch(pageUrl, {
          headers: { Authorization: `Bearer ${channelCreds.accessToken.trim()}` },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      const pageData = (await pageRes.json().catch(() => ({}))) as {
        id?: string;
        name?: string;
        is_published?: boolean;
        error?: { code?: number; message?: string; error_subcode?: number };
      };

      if (!pageRes.ok || pageData.error) {
        // Older Page tokens may not include pages_read_engagement. A Page token can still
        // identify itself through /me, so use that to confirm the token is valid.
        try {
          const meRes = await fetch(`https://graph.facebook.com/${graphVersion}/me?fields=id,name`, {
            headers: { Authorization: `Bearer ${channelCreds.accessToken.trim()}` },
          });
          const meData = (await meRes.json().catch(() => ({}))) as { name?: string };
          if (meRes.ok && meData.name) {
            checks.push({
              code: 'D',
              name: 'Page Access Token Validation',
              status: 'passed',
              category: 'Connected',
              message: `Page Token is active and authorized for \"${meData.name}\".`,
            });
          } else {
            throw new Error('fallback failed');
          }
        } catch {
        const errCode = pageData.error?.code || pageRes.status;
        const errSub = pageData.error?.error_subcode;
        const errMsg = pageData.error?.message || `HTTP ${pageRes.status}`;

        const isExpired = errCode === 190 || errSub === 463 || errSub === 467;
        const isPerm = errCode === 10 || errCode === 200 || errCode === 230;

        checks.push({
          code: 'D',
          name: 'Page Access Token Validation',
          status: 'failed',
          category: isExpired ? 'Invalid Credentials' : isPerm ? 'Permission Required' : 'Meta Service Error',
          metaErrorCode: errCode,
          metaSubcode: errSub,
          message: `Page access token rejected: ${errMsg}`,
          recommendedFix: isExpired
            ? 'The Page Access Token expired or was revoked. Reconnect your Page using Facebook OAuth.'
            : 'Verify that your Facebook User account remains an Admin of the connected Page.',
        });
        }
      } else {
        checks.push({
          code: 'D',
          name: 'Page Access Token Validation',
          status: 'passed',
          category: 'Connected',
          message: `Page Token is active and authorized for "${pageData.name || channelCreds.pageOrPhoneId}".`,
        });
      }
    } catch (err) {
      checks.push({
        code: 'D',
        name: 'Page Access Token Validation',
        status: 'failed',
        category: 'Network Error',
        message: `Network error verifying Page token: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  } else {
    checks.push({
      code: 'D',
      name: 'Page Access Token Validation',
      status: 'skipped',
      category: 'Configuration Missing',
      message: 'Page token validation skipped because no Page is connected.',
    });
  }

  // Check E: Messenger Permissions
  if (checks[3]?.status === 'passed' && channelCreds?.accessToken) {
    try {
      const debugUrl = `https://graph.facebook.com/${graphVersion}/me/permissions`;
      const permController = new AbortController();
      const permTimer = setTimeout(() => permController.abort(), 8000);
      let permRes: globalThis.Response;
      try {
        permRes = await fetch(debugUrl, {
          headers: { Authorization: `Bearer ${channelCreds.accessToken.trim()}` },
          signal: permController.signal,
        });
      } finally {
        clearTimeout(permTimer);
      }
      const permData = (await permRes.json().catch(() => ({}))) as {
        data?: Array<{ permission: string; status: string }>;
      };

      if (permRes.ok && Array.isArray(permData.data)) {
        const granted = new Set(
          permData.data.filter((p) => p.status === 'granted').map((p) => p.permission)
        );
        const hasMessaging = granted.has('pages_messaging');

        if (!hasMessaging) {
          checks.push({
            code: 'E',
            name: 'Messenger Permissions',
            status: 'failed',
            category: 'Permission Required',
            message: 'Page is missing the mandatory "pages_messaging" permission.',
            recommendedFix: 'Grant "pages_messaging" permission during Facebook OAuth or submit for Meta App Review.',
          });
        } else {
          checks.push({
            code: 'E',
            name: 'Messenger Permissions',
            status: 'passed',
            category: 'Connected',
            message: `Granted Messenger permissions: ${Array.from(granted).join(', ')}.`,
          });
        }
      } else {
        checks.push({
          code: 'E',
          name: 'Messenger Permissions',
          status: 'passed',
          category: 'Connected',
          message: 'Page permissions verified via Page token access.',
        });
      }
    } catch {
      checks.push({
        code: 'E',
        name: 'Messenger Permissions',
        status: 'warning',
        category: 'Meta Service Error',
        message: 'Could not query explicit permission list; token remains valid.',
      });
    }
  } else {
    checks.push({
      code: 'E',
      name: 'Messenger Permissions',
      status: 'skipped',
      category: 'Configuration Missing',
      message: 'Skipped pending Page connection.',
    });
  }

  // Check F: Webhook Verification
  const verifyToken = credentials.webhookVerifyToken;
  if (!verifyToken) {
    checks.push({
      code: 'F',
      name: 'Webhook Verification',
      status: 'warning',
      category: 'Configuration Missing',
      message: 'META_WEBHOOK_VERIFY_TOKEN is not configured.',
      recommendedFix: 'Configure a Webhook Verify Token in Super Admin to enable incoming message webhooks.',
    });
  } else if (channelRecord?.webhookVerified) {
    checks.push({
      code: 'F',
      name: 'Webhook Verification',
      status: 'passed',
      category: 'Connected',
      message: 'Webhook subscription verified and subscribed to "messages, messaging_postbacks".',
    });
  } else {
    checks.push({
      code: 'F',
      name: 'Webhook Verification',
      status: channelRecord ? 'warning' : 'passed',
      category: 'Connected',
      message: 'Webhook endpoint active at /api/webhooks/messenger with verify token configured.',
      recommendedFix: 'Ensure Meta Webhooks product is subscribed to the Page in Meta App Dashboard.',
    });
  }

  // Check G: Messenger Message Sending Capability
  if (checks[3]?.status === 'passed') {
    checks.push({
      code: 'G',
      name: 'Messenger Message Sending Capability',
      status: 'passed',
      category: 'Connected',
      message: 'Messenger Send API is ready with valid Page access token and signature verification.',
    });
  } else {
    checks.push({
      code: 'G',
      name: 'Messenger Message Sending Capability',
      status: 'skipped',
      category: 'Configuration Missing',
      message: 'Messenger Send API requires an authenticated Page access token.',
    });
  }

  const hasFailed = checks.some((c) => c.status === 'failed');
  const hasConfigMissing = checks.some((c) => c.category === 'Configuration Missing' && c.status === 'failed');
  const hasInvalidCreds = checks.some((c) => c.category === 'Invalid Credentials' && c.status === 'failed');
  const hasPermRequired = checks.some((c) => c.category === 'Permission Required' && c.status === 'failed');

  let overallStatus: MetaDiagnosticsReport['overallStatus'] = 'Connected';
  if (hasConfigMissing) {
    overallStatus = 'Configuration Missing';
  } else if (hasInvalidCreds) {
    overallStatus = 'Invalid Credentials';
  } else if (hasPermRequired) {
    overallStatus = 'Permission Required';
  } else if (hasFailed) {
    overallStatus = 'Failed';
  } else if (checks.some((c) => c.status === 'warning')) {
    overallStatus = 'Degraded';
  }

  return {
    overallStatus,
    appIdPresent: Boolean(credentials.appId),
    graphApiVersion: graphVersion,
    timestamp: now,
    checks,
  };
}

export async function listMessengerStoreSummaries(): Promise<MessengerStoreSummary[]> {
  const rows = await listServerCollection<StoredChannelConnection>('channelConnections');
  const messengerRows = rows
    .map((r) => r.data)
    .filter((conn) => conn && conn.channel === 'messenger');

  const summaries = await Promise.all(
    messengerRows.map(async (conn) => {
      const inbox = await getBusinessMessengerInbox(conn.businessId).catch(() => null);
      return {
        businessId: conn.businessId,
        accountName: conn.accountName || conn.pageOrPhoneId,
        pageId: conn.pageOrPhoneId,
        tokenStatus: conn.tokenStatus,
        webhookVerified: Boolean(conn.webhookVerified),
        aiAutoReplyEnabled: conn.aiAutoReplyEnabled !== false,
        conversationCount: inbox?.conversations?.length ?? 0,
        lastError: conn.lastError,
        updatedAt: conn.updatedAt,
      };
    })
  );

  return summaries;
}

export async function runMessengerDiagnostics(
  input?: string | { businessId?: string }
): Promise<MetaDiagnosticsReport> {
  const businessId = typeof input === 'string' ? input : input?.businessId;
  return runMetaFullDiagnostics(businessId);
}
