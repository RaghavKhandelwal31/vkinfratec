import { Hono } from 'hono';
import type { AppEnv } from './types';
import { getDatabase } from './lib/db';
import { createSupabaseStorage } from './lib/storage';
import { attachAuth } from './middleware/auth';
import { authRoutes } from './modules/auth/routes';
import { ledgerRoutes } from './modules/ledger/routes';
import { adminRoutes } from './modules/admin/routes';
import { salaryRoutes } from './modules/salary/routes';
import { opsRoutes } from './modules/ops/routes';

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use('/api/*', async (c, next) => {
    const env = c.env ?? {};
    c.set('db', getDatabase(env));
    c.set('storage', env.STORAGE ?? createSupabaseStorage(env));
    await next();
  });

  app.use('/api/*', attachAuth);

  app.get('/api/health', (c) => c.json({ ok: true, service: 'vkinfratec', runtime: 'vercel-supabase' }));

  app.route('/api/auth', authRoutes);
  app.route('/api/ledger', ledgerRoutes);
  app.route('/api/admin', adminRoutes);
  app.route('/api/salary', salaryRoutes);
  app.route('/api/ops', opsRoutes);

  app.notFound((c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ error: 'API route not found' }, 404);
    }
    return c.text('Not Found', 404);
  });

  return app;
}

const app = createApp();

export default app;
