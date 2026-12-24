import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import { users } from '../src/server/db/schema';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SUPERVISOR } from './fixtures';

const TEN_MIN_MS = 10 * 60 * 1000;

describe('Throttled last_seen_at tracking (Task 4)', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  const app = createApp();

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    db = mem.db;
    env = {
      DB: db,
      STORAGE: createMemoryStorage(),
      SESSION_SECRET: 'test-last-active-secret-at-least-32chars!',
    };
    await seedTestFixtures(db);
  });

  afterEach(async () => {
    await new Promise((r) => setTimeout(r, 30));
    await pg.close();
  });

  async function login(phone: string, pin: string) {
    const res = await app.request(
      'https://vkinfratec.com/api/auth/login',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin }) },
      env
    );
    expect(res.status).toBe(200);
    return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  }

  async function waitFlush() {
    await new Promise((r) => setTimeout(r, 60));
  }

  it('sets last_seen_at on first request, throttles for 10 minutes, updates after 10 minutes, and exposes it ONLY to Owner overview', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Initially null
    const initial = (await db.select({ lastSeenAt: users.lastSeenAt }).from(users).where(eq(users.id, TEST_SUPERVISOR.id)))[0]!;
    expect(initial.lastSeenAt).toBeNull();

    // First authenticated request sets last_seen_at
    const me1 = await app.request('/api/auth/me', { headers: { Cookie: supCookie } }, env);
    expect(me1.status).toBe(200);
    expect(await me1.text()).not.toMatch(/lastSeenAt|last_seen_at/);
    await waitFlush();

    const after1 = (await db.select({ lastSeenAt: users.lastSeenAt }).from(users).where(eq(users.id, TEST_SUPERVISOR.id)))[0]!;
    expect(typeof after1.lastSeenAt).toBe('number');
    const firstSeen = after1.lastSeenAt!;

    // Second request within 10 minutes must NOT overwrite last_seen_at
    await new Promise((r) => setTimeout(r, 20));
    expect((await app.request('/api/auth/session', { headers: { Cookie: supCookie } }, env)).status).toBe(200);
    await waitFlush();
    const after2 = (await db.select({ lastSeenAt: users.lastSeenAt }).from(users).where(eq(users.id, TEST_SUPERVISOR.id)))[0]!;
    expect(after2.lastSeenAt).toBe(firstSeen);

    // Backdate older than 10 minutes -> next request updates it
    const oldTs = Date.now() - TEN_MIN_MS - 5000;
    await db.update(users).set({ lastSeenAt: oldTs }).where(eq(users.id, TEST_SUPERVISOR.id));
    expect((await app.request('/api/auth/me', { headers: { Cookie: supCookie } }, env)).status).toBe(200);
    await waitFlush();
    const after3 = (await db.select({ lastSeenAt: users.lastSeenAt }).from(users).where(eq(users.id, TEST_SUPERVISOR.id)))[0]!;
    expect(after3.lastSeenAt).toBeGreaterThan(oldTs + TEN_MIN_MS);

    // Privacy: NEVER exposed in bootstrap or org-chart; exposed ONLY in Owner /api/admin/overview
    const bootText = await (await app.request('/api/ledger/bootstrap', { headers: { Cookie: supCookie } }, env)).text();
    expect(bootText).not.toMatch(/lastSeenAt|last_seen_at/);
    const chartText = await (await app.request('/api/admin/org-chart', { headers: { Cookie: ownerCookie } }, env)).text();
    expect(chartText).not.toMatch(/lastSeenAt|last_seen_at/);

    const overview = (await (await app.request('/api/admin/overview', { headers: { Cookie: ownerCookie } }, env)).json()) as {
      users: Array<{ id: string; lastSeenAt?: number | null }>;
    };
    expect(typeof overview.users.find((u) => u.id === TEST_SUPERVISOR.id)?.lastSeenAt).toBe('number');
  });

  it('never fails or blocks the request if updating last_seen_at throws', async () => {
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Wrap db.update so the conditional last_seen_at UPDATE rejects
    const failingDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === 'update') {
          return () => ({
            set: () => ({
              where: () => Promise.reject(new Error('Simulated last_seen_at write failure')),
            }),
          });
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as AppDatabase;

    const res = await app.request('/api/auth/me', { headers: { Cookie: supCookie } }, { ...env, DB: failingDb });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { id: string } };
    expect(body.user.id).toBe(TEST_SUPERVISOR.id);
    await waitFlush();
  });

  it('awaits the conditional last_seen_at update before returning the response', async () => {
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    let updateFinished = false;

    const slowDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === 'update') {
          return (...args: unknown[]) => {
            const builder = (target.update as (...a: unknown[]) => { set: (...s: unknown[]) => { where: (...w: unknown[]) => Promise<unknown> } })(...args);
            return {
              set: (...setArgs: unknown[]) => {
                const setter = builder.set(...setArgs);
                return {
                  where: async (...whereArgs: unknown[]) => {
                    await new Promise((r) => setTimeout(r, 40));
                    const result = await setter.where(...whereArgs);
                    updateFinished = true;
                    return result;
                  },
                };
              },
            };
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as AppDatabase;

    const res = await app.request('/api/auth/me', { headers: { Cookie: supCookie } }, { ...env, DB: slowDb });
    expect(res.status).toBe(200);
    // Must already be finished with ZERO delay after response returns
    expect(updateFinished).toBe(true);
    const row = (await db.select({ lastSeenAt: users.lastSeenAt }).from(users).where(eq(users.id, TEST_SUPERVISOR.id)))[0]!;
    expect(typeof row.lastSeenAt).toBe('number');
  });
});
