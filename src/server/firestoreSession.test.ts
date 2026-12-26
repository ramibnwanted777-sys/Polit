import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beginFirestoreRequestSession,
  endFirestoreRequestSession,
  flushFirestoreRequestSession,
  getServerDoc,
  getServerDocs,
  setServerDoc,
} from './firestoreRest';
import { setFirestoreGcpFetcherForTest } from './runtimeEnv';

test('Firestore session batches reads with one :batchGet, caches reads and commits all writes once', async () => {
  const requests: { url: string; method: string; body?: string }[] = [];
  const store = new Map<string, Record<string, unknown>>();
  const fetcher = {
    async fetch(input: RequestInfo | string, init?: RequestInit): Promise<Response> {
      const url = typeof input === 'string' ? input : input.url;
      const method = String(init?.method || 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? init.body : undefined;
      requests.push({ url, method, body });
      if (url.includes('documents:batchGet')) {
        const names = (JSON.parse(body || '{}').documents || []) as string[];
        return new Response(
          JSON.stringify(
            names.map((name) => {
              const id = name.split('/documents/')[1];
              if (!store.has(id)) return { missing: name };
              return {
                found: {
                  name,
                  fields: { value: { stringValue: String(store.get(id)?.value ?? '') } },
                },
              };
            })
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('documents:commit')) {
        const writes = (JSON.parse(body || '{}').writes || []) as {
          update?: { name: string; fields?: { value?: { stringValue?: string } } };
          delete?: string;
        }[];
        for (const write of writes) {
          if (write.delete) store.delete(write.delete.split('/documents/')[1]);
          if (write.update) {
            const id = write.update.name.split('/documents/')[1];
            store.set(id, { value: write.update.fields?.value?.stringValue });
          }
        }
        return new Response(JSON.stringify({ status: 'OK' }), { status: 200 });
      }
      if (method === 'GET') {
        const id = url.split('/documents/')[1];
        if (!store.has(id)) return new Response('not found', { status: 404 });
        return new Response(
          JSON.stringify({ fields: { value: { stringValue: String(store.get(id)?.value ?? '') } } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('unexpected', { status: 500 });
    },
  };
  setFirestoreGcpFetcherForTest(fetcher as never);
  beginFirestoreRequestSession();
  try {
    store.set('inboxes/biz_1', { value: 'inbox' });
    store.set('contexts/biz_1', { value: 'ctx' });

    // Several documents in one batchGet
    const docs = await getServerDocs<{ value: string }>([
      { collection: 'inboxes', docId: 'biz_1' },
      { collection: 'contexts', docId: 'biz_1' },
      { collection: 'missing', docId: 'none' },
    ]);
    assert.deepEqual(
      docs.map((d) => d?.value ?? null),
      ['inbox', 'ctx', null]
    );
    assert.equal(requests.filter((r) => r.url.includes('documents:batchGet')).length, 1);

    // Repeated reads of the same document do not call Firestore again
    await getServerDoc('inboxes', 'biz_1');
    await getServerDoc('inboxes', 'biz_1');
    await getServerDoc('missing', 'none');
    assert.equal(requests.filter((r) => r.method === 'GET').length, 0);

    // Repeated writes to one document are collapsed into one commit write
    await setServerDoc('inboxes', 'biz_1', { value: 'state1' });
    await setServerDoc('inboxes', 'biz_1', { value: 'state2' });
    await setServerDoc('contexts', 'biz_1', { value: 'ctx2' });
    const cached = await getServerDoc<{ value: string }>('inboxes', 'biz_1');
    assert.equal(cached?.value, 'state2');

    assert.equal(requests.filter((r) => r.url.includes('documents:commit')).length, 0);
    await flushFirestoreRequestSession();
    const commits = requests.filter((r) => r.url.includes('documents:commit'));
    assert.equal(commits.length, 1);
    const writes = JSON.parse(commits[0].body || '{}').writes as { update: { name: string } }[];
    assert.equal(writes.length, 2, 'Two documents, one commit, no duplicate inbox write');
    assert.equal(store.get('inboxes/biz_1')?.value, 'state2');
    assert.equal(store.get('contexts/biz_1')?.value, 'ctx2');
  } finally {
    endFirestoreRequestSession();
    setFirestoreGcpFetcherForTest(null);
  }
});
