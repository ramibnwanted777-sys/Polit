import type { MetaConfigFieldSource, MetaPlatformConfigStatus } from '../shared/types';
import { maskApiKey } from '../shared/security';
import { decryptSecret, encryptSecret, type EncryptedSecret } from './cryptoVault';
import { getServerDoc, listServerCollection, setServerDoc } from './firestoreRest';
import { getAppUrl, getRedirectUri } from './metaOAuth';
import { getEnvVar } from './runtimeEnv';
import { recordAuditLog } from './superAdminSystem';
import { classifyMetaApiError } from './channelAdapters';

const PLATFORM_CONFIG_COLLECTION = 'platformConfig';
const META_CONFIG_DOC_ID = 'meta';
const DEFAULT_GRAPH_API_VERSION = 'v21.0';
const GRAPH_VERSION_PATTERN = /^v\d+\.\d+$/;

interface StoredMetaPlatformConfig {
  appId?: string;
  configurationId?: string;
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
  configurationId: string;
  configurationIdSource: MetaConfigFieldSource;
  appSecret: string;
  appSecretSource: MetaConfigFieldSource;
  webhookVerifyToken: string;
  webhookVerifyTokenSource: MetaConfigFieldSource;
  graphApiVersion: string;
  graphApiVersionSource: MetaConfigFieldSource;
}

export function setMetaConfigVaultPathForTest(_filePath: string | null): void {
  // Retained as a test-compatibility no-op now that Meta config persists in Firestore.
}

function storedDocId(businessId?: string): string {
  const clean = (businessId || '').trim();
  return clean ? `meta_${clean}` : META_CONFIG_DOC_ID;
}

async function readStoredConfig(businessId?: string): Promise<StoredMetaPlatformConfig> {
  const doc = await getServerDoc<StoredMetaPlatformConfig>(
    PLATFORM_CONFIG_COLLECTION,
    storedDocId(businessId)
  );
  return doc && typeof doc === 'object' ? doc : {};
}

async function writeStoredConfig(
  config: StoredMetaPlatformConfig,
  businessId?: string
): Promise<void> {
  await setServerDoc(PLATFORM_CONFIG_COLLECTION, storedDocId(businessId), config);
  metaCredsCache.clear();
}

async function decryptStored(
  value: EncryptedSecret | undefined
): Promise<string> {
  if (!value) return '';
  try {
    return (await decryptSecret(value)).trim();
  } catch {
    return '';
  }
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

const metaCredsCache = new Map<string, { expiresAt: number; data: EffectiveMetaCredentials }>();

export async function getEffectiveMetaCredentials(
  businessId?: string
): Promise<EffectiveMetaCredentials> {
  const cleanBusinessId = (businessId || '').trim() || undefined;
  const envFingerprint = [
    getEnvVar('META_APP_ID') || '',
    getEnvVar('META_CONFIGURATION_ID') || '',
    getEnvVar('META_APP_SECRET') || '',
    getEnvVar('META_WEBHOOK_VERIFY_TOKEN') || '',
    getEnvVar('META_GRAPH_API_VERSION') || '',
    getEnvVar('APP_URL') || '',
  ].join('|');
  const gen = (globalThis as any).__opStoreGeneration || 0;
  const cacheKey = `${gen}::` + (cleanBusinessId || '__platform__') + '::' + envFingerprint;
  const cached = metaCredsCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.data;
  const stored = await readStoredConfig(cleanBusinessId).catch(
    () => ({} as StoredMetaPlatformConfig)
  );
  const platformStored = cleanBusinessId
    ? await readStoredConfig().catch(() => ({} as StoredMetaPlatformConfig))
    : stored;

  // Each store can save its own Meta App credentials. A store value wins,
  // then the platform vault, then server env variables.
  const businessAppId = cleanBusinessId ? stored.appId?.trim() || '' : '';
  const vaultAppId = businessAppId || platformStored.appId?.trim() || '';
  const envAppId = getEnvVar('META_APP_ID')?.trim() || '';
  const appId = vaultAppId || envAppId;
  const appIdSource: MetaConfigFieldSource = vaultAppId
    ? 'vault'
    : envAppId
    ? 'env'
    : 'none';

  const businessConfigId = cleanBusinessId ? stored.configurationId?.trim() || '' : '';
  const vaultConfigId = businessConfigId || platformStored.configurationId?.trim() || '';
  const envConfigId = getEnvVar('META_CONFIGURATION_ID')?.trim() || '';
  const configurationId = vaultConfigId || envConfigId;
  const configurationIdSource: MetaConfigFieldSource = vaultConfigId
    ? 'vault'
    : envConfigId
    ? 'env'
    : 'none';

  const businessSecret = cleanBusinessId
    ? await decryptStored(stored.encryptedAppSecret)
    : '';
  const vaultSecret = businessSecret || (await decryptStored(platformStored.encryptedAppSecret));
  const envSecret = getEnvVar('META_APP_SECRET')?.trim() || '';
  const appSecret = vaultSecret || envSecret;
  const appSecretSource: MetaConfigFieldSource = vaultSecret
    ? 'vault'
    : envSecret
    ? 'env'
    : 'none';

  const businessVerifyToken = cleanBusinessId
    ? await decryptStored(stored.encryptedWebhookVerifyToken)
    : '';
  const vaultVerifyToken =
    businessVerifyToken || (await decryptStored(platformStored.encryptedWebhookVerifyToken));
  const envVerifyToken = getEnvVar('META_WEBHOOK_VERIFY_TOKEN')?.trim() || '';
  const webhookVerifyToken = vaultVerifyToken || envVerifyToken;
  const webhookVerifyTokenSource: MetaConfigFieldSource = vaultVerifyToken
    ? 'vault'
    : envVerifyToken
    ? 'env'
    : 'none';

  // Graph API Version: store vault overrides platform vault overrides env, defaults to v21.0
  const businessVersion = cleanBusinessId ? stored.graphApiVersion?.trim() || '' : '';
  const vaultVersion = businessVersion || platformStored.graphApiVersion?.trim() || '';
  const envVersion = getEnvVar('META_GRAPH_API_VERSION')?.trim() || '';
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

  const result = {
    appId,
    appIdSource,
    configurationId,
    configurationIdSource,
    appSecret,
    appSecretSource,
    webhookVerifyToken,
    webhookVerifyTokenSource,
    graphApiVersion,
    graphApiVersionSource,
  };
  metaCredsCache.set(cacheKey, { expiresAt: Date.now() + 60_000, data: result });
  return result;
}

export async function getSanitizedMetaConfig(
  businessId?: string
): Promise<MetaPlatformConfigStatus> {
  const stored = await readStoredConfig(businessId).catch(
    () => ({} as StoredMetaPlatformConfig)
  );
  const effective = await getEffectiveMetaCredentials(businessId);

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
    configurationId: effective.configurationId,
    configurationIdSource: effective.configurationIdSource,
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

export async function saveMetaPlatformConfig(params: {
  appId?: string;
  configurationId?: string;
  appSecret?: string;
  webhookVerifyToken?: string;
  graphApiVersion?: string;
  clearAppSecret?: boolean;
  clearWebhookVerifyToken?: boolean;
  adminEmail: string;
  adminUid: string;
  businessId?: string;
}): Promise<{ ok: boolean; config?: MetaPlatformConfigStatus; error?: string }> {
  const businessId = (params.businessId || '').trim() || undefined;
  const current = await readStoredConfig(businessId);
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

  if (typeof params.configurationId === 'string') {
    const cleanConfig = params.configurationId.trim();
    if (cleanConfig && !/^[0-9]{5,32}$/.test(cleanConfig)) {
      return {
        ok: false,
        error: 'Meta Configuration ID must be the numeric ID from Facebook Login for Business settings.',
      };
    }
    next.configurationId = cleanConfig || undefined;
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
    next.encryptedAppSecret = await encryptSecret(cleanSecret);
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
    next.encryptedWebhookVerifyToken = await encryptSecret(cleanToken);
  }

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

  await writeStoredConfig(next, businessId);

  const sanitized = await getSanitizedMetaConfig(businessId);
  await recordAuditLog({
    adminEmail: params.adminEmail,
    adminUid: params.adminUid,
    action: 'UPDATE_META_CONFIG',
    targetType: 'meta_config',
    targetId: businessId ? `meta_business_${businessId}` : 'meta_platform',
    targetName: businessId
      ? `Store Meta App Settings (${businessId})`
      : 'Meta & Facebook API Settings',
    details: `Updated Meta API settings (App ID: ${
      sanitized.appId || 'unset'
    }, Graph API: ${sanitized.graphApiVersion}, App Secret: ${
      sanitized.hasAppSecret ? 'configured' : 'unset'
    }, Verify Token: ${sanitized.hasWebhookVerifyToken ? 'configured' : 'unset'}).`,
  });

  return { ok: true, config: sanitized };
}

function scrubSecretFromError(message: string, secret?: string): string {
  if (!secret || !secret.trim()) return message;
  return message.split(secret.trim()).join('[REDACTED]');
}

export async function verifyMetaAppCredentials(params: {
  appId: string;
  appSecret: string;
  graphApiVersion?: string;
}): Promise<{ ok: boolean; appName?: string; error?: string }> {
  const appId = (params?.appId || '').trim();
  const appSecret = (params?.appSecret || '').trim();
  if (!appId || !appSecret) {
    return { ok: false, error: 'App ID and App Secret are required for verification.' };
  }
  if (!/^[a-zA-Z0-9_-]{5,64}$/.test(appId)) {
    return { ok: false, error: 'Meta App ID format is invalid.' };
  }
  if (appSecret.length < 8) {
    return { ok: false, error: 'Meta App Secret appears too short.' };
  }
  if (params.graphApiVersion && !isValidGraphApiVersion(params.graphApiVersion)) {
    return { ok: false, error: 'Meta Graph API Version must follow format vXX.X.' };
  }

  const version = normalizeGraphApiVersion(params.graphApiVersion);

  try {
    const tokenEndpoint = `https://graph.facebook.com/${version}/oauth/access_token`;
    const formBody = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      grant_type: 'client_credentials',
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let resp: globalThis.Response;
    try {
      resp = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formBody.toString(),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const body = (await resp.json().catch(() => ({}))) as {
      access_token?: string;
      error?: { message?: string; code?: number; type?: string };
    };

    if (!resp.ok || !body.access_token) {
      const metaMsg = body.error?.message || '';
      const isSecretMismatch = /client secret/i.test(metaMsg) || /client_secret/i.test(metaMsg);
      const rawErr = metaMsg
        ? isSecretMismatch
          ? `Meta rejected the saved Meta App Secret for App ID ${appId}. Copy the App Secret again from Meta Developers > App Settings > Basic (click Show), paste it in Meta & Facebook API Settings, save, then test again. (Meta said: ${metaMsg})`
          : `Meta Graph API rejected credentials (${body.error?.code || resp.status}): ${metaMsg}`
        : `Meta Graph API returned HTTP ${resp.status}. Verify Meta App ID and App Secret.`;
      return { ok: false, error: scrubSecretFromError(rawErr, appSecret) };
    }

    let appName = `Meta App ${appId}`;
    try {
      const appController = new AbortController();
      const appTimer = setTimeout(() => appController.abort(), 8000);
      try {
        const appResp = await fetch(
          `https://graph.facebook.com/${version}/${encodeURIComponent(appId)}?fields=id,name`,
          {
            headers: { Authorization: `Bearer ${body.access_token}` },
            signal: appController.signal,
          }
        );
        if (appResp.ok) {
          const appData = (await appResp.json().catch(() => ({}))) as { name?: string };
          if (appData.name) appName = appData.name;
        }
      } finally {
        clearTimeout(appTimer);
      }
    } catch {
      // Non-fatal: app access token verification succeeded
    }

    return { ok: true, appName };
  } catch (err) {
    const rawMsg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Timed out waiting for Meta Graph API response.'
        : err instanceof Error
        ? `Network error contacting Meta Graph API: ${err.message}`
        : 'Network error verifying Meta credentials.';
    return {
      ok: false,
      error: scrubSecretFromError(rawMsg, appSecret),
    };
  }
}

export async function testMetaPlatformConnection(params: {
  adminEmail: string;
  adminUid: string;
  businessId?: string;
}): Promise<{
  ok: boolean;
  appName?: string;
  config: MetaPlatformConfigStatus;
  error?: string;
}> {
  const businessId = (params.businessId || '').trim() || undefined;
  const effective = await getEffectiveMetaCredentials(businessId);
  const stored = await readStoredConfig(businessId);
  const nowIso = new Date().toISOString();

  if (!effective.appId || !effective.appSecret) {
    const errMsg = !effective.appId
      ? 'Meta App ID is missing. Enter and save your Meta App ID before testing.'
      : 'Meta App Secret is missing. Enter and save your Meta App Secret before testing.';
    stored.lastTestAt = nowIso;
    stored.lastTestOk = false;
    stored.lastTestMessage = errMsg;
    stored.lastTestAppName = undefined;
    await writeStoredConfig(stored, businessId);
    return {
      ok: false,
      error: errMsg,
      config: await getSanitizedMetaConfig(businessId),
    };
  }

  const verification = await verifyMetaAppCredentials({
    appId: effective.appId,
    appSecret: effective.appSecret,
    graphApiVersion: effective.graphApiVersion,
  });

  if (!verification.ok) {
    const errMsg = verification.error || 'Meta credential verification failed.';
    stored.lastTestAt = nowIso;
    stored.lastTestOk = false;
    stored.lastTestMessage = errMsg;
    stored.lastTestAppName = undefined;
    await writeStoredConfig(stored, businessId);

    await recordAuditLog({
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
      config: await getSanitizedMetaConfig(businessId),
    };
  }

  const appName = verification.appName || `Meta App ${effective.appId}`;
  const successMsg = `Verified connection to "${appName}" via Meta Graph ${effective.graphApiVersion}.`;
  stored.lastTestAt = nowIso;
  stored.lastTestOk = true;
  stored.lastTestMessage = successMsg;
  stored.lastTestAppName = appName;
  await writeStoredConfig(stored, businessId);

  await recordAuditLog({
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
    config: await getSanitizedMetaConfig(businessId),
  };
}

async function listAllStoredMetaConfigs(): Promise<StoredMetaPlatformConfig[]> {
  try {
    const rows = await listServerCollection<StoredMetaPlatformConfig>(
      PLATFORM_CONFIG_COLLECTION
    );
    return rows.map((row) => row.data).filter((row) => row && typeof row === 'object');
  } catch {
    return [];
  }
}

// One webhook URL is shared by all stores, and each store may use its own Meta App.
// Accept the verify token if it matches any configured store, the platform vault, or env.
export async function listConfiguredMetaWebhookVerifyTokens(): Promise<string[]> {
  const tokens = new Set<string>();
  const envToken = getEnvVar('META_WEBHOOK_VERIFY_TOKEN')?.trim();
  if (envToken) tokens.add(envToken);
  for (const stored of await listAllStoredMetaConfigs()) {
    const token = await decryptStored(stored.encryptedWebhookVerifyToken);
    if (token) tokens.add(token);
  }
  return Array.from(tokens);
}

// Each store may use its own Meta App Secret. The webhook signature is valid
// when it matches the App Secret of any configured store or the platform app.
export async function listConfiguredMetaAppSecrets(): Promise<string[]> {
  const secrets = new Set<string>();
  const envSecret = getEnvVar('META_APP_SECRET')?.trim();
  if (envSecret) secrets.add(envSecret);
  for (const stored of await listAllStoredMetaConfigs()) {
    const secret = await decryptStored(stored.encryptedAppSecret);
    if (secret) secrets.add(secret);
  }
  return Array.from(secrets);
}

export function classifyPlatformMetaError(status: number, rawBody: unknown) {
  return classifyMetaApiError(status, rawBody);
}
