/**
 * Local test API for `npm run dev:local`: the real Hono app on an in-memory Postgres (PGlite)
 * with in-memory photo storage and demo data. It never reads DATABASE_URL or Supabase settings.
 */
import { createApp } from '../../src/server/index';
import type { EnvBindings } from '../../src/server/types';
import { createMemoryPg, createMemoryStorage } from '../../tests/pg-shim';
import { DEMO_LOGINS, seedDemo } from './seed';

export async function createLocalApi(): Promise<(req: Request) => Promise<Response>> {
  const { db } = await createMemoryPg();
  const env: EnvBindings = {
    DB: db,
    STORAGE: createMemoryStorage(),
    SESSION_SECRET: 'local-demo-only-secret-never-used-in-production',
  };
  const app = createApp();
  await seedDemo(app, env, db);
  console.log('\n  Local demo API ready (data resets when the server stops). Logins:');
  for (const l of DEMO_LOGINS) console.log(`    ${l.phone} / PIN ${l.pin}  ${l.who}`);
  console.log('');
  return async (req: Request) => app.fetch(req, env);
}
