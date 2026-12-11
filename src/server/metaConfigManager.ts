import fs from 'node:fs';
import path from 'node:path';
import type {
  MetaConfigFieldSource,
  MetaPlatformConfigStatus,
  MetaWebhookDiagnostics,
} from '../shared/types';
import { maskApiKey } from '../shared/security';
import { decryptSecret, encryptSecret, type EncryptedSecret } from './cryptoVault';
import { getAppUrl, getRedirectUri } from './metaOAuth';

const DEFAULT_VAULT_DIR = path.resolve(process.cwd(), '.orderpilot-vault');
const DEFAULT_BUSINESS_CONFIGS_FILE = path.resolve(
  DEFAULT_VAULT_DIR,
  'meta-business-configs.json'
);
const LEGACY_PLATFORM_CONFIG_FILE = path.resolve(
  DEFAULT_VAULT_DIR,
  'meta-platform-config.json'
);
const DEFAULT_GRAPH_API_VERSION = 'v21.0';
const GRAPH_VERSION_PATTERN = /^v\d+\.\d+$/;
const GLOBAL_BUCKET_KEY = '__platform__';

interface StoredMetaConfigEntry {
  appId?: string;
  encryptedAppSecret?: EncryptedSecret;
  encryptedWebhookVerifyToken?: EncryptedSecret;
  graphApiVersion?: string;
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestMessage?: string;
  lastTestAppName?: string;
  webhookDiagnostics?: MetaWebhookDiagnostics;
  updatedAt?: string;
  updatedBy?: string;
}

type BusinessConfigMap = Record<string, StoredMetaConfigEntry>;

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
  return customConfigPathForTest || DEFAULT_BUSINESS_CONFIGS_FILE;
}

export function setMetaConfigVaultPathForTest(filePath: string | null): void {
  customConfigPathForTest = filePath;
}

function readLegacyPlatformEntry(): StoredMetaConfigEntry {
  if (customConfigPathForTest) return {};
  try {
    if (!fs.existsSync(LEGACY_PLATFORM_CONFIG_FILE)) return {};
    const raw = fs.readFileSync(LEGACY_PLATFORM_CONFIG_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredMetaConfigEntry;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function readAllBusinessConfigs(): BusinessConfigMap {
  try {
    const filePath = getConfigFilePath();
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};

    // Support migrating a flat legacy single-object file if passed cleanly
    if (
      'appId' in parsed ||
      'encryptedAppSecret' in parsed ||
      'encryptedWebhookVerifyToken' in parsed
    ) {
      return { [GLOBAL_BUCKET_KEY]: parsed as StoredMetaConfigEntry };
    }
    return parsed as BusinessConfigMap;
  } catch {
    return {};
  }
}

function writeAllBusinessConfigs(configs: BusinessConfigMap): void {
  const filePath = getConfigFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(configs, null, 2), { mode: 0o600 });
}

function getStoredEntry(businessId?: string): StoredMetaConfigEntry {
  const all = readAllBusinessConfigs();
  const cleanBiz = businessId?.trim();
  if (cleanBiz && all[cleanBiz]) {
    return all[cleanBiz];
  }
  return {};
}

function getPlatformFallbackEntry(): StoredMetaConfigEntry {
  const all = readAllBusinessConfigs();
  if (all[GLOBAL_BUCKET_KEY]) {
    return all[GLOBAL_BUCKET_KEY];
  }
  return readLegacyPlatformEntry();
}

function updateStoredEntry(
  businessId: string | undefined,
  updater: (current: StoredMetaConfigEntry) => StoredMetaConfigEntry
): StoredMetaConfigEntry {
  const key = businessId?.trim() || GLOBAL_BUCKET_KEY;
  const all = readAllBusinessConfigs();
  const current = all[key] || {};
  const next = updater(current);
  all[key] = next;
  writeAllBusinessConfigs(all);
  return next;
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

function safeDecrypt(secret?: EncryptedSecret): string {
  if (!secret) return '';
  try {
    return decryptSecret(secret).trim();
  } catch {
    return '';
  }
}

export function getEffectiveMetaCredentials(businessId?: string): EffectiveMetaCredentials {
  const stored = getStoredEntry(businessId);
  const legacy = businessId ? getPlatformFallbackEntry() : getPlatformFallbackEntry();

  // App ID: store vault -> legacy platform vault (non-test) -> env
  const storeAppId = stored.appId?.trim() || '';
  const legacyAppId = legacy.appId?.trim() || '';
  const envAppId = process.env['META_APP_ID']?.trim() || '';
  const appId = storeAppId || legacyAppId || envAppId;
  const appIdSource: MetaConfigFieldSource = storeAppId
    ? 'vault'
    : legacyAppId
    ? 'vault'
    : envAppId
    ? 'env'
    : 'none';

  // App Secret: store vault -> legacy platform vault -> env
  const storeSecret = safeDecrypt(stored.encryptedAppSecret);
  const legacySecret = safeDecrypt(legacy.encryptedAppSecret);
  const envSecret = process.env['META_APP_SECRET']?.trim() || '';
  const appSecret = storeSecret || legacySecret || envSecret;
  const appSecretSource: MetaConfigFieldSource =
    storeSecret || legacySecret ? 'vault' : envSecret ? 'env' : 'none';

  // Webhook Verify Token: store vault -> legacy platform vault -> env
  const storeVerify = safeDecrypt(stored.encryptedWebhookVerifyToken);
  const legacyVerify = safeDecrypt(legacy.encryptedWebhookVerifyToken);
  const envVerifyToken = process.env['META_WEBHOOK_VERIFY_TOKEN']?.trim() || '';
  const webhookVerifyToken = storeVerify || legacyVerify || envVerifyToken;
  const webhookVerifyTokenSource: MetaConfigFieldSource =
    storeVerify || legacyVerify ? 'vault' : envVerifyToken ? 'env' : 'none';

  // Graph API Version: store vault -> legacy platform vault -> env -> default
  const storeVersion = stored.graphApiVersion?.trim() || '';
  const legacyVersion = legacy.graphApiVersion?.trim() || '';
  const envVersion = process.env['META_GRAPH_API_VERSION']?.trim() || '';
  const chosenVersion = storeVersion || legacyVersion || envVersion;
  const graphApiVersion = chosenVersion
    ? normalizeGraphApiVersion(chosenVersion)
    : DEFAULT_GRAPH_API_VERSION;
  const graphApiVersionSource: MetaConfigFieldSource =
    storeVersion || legacyVersion ? 'vault' : envVersion ? 'env' : 'default';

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

function defaultDiagnostics(diag?: Partial<MetaWebhookDiagnostics>): MetaWebhookDiagnostics {
  return {
    lastVerifyAt: diag?.lastVerifyAt,
    lastVerifyOk: diag?.lastVerifyOk,
    lastWebhookAt: diag?.lastWebhookAt,
    lastWebhookPageId: diag?.lastWebhookPageId,
    lastWebhookSenderId: diag?.lastWebhookSenderId,
    lastWebhookPreview: diag?.lastWebhookPreview,
    lastSignatureValid: diag?.lastSignatureValid,
    lastAiReplyAt: diag?.lastAiReplyAt,
    lastAiReplyOk: diag?.lastAiReplyOk,
    lastAiReplyError: diag?.lastAiReplyError,
    totalWebhooksReceived: diag?.totalWebhooksReceived ?? 0,
    totalAiRepliesSent: diag?.totalAiRepliesSent ?? 0,
  };
}

export function getSanitizedMetaConfig(
  businessId?: string,
  originOverride?: string
): MetaPlatformConfigStatus {
  const cleanBiz = businessId?.trim();
  const stored = getStoredEntry(cleanBiz);
  const effective = getEffectiveMetaCredentials(cleanBiz);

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

  const baseUrl = (originOverride || getAppUrl()).replace(/\/+$/, '');
  const oauthRedirectUri = originOverride ? `${baseUrl}/auth/callback` : getRedirectUri('/auth/callback');
  const webhookCallbackUrl = cleanBiz
    ? `${baseUrl}/api/webhooks/messenger?businessId=${encodeURIComponent(cleanBiz)}`
    : `${baseUrl}/api/webhooks/messenger`;

  return {
    businessId: cleanBiz,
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
    oauthRedirectUri,
    webhookCallbackUrl,
    configStatus,
    lastTestAt: stored.lastTestAt,
    lastTestOk: stored.lastTestOk,
    lastTestMessage: stored.lastTestMessage,
    lastTestAppName: stored.lastTestAppName,
    webhookDiagnostics: defaultDiagnostics(stored.webhookDiagnostics),
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy,
  };
}

export function saveMetaBusinessConfig(params: {
  businessId?: string;
  appId?: string;
  appSecret?: string;
  webhookVerifyToken?: string;
  graphApiVersion?: string;
  clearAppSecret?: boolean;
  clearWebhookVerifyToken?: boolean;
  actorEmail: string;
}): { ok: boolean; config?: MetaPlatformConfigStatus; error?: string } {
  if (typeof params.appId === 'string') {
    const cleanId = params.appId.trim();
    if (cleanId && !/^[a-zA-Z0-9_-]{5,64}$/.test(cleanId)) {
      return {
        ok: false,
        error: 'Meta App ID must be 5–64 alphanumeric characters with no spaces.',
      };
    }
  }

  if (typeof params.graphApiVersion === 'string' && params.graphApiVersion.trim()) {
    if (!isValidGraphApiVersion(params.graphApiVersion)) {
      return {
        ok: false,
        error: 'Meta Graph API Version must follow the format vXX.X (for example: v21.0 or v22.0).',
      };
    }
  }

  if (!params.clearAppSecret && typeof params.appSecret === 'string' && params.appSecret.trim().length > 0) {
    if (params.appSecret.trim().length < 8) {
      return {
        ok: false,
        error: 'Meta App Secret appears too short. Please enter the full App Secret from Meta Developers.',
      };
    }
  }

  if (
    !params.clearWebhookVerifyToken &&
    typeof params.webhookVerifyToken === 'string' &&
    params.webhookVerifyToken.trim().length > 0
  ) {
    if (params.webhookVerifyToken.trim().length < 6) {
      return {
        ok: false,
        error: 'Meta Webhook Verify Token must be at least 6 characters long.',
      };
    }
  }

  updateStoredEntry(params.businessId, (current) => {
    const next: StoredMetaConfigEntry = { ...current };

    if (typeof params.appId === 'string') {
      next.appId = params.appId.trim() || undefined;
    }

    if (typeof params.graphApiVersion === 'string' && params.graphApiVersion.trim()) {
      next.graphApiVersion = normalizeGraphApiVersion(params.graphApiVersion);
    } else if (!next.graphApiVersion) {
      next.graphApiVersion = DEFAULT_GRAPH_API_VERSION;
    }

    if (params.clearAppSecret) {
      next.encryptedAppSecret = undefined;
    } else if (typeof params.appSecret === 'string' && params.appSecret.trim().length > 0) {
      next.encryptedAppSecret = encryptSecret(params.appSecret.trim());
    }

    if (params.clearWebhookVerifyToken) {
      next.encryptedWebhookVerifyToken = undefined;
    } else if (
      typeof params.webhookVerifyToken === 'string' &&
      params.webhookVerifyToken.trim().length > 0
    ) {
      next.encryptedWebhookVerifyToken = encryptSecret(params.webhookVerifyToken.trim());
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
    next.updatedBy = params.actorEmail;
    return next;
  });

  return { ok: true, config: getSanitizedMetaConfig(params.businessId) };
}

export async function testMetaBusinessConnection(params: {
  businessId?: string;
  actorEmail: string;
}): Promise<{
  ok: boolean;
  appName?: string;
  config: MetaPlatformConfigStatus;
  error?: string;
}> {
  const effective = getEffectiveMetaCredentials(params.businessId);
  const nowIso = new Date().toISOString();

  if (!effective.appId || !effective.appSecret) {
    const errMsg = !effective.appId
      ? 'Meta App ID is missing. Enter and save your Meta App ID before testing.'
      : 'Meta App Secret is missing. Enter and save your Meta App Secret before testing.';
    updateStoredEntry(params.businessId, (curr) => ({
      ...curr,
      lastTestAt: nowIso,
      lastTestOk: false,
      lastTestMessage: errMsg,
      lastTestAppName: undefined,
    }));
    return {
      ok: false,
      error: errMsg,
      config: getSanitizedMetaConfig(params.businessId),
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

      updateStoredEntry(params.businessId, (curr) => ({
        ...curr,
        lastTestAt: nowIso,
        lastTestOk: false,
        lastTestMessage: metaErr,
        lastTestAppName: undefined,
      }));

      return {
        ok: false,
        error: metaErr,
        config: getSanitizedMetaConfig(params.businessId),
      };
    }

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
      // Non-fatal
    }

    const successMsg = `Verified connection to "${appName}" via Meta Graph ${effective.graphApiVersion}.`;
    updateStoredEntry(params.businessId, (curr) => ({
      ...curr,
      lastTestAt: nowIso,
      lastTestOk: true,
      lastTestMessage: successMsg,
      lastTestAppName: appName,
      updatedBy: params.actorEmail,
    }));

    return {
      ok: true,
      appName,
      config: getSanitizedMetaConfig(params.businessId),
    };
  } catch (err) {
    const errMsg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Timed out waiting for Meta Graph API response.'
        : err instanceof Error
        ? `Network error contacting Meta Graph API: ${err.message}`
        : 'Unable to reach Meta Graph API.';

    updateStoredEntry(params.businessId, (curr) => ({
      ...curr,
      lastTestAt: nowIso,
      lastTestOk: false,
      lastTestMessage: errMsg,
      lastTestAppName: undefined,
    }));

    return {
      ok: false,
      error: errMsg,
      config: getSanitizedMetaConfig(params.businessId),
    };
  }
}

export function findBusinessIdsByVerifyToken(token: string): string[] {
  const clean = token.trim();
  if (!clean) return [];
  const all = readAllBusinessConfigs();
  const matched: string[] = [];
  for (const [bizId, entry] of Object.entries(all)) {
    const decrypted = safeDecrypt(entry?.encryptedWebhookVerifyToken);
    if (decrypted && decrypted === clean) {
      matched.push(bizId);
    }
  }
  return matched;
}

export function recordMetaWebhookVerify(businessId: string | undefined, ok: boolean): void {
  const biz = businessId?.trim();
  if (!biz) return;
  updateStoredEntry(biz, (curr) => {
    const diag = defaultDiagnostics(curr.webhookDiagnostics);
    diag.lastVerifyAt = new Date().toISOString();
    diag.lastVerifyOk = ok;
    return { ...curr, webhookDiagnostics: diag };
  });
}

export function recordMetaWebhookEvent(params: {
  businessId: string;
  pageId?: string;
  senderId?: string;
  preview?: string;
  signatureValid: boolean;
}): void {
  const biz = params.businessId.trim();
  if (!biz) return;
  updateStoredEntry(biz, (curr) => {
    const diag = defaultDiagnostics(curr.webhookDiagnostics);
    diag.lastWebhookAt = new Date().toISOString();
    diag.lastSignatureValid = params.signatureValid;
    if (params.pageId) diag.lastWebhookPageId = params.pageId;
    if (params.senderId) diag.lastWebhookSenderId = params.senderId;
    if (params.preview) diag.lastWebhookPreview = params.preview.slice(0, 120);
    if (params.signatureValid) {
      diag.totalWebhooksReceived += 1;
    }
    return { ...curr, webhookDiagnostics: diag };
  });
}

export function recordMetaAiReplyResult(params: {
  businessId: string;
  ok: boolean;
  error?: string;
}): void {
  const biz = params.businessId.trim();
  if (!biz) return;
  updateStoredEntry(biz, (curr) => {
    const diag = defaultDiagnostics(curr.webhookDiagnostics);
    diag.lastAiReplyAt = new Date().toISOString();
    diag.lastAiReplyOk = params.ok;
    diag.lastAiReplyError = params.ok ? undefined : params.error?.slice(0, 220);
    if (params.ok) {
      diag.totalAiRepliesSent += 1;
    }
    return { ...curr, webhookDiagnostics: diag };
  });
}
