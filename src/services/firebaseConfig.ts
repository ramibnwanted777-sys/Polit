import staticAppletConfig from '../../firebase-applet-config.json';

export const EXPECTED_FIREBASE_PROJECT_ID = 'order-pilot-ai-972df';
export const EXPECTED_FIREBASE_AUTH_DOMAIN = 'order-pilot-ai-972df.firebaseapp.com';
export const EXPECTED_FIREBASE_STORAGE_BUCKET = 'order-pilot-ai-972df.firebasestorage.app';

export interface FirebaseClientConfig {
  projectId: string;
  authDomain: string;
  apiKey: string;
  appId: string;
  storageBucket: string;
  messagingSenderId: string;
  measurementId?: string;
  firestoreDatabaseId: string;
}

function readEnvStr(key: string): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return (env?.[key] || '').trim();
}

function resolveProjectId(): string {
  const candidate = readEnvStr('VITE_FIREBASE_PROJECT_ID') || staticAppletConfig.projectId || '';
  if (!candidate || candidate.includes('gen-lang-client-0647965242')) {
    return EXPECTED_FIREBASE_PROJECT_ID;
  }
  return candidate;
}

function resolveAuthDomain(projectId: string): string {
  const candidate = readEnvStr('VITE_FIREBASE_AUTH_DOMAIN') || staticAppletConfig.authDomain || '';
  if (!candidate || candidate.includes('gen-lang-client-0647965242')) {
    return projectId === EXPECTED_FIREBASE_PROJECT_ID
      ? EXPECTED_FIREBASE_AUTH_DOMAIN
      : `${projectId}.firebaseapp.com`;
  }
  return candidate;
}

function resolveStorageBucket(projectId: string): string {
  const candidate = readEnvStr('VITE_FIREBASE_STORAGE_BUCKET') || staticAppletConfig.storageBucket || '';
  if (!candidate || candidate.includes('gen-lang-client-0647965242')) {
    return projectId === EXPECTED_FIREBASE_PROJECT_ID
      ? EXPECTED_FIREBASE_STORAGE_BUCKET
      : `${projectId}.firebasestorage.app`;
  }
  return candidate;
}

function resolveDatabaseId(): string {
  const candidate = readEnvStr('VITE_FIREBASE_DATABASE_ID') || staticAppletConfig.firestoreDatabaseId || '(default)';
  if (!candidate || candidate.includes('ai-studio-polit-')) {
    return '(default)';
  }
  return candidate;
}

const projectId = resolveProjectId();

export const resolvedFirebaseConfig: FirebaseClientConfig = {
  projectId,
  authDomain: resolveAuthDomain(projectId),
  apiKey: readEnvStr('VITE_FIREBASE_API_KEY') || staticAppletConfig.apiKey || '',
  appId: readEnvStr('VITE_FIREBASE_APP_ID') || staticAppletConfig.appId || '',
  storageBucket: resolveStorageBucket(projectId),
  messagingSenderId:
    readEnvStr('VITE_FIREBASE_MESSAGING_SENDER_ID') || staticAppletConfig.messagingSenderId || '',
  measurementId:
    readEnvStr('VITE_FIREBASE_MEASUREMENT_ID') || staticAppletConfig.measurementId || '',
  firestoreDatabaseId: resolveDatabaseId(),
};

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    resolvedFirebaseConfig.apiKey &&
      resolvedFirebaseConfig.appId &&
      resolvedFirebaseConfig.projectId &&
      resolvedFirebaseConfig.authDomain
  );
}

export function getFirebaseRuntimeDiagnostics() {
  return {
    configured: isFirebaseClientConfigured(),
    projectId: resolvedFirebaseConfig.projectId,
    authDomain: resolvedFirebaseConfig.authDomain,
    firestoreDatabaseId: resolvedFirebaseConfig.firestoreDatabaseId,
    missingFields: [
      !resolvedFirebaseConfig.apiKey ? 'VITE_FIREBASE_API_KEY' : null,
      !resolvedFirebaseConfig.appId ? 'VITE_FIREBASE_APP_ID' : null,
    ].filter(Boolean) as string[],
  };
}
