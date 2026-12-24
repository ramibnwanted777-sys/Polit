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
import { buildConfigurationChecklist } from './configChecklist';
import type { ConfigurationChecklist } from '../shared/types';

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
    authenticationVerified: boolean;
    persistenceVerified: boolean;
    lastSuccessfulProbeAt?: string;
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
    lastSuccessAt?: string;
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
    avgLatencyMs: number | null;
    successRate: number | null;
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
  configurationChecklist: ConfigurationChecklist;
}

const globalProbeHolder = globalThis as typeof globalThis & {
  __opLastFirestoreProbe?: FirestoreLiveProbeResult | null;
  __opLastFirestoreProbeSuccessAt?: string | null;
};

export function resetLastFirestoreProbeForTest(): void {
  globalProbeHolder.__opLastFirestoreProbe = null;
  globalProbeHolder.__opLastFirestoreProbeSuccessAt = null;
}

export async function runAdminFirestoreLiveProbe(): Promise<FirestoreLiveProbeResult> {
  const result = await testFirestoreServerPersistence();
  globalProbeHolder.__opLastFirestoreProbe = result;
  if (result.ok) {
    globalProbeHolder.__opLastFirestoreProbeSuccessAt = result.checkedAt;
  }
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
  const saActive = fsDiag.mode === 'service_account';
  const saNote = wifActive
    ? 'Not required: Direct WIF (FIRESTORE_GCP) is the active Firestore auth method.'
    : saActive
    ? 'Active Firestore auth method on this runtime (Google service account JWT).'
    : 'Legacy: not used by the Firestore REST client. Direct WIF is the supported auth method.';

  const variables: EnvVariablePresence[] = [
    {
      name: 'FIRESTORE_GCP',
      category: 'firestore',
      classification: saActive ? 'not_required_active_auth' : 'core_required',
      required: !saActive,
      configured: fsDiag.hasWifBinding,
      note: fsDiag.hasWifBinding
        ? `Direct WIF binding active (${fsDiag.wifBindingDetails.pool}/${fsDiag.wifBindingDetails.provider})`
        : saActive
        ? 'Not required on this runtime: service account auth is active.'
        : 'Cloudflare Direct WIF federated_credentials binding required for live Firestore REST auth',
    },
    {
      name: 'FIREBASE_SERVICE_ACCOUNT_EMAIL',
      category: 'firestore',
      classification: wifActive ? 'not_required_active_auth' : saActive ? 'core_required' : 'legacy',
      required: false,
      configured: isEnvPresent('FIREBASE_SERVICE_ACCOUNT_EMAIL'),
      note: saNote,
    },
    {
      name: 'FIREBASE_PRIVATE_KEY',
      category: 'firestore',
      classification: wifActive ? 'not_required_active_auth' : saActive ? 'core_required' : 'legacy',
      required: false,
      configured: isEnvPresent('FIREBASE_PRIVATE_KEY'),
      note: saNote,
    },
    {
      name: 'FIREBASE_SERVICE_ACCOUNT_JSON',
      category: 'firestore',
      classification: wifActive ? 'not_required_active_auth' : saActive ? 'core_required' : 'legacy',
      required: false,
      configured: isEnvPresent('FIREBASE_SERVICE_ACCOUNT_JSON'),
      note: saNote,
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
          : 'AES-256-GCM vault key for store & platform secrets',
    },
    {
      name: 'GEMINI_API_KEY',
      category: 'ai',
      classification: 'feature_dependent',
      required: false,
      configured: isGeminiConfiguredOnServer(),
      note: 'Needed only when Gemini is the selected active AI provider (Platform AI, vision & voice services)',
    },
    {
      name: 'OPENROUTER_API_KEY',
      category: 'ai',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('OPENROUTER_API_KEY'),
      note: 'Optional environment fallback for the OpenRouter platform provider; Super Admin vault keys take priority',
    },
    {
      name: 'GROQ_API_KEY',
      category: 'ai',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('GROQ_API_KEY'),
      note: 'Optional environment fallback for the Groq platform provider; Super Admin vault keys take priority',
    },
    {
      name: 'DEEPSEEK_API_KEY',
      category: 'ai',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('DEEPSEEK_API_KEY'),
      note: 'Optional environment fallback for the DeepSeek platform provider (disabled by default); Super Admin vault keys take priority',
    },
    {
      name: 'SUPER_ADMIN_EMAIL',
      category: 'security',
      classification: 'optional',
      required: false,
      configured: isEnvPresent('SUPER_ADMIN_EMAIL'),
      note: 'Optional extra Super Admin email; built-in allowlist and /admins roles stay active',
    },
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
      name: 'FIREBASE_API_KEY',
      category: 'firebase_auth',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('FIREBASE_API_KEY'),
      note: 'Optional server-only key for Identity Toolkit token check. Separate from the frontend Web App apiKey (VITE_FIREBASE_API_KEY), which does not enable this server check.',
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
      note: 'Secret required for one-time Super Admin bootstrap endpoint',
    },
    {
      name: 'META_APP_ID',
      category: 'meta',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('META_APP_ID'),
      note: 'Meta App ID fallback when not configured in Super Admin vault',
    },
    {
      name: 'META_APP_SECRET',
      category: 'meta',
      classification: 'feature_dependent',
      required: false,
      configured: isEnvPresent('META_APP_SECRET'),
      note: 'Meta App Secret for OAuth & HMAC webhook validation',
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
    {
      name: 'APP_URL',
      category: 'app',
      classification: 'feature_dependent',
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
          status: geminiEnvConfigured ? 'degraded' : 'unavailable',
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
            : fsDiag.mode === 'service_account'
            ? 'service_account'
            : memoryFallbackActive
            ? 'memory_dev'
            : 'unavailable';

        return {
          status:
            (persistenceMode === 'wif_federated_credentials' || persistenceMode === 'service_account') &&
            enabledPlansCount > 0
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

  const metaForChecklist: Awaited<ReturnType<typeof getSanitizedMetaConfig>> = await getSanitizedMetaConfig().catch(() => ({
    appId: metaSection.hasAppId ? 'configured' : '',
    appIdSource: 'none',
    hasAppSecret: metaSection.hasAppSecret,
    appSecretSource: 'none',
    hasWebhookVerifyToken: metaSection.hasWebhookVerifyToken,
    webhookVerifyTokenSource: 'none',
    graphApiVersion: metaSection.graphApiVersion,
    graphApiVersionSource: 'default',
    oauthRedirectUri: metaSection.oauthRedirectUri,
    webhookCallbackUrl: metaSection.webhookCallbackUrl,
    configStatus: metaSection.configStatus,
    lastTestAt: metaSection.lastTestAt,
    lastTestOk: metaSection.lastTestOk,
    lastTestMessage: metaSection.lastTestMessage,
  }));
  const lastProbe = globalProbeHolder.__opLastFirestoreProbe;
  const configurationChecklist = await buildConfigurationChecklist({
    runtime: params.runtime,
    fbDiag,
    fsDiag,
    lastProbe,
    certsHealth,
    encryptionSecret: getEnvVar('API_KEY_ENCRYPTION_SECRET') || '',
    meta: metaForChecklist,
    webhooks: {
      verifyTokenConfigured: webhookSection.verifyTokenConfigured,
      appSecretConfigured: webhookSection.appSecretConfigured,
    },
  });

  const workerEnvDetails = buildEnvPresenceList();
  const lastSuccessfulProbeAt = globalProbeHolder.__opLastFirestoreProbeSuccessAt || undefined;
  const authenticationVerified = lastProbe?.authOk === true;
  const persistenceVerified = lastProbe?.ok === true;

  // The optional server FIREBASE_API_KEY is not required when X.509 cert verification works.
  const firebaseAuthStatus: AdminSystemHealthReport['firebaseAuth']['status'] =
    fbDiag.projectMismatch || !certsHealth.reachable ? 'error' : 'healthy';

  // A WIF binding alone does not prove authentication. Require a successful authenticated probe.
  const firestoreStatus: AdminSystemHealthReport['firestoreServer']['status'] = fsDiag.configured
    ? lastProbe
      ? lastProbe.authOk && lastProbe.ok
        ? 'healthy'
        : lastProbe.authOk
        ? 'warning'
        : 'error'
      : 'warning'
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
      authenticationVerified,
      persistenceVerified,
      ...(lastSuccessfulProbeAt ? { lastSuccessfulProbeAt } : {}),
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
          ...(lastSuccessfulProbeAt ? { lastSuccessAt: lastSuccessfulProbeAt } : {}),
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
    configurationChecklist,
  };
}
