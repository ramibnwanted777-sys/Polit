import { setWorkerEnv, type WorkerEnv, type WorkerExecutionContext } from '../server/runtimeEnv';
import { workerApp } from './app';

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> {
    // Freebuff Sites does not inject APP_URL vars, so derive the public origin
    // from the incoming request when the variable is missing.
    let resolvedEnv = env;
    if (!env.APP_URL) {
      try {
        resolvedEnv = { ...env, APP_URL: new URL(request.url).origin };
      } catch {
        resolvedEnv = env;
      }
    }
    setWorkerEnv(resolvedEnv);
    return workerApp.fetch(request, resolvedEnv, ctx);
  },
};
