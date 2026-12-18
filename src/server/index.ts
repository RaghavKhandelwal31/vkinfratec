import { Hono } from 'hono';
import { drizzle } from 'drizzle-orm/d1';
import type { AppEnv, EnvBindings } from './types';
import * as schema from './db/schema';
import { attachAuth } from './middleware/auth';
import { authRoutes } from './modules/auth/routes';
import { ledgerRoutes } from './modules/ledger/routes';
import { adminRoutes } from './modules/admin/routes';
import { salaryRoutes } from './modules/salary/routes';

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use('/api/*', async (c, next) => {
    c.set('db', drizzle(c.env.DB, { schema }));
    await next();
  });

  app.use('/api/*', attachAuth);

  app.get('/api/health', (c) => c.json({ ok: true, service: 'vkinfratec' }));

  app.route('/api/auth', authRoutes);
  app.route('/api/ledger', ledgerRoutes);
  app.route('/api/admin', adminRoutes);
  app.route('/api/salary', salaryRoutes);

  app.notFound((c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ error: 'API route not found' }, 404);
    }
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text('Not Found', 404);
  });

  return app;
}

const app = createApp();

export default {
  fetch(request: Request, env: EnvBindings, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },
};
