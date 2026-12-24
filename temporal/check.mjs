import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Worker } from '@temporalio/worker';
import { TestWorkflowEnvironment } from '@temporalio/testing';

const taskQueue = 'messenger-ai-replies';

const samplePayload = {
  object: 'page',
  entry: [
    {
      id: 'page_test_1',
      messaging: [
        {
          sender: { id: 'customer_test_1' },
          recipient: { id: 'page_test_1' },
          timestamp: 1760000000000,
          message: { mid: 'm_test_1', text: 'Is the red shirt available?' },
        },
      ],
    },
  ],
};

test('messengerInboundWorkflow retries a failed step and completes', async () => {
  const env = await TestWorkflowEnvironment.createLocal({
    server: {
      executable: { type: 'cached-download', version: 'v1.10.1' },
      startupTimeout: '1 minute',
    },
  });

  let sendReplyCalls = 0;

  // Stand-in activities with the real activity names. They call no real service.
  const activities = {
    resolveMessengerPage: async () => ({
      businessId: 'biz_test_1',
      accountName: 'Test Store',
      aiAutoReplyEnabled: true,
    }),
    checkDuplicateEvent: async () => false,
    loadStoreContext: async () => ({
      businessId: 'biz_test_1',
      businessName: 'Test Store',
      language: 'en',
      products: [],
      knowledge: { businessId: 'biz_test_1', businessName: 'Test Store', faqs: [] },
      updatedAt: '2026-01-01T00:00:00.000Z',
    }),
    loadConversation: async () => ({
      conversationId: 'conv_test_1',
      history: [],
      alreadyReplied: false,
      aiPaused: false,
    }),
    checkReplyQuota: async () => ({ allowed: true }),
    generateReply: async () => ({
      ok: true,
      text: 'Yes, the red shirt is in stock.',
      providerUsed: 'stand_in_ai',
    }),
    sendReply: async () => {
      sendReplyCalls += 1;
      if (sendReplyCalls === 1) {
        throw new Error('Simulated Meta API failure on the first attempt.');
      }
      return { ok: true, messageId: 'msg_test_1' };
    },
    markEventHandled: async () => true,
  };

  try {
    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue,
      workflowsPath: fileURLToPath(new URL('./workflows.mjs', import.meta.url)),
      activities,
    });

    const result = await worker.runUntil(
      env.client.workflow.execute('messengerInboundWorkflow', {
        taskQueue,
        workflowId: 'messenger-inbound-test',
        args: [samplePayload],
      })
    );

    assert.equal(result.processed, true);
    assert.equal(result.replied, true);
    assert.equal(result.messageId, 'msg_test_1');
    assert.equal(sendReplyCalls, 2);
  } finally {
    await env.teardown();
  }
});
