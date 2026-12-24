import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';

const taskQueue = 'messenger-ai-replies';

const { connectionOptions, namespace } = loadClientConnectConfig();
const connection = await Connection.connect(connectionOptions);
const client = new Client({ connection, namespace });

const pageId = process.env.META_PAGE_ID || 'PAGE_ID';
const samplePayload = {
  object: 'page',
  entry: [
    {
      id: pageId,
      messaging: [
        {
          sender: { id: 'CUSTOMER_PSID' },
          recipient: { id: pageId },
          timestamp: Date.now(),
          message: {
            mid: `m_workflow_sample_${Date.now()}`,
            text: process.env.SAMPLE_MESSAGE || 'مرحبا، هل هذا المنتج متوفر؟',
          },
        },
      ],
    },
  ],
};

const payload = process.argv[2] ? JSON.parse(process.argv[2]) : samplePayload;
const workflowId = `messenger-inbound-${Date.now()}`;

console.log(`Starting workflow messengerInboundWorkflow (id: ${workflowId})`);
const result = await client.workflow.execute('messengerInboundWorkflow', {
  taskQueue,
  workflowId,
  args: [payload],
});
console.log('Workflow result:');
console.log(JSON.stringify(result, null, 2));

await connection.close();
