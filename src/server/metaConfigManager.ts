import fs from 'node:fs';
import path from 'node:path';
import type { MetaConfigFieldSource, MetaPlatformConfigStatus } from '../shared/types';
import { maskApiKey } from '../shared/security';
import { decryptSecret, encryptSecret, type EncryptedSecret } from './cryptoVault';
import { getAppUrl, getRedirectUri } from './metaOAuth';
import { recordAuditLog } from './superAdminSystem';
import { classifyMetaApiError } from './channelAdapters';

const DEFAULT_VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const DEFAULT_META_CONFIG_FILE = path.resolve(DEFAULT_VAULT_DIR, 'meta-platform-config.json');
const DEFAULT_GRAPH_API_VERSION = 'v21.0';
const GRAPH_VERSION_PATTERN = /^v\d+\.\d+$/;

interface StoredMetaPlatformConfig {
  appId?: string;
  encryptedAppSecret?: EncryptedSecret;
  encryptedWebhookVerifyToken?: EncryptedSecret;
  graphApiVersion?: string;
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  lastTestAppName?: string;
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

export function getSanitizedMetaConfig(): MetaPlatformConfigStatus {
  const stored = readStoredConfig();
  const effective = getEffectiveMetaCredentials();

  const hasAppSecret = Boolean(effective.appSecret);
  const hasWebhookVerifyToken = Boolean(effective.webhookVerifyToken);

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

  const hasAppId = Boolean(effective.appId);
  let configStatus: MetaPlatformConfigStatus['configStatus'] = 'unconfigured';
  if (!hasAppId && !hasAppSecret && !hasWebhookVerifyToken) {
    configStatus = 'unconfigured';
  } else if (stored.lastTestOk === false && hasAppId && hasAppSecret) {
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
    oauthRedirectUri: getRedirectUri('/auth/callback'),
    webhookCallbackUrl: `${getAppUrl()}/api/webhooks/messenger`,
    configStatus,
    lastTestAt: stored.lastTestAt,
    lastTestOk: stored.lastTestOk,
    lastTestMessage: stored.lastTestMessage,
    lastTestAppName: stored.lastTestAppName,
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
        error: 'Meta App ID must be 5–64 alphanumeric characters with no spaces.',
      };
    }
    next.appId = cleanId || undefined;
  }

  if (typeof params.graphApiVersion === 'string' && params.graphApiVersion.trim()) {
    if (!isValidGraphApiVersion(params.graphApiVersion)) {
      return {
        ok: false,
        error: 'Meta Graph API Version must follow the format vXX.X (for example: v21.0 or v22.0).',
      };
    }
    next.graphApiVersion = normalizeGraphApiVersion(params.graphApiVersion);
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

  // Clear stale error test indicator when credentials are updated
  if (
    typeof params.appId === 'string' ||
    (typeof params.appSecret === 'string' && params.appSecret.trim().length > 0)
  ) {
    next.lastTestOk = undefined;
    next.lastTestMessage = undefined;
    next.lastTestAppName = undefined;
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

export async function testMetaPlatformConnection(params: {
  adminEmail: string;
  adminUid: string;
}): Promise<{
  ok: boolean;
  appName?: string;
  config: MetaPlatformConfigStatus;
  error?: string;
}> {
  const effective = getEffectiveMetaCredentials();
  const stored = readStoredConfig();
  const nowIso = new Date().toISOString();

  if (!effective.appId || !effective.appSecret) {
    const errMsg = !effective.appId
      ? 'Meta App ID is missing. Enter and save your Meta App ID before testing.'
      : 'Meta App Secret is missing. Enter and save your Meta App Secret before testing.';
    stored.lastTestAt = nowIso;
    stored.lastTestOk = false;
    stored.lastTestMessage = errMsg;
    stored.lastTestAppName = undefined;
    writeStoredConfig(stored);
    return {
      ok: false,
      error: errMsg,
      config: getSanitizedMetaConfig(),
    };
  }

  try {
    const tokenUrl = new URL(
      `https://graph.facebook.com/${effective.graphApiVersion}/oauth/access_token`
    );
    tokenUrl.searchParams.set('client_id', effective.appId);
    tokenUrl.searchParams.set('client_secret', effective.appSecret);
    tokenUrl.searchParams.set('grant_type', 'client_credentials');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let tokenResp: globalThis.Response;
    try {
      tokenResp = await fetch(tokenUrl.toString(), { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }

    const tokenBody = (await tokenResp.json().catch(() => ({}))) as {
      access_token?: string;
      error?: { message?: string; code?: number; type?: string };
    };

    if (!tokenResp.ok || !tokenBody.access_token) {
      const metaErr = tokenBody.error?.message
        ? `Meta Graph API rejected credentials (${tokenBody.error.code || tokenResp.status}): ${tokenBody.error.message}`
        : `Meta Graph API returned HTTP ${tokenResp.status}. Verify Meta App ID and App Secret.`;

      stored.lastTestAt = nowIso;
      stored.lastTestOk = false;
      stored.lastTestMessage = metaErr;
      stored.lastTestAppName = undefined;
      writeStoredConfig(stored);

      recordAuditLog({
        adminEmail: params.adminEmail,
        adminUid: params.adminUid,
        action: 'TEST_META_CONFIG',
        targetType: 'meta_config',
        targetId: 'meta_platform',
        targetName: 'Meta & Facebook API Settings',
        details: `Meta API connection test failed: ${metaErr}`,
      });

      return {
        ok: false,
        error: metaErr,
        config: getSanitizedMetaConfig(),
      };
    }

    // Verify App metadata with the issued App Access Token (never persisted or returned)
    let appName = `Meta App ${effective.appId}`;
    try {
      const appController = new AbortController();
      const appTimer = setTimeout(() => appController.abort(), 8000);
      try {
        const appResp = await fetch(
          `https://graph.facebook.com/${effective.graphApiVersion}/${encodeURIComponent(
            effective.appId
          )}?fields=id,name`,
          {
            headers: { Authorization: `Bearer ${tokenBody.access_token}` },
            signal: appController.signal,
          }
        );
        if (appResp.ok) {
          const appData = (await appResp.json().catch(() => ({}))) as {
            id?: string;
            name?: string;
          };
          if (appData.name) {
            appName = appData.name;
          }
        }
      } finally {
        clearTimeout(appTimer);
      }
    } catch {
      // Non-fatal: client_credentials token verification already succeeded
    }

    const successMsg = `Verified connection to "${appName}" via Meta Graph ${effective.graphApiVersion}.`;
    stored.lastTestAt = nowIso;
    stored.lastTestOk = true;
    stored.lastTestMessage = successMsg;
    stored.lastTestAppName = appName;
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
      config: getSanitizedMetaConfig(),
    };
  } catch (err) {
    const errMsg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Timed out waiting for Meta Graph API response.'
        : err instanceof Error
        ? `Network error contacting Meta Graph API: ${err.message}`
        : 'Unable to reach Meta Graph API.';

    stored.lastTestAt = nowIso;
    stored.lastTestOk = false;
    stored.lastTestMessage = errMsg;
    stored.lastTestAppName = undefined;
    writeStoredConfig(stored);

    recordAuditLog({
      adminEmail: params.adminEmail,
      adminUid: params.adminUid,
      action: 'TEST_META_CONFIG',
      targetType: 'meta_config',
      targetId: 'meta_platform',
      targetName: 'Meta & Facebook API Settings',
      details: `Meta API connection test failed: ${errMsg}`,
    });

    return {
      ok: false,
      error: errMsg,
      config: getSanitizedMetaConfig(),
    };
  }
}

export function classifyPlatformMetaError(status: number, rawBody: unknown) {
  return classifyMetaApiError(status, rawBody);
}

export async function verifyMetaAppCredentials(params: {
  appId: string;
  appSecret: string;
  graphApiVersion?: string;
}): Promise<{ ok: boolean; appName?: string; error?: string }> {
  const res = await testMetaPlatformConnection({ adminEmail: 'system', adminUid: 'system' });
  return { ok: res.ok, appName: res.appName, error: res.error };
}
