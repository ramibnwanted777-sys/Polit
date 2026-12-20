import staticAppletConfig from '../../firebase-applet-config.json';
import {
  evaluateFirebaseConfig,
  resolveFirebaseConfig,
  type FirebaseWebConfigShape,
} from '../shared/firebaseConfig';

export const EXPECTED_FIREBASE_PROJECT_ID = 'order-pilot-ai-972df';
export const EXPECTED_FIREBASE_AUTH_DOMAIN = 'order-pilot-ai-972df.firebaseapp.com';
export const EXPECTED_FIREBASE_STORAGE_BUCKET = 'order-pilot-ai-972df.firebasestorage.app';

export interface FirebaseClientConfig extends FirebaseWebConfigShape {
  firestoreDatabaseId: string;
}

function readBuildEnv(): Record<string, string | undefined> {
  try {
    return (
      ((import.meta as unknown as { env?: Record<string, string | undefined> }).env as
        | Record<string, string | undefined>
        | undefined) || {}
    );
  } catch {
    return {};
  }
}

const resolvedBundle = resolveFirebaseConfig({
  env: readBuildEnv(),
  baseConfig: staticAppletConfig as Partial<FirebaseWebConfigShape>,
});

export const resolvedFirebaseConfig: FirebaseClientConfig = {
  ...resolvedBundle.config,
  firestoreDatabaseId: resolvedBundle.config.firestoreDatabaseId || '(default)',
};

const diagnostics = evaluateFirebaseConfig(resolvedBundle);

export function isFirebaseClientConfigured(): boolean {
  return diagnostics.isConfigured;
}

export function getFirebaseRuntimeDiagnostics() {
  return {
    ...diagnostics,
    missingFields: [
      !resolvedFirebaseConfig.apiKey ? 'VITE_FIREBASE_API_KEY' : null,
      !resolvedFirebaseConfig.appId ? 'VITE_FIREBASE_APP_ID' : null,
    ].filter(Boolean) as string[],
  };
}
