import { setWorkerEnv, type WorkerEnv, type WorkerExecutionContext } from '../server/runtimeEnv';
import { workerApp } from './app';

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> {
    setWorkerEnv(env);
    const url = new URL(request.url);

    if (
      url.pathname.startsWith('/api/') ||
      url.pathname === '/auth/callback' ||
      url.pathname === '/auth/callback/'
    ) {
      return workerApp.fetch(request, env, ctx);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Static assets binding (ASSETS) not configured.', { status: 404 });
  },
};
