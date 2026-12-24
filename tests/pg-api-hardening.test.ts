import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import * as schema from '../src/server/db/schema';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

const NUMERIC_KEY_RE = /(Count|Paise|Ml|Tenths|Qty|Days|ManDays)$/;

function assertNumericFieldsAreNumbers(value: unknown, path = '$'): void {
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNumericFieldsAreNumbers(item, `${path}[${idx}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === null || v === undefined) continue;
    if (NUMERIC_KEY_RE.test(k) && k !== 'labourCount') {
      expect(typeof v, `${path}.${k} should be number, got ${typeof v} (${String(v)})`).toBe('number');
    } else if (typeof v === 'object') {
      assertNumericFieldsAreNumbers(v, `${path}.${k}`);
    }
  }
}

describe('Postgres hardening invariants (Task 4a/b/c)', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  const app = createApp();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    // Wrap PGlite query/exec so bigint/numeric results come back as strings just like postgres-js
    const origQuery = pg.query.bind(pg);
    const coerceBigintToStrings = (v: unknown): unknown =>
      typeof v === 'bigint' ? v.toString() : v;
    const wrappedClient = new Proxy(pg, {
      get(target, prop) {
        if (prop === 'query') {
          return async (...args: Parameters<typeof pg.query>) => {
            const res = await origQuery(...args);
            return {
              ...res,
              rows: res.rows.map((r) => {
                if (Array.isArray(r)) return r.map(coerceBigintToStrings);
                if (r && typeof r === 'object') {
                  return Object.fromEntries(
                    Object.entries(r as Record<string, unknown>).map(([k, v]) => [k, coerceBigintToStrings(v)])
                  );
                }
                return r;
              }),
            };
          };
        }
        const val = Reflect.get(target, prop);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    db = drizzle(wrappedClient as PGlite, { schema }) as unknown as AppDatabase;
    env = {
      DB: db,
      STORAGE: createMemoryStorage(),
      SESSION_SECRET: 'test-secret-at-least-32-chars-long!',
    };
    await seedTestFixtures(db);
  });

  afterEach(async () => {
    await pg.close();
  });

  it('returns JS numbers (never numeric strings) for every aggregate/count across JSON endpoints', async () => {
    const login = async (phone: string, pin: string) => {
      const r = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin }) }, env);
      return (r.headers.get('set-cookie') ?? '').split(';')[0]!;
    };
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    await app.request('/api/ledger/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({
        clientMutationId: crypto.randomUUID(),
        siteId: TEST_SITE.id,
        type: 'paid',
        amountPaise: 250_000,
        mode: 'cash',
        txnDate: today,
        categoryId: 'cat_fuel',
        headId: 'hd_diesel',
        details: 'String bigint test',
      }),
    }, env);
    await app.request('/api/ops/fuel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: today, fuelType: 'diesel', entryKind: 'inward', qtyMl: 50_000, ratePaise: 10_000 }),
    }, env);
    await app.request('/api/ops/materials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: today, materialType: 'cement', direction: 'in', qtyNum: 100 }),
    }, env);

    const urls = [
      '/api/ledger/transactions',
      '/api/admin/daily-summary',
      '/api/admin/cash-counts',
      '/api/salary/payments',
      `/api/ops/bootstrap?siteId=${TEST_SITE.id}`,
      `/api/ops/machine-logs?siteId=${TEST_SITE.id}`,
      `/api/ops/fuel?siteId=${TEST_SITE.id}`,
      `/api/ops/materials?siteId=${TEST_SITE.id}`,
      `/api/ops/attendance?siteId=${TEST_SITE.id}&date=${today}`,
    ];
    for (const url of urls) {
      const res = await app.request(url, { headers: { Cookie: ownerCookie } }, env);
      expect(res.status, url).toBe(200);
      assertNumericFieldsAreNumbers(await res.json(), url);
    }
  });

  it('enables Row Level Security on every public table', async () => {
    const res = await pg.query<{ tablename: string; rowsecurity: boolean }>(
      "SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public'"
    );
    expect(res.rows.length).toBeGreaterThanOrEqual(25);
    const missing = res.rows.filter((r) => !r.rowsecurity).map((r) => r.tablename);
    expect(missing).toEqual([]);
  });

  it('ships no Supabase secret key or service role text in the built client bundle', () => {
    const assetsDir = resolve(process.cwd(), 'dist', 'client', 'assets');
    expect(existsSync(assetsDir)).toBe(true);
    const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    expect(jsFiles.length).toBeGreaterThan(0);
    const forbidden = ['sb_secret_', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY', 'service_role'];
    for (const file of jsFiles) {
      const text = readFileSync(resolve(assetsDir, file), 'utf8');
      for (const token of forbidden) {
        expect(text.includes(token), `Found forbidden token "${token}" in ${file}`).toBe(false);
      }
    }
  });
});
