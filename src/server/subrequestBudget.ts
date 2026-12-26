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

export interface SubrequestBudget {
  readonly flow: WorkerFlowKind;
  readonly count: () => number;
  readonly hostCounts: () => Record<string, number>;
  readonly lastHost: () => string;
  readonly currentStep: () => string;
  setStep(step: string): void;
  /** Logs the current count and URL host for the given step. */
  logStep(step: string): void;
  /** Real fetch for this invocation. Counts the call and blocks the 45th call. */
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  /** Counts a real subrequest made through a non-global binding (Firestore WIF). */
  recordBinding(input: string): void;
  restore(): void;
}

class ActiveSubrequestBudget implements SubrequestBudget {
  readonly flow: WorkerFlowKind;
  private calls = 0;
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
    return this.calls;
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
        count: this.calls,
        host: this.last || undefined,
        hosts: { ...this.hosts },
      })
    );
  }

  private registerHost(host: string): void {
    if (this.calls >= this.maxCalls()) {
      throw new SubrequestBudgetExceededError({
        flow: this.flow,
        step: this.step,
        host,
        count: this.calls,
      });
    }
    this.calls += 1;
    this.last = host;
    this.hosts[host] = (this.hosts[host] || 0) + 1;
  }

  recordBinding(input: string): void {
    this.registerHost(hostOf(input));
  }

  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const host = hostOf(input);
    try {
      this.registerHost(host);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.log(
        JSON.stringify({
          event: 'worker_subrequest_limit',
          flow: this.flow,
          step: this.step,
          count: this.calls,
          host,
          hosts: { ...this.hosts },
        })
      );
      throw err;
    }
    const impl = this.fetchImpl || fetch;
    return impl(input, init);
  }

  restore(): void {
    if (budgetHolder.__orderPilotSubrequestBudget === this) {
      budgetHolder.__orderPilotSubrequestBudget = this.previous;
    }
  }

  previous: ActiveSubrequestBudget | null = null;
}

const budgetHolder = globalThis as typeof globalThis & {
  __orderPilotSubrequestBudget?: ActiveSubrequestBudget | null;
};

/** Starts a budget for the current Worker invocation and makes it active. */
export function beginSubrequestBudget(
  flow: WorkerFlowKind,
  fetchImpl?: typeof fetch
): SubrequestBudget {
  const previous = budgetHolder.__orderPilotSubrequestBudget || null;
  const budget = new ActiveSubrequestBudget(flow, fetchImpl || fetch.bind(globalThis));
  budget.previous = previous;
  budgetHolder.__orderPilotSubrequestBudget = budget;
  return budget;
}

export function getActiveSubrequestBudget(): SubrequestBudget | null {
  return budgetHolder.__orderPilotSubrequestBudget || null;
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
