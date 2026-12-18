import {
  checkGoogleCertsHealth,
  getBackendFirebaseDiagnostics,
} from './adminAuth';
import {
  getFirestoreServerDiagnostics,
  isInMemoryServerStoreEnabledForTest,
  testFirestoreServerPersistence,
  type FirestoreLiveProbeResult,
  type FirestoreServerDiagnostics,
} from './firestoreRest';
import { getEffectiveMetaCredentials, getSanitizedMetaConfig } from './metaConfigManager';
import { listMessengerStoreSummaries } from './metaDiagnostics';
import { getAppUrl, getRedirectUri } from './metaOAuth';
import { getAdminAiLatencyStats, listAdminPlatformProviders } from './platformAiManager';
import { isGeminiConfiguredOnServer } from './providers';
import { getEnvVar } from './runtimeEnv';
import { isSupabaseAdminConfigured } from './supabaseAdmin';
import {
  getAllPlans,
  getPaymentInstructions,
  getPlatformSubscriptionSettings,
} from './superAdminSystem';

export interface EnvVariablePresence {
  name: string;
  category: 'firestore' | 'firebase_auth' | 'security' | 'ai' | 'meta' | 'supabase' | 'app';
  required: boolean;
  configured: boolean;
  note: string;
}

export interface AdminSystemHealthReport {
  ok: boolean;
  runtime: 'cloudflare-workers' | 'express-node';
  checkedAt: string;
  overallStatus: 'healthy' | 'degraded' | 'error';
  firebaseAuth: {
    status: 'healthy' | 'warning' | 'error';
    expectedProjectId: string;
    activeProjectId: string;
    databaseId: string;
    configSource: string;
    projectMismatch: boolean;
    hasServerApiKey: boolean;
    jwtVerificationMode: string;
    googleCertsReachable: boolean;
    googleCertsCached: boolean;
    googleCertCount: number;
    googleCertsExpiresAt?: string;
    error?: string;
  };
  firestoreServer: FirestoreServerDiagnostics & {
    status: 'healthy' | 'warning' | 'error';
    memoryFallbackActive: boolean;
  };
  databaseProbe: {
    tested: boolean;
    ok: boolean;
    configured: boolean;
    mode: 'wif_federated_credentials' | 'in_memory' | 'unconfigured';
    authOk: boolean;
    writeOk: boolean;
    readOk: boolean;
    deleteOk: boolean;
    latencyMs?: number;
    checkedAt?: string;
    error?: string;
  };
  aiProviders: {
    status: 'healthy' | 'degraded' | 'unavailable';
    geminiEnvConfigured: boolean;
    encryptionSecretConfigured: boolean;
    encryptionSecretValid: boolean;
    totalProviders: number;
    enabledProviders: number;
    connectedProviders: number;
    latencySampleCount: number;
    avgLatencyMs: number;
    successRate: number;
    error?: string;
  };
  metaIntegration: {
    status: 'healthy' | 'partial' | 'unconfigured' | 'error';
    configStatus: 'unconfigured' | 'partial' | 'configured' | 'error';
    hasAppId: boolean;
    hasAppSecret: boolean;
    hasWebhookVerifyToken: boolean;
    graphApiVersion: string;
    oauthRedirectUri: string;
    webhookCallbackUrl: string;
    lastTestOk?: boolean;
    lastTestAt?: string;
    lastTestMessage?: string;
    error?: string;
  };
  subscriptionSystem: {
    status: 'healthy' | 'degraded' | 'unavailable';
    persistenceMode: 'wif_federated_credentials' | 'memory_dev' | 'unavailable';
    plansCount: number;
    enabledPlansCount: number;
    trialDurationDays?: number;
    allowFreeTrial?: boolean;
    paymentInstructionsConfigured: boolean;
    error?: string;
  };
  webhooks: {
    status: 'healthy' | 'partial' | 'unconfigured';
    messengerWebhookUrl: string;
    verifyTokenConfigured: boolean;
    appSecretConfigured: boolean;
    connectedPagesCount: number;
    validTokenPagesCount: number;
    verifiedWebhookPagesCount: number;
    error?: string;
  };
  workerEnv: {
    status: 'healthy' | 'warning' | 'error';
    variables: EnvVariablePresence[];
    missingCriticalSecrets: string[];
    wranglerCommands: string[];
  };
}

const globalProbeHolder = globalThis as typeof globalThis & {
  __opLastFirestoreProbe?: FirestoreLiveProbeResult | null;
};

export function resetLastFirestoreProbeForTest(): void {
  globalProbeHolder.__opLastFirestoreProbe = null;
}

export async function runAdminFirestoreLiveProbe(): Promise<FirestoreLiveProbeResult> {
  const result = await testFirestoreServerPersistence();
  globalProbeHolder.__opLastFirestoreProbe = result;
  return result;
}

function isEnvPresent(key: string): boolean {
  return Boolean((getEnvVar(key) || '').trim());
}

function buildEnvPresenceList(): {
  variables: EnvVariablePresence[];
  missingCriticalSecrets: string[];
  wranglerCommands: string[];
} {
  const fsDiag = getFirestoreServerDiagnostics();
  const encVal = (getEnvVar('API_KEY_ENCRYPTION_SECRET') || '').trim();

  const variables: EnvVariablePresence[] = [
    {
      name: 'FIRESTORE_GCP',
      category: 'firestore',
      required: true,
      configured: fsDiag.hasWifBinding,
      note: fsDiag.hasWifBinding
        ? `Direct WIF binding active (${fsDiag.wifBindingDetails.pool}/${fsDiag.wifBindingDetails.provider})`
        : 'Cloudflare Direct WIF federated_credentials binding required for live Firestore REST auth',
    },
    {
      name: 'FIREBASE_SERVICE_ACCOUNT_EMAIL',
      category: 'firestore',
      required: false,
      configured: isEnvPresent('FIREBASE_SERVICE_ACCOUNT_EMAIL'),
      note: 'Deprecated legacy variable — Direct WIF (FIRESTORE_GCP) is now used in production',
    },
    {
      name: 'FIREBASE_PRIVATE_KEY',
      category: 'firestore',
      required: false,
      configured: isEnvPresent('FIREBASE_PRIVATE_KEY'),
      note: 'Deprecated legacy secret — Direct WIF (FIRESTORE_GCP) does not use private keys',
    },
    {
      name: 'FIREBASE_SERVICE_ACCOUNT_JSON',
      category: 'firestore',
      required: false,
      configured: isEnvPresent('FIREBASE_SERVICE_ACCOUNT_JSON'),
      note: 'Deprecated legacy secret — Direct WIF (FIRESTORE_GCP) is now used in production',
    },
    {
      name: 'API_KEY_ENCRYPTION_SECRET',
      category: 'security',
      required: true,
      configured: encVal.length >= 16,
      note:
        encVal.length > 0 && encVal.length < 16
          ? 'Present but shorter than 16 characters'
          : 'AES-256-GCM vault key for store & platform secrets',
    },
    {
      name: 'GEMINI_API_KEY',
      category: 'ai',
      required: true,
      configured: isGeminiConfiguredOnServer(),
      note: 'Server-side Gemini API key for Platform AI & voice services',
    },
    {
      name: 'SUPER_ADMIN_EMAIL',
      category: 'security',
      required: true,
      configured: isEnvPresent('SUPER_ADMIN_EMAIL'),
      note: 'Primary Super Administrator email allowlist',
    },
    {
      name: 'FIREBASE_PROJECT_ID',
      category: 'firebase_auth',
      required: false,
      configured: isEnvPresent('FIREBASE_PROJECT_ID'),
      note: `Active project: ${fsDiag.projectId}`,
    },
    {
      name: 'FIREBASE_DATABASE_ID',
      category: 'firestore',
      required: false,
      configured: isEnvPresent('FIREBASE_DATABASE_ID'),
      note: `Database ID: ${fsDiag.databaseId}`,
    },
    {
      name: 'FIREBASE_API_KEY',
      category: 'firebase_auth',
      required: false,
      configured: isEnvPresent('FIREBASE_API_KEY') || isEnvPresent('VITE_FIREBASE_API_KEY'),
      note: 'Enables Identity Toolkit live token status check alongside Google X.509 certs',
    },
    {
      name: 'ADMIN_EMAILS',
      category: 'security',
      required: false,
      configured: isEnvPresent('ADMIN_EMAILS'),
      note: 'Additional comma-separated platform admin emails',
    },
    {
      name: 'SUPER_ADMIN_BOOTSTRAP_SECRET',
      category: 'security',
      required: false,
      configured: isEnvPresent('SUPER_ADMIN_BOOTSTRAP_SECRET'),
      note: 'Secret required for one-time Super Admin bootstrap endpoint',
    },
    {
      name: 'META_APP_ID',
      category: 'meta',
      required: false,
      configured: isEnvPresent('META_APP_ID'),
      note: 'Meta App ID fallback when not configured in Super Admin vault',
    },
    {
      name: 'META_APP_SECRET',
      category: 'meta',
      required: false,
      configured: isEnvPresent('META_APP_SECRET'),
      note: 'Meta App Secret for OAuth & HMAC webhook validation',
    },
    {
      name: 'META_WEBHOOK_VERIFY_TOKEN',
      category: 'meta',
      required: false,
      configured: isEnvPresent('META_WEBHOOK_VERIFY_TOKEN'),
      note: 'Webhook hub.verify_token fallback',
    },
    {
      name: 'SUPABASE_URL',
      category: 'supabase',
      required: false,
      configured: isEnvPresent('SUPABASE_URL') || isEnvPresent('VITE_SUPABASE_URL'),
      note: 'Optional Supabase activation backend URL',
    },
    {
      name: 'SUPABASE_SERVICE_ROLE_KEY',
      category: 'supabase',
      required: false,
      configured: isEnvPresent('SUPABASE_SERVICE_ROLE_KEY'),
      note: 'Optional Supabase service role key for activation approvals',
    },
    {
      name: 'APP_URL',
      category: 'app',
      required: false,
      configured: isEnvPresent('APP_URL'),
      note: 'Canonical public origin used for OAuth redirect & webhook URLs',
    },
  ];

  const missingCriticalSecrets = variables
    .filter((v) => v.required && !v.configured)
    .map((v) => v.name);

  const wranglerCommands = missingCriticalSecrets
    .filter((name) => name !== 'FIRESTORE_GCP')
    .map((name) => `npx wrangler secret put ${name}`);

  return { variables, missingCriticalSecrets, wranglerCommands };
}

export async function getAdminSystemHealth(params: {
  runtime: 'cloudflare-workers' | 'express-node';
  requestUrl?: string;
}): Promise<AdminSystemHealthReport> {
  const checkedAt = new Date().toISOString();
  const fbDiag = getBackendFirebaseDiagnostics();
  const fsDiag = getFirestoreServerDiagnostics();
  const memoryFallbackActive = isInMemoryServerStoreEnabledForTest();

  const [certsHealth, aiSection, metaSection, subSection, webhookSection] = await Promise.all([
    checkGoogleCertsHealth(),
    (async (): Promise<AdminSystemHealthReport['aiProviders']> => {
      const geminiEnvConfigured = isGeminiConfiguredOnServer();
      const encVal = (getEnvVar('API_KEY_ENCRYPTION_SECRET') || '').trim();
      const encryptionSecretConfigured = Boolean(encVal);
      const encryptionSecretValid = encVal.length >= 16;

      try {
        const [providersRes, latencyRes] = await Promise.all([
          listAdminPlatformProviders(),
          getAdminAiLatencyStats(),
        ]);
        const list = providersRes.providers || [];
        const enabledProviders = list.filter((p) => p.enabled && !p.paused).length;
        const connectedProviders = list.filter(
          (p) => p.enabled && !p.paused && p.hasCredentials
        ).length;

        const status: AdminSystemHealthReport['aiProviders']['status'] =
          connectedProviders > 0 && encryptionSecretValid
            ? 'healthy'
            : geminiEnvConfigured || connectedProviders > 0
            ? 'degraded'
            : 'unavailable';

        return {
          status,
          geminiEnvConfigured,
          encryptionSecretConfigured,
          encryptionSecretValid,
          totalProviders: list.length,
          enabledProviders,
          connectedProviders,
          latencySampleCount: latencyRes.totalRecorded,
          avgLatencyMs: latencyRes.avgLatencyMs,
          successRate: latencyRes.successRate,
        };
      } catch (err) {
        return {
          status: geminiEnvConfigured ? 'degraded' : 'unavailable',
          geminiEnvConfigured,
          encryptionSecretConfigured,
          encryptionSecretValid,
          totalProviders: 0,
          enabledProviders: 0,
          connectedProviders: 0,
          latencySampleCount: 0,
          avgLatencyMs: 0,
          successRate: 0,
          error: err instanceof Error ? err.message : 'Unable to query AI provider state.',
        };
      }
    })(),
    (async (): Promise<AdminSystemHealthReport['metaIntegration']> => {
      try {
        const cfg = await getSanitizedMetaConfig();
        return {
          status:
            cfg.configStatus === 'configured'
              ? 'healthy'
              : cfg.configStatus === 'partial'
              ? 'partial'
              : cfg.configStatus === 'error'
              ? 'error'
              : 'unconfigured',
          configStatus: cfg.configStatus,
          hasAppId: Boolean(cfg.appId),
          hasAppSecret: cfg.hasAppSecret,
          hasWebhookVerifyToken: cfg.hasWebhookVerifyToken,
          graphApiVersion: cfg.graphApiVersion,
          oauthRedirectUri: cfg.oauthRedirectUri,
          webhookCallbackUrl: cfg.webhookCallbackUrl,
          lastTestOk: cfg.lastTestOk,
          lastTestAt: cfg.lastTestAt,
          lastTestMessage: cfg.lastTestMessage,
        };
      } catch (err) {
        const eff = await getEffectiveMetaCredentials().catch(() => ({
          appId: '',
          appSecret: '',
          webhookVerifyToken: '',
          graphApiVersion: 'v21.0',
        }));
        const hasAppId = Boolean(eff.appId);
        const hasAppSecret = Boolean(eff.appSecret);
        const hasWebhookVerifyToken = Boolean(eff.webhookVerifyToken);
        const cfgStatus =
          hasAppId && hasAppSecret && hasWebhookVerifyToken
            ? 'configured'
            : hasAppId || hasAppSecret || hasWebhookVerifyToken
            ? 'partial'
            : 'unconfigured';

        return {
          status: cfgStatus === 'configured' ? 'healthy' : cfgStatus,
          configStatus: cfgStatus,
          hasAppId,
          hasAppSecret,
          hasWebhookVerifyToken,
          graphApiVersion: eff.graphApiVersion || 'v21.0',
          oauthRedirectUri: getRedirectUri('/auth/callback'),
          webhookCallbackUrl: `${getAppUrl()}/api/webhooks/messenger`,
          error: err instanceof Error ? err.message : 'Failed to load stored Meta config.',
        };
      }
    })(),
    (async (): Promise<AdminSystemHealthReport['subscriptionSystem']> => {
      try {
        const [plans, settings, paymentInstr] = await Promise.all([
          getAllPlans(),
          getPlatformSubscriptionSettings(),
          getPaymentInstructions(),
        ]);
        const enabledPlansCount = plans.filter((p) => p.enabled).length;
        const persistenceMode: AdminSystemHealthReport['subscriptionSystem']['persistenceMode'] =
          fsDiag.mode === 'wif_federated_credentials'
            ? 'wif_federated_credentials'
            : memoryFallbackActive
            ? 'memory_dev'
            : 'unavailable';

        return {
          status:
            persistenceMode === 'wif_federated_credentials' && enabledPlansCount > 0
              ? 'healthy'
              : persistenceMode === 'memory_dev'
              ? 'degraded'
              : 'unavailable',
          persistenceMode,
          plansCount: plans.length,
          enabledPlansCount,
          trialDurationDays: settings.trialDurationDays,
          allowFreeTrial: settings.allowFreeTrial,
          paymentInstructionsConfigured: Boolean(paymentInstr.configured),
        };
      } catch (err) {
        return {
          status: 'unavailable',
          persistenceMode: 'unavailable',
          plansCount: 0,
          enabledPlansCount: 0,
          paymentInstructionsConfigured: false,
          error:
            err instanceof Error
              ? err.message
              : 'Subscription persistence store is unavailable.',
        };
      }
    })(),
    (async (): Promise<AdminSystemHealthReport['webhooks']> => {
      const origin = params.requestUrl ? new URL(params.requestUrl).origin : getAppUrl();
      const messengerWebhookUrl = `${origin}/api/webhooks/messenger`;
      let verifyTokenConfigured = false;
      let appSecretConfigured = false;
      try {
        const eff = await getEffectiveMetaCredentials();
        verifyTokenConfigured = Boolean(eff.webhookVerifyToken);
        appSecretConfigured = Boolean(eff.appSecret);
      } catch {
        verifyTokenConfigured = isEnvPresent('META_WEBHOOK_VERIFY_TOKEN');
        appSecretConfigured = isEnvPresent('META_APP_SECRET');
      }

      try {
        const stores = await listMessengerStoreSummaries();
        const validTokenPagesCount = stores.filter((s) => s.tokenStatus === 'valid').length;
        const verifiedWebhookPagesCount = stores.filter((s) => s.webhookVerified).length;
        const status: AdminSystemHealthReport['webhooks']['status'] =
          verifyTokenConfigured && appSecretConfigured
            ? 'healthy'
            : verifyTokenConfigured || appSecretConfigured
            ? 'partial'
            : 'unconfigured';
        return {
          status,
          messengerWebhookUrl,
          verifyTokenConfigured,
          appSecretConfigured,
          connectedPagesCount: stores.length,
          validTokenPagesCount,
          verifiedWebhookPagesCount,
        };
      } catch (err) {
        return {
          status:
            verifyTokenConfigured && appSecretConfigured
              ? 'partial'
              : verifyTokenConfigured || appSecretConfigured
              ? 'partial'
              : 'unconfigured',
          messengerWebhookUrl,
          verifyTokenConfigured,
          appSecretConfigured,
          connectedPagesCount: 0,
          validTokenPagesCount: 0,
          verifiedWebhookPagesCount: 0,
          error:
            err instanceof Error ? err.message : 'Unable to query webhook page states.',
        };
      }
    })(),
  ]);

  const workerEnvDetails = buildEnvPresenceList();
  const lastProbe = globalProbeHolder.__opLastFirestoreProbe;

  const firebaseAuthStatus: AdminSystemHealthReport['firebaseAuth']['status'] =
    fbDiag.projectMismatch || !certsHealth.reachable
      ? 'error'
      : fbDiag.hasServerApiKey
      ? 'healthy'
      : 'warning';

  const firestoreStatus: AdminSystemHealthReport['firestoreServer']['status'] = fsDiag.configured
    ? fsDiag.error
      ? 'warning'
      : 'healthy'
    : memoryFallbackActive
    ? 'warning'
    : 'error';

  const workerEnvStatus: AdminSystemHealthReport['workerEnv']['status'] =
    workerEnvDetails.missingCriticalSecrets.length === 0
      ? 'healthy'
      : fsDiag.configured
      ? 'warning'
      : 'error';

  const overallStatus: AdminSystemHealthReport['overallStatus'] =
    firestoreStatus === 'error' ||
    firebaseAuthStatus === 'error' ||
    subSection.status === 'unavailable'
      ? 'error'
      : workerEnvStatus !== 'healthy' ||
        aiSection.status !== 'healthy' ||
        firebaseAuthStatus !== 'healthy'
      ? 'degraded'
      : 'healthy';

  return {
    ok: overallStatus !== 'error',
    runtime: params.runtime,
    checkedAt,
    overallStatus,
    firebaseAuth: {
      status: firebaseAuthStatus,
      expectedProjectId: fbDiag.expectedProjectId,
      activeProjectId: fbDiag.activeProjectId,
      databaseId: fbDiag.databaseId,
      configSource: fbDiag.configSource,
      projectMismatch: fbDiag.projectMismatch,
      hasServerApiKey: fbDiag.hasServerApiKey,
      jwtVerificationMode: fbDiag.jwtVerificationMode,
      googleCertsReachable: certsHealth.reachable,
      googleCertsCached: certsHealth.cached,
      googleCertCount: certsHealth.certCount,
      googleCertsExpiresAt: certsHealth.expiresAt,
      error: certsHealth.error,
    },
    firestoreServer: {
      ...fsDiag,
      status: firestoreStatus,
      memoryFallbackActive,
    },
    databaseProbe: lastProbe
      ? {
          tested: true,
          ok: lastProbe.ok,
          configured: lastProbe.configured,
          mode: lastProbe.mode,
          authOk: lastProbe.authOk,
          writeOk: lastProbe.writeOk,
          readOk: lastProbe.readOk,
          deleteOk: lastProbe.deleteOk,
          latencyMs: lastProbe.latencyMs,
          checkedAt: lastProbe.checkedAt,
          error: lastProbe.error,
        }
      : {
          tested: false,
          ok: false,
          configured: fsDiag.configured,
          mode: fsDiag.mode,
          authOk: false,
          writeOk: false,
          readOk: false,
          deleteOk: false,
          error: fsDiag.configured
            ? 'Run live Firestore persistence probe to verify end-to-end WIF write/read/delete.'
            : fsDiag.error,
        },
    aiProviders: aiSection,
    metaIntegration: metaSection,
    subscriptionSystem: subSection,
    webhooks: webhookSection,
    workerEnv: {
      status: workerEnvStatus,
      variables: workerEnvDetails.variables,
      missingCriticalSecrets: workerEnvDetails.missingCriticalSecrets,
      wranglerCommands: workerEnvDetails.wranglerCommands,
    },
  };
}
