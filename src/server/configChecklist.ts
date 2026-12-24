import firebaseAppletConfig from '../../firebase-applet-config.json';
import type {
  ConfigurationCheckCategory,
  ConfigurationCheckItem,
  ConfigurationChecklist,
  ConfigurationCheckStatus,
  MetaPlatformConfigStatus,
} from '../shared/types';
import {
  evaluateFirebaseConfig,
  resolveFirebaseConfig,
  type FirebaseWebConfigShape,
} from '../shared/firebaseConfig';
import type { FirestoreLiveProbeResult, FirestoreServerDiagnostics } from './firestoreRest';
import { listAdminPlatformProviders } from './platformAiManager';
import { getAppUrl } from './metaOAuth';
import { getEnvVar } from './runtimeEnv';

export interface ConfigurationChecklistInput {
  runtime: 'cloudflare-workers' | 'express-node';
  fbDiag: ReturnType<typeof import('./adminAuth').getBackendFirebaseDiagnostics>;
  fsDiag: FirestoreServerDiagnostics;
  lastProbe?: FirestoreLiveProbeResult | null;
  certsHealth: { reachable: boolean; certCount: number; error?: string };
  encryptionSecret: string;
  meta: MetaPlatformConfigStatus;
  webhooks: { verifyTokenConfigured: boolean; appSecretConfigured: boolean };
}

function countStatuses(items: ConfigurationCheckItem[]): Record<ConfigurationCheckStatus, number> {
  const counts: Record<ConfigurationCheckStatus, number> = {
    configured: 0,
    verified: 0,
    missing: 0,
    invalid: 0,
    connection_failed: 0,
    not_required: 0,
  };
  for (const item of items) counts[item.status] += 1;
  return counts;
}

function item(
  id: string,
  category: ConfigurationCheckCategory,
  label: string,
  status: ConfigurationCheckStatus,
  required: boolean,
  detail: string,
  envVars: string[],
  extra?: { connectionTested?: boolean; fix?: string }
): ConfigurationCheckItem {
  return {
    id,
    category,
    label,
    status,
    configured: status === 'configured' || status === 'verified' || status === 'not_required',
    connectionTested: extra?.connectionTested ?? (status === 'verified' || status === 'connection_failed'),
    required,
    detail,
    envVars,
    ...(extra?.fix ? { fix: extra.fix } : {}),
  };
}

export async function buildConfigurationChecklist(
  input: ConfigurationChecklistInput
): Promise<ConfigurationChecklist> {
  const { fbDiag, fsDiag, lastProbe, certsHealth, encryptionSecret, meta, webhooks } = input;
  const items: ConfigurationCheckItem[] = [];

  // ── Public frontend Firebase Web App config ────────────────────────────────
  const baseConfig = firebaseAppletConfig as Partial<FirebaseWebConfigShape>;
  const resolvedClient = resolveFirebaseConfig({
    env: {
      VITE_FIREBASE_PROJECT_ID: getEnvVar('VITE_FIREBASE_PROJECT_ID'),
      VITE_FIREBASE_API_KEY: getEnvVar('VITE_FIREBASE_API_KEY'),
      VITE_FIREBASE_APP_ID: getEnvVar('VITE_FIREBASE_APP_ID'),
      VITE_FIREBASE_AUTH_DOMAIN: getEnvVar('VITE_FIREBASE_AUTH_DOMAIN'),
    },
    baseConfig,
    localOverride: null,
  });
  const clientDiag = evaluateFirebaseConfig(resolvedClient);
  items.push(
    item(
      'frontend_firebase_web_config',
      'public_frontend',
      'Firebase Web App (public frontend config)',
      clientDiag.status === 'connected'
        ? 'configured'
        : clientDiag.status === 'project_mismatch'
        ? 'invalid'
        : 'missing',
      true,
      clientDiag.status === 'connected'
        ? `Project ${clientDiag.activeProjectId}, appId and Web API key configured from ${clientDiag.configSource}. Browser connection is tested in the Firebase diagnostics card.`
        : `Missing or mismatched Web App config for ${clientDiag.expectedProjectId}. Missing fields: ${
            !clientDiag.hasApiKey ? 'apiKey ' : ''
          }${!clientDiag.hasAppId ? 'appId' : ''}`.trim(),
      ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_APP_ID'],
      {
        connectionTested: false,
        fix: 'Restore the Web App apiKey/appId for order-pilot-ai-972df in firebase-applet-config.json or provide VITE_FIREBASE_API_KEY at build time.',
      }
    )
  );

  // ── Backend Firebase Auth + Firestore pinning ─────────────────────────────
  items.push(
    item(
      'firebase_project_pin',
      'firebase_auth',
      'Firebase project binding',
      fbDiag.projectMismatch ? 'invalid' : 'configured',
      true,
      fbDiag.projectMismatch
        ? `A configuration value points to a project other than ${fbDiag.expectedProjectId}. The backend stays pinned to ${fbDiag.activeProjectId}.`
        : `Backend pinned to ${fbDiag.activeProjectId}.`,
      ['FIREBASE_PROJECT_ID', 'VITE_FIREBASE_PROJECT_ID'],
      { connectionTested: false }
    )
  );
  items.push(
    item(
      'firestore_database_pin',
      'firestore',
      'Firestore database ID',
      fbDiag.databaseId === '(default)' ? 'configured' : 'invalid',
      true,
      `Active database: ${fbDiag.databaseId}. Expected: (default).`,
      ['FIREBASE_DATABASE_ID'],
      { connectionTested: false }
    )
  );
  items.push(
    item(
      'firebase_jwt_certs',
      'firebase_auth',
      'Firebase ID token verification (Google X.509 certs)',
      certsHealth.reachable ? 'verified' : 'connection_failed',
      true,
      certsHealth.reachable
        ? `Google securetoken certificates reachable (${certsHealth.certCount} certs). Token signatures are verified against ${fbDiag.activeProjectId}.`
        : certsHealth.error || 'Google securetoken certificates could not be reached.',
      ['FIREBASE_API_KEY'],
      {
        connectionTested: true,
        fix: certsHealth.reachable
          ? undefined
          : 'Check Worker outbound network access to googleapis.com. FIREBASE_API_KEY is only an optional fallback.',
      }
    )
  );

  // ── Firestore server auth: Direct WIF or service account ──────────────────
  const serviceAccountActive = fsDiag.mode === 'service_account';
  const liveFirestoreActive = fsDiag.hasWifBinding || serviceAccountActive;
  items.push(
    item(
      'firestore_wif_binding',
      'cloudflare_wif',
      serviceAccountActive ? 'Firestore auth (Google service account)' : 'Direct WIF binding (FIRESTORE_GCP)',
      liveFirestoreActive ? 'configured' : fsDiag.mode === 'in_memory' ? 'invalid' : 'missing',
      true,
      fsDiag.hasWifBinding
        ? `${fsDiag.wifBindingDetails.binding} → ${fsDiag.wifBindingDetails.workloadIdentityProvider} (pool ${fsDiag.wifBindingDetails.pool}/${fsDiag.wifBindingDetails.provider}).`
        : serviceAccountActive
        ? 'Service account JWT auth is active (FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_SERVICE_ACCOUNT_EMAIL + FIREBASE_PRIVATE_KEY).'
        : fsDiag.mode === 'in_memory'
        ? 'Using the local in-memory test store, not production Firestore.'
        : fsDiag.error || 'FIRESTORE_GCP federated credential binding is missing.',
      serviceAccountActive
        ? ['FIREBASE_SERVICE_ACCOUNT_JSON', 'FIREBASE_SERVICE_ACCOUNT_EMAIL', 'FIREBASE_PRIVATE_KEY']
        : ['FIRESTORE_GCP'],
      {
        connectionTested: false,
        fix: liveFirestoreActive
          ? undefined
          : 'On Cloudflare Workers deploy wrangler.jsonc with the federated_credentials block. On Freebuff Sites add the FIREBASE_SERVICE_ACCOUNT_JSON secret (Google service account key).',
      }
    )
  );
  items.push(
    item(
      'firestore_wif_connection',
      'cloudflare_wif',
      'Firestore live read/write connection',
      !liveFirestoreActive
        ? 'missing'
        : !lastProbe
        ? 'configured'
        : lastProbe.authOk && lastProbe.ok
        ? 'verified'
        : 'connection_failed',
      true,
      !liveFirestoreActive
        ? 'Cannot test: no Firestore server auth is configured.'
        : !lastProbe
        ? 'Firestore auth is configured, but no live write/read/delete probe has run in this Worker isolate yet.'
        : lastProbe.ok
        ? `Verified live Firestore write/read/delete in ${lastProbe.latencyMs}ms at ${lastProbe.checkedAt}.`
        : lastProbe.error || 'Firestore live probe failed.',
      serviceAccountActive
        ? ['FIREBASE_SERVICE_ACCOUNT_JSON', 'FIREBASE_SERVICE_ACCOUNT_EMAIL', 'FIREBASE_PRIVATE_KEY']
        : ['FIRESTORE_GCP'],
      {
        connectionTested: Boolean(lastProbe),
        fix:
          liveFirestoreActive && !lastProbe
            ? 'Open System Health and run the live Firestore test. A binding alone is not proof of connection.'
            : undefined,
      }
    )
  );

  // ── Vault encryption secret ───────────────────────────────────────────────
  const encLength = encryptionSecret.trim().length;
  items.push(
    item(
      'vault_encryption_secret',
      'private_backend',
      'Secret vault encryption key (AES-256-GCM)',
      encLength === 0 ? 'missing' : encLength < 16 ? 'invalid' : 'configured',
      true,
      encLength === 0
        ? 'API_KEY_ENCRYPTION_SECRET is missing. Vault writes for platform and merchant keys are refused.'
        : encLength < 16
        ? `API_KEY_ENCRYPTION_SECRET is present but too short (${encLength} chars). Minimum is 16.`
        : 'API_KEY_ENCRYPTION_SECRET is present and long enough for AES-256-GCM key derivation.',
      ['API_KEY_ENCRYPTION_SECRET'],
      {
        connectionTested: false,
        fix:
          encLength >= 16
            ? undefined
            : 'Set a random secret of at least 32 characters with: npx wrangler secret put API_KEY_ENCRYPTION_SECRET',
      }
    )
  );

  // ── Platform AI providers (configured vs tested) ──────────────────────────
  let providers: Awaited<ReturnType<typeof listAdminPlatformProviders>>['providers'] = [];
  let providerReadError = '';
  try {
    providers = (await listAdminPlatformProviders()).providers;
  } catch (err) {
    providerReadError = err instanceof Error ? err.message : 'Unable to read platform AI providers.';
  }

  if (providerReadError) {
    items.push(
      item(
        'platform_ai_providers_read',
        'platform_ai',
        'Platform AI provider registry',
        'connection_failed',
        true,
        `Unable to read provider settings: ${providerReadError}`,
        [],
        { fix: 'Verify the Firestore WIF connection and API_KEY_ENCRYPTION_SECRET.' }
      )
    );
  } else {
    for (const p of providers) {
      const status: ConfigurationCheckStatus = !p.hasCredentials
        ? 'missing'
        : p.connectionVerified
        ? 'verified'
        : p.lastError
        ? 'connection_failed'
        : 'configured';
      const source =
        p.credentialSource === 'vault'
          ? 'encrypted Firestore vault'
          : p.credentialSource === 'env'
          ? `environment variable ${p.maskedKey || ''}`.trim()
          : 'none';
      items.push(
        item(
          `platform_ai_${p.id}`,
          'platform_ai',
          `AI provider: ${p.name} (${p.providerId})`,
          status,
          false,
          !p.hasCredentials
            ? `No credentials. Source: ${source}. Enabled: ${p.enabled ? 'yes' : 'no'}, paused: ${p.paused ? 'yes' : 'no'}.`
            : p.connectionVerified
            ? `Connection verified live at ${p.lastSuccessAt || p.lastHealthCheckAt}. Source: ${source}. Model: ${p.selectedModel}. Requests/errors: ${p.totalRequests}/${p.totalErrors}.`
            : p.lastError
            ? `Last live test failed: ${p.lastError}. Source: ${source}.`
            : `Credentials configured from ${source}, but no live test has passed yet. Press "Test connection" in AI Providers.`,
          [
            p.providerId === 'gemini'
              ? 'GEMINI_API_KEY'
              : p.providerId === 'openrouter'
              ? 'OPENROUTER_API_KEY'
              : p.providerId === 'groq'
              ? 'GROQ_API_KEY'
              : p.providerId === 'deepseek'
              ? 'DEEPSEEK_API_KEY'
              : '',
          ].filter(Boolean),
          {
            connectionTested: p.connectionVerified || Boolean(p.lastError),
            fix: !p.hasCredentials
              ? 'Add the key in Super Admin → AI Providers (encrypted vault) or set the matching Worker secret.'
              : !p.connectionVerified && !p.lastError
              ? 'Run Test connection in Super Admin → AI Providers to prove the credential works.'
              : undefined,
          }
        )
      );
    }

    const enabled = providers.filter((p) => p.enabled && !p.paused);
    const verified = enabled.filter((p) => p.connectionVerified);
    const configured = enabled.filter((p) => p.hasCredentials);
    const aiStatus: ConfigurationCheckStatus =
      verified.length > 0
        ? 'verified'
        : configured.length > 0
        ? 'configured'
        : 'missing';
    items.push(
      item(
        'platform_ai_service',
        'platform_ai',
        'Platform AI routing readiness',
        aiStatus,
        true,
        aiStatus === 'verified'
          ? `${verified.length} enabled provider(s) passed a live test. Fallback order uses priority values.`
          : aiStatus === 'configured'
          ? `${configured.length} enabled provider(s) have credentials, but none has a passed live test yet.`
          : 'No enabled platform AI provider has credentials. AI replies will stay paused.',
        ['GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'DEEPSEEK_API_KEY'],
        {
          connectionTested: verified.length > 0,
          fix:
            aiStatus === 'missing'
              ? 'Add at least one provider credential (Gemini, OpenRouter, Groq, or DeepSeek) in Super Admin → AI Providers.'
              : aiStatus === 'configured'
              ? 'Run Test connection on an enabled provider.'
              : undefined,
        }
      )
    );
  }

  // ── Meta / Messenger platform configuration ───────────────────────────────
  const metaHasAppId = Boolean(meta.appId);
  const metaTested = Boolean(meta.lastTestAt);
  const metaStatus: ConfigurationCheckStatus = !metaHasAppId || !meta.hasAppSecret
    ? 'missing'
    : meta.lastTestOk === true
    ? 'verified'
    : meta.lastTestOk === false
    ? 'connection_failed'
    : meta.configStatus === 'configured'
    ? 'configured'
    : 'missing';
  items.push(
    item(
      'meta_platform_app',
      'meta',
      'Meta App credentials (Facebook Messenger)',
      metaStatus,
      false,
      metaStatus === 'verified'
        ? `Verified with Meta Graph ${meta.graphApiVersion} at ${meta.lastTestAt}. App: ${meta.lastTestAppName || meta.appId}.`
        : metaStatus === 'connection_failed'
        ? `Meta test failed: ${meta.lastTestMessage || 'credentials rejected'}.`
        : metaStatus === 'configured'
        ? `App ID and App Secret are configured, but no live Meta test has passed yet. Verify token: ${
            meta.hasWebhookVerifyToken ? 'configured' : 'missing'
          }.`
        : `Meta is not fully configured. App ID: ${metaHasAppId ? 'set' : 'missing'}, App Secret: ${
            meta.hasAppSecret ? 'set' : 'missing'
          }, Verify Token: ${meta.hasWebhookVerifyToken ? 'set' : 'missing'}.`,
      ['META_APP_ID', 'META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN'],
      {
        connectionTested: metaTested,
        fix:
          metaStatus === 'missing'
            ? 'Configure Meta App ID, App Secret, and Webhook Verify Token in Super Admin → Meta & Facebook API Settings.'
            : metaStatus === 'configured'
            ? 'Run Test connection in Meta & Facebook API Settings.'
            : undefined,
      }
    )
  );
  items.push(
    item(
      'meta_webhook_config',
      'meta',
      'Messenger webhook signature + verify token',
      !metaHasAppId || !webhooks.appSecretConfigured || !webhooks.verifyTokenConfigured
        ? 'missing'
        : 'configured',
      false,
      webhooks.verifyTokenConfigured && webhooks.appSecretConfigured
        ? `Verify token and HMAC App Secret are configured. Callback: ${getAppUrl()}/api/webhooks/messenger.`
        : 'Webhook verify token and/or App Secret are missing. Incoming webhooks will be rejected.',
      ['META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN'],
      { connectionTested: false }
    )
  );

  // ── Merchant social channels ──────────────────────────────────────────────
  items.push(
    item(
      'merchant_messenger_channel',
      'merchant_social',
      'Merchant Facebook Messenger connection',
      metaStatus === 'verified' ? 'configured' : 'missing',
      false,
      metaStatus === 'verified'
        ? 'Platform Meta App is verified. Each merchant connects their own Page via OAuth; page tokens are stored encrypted per business.'
        : 'Each merchant can connect only after the platform Meta App is configured and verified by Super Admin.',
      [],
      { connectionTested: false }
    )
  );
  items.push(
    item(
      'merchant_instagram_whatsapp',
      'merchant_social',
      'Instagram and WhatsApp integrations',
      'configured',
      false,
      'Implemented through merchant Meta OAuth. Each merchant selects and connects only their own Instagram Business account or WhatsApp Business phone number. Meta App Review/Advanced Access or a missing linked business account can block a connection; the exact Meta error is shown to the merchant.',
      [],
      { connectionTested: false }
    )
  );

  // ── Admin authorization + runtime URL ─────────────────────────────────────
  items.push(
    item(
      'admin_authorization',
      'admin',
      'Super Admin authorization',
      'configured',
      true,
      `Built-in allowlist is active. SUPER_ADMIN_EMAIL: ${
        getEnvVar('SUPER_ADMIN_EMAIL') ? 'set' : 'not set (built-in allowlist still active)'
      }. ADMIN_EMAILS: ${getEnvVar('ADMIN_EMAILS') ? 'set' : 'not set'}. Live Firestore admin roles are also checked.`,
      ['SUPER_ADMIN_EMAIL', 'ADMIN_EMAILS'],
      { connectionTested: false }
    )
  );

  const appUrl = getEnvVar('APP_URL')?.trim() || '';
  items.push(
    item(
      'app_url',
      input.runtime === 'cloudflare-workers' ? 'production' : 'development',
      'Application public URL (APP_URL)',
      appUrl ? 'configured' : 'missing',
      true,
      appUrl
        ? `APP_URL is set to ${appUrl}. OAuth redirects and webhook URLs use this origin.`
        : 'APP_URL is not set. Runtime falls back to the incoming request origin, which can produce wrong redirect URLs.',
      ['APP_URL'],
      {
        connectionTested: false,
        fix: appUrl ? undefined : 'Set APP_URL in wrangler.jsonc vars (production) or .env (development).',
      }
    )
  );

  // ── Service-account variables: active on runtimes without WIF bindings ────
  const legacyPresent = [
    'FIREBASE_SERVICE_ACCOUNT_EMAIL',
    'FIREBASE_PRIVATE_KEY',
    'FIREBASE_SERVICE_ACCOUNT_JSON',
  ].filter((name) => Boolean((getEnvVar(name) || '').trim()));
  items.push(
    item(
      'legacy_service_account',
      'private_backend',
      'Firebase service-account keys',
      serviceAccountActive ? 'configured' : 'not_required',
      false,
      serviceAccountActive
        ? `Service account auth is active via ${legacyPresent.join(', ')}.`
        : legacyPresent.length > 0
        ? `Variable(s) present but unused: ${legacyPresent.join(', ')}. Direct WIF is the active Firestore auth method.`
        : 'Not present. Direct WIF (FIRESTORE_GCP) is the active Firestore auth method on Cloudflare Workers; service account keys are used on Freebuff Sites.',
      ['FIREBASE_SERVICE_ACCOUNT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'FIREBASE_SERVICE_ACCOUNT_JSON'],
      { connectionTested: false }
    )
  );

  const counts = countStatuses(items);
  const blocking = items.filter(
    (i) =>
      i.required &&
      (i.status === 'missing' ||
        i.status === 'invalid' ||
        i.status === 'connection_failed')
  );
  const degraded = items.some((i) => !i.required && i.status !== 'verified' && i.status !== 'not_required');
  const overallStatus: ConfigurationChecklist['overallStatus'] =
    blocking.length > 0 ? 'blocked' : degraded ? 'degraded' : 'ready';

  return {
    checkedAt: new Date().toISOString(),
    overallStatus,
    counts,
    items,
  };
}

export function summarizeChecklistForTests(checklist: ConfigurationChecklist): {
  configured: number;
  missing: number;
  invalid: number;
  failed: number;
  verified: number;
} {
  return {
    configured: checklist.counts.configured,
    missing: checklist.counts.missing,
    invalid: checklist.counts.invalid,
    failed: checklist.counts.connection_failed,
    verified: checklist.counts.verified,
  };
}
