import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beginSubrequestBudget,
  isSubrequestBudgetExceeded,
  resolveFlowKind,
  WORKER_SUBREQUEST_HARD_LIMIT,
} from './subrequestBudget';

test('Worker subrequest budget counts hosts, logs per step and stops before 45 calls', async () => {
  let realCalls = 0;
  const fakeFetch = (async () => {
    realCalls += 1;
    return new Response('ok', { status: 200 });
  }) as typeof fetch;
  const budget = beginSubrequestBudget('webhook', fakeFetch);
  try {
    for (let i = 0; i < WORKER_SUBREQUEST_HARD_LIMIT - 1; i += 1) {
      await budget.fetch('https://graph.facebook.com/v21.0/me');
    }
    assert.equal(budget.count(), 44);
    assert.deepEqual(budget.hostCounts(), { 'graph.facebook.com': 44 });
    assert.equal(budget.lastHost(), 'graph.facebook.com');
    budget.logStep('webhook_signature_verified');

    // The 45th call is blocked before the real fetch runs.
    await assert.rejects(
      () => budget.fetch('https://api.groq.com/openai/v1/chat/completions'),
      (err) => isSubrequestBudgetExceeded(err) && /Too many subrequests/.test(String(err))
    );
    assert.equal(realCalls, 44);
    assert.equal(budget.count(), 44);
  } finally {
    budget.restore();
  }
});

test('Flow kind maps webhook, internal reply task and retry-ai', () => {
  assert.equal(resolveFlowKind('/api/webhooks/messenger'), 'webhook');
  assert.equal(resolveFlowKind('/api/internal/messenger/process-reply'), 'internal_reply');
  assert.equal(
    resolveFlowKind('/api/integrations/messenger/conversations/conv_1/retry-ai'),
    'retry_ai'
  );
  assert.equal(resolveFlowKind('/api/health'), 'worker');
});

test('Binding subrequests (Firestore WIF) count against the same budget', () => {
  const fakeFetch = (async () => new Response('ok', { status: 200 })) as typeof fetch;
  const budget = beginSubrequestBudget('internal_reply', fakeFetch);
  try {
    budget.recordBinding('https://firestore.googleapis.com/v1/projects/x/databases/(default)/documents/y');
    assert.equal(budget.count(), 1);
    assert.equal(budget.lastHost(), 'firestore.googleapis.com');
  } finally {
    budget.restore();
  }
});
