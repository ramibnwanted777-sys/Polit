import { AsyncLocalStorage } from 'node:async_hooks';
import { getEnvVar } from './runtimeEnv';

/**
 * Per-invocation Worker subrequest budget.
 *
 * Cloudflare counts every outgoing fetch (including internal self-fetches and
 * Firestore REST/WIF calls) in one Worker invocation and fails the whole
 * invocation at 50. We count the real calls with a small safety margin and stop
 * before 45 with a clear error so the failure reason can be saved and retried in
 * a fresh invocation.
 */

export const WORKER_SUBREQUEST_HARD_LIMIT = 45;
export const WORKER_SUBREQUEST_MAX_CALLS = WORKER_SUBREQUEST_HARD_LIMIT - 1;

export type WorkerFlowKind = 'webhook' | 'internal_reply' | 'retry_ai' | 'worker';

export class SubrequestBudgetExceededError extends Error {
  readonly code = 'subrequest_budget_exceeded';
  readonly flow: WorkerFlowKind;
  readonly step: string;
  readonly host: string;
  readonly count: number;
  constructor(params: { flow: WorkerFlowKind; step: string; host: string; count: number }) {
    super(
      `Too many subrequests: Worker subrequest limit stopped before ${WORKER_SUBREQUEST_HARD_LIMIT} calls (flow=${params.flow}, step=${params.step}, host=${params.host}, count=${params.count}).`
    );
    this.name = 'SubrequestBudgetExceededError';
    this.flow = params.flow;
    this.step = params.step;
    this.host = params.host;
    this.count = params.count;
  }
}

function hostOf(input: RequestInfo | URL | string): string {
  try {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : typeof input === 'object' && input && 'url' in input
        ? String((input as Request).url)
        : '';
    const parsed = new URL(url, 'https://worker.local');
    return parsed.host || 'unknown';
  } catch {
    return 'unknown';
  }
}

export interface SubrequestCall {
  seq: number;
  step: string;
  host: string;
  method: string;
  /** Firestore document path for Firestore calls, otherwise URL path. */
  path: string;
  /** read / write / delete for Firestore, HTTP method otherwise. */
  op: string;
}

export interface SubrequestBudget {
  readonly flow: WorkerFlowKind;
  readonly count: () => number;
  readonly hostCounts: () => Record<string, number>;
  readonly lastHost: () => string;
  readonly currentStep: () => string;
  readonly calls: () => SubrequestCall[];
  setStep(step: string): void;
  /** Logs the current count and URL host for the given step. */
  logStep(step: string): void;
  /** Real fetch for this invocation. Counts the call and blocks the 45th call. */
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  /** Counts a real subrequest made through a non-global binding (Firestore WIF). */
  recordBinding(input: string, init?: RequestInit): void;
  restore(): void;
}

interface CallDetails {
  host: string;
  method: string;
  path: string;
  op: string;
}

function describeCall(input: RequestInfo | URL | string, init?: RequestInit): CallDetails {
  let url: URL;
  try {
    const raw =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : typeof input === 'object' && input && 'url' in input
        ? String((input as Request).url)
        : '';
    url = new URL(raw, 'https://worker.local');
  } catch {
    return { host: 'unknown', method: 'GET', path: '', op: 'http' };
  }
  const method = (
    init?.method ||
    (typeof input === 'object' && input && 'method' in input ? (input as Request).method : '') ||
    'GET'
  ).toUpperCase();
  const host = url.host || 'unknown';
  if (host === 'firestore.googleapis.com') {
    const decodedPath = decodeURIComponent(url.pathname);
    const marker = '/documents/';
    let path = decodedPath;
    const idx = decodedPath.indexOf(marker);
    if (idx >= 0) {
      const rest = decodedPath.slice(idx + marker.length);
      // Drop the project/database prefix for readability, keep collection/doc path.
      path = rest;
      const docsIdx = path.indexOf('documents/');
      if (docsIdx >= 0) path = path.slice(docsIdx + 'documents/'.length);
    } else {
      const colon = decodedPath.indexOf('documents:');
      if (colon >= 0) path = decodedPath.slice(colon + 'documents'.length);
    }
    let op = 'read';
    if (method === 'DELETE') op = 'delete';
    else if (method === 'PATCH' || method === 'PUT') op = 'write';
    else if (method === 'POST') {
      if (decodedPath.includes('documents:commit')) op = 'write';
      else if (decodedPath.includes('documents:batchGet') || decodedPath.includes('documents:runQuery'))
        op = 'read';
      else if (url.pathname.endsWith('/documents')) op = 'write';
      else op = 'write';
    }
    return { host, method, path, op };
  }
  return { host, method, path: url.pathname || '/', op: method };
}

class ActiveSubrequestBudget implements SubrequestBudget {
  readonly flow: WorkerFlowKind;
  private callCount = 0;
  private callLog: SubrequestCall[] = [];
  private hosts: Record<string, number> = {};
  private last = '';
  private step = 'start';
  private fetchImpl: typeof fetch | null = null;

  constructor(flow: WorkerFlowKind, fetchImpl: typeof fetch) {
    this.flow = flow;
    this.fetchImpl = fetchImpl;
  }

  private maxCalls(): number {
    const raw = Number(getEnvVar('WORKER_SUBREQUEST_MAX_CALLS'));
    if (Number.isFinite(raw) && raw >= 5 && raw <= 49) return Math.floor(raw);
    return WORKER_SUBREQUEST_MAX_CALLS;
  }

  count(): number {
    return this.callCount;
  }

  calls(): SubrequestCall[] {
    return this.callLog.map((c) => ({ ...c }));
  }

  hostCounts(): Record<string, number> {
    return { ...this.hosts };
  }

  lastHost(): string {
    return this.last;
  }

  currentStep(): string {
    return this.step;
  }

  setStep(step: string): void {
    this.step = step;
  }

  logStep(step: string): void {
    this.step = step;
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        event: 'worker_subrequest_count',
        flow: this.flow,
        step,
        count: this.callCount,
        host: this.last || undefined,
        hosts: { ...this.hosts },
        calls: this.callLog,
      })
    );
  }

  private registerCall(details: CallDetails): void {
    if (this.callCount >= this.maxCalls()) {
      throw new SubrequestBudgetExceededError({
        flow: this.flow,
        step: this.step,
        host: details.host,
        count: this.callCount,
      });
    }
    this.callCount += 1;
    this.last = details.host;
    this.hosts[details.host] = (this.hosts[details.host] || 0) + 1;
    const call: SubrequestCall = {
      seq: this.callCount,
      step: this.step,
      host: details.host,
      method: details.method,
      path: details.path,
      op: details.op,
    };
    this.callLog.push(call);
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        event: 'worker_subrequest_call',
        flow: this.flow,
        count: this.callCount,
        ...call,
      })
    );
  }

  recordBinding(input: string, init?: RequestInit): void {
    this.registerCall(describeCall(input, init));
  }

  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const details = describeCall(input, init);
    try {
      this.registerCall(details);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.log(
        JSON.stringify({
          event: 'worker_subrequest_limit',
          flow: this.flow,
          step: this.step,
          count: this.callCount,
          host: details.host,
          path: details.path,
          op: details.op,
          hosts: { ...this.hosts },
        })
      );
      throw err;
    }
    const impl = this.fetchImpl || fetch;
    return impl(input, init);
  }

  restore(): void {
    // AsyncLocalStorage scopes the budget automatically; nothing global to undo.
  }
}

// Per-request async context: concurrent requests in the same isolate must never
// share or overwrite each other's subrequest counters.
const budgetStorage = new AsyncLocalStorage<ActiveSubrequestBudget>();

/** Runs a function with the given budget available to nested async calls. */
export function runWithSubrequestBudget<T>(
  budget: SubrequestBudget,
  fn: () => T
): T {
  return budgetStorage.run(budget as ActiveSubrequestBudget, fn);
}

/** Starts a budget for the current Worker invocation (bind it with runWithSubrequestBudget). */
export function beginSubrequestBudget(
  flow: WorkerFlowKind,
  fetchImpl?: typeof fetch
): SubrequestBudget {
  return new ActiveSubrequestBudget(flow, fetchImpl || fetch.bind(globalThis));
}

export function getActiveSubrequestBudget(): SubrequestBudget | null {
  return budgetStorage.getStore() || null;
}

export function isSubrequestBudgetExceeded(err: unknown): boolean {
  return (
    err instanceof SubrequestBudgetExceededError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { code?: string }).code === 'subrequest_budget_exceeded')
  );
}

/** Sets and logs the current step marker and count for diagnostic logs. */
export function markSubrequestStep(step: string): void {
  try {
    getActiveSubrequestBudget()?.logStep(step);
  } catch {
    // Logging must never break a reply.
  }
}

export function resolveFlowKind(path: string): WorkerFlowKind {
  if (path === '/api/internal/messenger/process-reply') return 'internal_reply';
  if (path.startsWith('/api/webhooks/')) return 'webhook';
  if (/\/api\/integrations\/messenger\/conversations\/[^/]+\/retry-ai$/.test(path)) return 'retry_ai';
  return 'worker';
}
