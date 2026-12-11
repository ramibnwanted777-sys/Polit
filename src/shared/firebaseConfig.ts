/**
 * ============================================================================
 * PURE FIREBASE PROJECT BINDING & CONFIGURATION EVALUATION
 * ============================================================================
 * Expected Firebase Project ID: order-pilot-ai-972df
 * Expected Auth Domain:        order-pilot-ai-972df.firebaseapp.com
 *
 * IMPORTANT RULES:
 * 1. Never invent Firebase Web App keys (apiKey, appId, messagingSenderId).
 * 2. Never silently fall back between gen-lang-client-0647965242,
 *    order-pilot-ai-972df, Supabase Auth, and Demo Mode.
 * 3. Provide real order-pilot-ai-972df Web App config either via:
 *      - .env (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_APP_ID`, etc.)
 *      - `firebase-applet-config.json`
 *      - The in-app Firebase Web Config modal (persisted in localStorage)
 * ============================================================================
 */
export const EXPECTED_FIREBASE_PROJECT_ID = 'order-pilot-ai-972df';
export const EXPECTED_FIREBASE_AUTH_DOMAIN = 'order-pilot-ai-972df.firebaseapp.com';
export const LEGACY_MISMATCHED_PROJECT_ID = 'gen-lang-client-0647965242';
export const FIREBASE_WEB_CONFIG_STORAGE_KEY = 'orderpilot_firebase_web_config_v1';

export interface FirebaseWebConfigShape {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
}

export type FirebaseConfigSource = 'local_override' | 'env' | 'firebase-applet-config.json';

export interface FirebaseRuntimeDiagnostics {
  expectedProjectId: string;
  expectedAuthDomain: string;
  activeProjectId: string;
  activeAuthDomain: string;
  firestoreDatabaseId: string;
  configSource: FirebaseConfigSource;
  hasApiKey: boolean;
  hasAppId: boolean;
  isProjectMatch: boolean;
  isAuthDomainMatch: boolean;
  isConfigured: boolean;
  status: 'connected' | 'project_mismatch' | 'missing_config';
  hostname: string;
  hasLocalOverride: boolean;
}

export function loadStoredFirebaseWebConfig(): Partial<FirebaseWebConfigShape> | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(FIREBASE_WEB_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirebaseWebConfigShape>;
    if (!parsed || typeof parsed !== 'object') return null;
    // Only accept stored override if it explicitly targets the expected project and contains keys
    if (
      parsed.projectId?.trim() === EXPECTED_FIREBASE_PROJECT_ID &&
      parsed.apiKey?.trim() &&
      parsed.appId?.trim()
    ) {
      return {
        apiKey: parsed.apiKey.trim(),
        authDomain: parsed.authDomain?.trim() || EXPECTED_FIREBASE_AUTH_DOMAIN,
        projectId: parsed.projectId.trim(),
        storageBucket: parsed.storageBucket?.trim() || `${EXPECTED_FIREBASE_PROJECT_ID}.firebasestorage.app`,
        messagingSenderId: parsed.messagingSenderId?.trim() || '',
        appId: parsed.appId.trim(),
        firestoreDatabaseId: parsed.firestoreDatabaseId?.trim() || '(default)',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCustomFirebaseWebConfig(input: Partial<FirebaseWebConfigShape>): {
  ok: boolean;
  error?: string;
} {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ok: false, error: 'Browser storage unavailable.' };
  }
  const projectId = (input.projectId || '').trim();
  const apiKey = (input.apiKey || '').trim();
  const appId = (input.appId || '').trim();
  const authDomain = (input.authDomain || `${projectId}.firebaseapp.com`).trim();
  const storageBucket = (input.storageBucket || `${projectId}.firebasestorage.app`).trim();
  const messagingSenderId = (input.messagingSenderId || '').trim();
  const firestoreDatabaseId = (input.firestoreDatabaseId || '(default)').trim();

  if (projectId !== EXPECTED_FIREBASE_PROJECT_ID) {
    return {
      ok: false,
      error: `Project ID must be "${EXPECTED_FIREBASE_PROJECT_ID}" (received "${projectId || 'empty'}").`,
    };
  }
  if (!apiKey || apiKey.length < 15) {
    return { ok: false, error: 'A valid Firebase Web apiKey from order-pilot-ai-972df is required.' };
  }
  if (!appId || !appId.includes(':web:')) {
    return { ok: false, error: 'A valid Firebase Web appId (format 1:...:web:...) is required.' };
  }

  const payload: FirebaseWebConfigShape = {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
    firestoreDatabaseId: firestoreDatabaseId || '(default)',
  };

  window.localStorage.setItem(FIREBASE_WEB_CONFIG_STORAGE_KEY, JSON.stringify(payload));
  return { ok: true };
}

export function clearCustomFirebaseWebConfig(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  window.localStorage.removeItem(FIREBASE_WEB_CONFIG_STORAGE_KEY);
}

export function parseFirebaseConfigSnippet(raw: string): Partial<FirebaseWebConfigShape> | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const direct = JSON.parse(text) as Partial<FirebaseWebConfigShape>;
    if (direct && typeof direct === 'object' && (direct.apiKey || direct.projectId)) {
      return direct;
    }
  } catch {
    // Parse JS object literal from Firebase Console snippet (`const firebaseConfig = { ... };`)
  }

  const extractField = (key: string): string => {
    const re = new RegExp(`${key}\\s*[:=]\\s*['"\`]([^'"\`]+)['"\`]`);
    return text.match(re)?.[1]?.trim() || '';
  };

  const apiKey = extractField('apiKey');
  const authDomain = extractField('authDomain');
  const projectId = extractField('projectId');
  const storageBucket = extractField('storageBucket');
  const messagingSenderId = extractField('messagingSenderId');
  const appId = extractField('appId');
  const firestoreDatabaseId = extractField('firestoreDatabaseId') || extractField('databaseId');

  if (!apiKey && !projectId && !appId) return null;
  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
    ...(firestoreDatabaseId ? { firestoreDatabaseId } : {}),
  };
}

export function resolveFirebaseConfig(options: {
  env?: Record<string, string | undefined>;
  baseConfig: Partial<FirebaseWebConfigShape>;
  localOverride?: Partial<FirebaseWebConfigShape> | null;
}): {
  config: FirebaseWebConfigShape;
  source: FirebaseConfigSource;
  hasLocalOverride: boolean;
} {
  const env = options.env || {};
  const base = options.baseConfig;
  const local =
    options.localOverride !== undefined ? options.localOverride : loadStoredFirebaseWebConfig();

  const hasLocal = Boolean(local?.projectId && local?.apiKey && local?.appId);
  const envProjectId = env.VITE_FIREBASE_PROJECT_ID?.trim() || '';
  const envApiKey = env.VITE_FIREBASE_API_KEY?.trim() || '';
  const envAppId = env.VITE_FIREBASE_APP_ID?.trim() || '';
  const hasEnvOverride = Boolean(envProjectId || envApiKey || envAppId);

  if (hasLocal && local) {
    return {
      source: 'local_override',
      hasLocalOverride: true,
      config: {
        apiKey: local.apiKey || '',
        authDomain: local.authDomain || EXPECTED_FIREBASE_AUTH_DOMAIN,
        projectId: local.projectId || EXPECTED_FIREBASE_PROJECT_ID,
        storageBucket: local.storageBucket || `${EXPECTED_FIREBASE_PROJECT_ID}.firebasestorage.app`,
        messagingSenderId: local.messagingSenderId || '',
        appId: local.appId || '',
        firestoreDatabaseId: local.firestoreDatabaseId || '(default)',
      },
    };
  }

  if (hasEnvOverride) {
    const projectId = envProjectId || base.projectId || '';
    const isReboundProject = projectId !== (base.projectId || '');
    return {
      source: 'env',
      hasLocalOverride: false,
      config: {
        apiKey: envApiKey || (!isReboundProject ? base.apiKey || '' : ''),
        authDomain:
          env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ||
          (projectId === EXPECTED_FIREBASE_PROJECT_ID
            ? EXPECTED_FIREBASE_AUTH_DOMAIN
            : !isReboundProject
            ? base.authDomain || ''
            : `${projectId}.firebaseapp.com`),
        projectId,
        storageBucket:
          env.VITE_FIREBASE_STORAGE_BUCKET?.trim() ||
          (!isReboundProject ? base.storageBucket || '' : `${projectId}.firebasestorage.app`),
        messagingSenderId:
          env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ||
          (!isReboundProject ? base.messagingSenderId || '' : ''),
        appId: envAppId || (!isReboundProject ? base.appId || '' : ''),
        // Never leak the legacy project's custom database ID onto a rebound project
        firestoreDatabaseId:
          env.VITE_FIREBASE_DATABASE_ID?.trim() ||
          (!isReboundProject ? base.firestoreDatabaseId || '(default)' : '(default)'),
      },
    };
  }

  return {
    source: 'firebase-applet-config.json',
    hasLocalOverride: false,
    config: {
      apiKey: base.apiKey?.trim() || '',
      authDomain: base.authDomain?.trim() || '',
      projectId: base.projectId?.trim() || '',
      storageBucket: base.storageBucket?.trim() || '',
      messagingSenderId: base.messagingSenderId?.trim() || '',
      appId: base.appId?.trim() || '',
      firestoreDatabaseId: base.firestoreDatabaseId?.trim() || '(default)',
    },
  };
}

export function evaluateFirebaseConfig(
  resolved: { config: FirebaseWebConfigShape; source: FirebaseConfigSource; hasLocalOverride: boolean },
  hostname?: string
): FirebaseRuntimeDiagnostics {
  const { config, source, hasLocalOverride } = resolved;
  const activeProjectId = (config.projectId || '').trim();
  const activeAuthDomain = (config.authDomain || '').trim();
  const hasApiKey = Boolean(config.apiKey?.trim());
  const hasAppId = Boolean(config.appId?.trim());
  const isProjectMatch = activeProjectId === EXPECTED_FIREBASE_PROJECT_ID;
  const isAuthDomainMatch = activeAuthDomain === EXPECTED_FIREBASE_AUTH_DOMAIN;

  let status: FirebaseRuntimeDiagnostics['status'] = 'connected';
  if (!isProjectMatch || !isAuthDomainMatch) {
    status = activeProjectId ? 'project_mismatch' : 'missing_config';
  } else if (!hasApiKey || !hasAppId) {
    status = 'missing_config';
  }

  return {
    expectedProjectId: EXPECTED_FIREBASE_PROJECT_ID,
    expectedAuthDomain: EXPECTED_FIREBASE_AUTH_DOMAIN,
    activeProjectId,
    activeAuthDomain,
    firestoreDatabaseId: config.firestoreDatabaseId || '(default)',
    configSource: source,
    hasApiKey,
    hasAppId,
    isProjectMatch,
    isAuthDomainMatch,
    isConfigured: status === 'connected',
    status,
    hostname:
      hostname ?? (typeof window !== 'undefined' ? window.location.hostname : 'localhost'),
    hasLocalOverride,
  };
}

export function assertFirebaseDiagnosticsReady(diag: FirebaseRuntimeDiagnostics): void {
  if (diag.status === 'project_mismatch') {
    throw new Error(
      `FIREBASE_PROJECT_MISMATCH: Active Firebase config points to "${diag.activeProjectId}" (${diag.activeAuthDomain}) instead of "${EXPECTED_FIREBASE_PROJECT_ID}" (${EXPECTED_FIREBASE_AUTH_DOMAIN}). Update Firebase configuration with the real Web App keys for ${EXPECTED_FIREBASE_PROJECT_ID}.`
    );
  }
  if (diag.status === 'missing_config') {
    throw new Error(
      `FIREBASE_CONFIG_MISSING: Firebase Web App credentials (apiKey / appId) for "${EXPECTED_FIREBASE_PROJECT_ID}" are missing. Configure VITE_FIREBASE_* in .env or enter your Firebase Web Config in the setup dialog.`
    );
  }
}
