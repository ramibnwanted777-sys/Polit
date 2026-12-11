import fs from 'node:fs';
import path from 'node:path';
import type {
  MetaConfigFieldSource,
  MetaConnectionDiagnosticStatus,
  MetaConnectionDiagnostics,
  MetaDiagnosticCheckItem,
  MetaPlatformConfigStatus,
} from '../shared/types';
import { maskApiKey } from '../shared/security';
import { decryptSecret, encryptSecret, type EncryptedSecret } from './cryptoVault';
import { getAppUrl, getRedirectUri } from './metaOAuth';
import { recordAuditLog } from './superAdminSystem';

const DEFAULT_VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const DEFAULT_META_CONFIG_FILE = path.resolve(DEFAULT_VAULT_DIR, 'meta-platform-config.json');
const DEFAULT_GRAPH_API_VERSION = 'v21.0';
const GRAPH_VERSION_PATTERN = /^v\d+\.\d+$/;
export const SUPPORTED_META_GRAPH_VERSIONS = [
  'v18.0',
  'v19.0',
  'v20.0',
  'v21.0',
  'v22.0',
  'v23.0',
  'v24.0',
  'v25.0',
];

interface StoredMetaPlatformConfig {
  appId?: string;
  encryptedAppSecret?: EncryptedSecret;
  encryptedWebhookVerifyToken?: EncryptedSecret;
  graphApiVersion?: string;
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  lastTestAppName?: string;
  lastSuccessAt?: string;
  lastSuccessAppName?: string;
  lastTestDiagnostics?: MetaConnectionDiagnostics;
  updatedAt?: string;
  updatedBy?: string;
}

export interface EffectiveMetaCredentials {
  appId: string;
  appIdSource: MetaConfigFieldSource;
  appSecret: string;
  appSecretSource: MetaConfigFieldSource;
  webhookVerifyToken: string;
  webhookVerifyTokenSource: MetaConfigFieldSource;
  graphApiVersion: string;
  graphApiVersionSource: MetaConfigFieldSource;
}

export interface VerifyMetaAppResult {
  ok: boolean;
  appName?: string;
  /** Kept strictly in server memory; never serialize or return in API responses. */
  appAccessToken?: string;
  diagnostics: MetaConnectionDiagnostics;
  error?: string;
}

let customConfigPathForTest: string | null = null;

function getConfigFilePath(): string {
  return customConfigPathForTest || DEFAULT_META_CONFIG_FILE;
}

export function setMetaConfigVaultPathForTest(filePath: string | null): void {
  customConfigPathForTest = filePath;
}

function readStoredConfig(): StoredMetaPlatformConfig {
  try {
    const filePath = getConfigFilePath();
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as StoredMetaPlatformConfig;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredConfig(config: StoredMetaPlatformConfig): void {
  const filePath = getConfigFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(config, null, 2), { mode: 0o600 });
}

export function normalizeGraphApiVersion(input?: string): string {
  const clean = (input || '').trim();
  if (!clean) return DEFAULT_GRAPH_API_VERSION;
  const prefixed = clean.startsWith('v') ? clean : `v${clean}`;
  return GRAPH_VERSION_PATTERN.test(prefixed) ? prefixed : DEFAULT_GRAPH_API_VERSION;
}

export function isValidGraphApiVersion(input: string): boolean {
  const clean = input.trim();
  const prefixed = clean.startsWith('v') ? clean : `v${clean}`;
  return GRAPH_VERSION_PATTERN.test(prefixed);
}

export function isSupportedGraphApiVersion(version: string): boolean {
  return SUPPORTED_META_GRAPH_VERSIONS.includes(version.trim());
}

export function isValidMetaAppIdFormat(appId: string): boolean {
  return /^\d{5,32}$/.test(appId.trim());
}

export function isValidMetaAppSecretFormat(appSecret: string): boolean {
  const clean = appSecret.trim();
  return clean.length >= 8 && !/\s/.test(clean);
}

export function getEffectiveMetaCredentials(): EffectiveMetaCredentials {
  const stored = readStoredConfig();

  // App ID: vault overrides env
  const vaultAppId = stored.appId?.trim() || '';
  const envAppId = process.env['META_APP_ID']?.trim() || '';
  const appId = vaultAppId || envAppId;
  const appIdSource: MetaConfigFieldSource = vaultAppId
    ? 'vault'
    : envAppId
    ? 'env'
    : 'none';

  // App Secret: vault overrides env
  let vaultSecret = '';
  if (stored.encryptedAppSecret) {
    try {
      vaultSecret = decryptSecret(stored.encryptedAppSecret).trim();
    } catch {
      vaultSecret = '';
    }
  }
  const envSecret = process.env['META_APP_SECRET']?.trim() || '';
  const appSecret = vaultSecret || envSecret;
  const appSecretSource: MetaConfigFieldSource = vaultSecret
    ? 'vault'
    : envSecret
    ? 'env'
    : 'none';

  // Webhook Verify Token: vault overrides env
  let vaultVerifyToken = '';
  if (stored.encryptedWebhookVerifyToken) {
    try {
      vaultVerifyToken = decryptSecret(stored.encryptedWebhookVerifyToken).trim();
    } catch {
      vaultVerifyToken = '';
    }
  }
  const envVerifyToken = process.env['META_WEBHOOK_VERIFY_TOKEN']?.trim() || '';
  const webhookVerifyToken = vaultVerifyToken || envVerifyToken;
  const webhookVerifyTokenSource: MetaConfigFieldSource = vaultVerifyToken
    ? 'vault'
    : envVerifyToken
    ? 'env'
    : 'none';

  // Graph API Version: vault overrides env, defaults to v21.0
  const vaultVersion = stored.graphApiVersion?.trim() || '';
  const envVersion = process.env['META_GRAPH_API_VERSION']?.trim() || '';
  const graphApiVersion = vaultVersion
    ? normalizeGraphApiVersion(vaultVersion)
    : envVersion
    ? normalizeGraphApiVersion(envVersion)
    : DEFAULT_GRAPH_API_VERSION;
  const graphApiVersionSource: MetaConfigFieldSource = vaultVersion
    ? 'vault'
    : envVersion
    ? 'env'
    : 'default';

  return {
    appId,
    appIdSource,
    appSecret,
    appSecretSource,
    webhookVerifyToken,
    webhookVerifyTokenSource,
    graphApiVersion,
    graphApiVersionSource,
  };
}

function evaluateLocalMetaConfig(
  effective: EffectiveMetaCredentials,
  lastSuccessAt?: string
): {
  canAttemptLiveTest: boolean;
  overallStatus: MetaConnectionDiagnosticStatus;
  appIdCheck: MetaDiagnosticCheckItem;
  appSecretCheck: MetaDiagnosticCheckItem;
  graphApiCheck: MetaDiagnosticCheckItem;
  authCheck: MetaDiagnosticCheckItem;
  errorCategory?: string;
  recommendedFix?: string;
} {
  const sourceLabel = (src: MetaConfigFieldSource): string =>
    src === 'vault'
      ? 'Encrypted Vault'
      : src === 'env'
      ? 'Server Environment'
      : src === 'default'
      ? 'Default'
      : 'Not Configured';

  let appIdCheck: MetaDiagnosticCheckItem;
  if (!effective.appId) {
    appIdCheck = {
      status: 'missing',
      label: 'Missing',
      detail: 'Meta App ID is not configured in Vault or META_APP_ID environment variable.',
    };
  } else if (!isValidMetaAppIdFormat(effective.appId)) {
    appIdCheck = {
      status: 'failed',
      label: 'Invalid Format',
      detail: 'Meta App ID must be numeric (5–32 digits) copied from Meta Developers > App Settings > Basic.',
    };
  } else {
    appIdCheck = {
      status: 'passed',
      label: 'Valid Format',
      detail: `App ID ${effective.appId} loaded from ${sourceLabel(effective.appIdSource)}.`,
    };
  }

  let appSecretCheck: MetaDiagnosticCheckItem;
  if (!effective.appSecret) {
    appSecretCheck = {
      status: 'missing',
      label: 'Missing',
      detail: 'Meta App Secret is not configured in Vault or META_APP_SECRET environment variable.',
    };
  } else if (!isValidMetaAppSecretFormat(effective.appSecret)) {
    appSecretCheck = {
      status: 'failed',
      label: 'Invalid Format',
      detail: 'Meta App Secret appears too short or contains whitespace.',
    };
  } else {
    appSecretCheck = {
      status: 'passed',
      label: 'Configured',
      detail: `App Secret loaded securely from ${sourceLabel(effective.appSecretSource)} (encrypted/redacted).`,
    };
  }

  const versionSupported = isSupportedGraphApiVersion(effective.graphApiVersion);
  const graphApiCheck: MetaDiagnosticCheckItem = !versionSupported
    ? {
        status: 'failed',
        label: `Unsupported (${effective.graphApiVersion})`,
        detail: `Graph API ${effective.graphApiVersion} is outside supported Meta versions (${SUPPORTED_META_GRAPH_VERSIONS.join(', ')}).`,
      }
    : {
        status: 'untested',
        label: `Ready (${effective.graphApiVersion})`,
        detail: `Configured to target Meta Graph API ${effective.graphApiVersion}. Run Test to verify live reachability.`,
      };

  const authCheck: MetaDiagnosticCheckItem = {
    status: 'untested',
    label: 'Not Tested',
    detail: lastSuccessAt
      ? 'Run Test Meta API Connection to re-verify live authentication.'
      : 'Click Test Meta API Connection to verify App credentials with Meta Graph API.',
  };

  if (appIdCheck.status === 'missing' && appSecretCheck.status === 'missing') {
    return {
      canAttemptLiveTest: false,
      overallStatus: 'Configuration Missing',
      appIdCheck,
      appSecretCheck,
      graphApiCheck,
      authCheck,
      errorCategory: 'Missing Meta Credentials',
      recommendedFix:
        'Open developers.facebook.com > App Settings > Basic, copy your Meta App ID and App Secret, save them below, then click Test Meta API Connection.',
    };
  }

  if (appIdCheck.status === 'missing') {
    return {
      canAttemptLiveTest: false,
      overallStatus: 'Configuration Missing',
      appIdCheck,
      appSecretCheck,
      graphApiCheck,
      authCheck,
      errorCategory: 'Missing Meta App ID',
      recommendedFix:
        'Enter your numeric Meta App ID from Meta Developers > App Settings > Basic and click Save Configuration.',
    };
  }

  if (appSecretCheck.status === 'missing') {
    return {
      canAttemptLiveTest: false,
      overallStatus: 'Configuration Missing',
      appIdCheck,
      appSecretCheck,
      graphApiCheck,
      authCheck,
      errorCategory: 'Missing Meta App Secret',
      recommendedFix:
        'Enter your Meta App Secret from Meta Developers > App Settings > Basic and click Save Configuration.',
    };
  }

  if (appIdCheck.status === 'failed') {
    return {
      canAttemptLiveTest: false,
      overallStatus: 'Invalid Credentials',
      appIdCheck,
      appSecretCheck,
      graphApiCheck,
      authCheck: {
        status: 'failed',
        label: 'Blocked',
        detail: 'Cannot authenticate with an invalid Meta App ID format.',
      },
      errorCategory: 'Invalid Meta App ID Format',
      recommendedFix:
        'Replace Meta App ID with the exact numeric App ID shown in Meta Developers > App Settings > Basic.',
    };
  }

  if (appSecretCheck.status === 'failed') {
    return {
      canAttemptLiveTest: false,
      overallStatus: 'Invalid Credentials',
      appIdCheck,
      appSecretCheck,
      graphApiCheck,
      authCheck: {
        status: 'failed',
        label: 'Blocked',
        detail: 'Cannot authenticate with a malformed Meta App Secret.',
      },
      errorCategory: 'Invalid Meta App Secret Format',
      recommendedFix:
        'Copy the full Meta App Secret (without extra spaces) from Meta Developers > App Settings > Basic.',
    };
  }

  if (!versionSupported) {
    return {
      canAttemptLiveTest: false,
      overallStatus: 'Meta Service Error',
      appIdCheck,
      appSecretCheck,
      graphApiCheck,
      authCheck: {
        status: 'failed',
        label: 'Blocked',
        detail: `Graph API version ${effective.graphApiVersion} is unsupported or deprecated.`,
      },
      errorCategory: 'Unsupported Graph API Version',
      recommendedFix: `Change Meta Graph API Version to ${DEFAULT_GRAPH_API_VERSION} or v22.0 and retry.`,
    };
  }

  return {
    canAttemptLiveTest: true,
    overallStatus: 'Not Tested',
    appIdCheck,
    appSecretCheck,
    graphApiCheck,
    authCheck,
  };
}

interface ParsedMetaErrorPayload {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    fbtrace_id?: string;
  };
}

export function classifyPlatformMetaError(
  httpStatus: number,
  rawBody: unknown,
  graphApiVersion: string
): {
  overallStatus: MetaConnectionDiagnosticStatus;
  errorCategory: string;
  metaErrorCode?: number;
  metaErrorSubcode?: number;
  message: string;
  recommendedFix: string;
  appIdFailed?: boolean;
  appSecretFailed?: boolean;
  graphVersionFailed?: boolean;
} {
  const errObj =
    rawBody && typeof rawBody === 'object' && 'error' in rawBody
      ? (rawBody as ParsedMetaErrorPayload).error
      : undefined;

  const code = errObj?.code !== undefined ? Number(errObj.code) : undefined;
  const subcode = errObj?.error_subcode !== undefined ? Number(errObj.error_subcode) : undefined;
  const metaMessage = errObj?.message ? String(errObj.message) : '';
  const lower = metaMessage.toLowerCase();

  // Unsupported or deprecated Graph API version
  if (
    code === 2635 ||
    lower.includes('deprecated') ||
    lower.includes('unsupported version') ||
    lower.includes('invalid version') ||
    lower.includes('unknown path components')
  ) {
    return {
      overallStatus: 'Meta Service Error',
      errorCategory: 'Unsupported Graph API Version',
      metaErrorCode: code,
      metaErrorSubcode: subcode,
      graphVersionFailed: true,
      message: metaMessage
        ? `Meta Graph API rejected version ${graphApiVersion}: ${metaMessage}`
        : `Meta Graph API version ${graphApiVersion} is unsupported.`,
      recommendedFix: `Set Meta Graph API Version to ${DEFAULT_GRAPH_API_VERSION} or v22.0, save configuration, and re-test.`,
    };
  }

  // Permission / App Review / capability errors
  if (code === 10 || code === 200 || code === 230 || code === 294 || httpStatus === 403) {
    return {
      overallStatus: 'Permission Required',
      errorCategory: 'Meta Permission Required',
      metaErrorCode: code,
      metaErrorSubcode: subcode,
      message: metaMessage
        ? `Meta permission error (${code || httpStatus}): ${metaMessage}`
        : `Meta Graph API denied access (HTTP ${httpStatus}). Required app/Messenger permissions are missing.`,
      recommendedFix:
        'Verify your Meta App mode, Facebook Login for Business product setup, and required permissions in Meta Developers.',
    };
  }

  // Rate limit or transient Meta platform service errors
  if (
    httpStatus >= 500 ||
    httpStatus === 429 ||
    code === 2 ||
    code === 4 ||
    code === 17 ||
    (code === 1 && !lower.includes('client') && !lower.includes('secret') && !lower.includes('app'))
  ) {
    const isRateLimit = httpStatus === 429 || code === 4 || code === 17;
    return {
      overallStatus: 'Meta Service Error',
      errorCategory: isRateLimit ? 'Meta Rate Limit Exceeded' : 'Meta Service Unavailable',
      metaErrorCode: code,
      metaErrorSubcode: subcode,
      message: metaMessage
        ? `Meta Graph API service error (${code || httpStatus}): ${metaMessage}`
        : `Meta Graph API returned HTTP ${httpStatus}.`,
      recommendedFix: isRateLimit
        ? 'Meta API rate limit reached. Wait a few minutes and retry the connection test.'
        : 'Meta Graph API encountered a temporary service issue. Check Meta Platform Status and retry.',
    };
  }

  // Invalid credentials (App ID / App Secret / OAuthException)
  const isInvalidAppId =
    lower.includes('application id') ||
    lower.includes('client_id') ||
    (code === 101 && !lower.includes('client_secret'));
  const isInvalidSecret =
    lower.includes('client_secret') || lower.includes('app secret') || lower.includes('secret');

  return {
    overallStatus: 'Invalid Credentials',
    errorCategory: isInvalidAppId
      ? 'Invalid Meta App ID'
      : isInvalidSecret
      ? 'Invalid Meta App Secret'
      : 'Invalid Meta App Credentials',
    metaErrorCode: code,
    metaErrorSubcode: subcode,
    appIdFailed: isInvalidAppId,
    appSecretFailed: isInvalidSecret,
    message: metaMessage
      ? `Meta Graph API rejected credentials (${code || httpStatus}): ${metaMessage}`
      : `Meta Graph API returned HTTP ${httpStatus}. Verify Meta App ID and Meta App Secret.`,
    recommendedFix: isInvalidAppId
      ? 'Double-check Meta App ID in developers.facebook.com > App Settings > Basic and save the exact numeric ID.'
      : isInvalidSecret
      ? 'Re-copy the Meta App Secret from developers.facebook.com > App Settings > Basic (ensure no extra spaces) and save it.'
      : 'Verify both Meta App ID and Meta App Secret in Meta Developers > App Settings > Basic and ensure the app is not disabled or deleted.',
  };
}

export function getSanitizedMetaConfig(): MetaPlatformConfigStatus {
  const stored = readStoredConfig();
  const effective = getEffectiveMetaCredentials();

  const hasAppSecret = Boolean(effective.appSecret);
  const hasWebhookVerifyToken = Boolean(effective.webhookVerifyToken);
  const hasAppId = Boolean(effective.appId);

  const maskedAppSecret = stored.encryptedAppSecret
    ? stored.encryptedAppSecret.masked
    : effective.appSecret
    ? maskApiKey(effective.appSecret)
    : undefined;

  const maskedWebhookVerifyToken = stored.encryptedWebhookVerifyToken
    ? stored.encryptedWebhookVerifyToken.masked
    : effective.webhookVerifyToken
    ? maskApiKey(effective.webhookVerifyToken)
    : undefined;

  const localEval = evaluateLocalMetaConfig(effective, stored.lastSuccessAt);
  let diagnostics: MetaConnectionDiagnostics;

  if (!localEval.canAttemptLiveTest) {
    diagnostics = {
      overallStatus: localEval.overallStatus,
      testedAt: stored.lastTestAt,
      lastSuccessfulTestAt: stored.lastSuccessAt,
      appIdCheck: localEval.appIdCheck,
      appSecretCheck: localEval.appSecretCheck,
      graphApiCheck: localEval.graphApiCheck,
      authCheck: localEval.authCheck,
      errorCategory: localEval.errorCategory,
      recommendedFix: localEval.recommendedFix,
      appName: stored.lastSuccessAppName,
    };
  } else if (stored.lastTestDiagnostics && stored.lastTestAt) {
    diagnostics = {
      ...stored.lastTestDiagnostics,
      lastSuccessfulTestAt: stored.lastSuccessAt || stored.lastTestDiagnostics.lastSuccessfulTestAt,
    };
  } else {
    diagnostics = {
      overallStatus: 'Not Tested',
      lastSuccessfulTestAt: stored.lastSuccessAt,
      appIdCheck: localEval.appIdCheck,
      appSecretCheck: localEval.appSecretCheck,
      graphApiCheck: localEval.graphApiCheck,
      authCheck: localEval.authCheck,
      appName: stored.lastSuccessAppName,
    };
  }

  let configStatus: MetaPlatformConfigStatus['configStatus'] = 'unconfigured';
  if (!hasAppId && !hasAppSecret && !hasWebhookVerifyToken) {
    configStatus = 'unconfigured';
  } else if (
    hasAppId &&
    hasAppSecret &&
    (diagnostics.overallStatus === 'Invalid Credentials' ||
      diagnostics.overallStatus === 'Permission Required' ||
      diagnostics.overallStatus === 'Network Error' ||
      diagnostics.overallStatus === 'Meta Service Error')
  ) {
    configStatus = 'error';
  } else if (hasAppId && hasAppSecret && hasWebhookVerifyToken) {
    configStatus = 'configured';
  } else {
    configStatus = 'partial';
  }

  return {
    appId: effective.appId,
    appIdSource: effective.appIdSource,
    hasAppSecret,
    maskedAppSecret,
    appSecretSource: effective.appSecretSource,
    hasWebhookVerifyToken,
    maskedWebhookVerifyToken,
    webhookVerifyTokenSource: effective.webhookVerifyTokenSource,
    graphApiVersion: effective.graphApiVersion,
    graphApiVersionSource: effective.graphApiVersionSource,
    supportedGraphApiVersions: SUPPORTED_META_GRAPH_VERSIONS,
    oauthRedirectUri: getRedirectUri('/auth/callback'),
    webhookCallbackUrl: `${getAppUrl()}/api/webhooks/messenger`,
    configStatus,
    lastTestAt: stored.lastTestAt,
    lastTestOk: stored.lastTestOk,
    lastTestMessage: stored.lastTestMessage,
    lastTestAppName: stored.lastTestAppName,
    lastSuccessAt: stored.lastSuccessAt,
    lastSuccessAppName: stored.lastSuccessAppName,
    diagnostics,
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy,
  };
}

export function saveMetaPlatformConfig(params: {
  appId?: string;
  appSecret?: string;
  webhookVerifyToken?: string;
  graphApiVersion?: string;
  clearAppSecret?: boolean;
  clearWebhookVerifyToken?: boolean;
  adminEmail: string;
  adminUid: string;
}): { ok: boolean; config?: MetaPlatformConfigStatus; error?: string } {
  const current = readStoredConfig();
  const next: StoredMetaPlatformConfig = { ...current };

  if (typeof params.appId === 'string') {
    const cleanId = params.appId.trim();
    if (cleanId && !/^[a-zA-Z0-9_-]{5,64}$/.test(cleanId)) {
      return {
        ok: false,
        error: 'Meta App ID must be 5–64 characters with no spaces (digits from Meta Developers).',
      };
    }
    next.appId = cleanId || undefined;
  }

  let versionChanged = false;
  if (typeof params.graphApiVersion === 'string' && params.graphApiVersion.trim()) {
    if (!isValidGraphApiVersion(params.graphApiVersion)) {
      return {
        ok: false,
        error: 'Meta Graph API Version must follow the format vXX.X (for example: v21.0 or v22.0).',
      };
    }
    const normalizedVer = normalizeGraphApiVersion(params.graphApiVersion);
    versionChanged = normalizedVer !== current.graphApiVersion;
    next.graphApiVersion = normalizedVer;
  } else if (!next.graphApiVersion) {
    next.graphApiVersion = DEFAULT_GRAPH_API_VERSION;
  }

  if (params.clearAppSecret) {
    next.encryptedAppSecret = undefined;
  } else if (typeof params.appSecret === 'string' && params.appSecret.trim().length > 0) {
    const cleanSecret = params.appSecret.trim();
    if (cleanSecret.length < 8) {
      return {
        ok: false,
        error: 'Meta App Secret appears too short. Please enter the full App Secret from Meta Developers.',
      };
    }
    next.encryptedAppSecret = encryptSecret(cleanSecret);
  }

  if (params.clearWebhookVerifyToken) {
    next.encryptedWebhookVerifyToken = undefined;
  } else if (
    typeof params.webhookVerifyToken === 'string' &&
    params.webhookVerifyToken.trim().length > 0
  ) {
    const cleanToken = params.webhookVerifyToken.trim();
    if (cleanToken.length < 6) {
      return {
        ok: false,
        error: 'Meta Webhook Verify Token must be at least 6 characters long.',
      };
    }
    next.encryptedWebhookVerifyToken = encryptSecret(cleanToken);
  }

  // Reset stale test results whenever connection-critical fields change
  if (
    typeof params.appId === 'string' ||
    params.clearAppSecret ||
    (typeof params.appSecret === 'string' && params.appSecret.trim().length > 0) ||
    versionChanged
  ) {
    next.lastTestAt = undefined;
    next.lastTestOk = undefined;
    next.lastTestMessage = undefined;
    next.lastTestAppName = undefined;
    next.lastTestDiagnostics = undefined;
  }

  next.updatedAt = new Date().toISOString();
  next.updatedBy = params.adminEmail;

  writeStoredConfig(next);

  const sanitized = getSanitizedMetaConfig();
  recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: 'UPDATE_META_CONFIG',
    targetType: 'meta_config',
    targetId: 'meta_platform',
    targetName: 'Meta & Facebook API Settings',
    details: `Updated Meta API settings (App ID: ${
      sanitized.appId || 'unset'
    }, Graph API: ${sanitized.graphApiVersion}, App Secret: ${
      sanitized.hasAppSecret ? 'configured' : 'unset'
    }, Verify Token: ${sanitized.hasWebhookVerifyToken ? 'configured' : 'unset'}).`,
  });

  return { ok: true, config: sanitized };
}

export async function verifyMetaAppCredentials(options?: {
  timeoutMs?: number;
  lastSuccessAt?: string;
}): Promise<VerifyMetaAppResult> {
  const effective = getEffectiveMetaCredentials();
  const nowIso = new Date().toISOString();
  const timeoutMs = options?.timeoutMs ?? 10000;
  const lastSuccessAt = options?.lastSuccessAt;

  const localEval = evaluateLocalMetaConfig(effective, lastSuccessAt);
  if (!localEval.canAttemptLiveTest) {
    const errMsg = localEval.recommendedFix || localEval.errorCategory || 'Meta configuration incomplete.';
    return {
      ok: false,
      error: errMsg,
      diagnostics: {
        overallStatus: localEval.overallStatus,
        testedAt: nowIso,
        lastSuccessfulTestAt: lastSuccessAt,
        appIdCheck: localEval.appIdCheck,
        appSecretCheck: localEval.appSecretCheck,
        graphApiCheck: localEval.graphApiCheck,
        authCheck: localEval.authCheck,
        errorCategory: localEval.errorCategory,
        recommendedFix: localEval.recommendedFix,
      },
    };
  }

  // Step 1: Authenticate via official Meta Graph API client_credentials (secret sent in POST form body, never URL query)
  const tokenEndpoint = `https://graph.facebook.com/${effective.graphApiVersion}/oauth/access_token`;
  const formBody = new URLSearchParams({
    client_id: effective.appId,
    client_secret: effective.appSecret,
    grant_type: 'client_credentials',
  }).toString();

  let tokenResp: globalThis.Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    tokenResp = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const errMsg = isTimeout
      ? `Timed out after ${timeoutMs}ms waiting for Meta Graph API.`
      : err instanceof Error
      ? `Network error contacting Meta Graph API: ${err.message}`
      : 'Unable to reach Meta Graph API.';

    return {
      ok: false,
      error: errMsg,
      diagnostics: {
        overallStatus: 'Network Error',
        testedAt: nowIso,
        lastSuccessfulTestAt: lastSuccessAt,
        appIdCheck: localEval.appIdCheck,
        appSecretCheck: localEval.appSecretCheck,
        graphApiCheck: {
          status: 'failed',
          label: isTimeout ? 'Request Timeout' : 'Unreachable',
          detail: errMsg,
        },
        authCheck: {
          status: 'failed',
          label: 'Not Reached',
          detail: 'Authentication could not complete because Meta Graph API was unreachable.',
        },
        errorCategory: isTimeout ? 'Connection Timeout' : 'Network Error',
        recommendedFix:
          'Verify outbound HTTPS access to https://graph.facebook.com from the backend server and retry.',
      },
    };
  } finally {
    clearTimeout(timer);
  }

  const tokenRawText = await tokenResp.text().catch(() => '');
  let tokenBody: { access_token?: string; error?: ParsedMetaErrorPayload['error'] } = {};
  try {
    tokenBody = tokenRawText ? (JSON.parse(tokenRawText) as typeof tokenBody) : {};
  } catch {
    tokenBody = {};
  }

  if (!tokenResp.ok || !tokenBody.access_token) {
    const classified = classifyPlatformMetaError(
      tokenResp.status,
      tokenBody,
      effective.graphApiVersion
    );

    const appIdCheck: MetaDiagnosticCheckItem = classified.appIdFailed
      ? {
          status: 'failed',
          label: 'Rejected by Meta',
          detail: classified.message,
        }
      : localEval.appIdCheck;

    const appSecretCheck: MetaDiagnosticCheckItem = classified.appSecretFailed
      ? {
          status: 'failed',
          label: 'Rejected by Meta',
          detail: classified.message,
        }
      : localEval.appSecretCheck;

    const graphApiCheck: MetaDiagnosticCheckItem = classified.graphVersionFailed
      ? {
          status: 'failed',
          label: `Unsupported (${effective.graphApiVersion})`,
          detail: classified.message,
        }
      : classified.overallStatus === 'Meta Service Error'
      ? {
          status: 'failed',
          label: `HTTP ${tokenResp.status}`,
          detail: classified.message,
        }
      : {
          status: 'passed',
          label: `Reachable (${effective.graphApiVersion})`,
          detail: `Meta Graph API ${effective.graphApiVersion} responded cleanly, but rejected the request.`,
        };

    return {
      ok: false,
      error: classified.message,
      diagnostics: {
        overallStatus: classified.overallStatus,
        testedAt: nowIso,
        lastSuccessfulTestAt: lastSuccessAt,
        appIdCheck,
        appSecretCheck,
        graphApiCheck,
        authCheck: {
          status: 'failed',
          label: classified.overallStatus,
          detail: classified.message,
        },
        errorCategory: classified.errorCategory,
        metaErrorCode: classified.metaErrorCode,
        metaErrorSubcode: classified.metaErrorSubcode,
        recommendedFix: classified.recommendedFix,
      },
    };
  }

  // Step 2: Verify App metadata via Graph API using the issued App Access Token
  const appEndpoint = `https://graph.facebook.com/${effective.graphApiVersion}/${encodeURIComponent(
    effective.appId
  )}?fields=id,name`;
  const appController = new AbortController();
  const appTimer = setTimeout(() => appController.abort(), timeoutMs);
  let appResp: globalThis.Response;
  try {
    appResp = await fetch(appEndpoint, {
      headers: { Authorization: `Bearer ${tokenBody.access_token}` },
      signal: appController.signal,
    });
  } catch (err) {
    clearTimeout(appTimer);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const errMsg = isTimeout
      ? 'Meta App token succeeded, but Graph API App metadata lookup timed out.'
      : err instanceof Error
      ? `Graph API metadata request failed: ${err.message}`
      : 'Graph API metadata request failed.';
    return {
      ok: false,
      error: errMsg,
      diagnostics: {
        overallStatus: 'Network Error',
        testedAt: nowIso,
        lastSuccessfulTestAt: lastSuccessAt,
        appIdCheck: localEval.appIdCheck,
        appSecretCheck: localEval.appSecretCheck,
        graphApiCheck: {
          status: 'failed',
          label: isTimeout ? 'Metadata Timeout' : 'Network Error',
          detail: errMsg,
        },
        authCheck: {
          status: 'warning',
          label: 'Token Issued (Partial)',
          detail: 'OAuth client_credentials returned an App token, but App metadata verification timed out.',
        },
        errorCategory: isTimeout ? 'Connection Timeout' : 'Network Error',
        recommendedFix: 'Check server network stability and retry Test Meta API Connection.',
      },
    };
  } finally {
    clearTimeout(appTimer);
  }

  const appBody = (await appResp.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    error?: ParsedMetaErrorPayload['error'];
  };

  if (!appResp.ok) {
    const classified = classifyPlatformMetaError(appResp.status, appBody, effective.graphApiVersion);
    return {
      ok: false,
      error: classified.message,
      diagnostics: {
        overallStatus: classified.overallStatus,
        testedAt: nowIso,
        lastSuccessfulTestAt: lastSuccessAt,
        appIdCheck: classified.appIdFailed
          ? { status: 'failed', label: 'Rejected', detail: classified.message }
          : localEval.appIdCheck,
        appSecretCheck: localEval.appSecretCheck,
        graphApiCheck: {
          status: 'failed',
          label: `Error (${appResp.status})`,
          detail: classified.message,
        },
        authCheck: {
          status: 'failed',
          label: classified.overallStatus,
          detail: classified.message,
        },
        errorCategory: classified.errorCategory,
        metaErrorCode: classified.metaErrorCode,
        metaErrorSubcode: classified.metaErrorSubcode,
        recommendedFix: classified.recommendedFix,
      },
    };
  }

  const appName = appBody.name || `Meta App ${effective.appId}`;
  return {
    ok: true,
    appName,
    appAccessToken: tokenBody.access_token,
    diagnostics: {
      overallStatus: 'Connected',
      testedAt: nowIso,
      lastSuccessfulTestAt: nowIso,
      appName,
      appIdCheck: {
        status: 'passed',
        label: 'Verified',
        detail: `App ID ${effective.appId} verified against Meta App "${appName}".`,
      },
      appSecretCheck: {
        status: 'passed',
        label: 'Verified',
        detail: 'App Secret authenticated successfully via Meta client_credentials grant.',
      },
      graphApiCheck: {
        status: 'passed',
        label: `Reachable (${effective.graphApiVersion})`,
        detail: `Meta Graph API ${effective.graphApiVersion} responded with HTTP 200 and App metadata.`,
      },
      authCheck: {
        status: 'passed',
        label: 'Authenticated',
        detail: `App Access Token verified for "${appName}" (token never exposed or logged).`,
      },
    },
  };
}

export async function testMetaPlatformConnection(params: {
  adminEmail: string;
  adminUid: string;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  appName?: string;
  config: MetaPlatformConfigStatus;
  diagnostics: MetaConnectionDiagnostics;
  error?: string;
}> {
  const stored = readStoredConfig();
  const effective = getEffectiveMetaCredentials();
  const verification = await verifyMetaAppCredentials({
    timeoutMs: params.timeoutMs,
    lastSuccessAt: stored.lastSuccessAt,
  });

  const nowIso = verification.diagnostics.testedAt || new Date().toISOString();

  if (!verification.ok) {
    const errMsg = verification.error || 'Meta Graph API connection test failed.';
    stored.lastTestAt = nowIso;
    stored.lastTestOk = false;
    stored.lastTestMessage = errMsg;
    stored.lastTestAppName = undefined;
    stored.lastTestDiagnostics = verification.diagnostics;
    writeStoredConfig(stored);

    recordAuditLog({
      adminEmail: params.adminEmail,
      adminUid: params.adminUid,
      action: 'TEST_META_CONFIG',
      targetType: 'meta_config',
      targetId: 'meta_platform',
      targetName: 'Meta & Facebook API Settings',
      details: `Meta API connection test failed [${verification.diagnostics.overallStatus}]: ${errMsg}`,
    });

    return {
      ok: false,
      error: errMsg,
      diagnostics: verification.diagnostics,
      config: getSanitizedMetaConfig(),
    };
  }

  const appName = verification.appName || `Meta App ${effective.appId}`;
  const successMsg = `Verified connection to "${appName}" via Meta Graph ${effective.graphApiVersion}.`;
  stored.lastTestAt = nowIso;
  stored.lastTestOk = true;
  stored.lastTestMessage = successMsg;
  stored.lastTestAppName = appName;
  stored.lastSuccessAt = nowIso;
  stored.lastSuccessAppName = appName;
  stored.lastTestDiagnostics = verification.diagnostics;
  writeStoredConfig(stored);

  recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: 'TEST_META_CONFIG',
    targetType: 'meta_config',
    targetId: 'meta_platform',
    targetName: 'Meta & Facebook API Settings',
    details: successMsg,
  });

  return {
    ok: true,
    appName,
    diagnostics: verification.diagnostics,
    config: getSanitizedMetaConfig(),
  };
}
