import { setWorkerEnv, type WorkerEnv, type WorkerExecutionContext } from '../server/runtimeEnv';
import { workerApp } from './app';

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> {
    setWorkerEnv(env);
    return workerApp.fetch(request, env, ctx);
  },
};
