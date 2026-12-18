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

export type HealthDomainStatus =
  | 'HEALTHY'
  | 'DEGRADED'
  | 'UNAVAILABLE'
  | 'UNCONFIGURED'
  | 'NOT ENABLED';

export type EnvVariableClassification =
  | 'core_required'
  | 'feature_dependent'
  | 'optional'
  | 'legacy'
  | 'not_required_active_auth';

export interface EnvVariablePresence {
  name: string;
  category: 'firestore' | 'firebase_auth' | 'security' | 'ai' | 'meta' | 'supabase' | 'app';
  classification: EnvVariableClassification;
  required: boolean;
  configured: boolean;
  note: string;
}

export interface AdminSystemHealthReport {
  ok: boolean;
  runtime: 'cloudflare-workers' | 'express-node';
  checkedAt: string;
  overallStatus: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE';
  firebaseAuth: {
    status: HealthDomainStatus;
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
    status: HealthDomainStatus;
    memoryFallbackActive: boolean;
  };
  databaseProbe: {
    status: HealthDomainStatus;
    tested: boolean;
    ok: boolean;
    configured: boolean;
    mode: FirestoreServerDiagnostics['mode'];
    authOk: boolean;
    writeOk: boolean;
    readOk: boolean;
    deleteOk: boolean;
    latencyMs?: number;
    checkedAt?: string;
    error?: string;
  };
  aiProviders: {
    status: HealthDomainStatus;
    geminiEnvConfigured: boolean;
    encryptionSecretConfigured: boolean;
    encryptionSecretValid: boolean;
    totalProviders: number;
    enabledProviders: number;
    connectedProviders: number;
    latencySampleCount: number;
    avgLatencyMs: number | null;
    successRate: number | null;
    error?: string;
  };
  metaIntegration: {
    status: HealthDomainStatus;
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
    status: HealthDomainStatus;
    persistenceMode: 'firestore_rest' | 'memory_dev' | 'unavailable';
    plansCount: number;
    enabledPlansCount: number;
    trialDurationDays?: number;
    allowFreeTrial?: boolean;
    paymentInstructionsConfigured: boolean;
    error?: string;
  };
  webhooks: {
    status: HealthDomainStatus;
    messengerWebhookUrl: string;
    verifyTokenConfigured: boolean;
    appSecretConfigured: boolean;
    connectedPagesCount: number;
    validTokenPagesCount: number;
    verifiedWebhookPagesCount: number;
    error?: string;
  };
  workerEnv: {
    status: HealthDomainStatus;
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
  const wifActive = fsDiag.hasWifBinding && fsDiag.mode === 'wif_federated_credentials';
  const serviceAccountNote = wifActive
    ? 'Not required: Direct WIF (FIRESTORE_GCP) is the active Firestore auth method.'
    : 'Legacy: not used by the Firestore REST client. Direct WIF is the supported auth method.';

  const variables: EnvVariablePresence[] = [
    {
      name: 'FIREBASE_PROJECT_ID',
      category: 'firebase_auth',
      classification: 'core_required',
      required: false,
      configured: isEnvPresent('FIREBASE_PROJECT_ID') || fsDiag.projectId === 'order-pilot-ai-972df',
      note: `Active project: ${fsDiag.projectId} (default order-pilot-ai-972df when unset)`,
    },
    {
      name: 'FIREBASE_DATABASE_ID',
      category: 'firestore',
      classification: 'core_required',
      required: false,
      configured: isEnvPresent('FIREBASE_DATABASE_ID') || fsDiag.databaseId === '(default)',
      note: `Database ID: ${fsDiag.databaseId} (default (default) when unset)`,
    },
    {
      name: 'API_KEY_ENCRYPTION_SECRET',
      category: 'security',
      classification: 'core_required',
      required: true,
      configured: encVal.length >= 16,
      note:
        encVal.length > 0 && encVal.length < 16
          ? 'Present but shorter than 16 characters'
          : 'AES-256-GCM vault key for store & platform secrets (Meta config, AI provider keys)',
    },
    {
      name: 'GEMINI_API_KEY',
      category: 'ai',
      classification: 'feature_dependent',
      required: false,
      configured: isGeminiConfiguredOnServer(),
      note: 'Needed only when Gemini is the selected active AI provider (Platform AI & voice services)',
    },
    {
      name: 'FIREBASE_API_KEY',
      category: 'firebase_auth',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('FIREBASE_API_KEY') || isEnvPresent('VITE_FIREBASE_API_KEY'),
      note: 'Optional: enables Identity Toolkit live token revocation check alongside Google X.509 certs',
    },
    {
      name: 'SUPER_ADMIN_EMAIL',
      category: 'security',
      classification: 'optional',
      required: false,
      configured: isEnvPresent('SUPER_ADMIN_EMAIL'),
      note: 'Optional extra Super Administrator email; built-in allowlist and /admins roles stay active',
    },
    {
      name: 'ADMIN_EMAILS',
      category: 'security',
      classification: 'optional',
      required: false,
      configured: isEnvPresent('ADMIN_EMAILS'),
      note: 'Additional comma-separated platform admin emails',
    },
    {
      name: 'SUPER_ADMIN_BOOTSTRAP_SECRET',
      category: 'security',
      classification: 'optional',
      required: false,
      configured: isEnvPresent('SUPER_ADMIN_BOOTSTRAP_SECRET'),
      note: 'Secret required for the one-time Super Admin bootstrap endpoint',
    },
    {
      name: 'APP_URL',
      category: 'app',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('APP_URL'),
      note: 'Canonical public origin for Meta OAuth redirect and webhook URLs',
    },
    {
      name: 'META_APP_ID',
      category: 'meta',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('META_APP_ID'),
      note: 'Meta App ID fallback when not configured in the Super Admin vault',
    },
    {
      name: 'META_APP_SECRET',
      category: 'meta',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('META_APP_SECRET'),
      note: 'Meta App Secret for OAuth and HMAC webhook signature validation',
    },
    {
      name: 'META_WEBHOOK_VERIFY_TOKEN',
      category: 'meta',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('META_WEBHOOK_VERIFY_TOKEN'),
      note: 'Webhook hub.verify_token fallback',
    },
    {
      name: 'PLATFORM_AI_DAILY_LIMIT_PER_BUSINESS',
      category: 'ai',
      classification: 'optional',
      required: false,
      configured: isEnvPresent('PLATFORM_AI_DAILY_LIMIT_PER_BUSINESS'),
      note: 'Overrides the default daily Platform AI quota per business',
    },
    {
      name: 'FIREBASE_SERVICE_ACCOUNT_EMAIL',
      category: 'firestore',
      classification: wifActive ? 'not_required_active_auth' : 'legacy',
      required: false,
      configured: isEnvPresent('FIREBASE_SERVICE_ACCOUNT_EMAIL'),
      note: serviceAccountNote,
    },
    {
      name: 'FIREBASE_PRIVATE_KEY',
      category: 'firestore',
      classification: wifActive ? 'not_required_active_auth' : 'legacy',
      required: false,
      configured: isEnvPresent('FIREBASE_PRIVATE_KEY'),
      note: serviceAccountNote,
    },
    {
      name: 'FIREBASE_SERVICE_ACCOUNT_JSON',
      category: 'firestore',
      classification: wifActive ? 'not_required_active_auth' : 'legacy',
      required: false,
      configured: isEnvPresent('FIREBASE_SERVICE_ACCOUNT_JSON'),
      note: serviceAccountNote,
    },
    {
      name: 'SUPABASE_URL',
      category: 'supabase',
      classification: 'legacy',
      required: false,
      configured: isEnvPresent('SUPABASE_URL') || isEnvPresent('VITE_SUPABASE_URL'),
      note: 'Optional/legacy: Firestore is the active persistence backend',
    },
    {
      name: 'SUPABASE_SERVICE_ROLE_KEY',
      category: 'supabase',
      classification: 'legacy',
      required: false,
      configured: isEnvPresent('SUPABASE_SERVICE_ROLE_KEY'),
      note: 'Optional/legacy: not needed while Firestore handles persistence',
    },
  ];

  const missingCriticalSecrets = variables
    .filter((v) => v.required && !v.configured)
    .map((v) => v.name);

  const wranglerCommands = missingCriticalSecrets.map((name) => `npx wrangler secret put ${name}`);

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

        // A provider is only HEALTHY when it has credentials AND the vault key is valid.
        const status: HealthDomainStatus =
          connectedProviders > 0 && encryptionSecretValid
            ? 'HEALTHY'
            : geminiEnvConfigured || connectedProviders > 0
            ? 'DEGRADED'
            : 'UNCONFIGURED';

        const hasSamples = latencyRes.totalRecorded > 0;

        return {
          status,
          geminiEnvConfigured,
          encryptionSecretConfigured,
          encryptionSecretValid,
          totalProviders: list.length,
          enabledProviders,
          connectedProviders,
          latencySampleCount: latencyRes.totalRecorded,
          // Never report 100% success or 0ms when no request has been recorded.
          avgLatencyMs: hasSamples ? latencyRes.avgLatencyMs : null,
          successRate: hasSamples ? latencyRes.successRate : null,
        };
      } catch (err) {
        return {
          status: geminiEnvConfigured ? 'DEGRADED' : 'UNAVAILABLE',
          geminiEnvConfigured,
          encryptionSecretConfigured,
          encryptionSecretValid,
          totalProviders: 0,
          enabledProviders: 0,
          connectedProviders: 0,
          latencySampleCount: 0,
          avgLatencyMs: null,
          successRate: null,
          error: err instanceof Error ? err.message : 'Unable to query AI provider state.',
        };
      }
    })(),
    (async (): Promise<AdminSystemHealthReport['metaIntegration']> => {
      try {
        const cfg = await getSanitizedMetaConfig();
        const status: HealthDomainStatus =
          cfg.configStatus === 'configured'
            ? 'HEALTHY'
            : cfg.configStatus === 'partial'
            ? 'DEGRADED'
            : cfg.configStatus === 'error'
            ? 'UNAVAILABLE'
            : 'UNCONFIGURED';
        return {
          status,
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
          status: cfgStatus === 'configured' ? 'HEALTHY' : cfgStatus === 'partial' ? 'DEGRADED' : 'UNCONFIGURED',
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
          fsDiag.configured && fsDiag.mode === 'wif_federated_credentials'
            ? 'firestore_rest'
            : fsDiag.configured
            ? 'memory_dev'
            : memoryFallbackActive
            ? 'memory_dev'
            : 'unavailable';

        const status: HealthDomainStatus =
          persistenceMode === 'firestore_rest' && enabledPlansCount > 0
            ? 'HEALTHY'
            : persistenceMode === 'firestore_rest'
            ? 'DEGRADED'
            : persistenceMode === 'memory_dev'
            ? 'DEGRADED'
            : 'UNAVAILABLE';

        return {
          status,
          persistenceMode,
          plansCount: plans.length,
          enabledPlansCount,
          trialDurationDays: settings.trialDurationDays,
          allowFreeTrial: settings.allowFreeTrial,
          paymentInstructionsConfigured: Boolean(paymentInstr.configured),
        };
      } catch (err) {
        return {
          status: 'UNAVAILABLE',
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
        const status: HealthDomainStatus =
          verifyTokenConfigured && appSecretConfigured
            ? stores.length > 0
              ? 'HEALTHY'
              : 'DEGRADED'
            : verifyTokenConfigured || appSecretConfigured
            ? 'DEGRADED'
            : 'UNCONFIGURED';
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
            verifyTokenConfigured || appSecretConfigured ? 'DEGRADED' : 'UNCONFIGURED',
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

  // Domain 1: Firebase Auth & JWT (Google X.509 verification is the active path).
  const firebaseAuthStatus: HealthDomainStatus =
    fbDiag.projectMismatch
      ? 'UNAVAILABLE'
      : certsHealth.reachable
      ? 'HEALTHY'
      : fbDiag.hasServerApiKey
      ? 'DEGRADED'
      : 'UNAVAILABLE';

  // Domain 2: Firestore Server Auth (Direct WIF).
  const firestoreStatus: HealthDomainStatus = fsDiag.hasWifBinding
    ? fsDiag.error
      ? 'DEGRADED'
      : 'HEALTHY'
    : fsDiag.mode === 'in_memory'
    ? 'DEGRADED'
    : 'UNCONFIGURED';

  // Domain 3: Database Persistence Probe. HEALTHY only after real runtime verification.
  const databaseProbeStatus: HealthDomainStatus = !fsDiag.configured
    ? 'UNCONFIGURED'
    : lastProbe
    ? lastProbe.ok
      ? 'HEALTHY'
      : 'UNAVAILABLE'
    : 'DEGRADED';

  // Domain 8: Worker Environment Secrets.
  const workerEnvStatus: HealthDomainStatus =
    workerEnvDetails.missingCriticalSecrets.length === 0
      ? 'HEALTHY'
      : fsDiag.configured
      ? 'DEGRADED'
      : 'UNAVAILABLE';

  const overallStatus: AdminSystemHealthReport['overallStatus'] =
    firestoreStatus === 'UNCONFIGURED' ||
    firebaseAuthStatus === 'UNAVAILABLE' ||
    subSection.status === 'UNAVAILABLE'
      ? 'UNAVAILABLE'
      : workerEnvStatus !== 'HEALTHY' ||
        aiSection.status !== 'HEALTHY' ||
        firebaseAuthStatus === 'DEGRADED'
      ? 'DEGRADED'
      : 'HEALTHY';

  return {
    ok: overallStatus !== 'UNAVAILABLE',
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
          status: databaseProbeStatus,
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
          status: databaseProbeStatus,
          tested: false,
          ok: false,
          configured: fsDiag.configured,
          mode: fsDiag.mode,
          authOk: false,
          writeOk: false,
          readOk: false,
          deleteOk: false,
          error: fsDiag.configured
            ? 'Run the live Firestore persistence probe to verify end-to-end write/read.'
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
