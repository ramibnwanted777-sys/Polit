export interface AssetsFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface FirestoreFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
  props: Record<string, unknown>;
}

export interface WorkerEnv {
  ASSETS?: AssetsFetcher;
  FIRESTORE_GCP?: FirestoreFetcher;
  APP_URL?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_DATABASE_ID?: string;
  FIREBASE_API_KEY?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_DATABASE_ID?: string;
  VITE_FIREBASE_API_KEY?: string;
  FIREBASE_SERVICE_ACCOUNT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  API_KEY_ENCRYPTION_SECRET?: string;
  MESSENGER_CRON_SECRET?: string;
  GEMINI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  GROQ_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  AGENTMAIL_API_KEY?: string;
  AGENTMAIL_WEBHOOK_SECRET?: string;
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  META_WEBHOOK_VERIFY_TOKEN?: string;
  META_GRAPH_API_VERSION?: string;
  ADMIN_EMAILS?: string;
  SUPER_ADMIN_EMAIL?: string;
  SUPER_ADMIN_BOOTSTRAP_SECRET?: string;
  PLATFORM_AI_DAILY_LIMIT_PER_BUSINESS?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  PORT?: string;
}

const DEFAULT_FIREBASE_PROJECT_ID = 'order-pilot-ai-972df';
const DEFAULT_FIREBASE_DATABASE_ID = '(default)';

const globalEnvHolder = globalThis as typeof globalThis & {
  __orderPilotWorkerEnv?: Record<string, string | undefined>;
  __orderPilotFirestoreGcpFetcher?: FirestoreFetcher | null;
};

export function setWorkerEnv(env?: WorkerEnv | Record<string, unknown>): void {
  if (!env || typeof env !== 'object') return;
  const next: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === 'string') {
      next[k] = v;
    }
  }
  globalEnvHolder.__orderPilotWorkerEnv = next;
  if (
    'FIRESTORE_GCP' in env &&
    env.FIRESTORE_GCP &&
    typeof (env.FIRESTORE_GCP as { fetch?: unknown }).fetch === 'function'
  ) {
    globalEnvHolder.__orderPilotFirestoreGcpFetcher = env.FIRESTORE_GCP as FirestoreFetcher;
  } else {
    // Fail-closed: never leak a previous request's WIF binding if the current env lacks FIRESTORE_GCP.
    globalEnvHolder.__orderPilotFirestoreGcpFetcher = null;
  }
}

export function getFirestoreGcpFetcher(): FirestoreFetcher | null {
  return globalEnvHolder.__orderPilotFirestoreGcpFetcher || null;
}

export function setFirestoreGcpFetcherForTest(fetcher: FirestoreFetcher | null): void {
  globalEnvHolder.__orderPilotFirestoreGcpFetcher = fetcher;
}

export function getEnvVar(key: string): string | undefined {
  const fromWorker = globalEnvHolder.__orderPilotWorkerEnv?.[key];
  if (typeof fromWorker === 'string' && fromWorker.length > 0) {
    return fromWorker;
  }
  const nodeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromProcess = nodeProcess?.env?.[key];
  if (typeof fromProcess === 'string' && fromProcess.length > 0) {
    return fromProcess;
  }
  return undefined;
}

export function getFirebaseProjectId(): string {
  // Backend always targets the production project. Ignore frontend VITE_* values
  // and never route Firestore REST calls to a legacy or unexpected project.
  const raw = (getEnvVar('FIREBASE_PROJECT_ID') || '').trim();
  if (raw !== DEFAULT_FIREBASE_PROJECT_ID) {
    return DEFAULT_FIREBASE_PROJECT_ID;
  }
  return raw;
}

export function getFirebaseDatabaseId(): string {
  const raw = (getEnvVar('FIREBASE_DATABASE_ID') || '').trim();
  if (!raw || raw.includes('ai-studio-polit-')) {
    return DEFAULT_FIREBASE_DATABASE_ID;
  }
  return raw;
}
