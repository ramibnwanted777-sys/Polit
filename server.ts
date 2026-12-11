import 'dotenv/config';
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { setWorkerEnv } from './src/server/runtimeEnv';
import { workerApp } from './src/worker/app';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);

setWorkerEnv(process.env as Record<string, string | undefined>);

async function readRawRequestBody(req: ExpressRequest): Promise<Uint8Array | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return chunks.length > 0 ? new Uint8Array(Buffer.concat(chunks)) : new Uint8Array(0);
}

async function forwardToWorkerApp(req: ExpressRequest, res: ExpressResponse) {
  try {
    setWorkerEnv(process.env as Record<string, string | undefined>);
    const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
    const host = req.header('x-forwarded-host') || req.header('host') || `localhost:${PORT}`;
    const targetUrl = `${proto}://${host}${req.originalUrl}`;

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else {
        headers.set(k, v);
      }
    }

    const rawBody = await readRawRequestBody(req);
    const webReq = new Request(targetUrl, {
      method: req.method,
      headers,
      body: rawBody ? (rawBody as unknown as BodyInit) : undefined,
    });

    const webRes = await workerApp.fetch(webReq, process.env as never);
    res.status(webRes.status);

    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      res.setHeader(key, value);
    });
    const setCookies =
      typeof (webRes.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (webRes.headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
        : [];
    if (setCookies.length > 0) {
      res.setHeader('set-cookie', setCookies);
    } else {
      const singleCookie = webRes.headers.get('set-cookie');
      if (singleCookie) res.setHeader('set-cookie', singleCookie);
    }

    const buf = Buffer.from(await webRes.arrayBuffer());
    res.send(buf);
  } catch (err) {
    console.error('[Dev Server Bridge] Error forwarding request:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
}

app.use('/api', forwardToWorkerApp);
app.get(['/auth/callback', '/auth/callback/'], forwardToWorkerApp);

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OrderPilot AI server listening on http://localhost:${PORT}`);
  });
}

startServer();
