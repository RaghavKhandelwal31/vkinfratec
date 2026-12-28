import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';

type Handler = (req: Request) => Promise<Response>;

async function toFetchRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((v) => headers.append(name, v));
    else if (value !== undefined) headers.set(name, value);
  }
  const method = req.method ?? 'GET';
  let body: ArrayBuffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const chunks: Uint8Array[] = [];
    for await (const chunk of req) chunks.push(chunk as Uint8Array);
    const joined = Buffer.concat(chunks);
    body = joined.buffer.slice(joined.byteOffset, joined.byteOffset + joined.byteLength) as ArrayBuffer;
  }
  return new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, { method, headers, body });
}

async function sendFetchResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => {
    if (name.toLowerCase() !== 'set-cookie') res.setHeader(name, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader('set-cookie', cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
}

/** Serves /api/* from the in-memory demo API inside the Vite dev server. */
export function localApiPlugin(): Plugin {
  return {
    name: 'vk-local-demo-api',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      let handler: Promise<Handler> | null = null;
      const getHandler = () => {
        handler ??= server
          .ssrLoadModule('/scripts/dev-local/api.ts')
          .then((m) => (m as { createLocalApi: () => Promise<Handler> }).createLocalApi());
        return handler;
      };
      // Start seeding right away so the first page load is quick
      void getHandler().catch((err) => server.config.logger.error(`[local api] ${String(err)}`));
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) {
          next();
          return;
        }
        void (async () => {
          try {
            const api = await getHandler();
            await sendFetchResponse(res, await api(await toFetchRequest(req)));
          } catch (err) {
            server.config.logger.error(`[local api] ${String(err)}`);
            res.statusCode = 500;
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ error: 'Local demo API failed' }));
          }
        })();
      });
    },
  };
}
