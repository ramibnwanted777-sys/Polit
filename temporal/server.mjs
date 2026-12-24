// Local Temporal server for development only. Workflow history stays in memory.
import { TestWorkflowEnvironment } from '@temporalio/testing';

const env = await TestWorkflowEnvironment.createLocal({
  server: {
    executable: { type: 'cached-download', version: 'v1.10.1' },
    startupTimeout: '1 minute',
    port: 7233,
    ui: true,
  },
});

console.log('Temporal server is ready.');
console.log('Web UI: http://localhost:8233');

const stop = async () => {
  await env.teardown();
  process.exit();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

// Keep the process alive until the user stops it.
setInterval(() => {}, 60000);
