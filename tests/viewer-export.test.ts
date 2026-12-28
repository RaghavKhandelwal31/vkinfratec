import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import { supervisorSites, users } from '../src/server/db/schema';
import { hashPin } from '../src/server/lib/crypto';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

const DAY_MS = 24 * 60 * 60 * 1000;
const VIEWER = { id: 'usr_viewer', name: 'Viewer Didi', phone: '9000000501', pin: '3333' } as const;

describe('Excel downloads for Viewers (people who can see all records)', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  const app = createApp();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    db = mem.db;
    env = { DB: db, STORAGE: createMemoryStorage(), SESSION_SECRET: 'test-viewer-export-secret-32-chars!!' };
    await seedTestFixtures(db);
  });

  afterEach(async () => {
    await pg.close();
  });

  async function login(phone: string, pin: string): Promise<string> {
    const res = await app.request(
      '/api/auth/login',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin }) },
      env
    );
    expect(res.status).toBe(200);
    return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  }

  const get = (url: string, cookie: string) => app.request(url, { headers: { Cookie: cookie } }, env);

  async function addViewer(extra: Partial<typeof users.$inferInsert> = {}): Promise<string> {
    const cred = await hashPin(VIEWER.pin);
    await db.insert(users).values({
      id: VIEWER.id,
      name: VIEWER.name,
      phone: VIEWER.phone,
      pinHash: cred.hash,
      pinSalt: cred.salt,
      role: 'supervisor',
      isActive: true,
      canReviewOthers: true,
      createdAt: Date.now(),
      ...extra,
    });
    await db.insert(supervisorSites).values({ supervisorId: VIEWER.id, siteId: TEST_SITE.id });
    return login(VIEWER.phone, VIEWER.pin);
  }

  async function addEntry(cookie: string, details: string) {
    const res = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 12_500,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details,
        }),
      },
      env
    );
    expect(res.status).toBe(201);
  }

  it("lets a Viewer download everyone's entries, and keeps a normal supervisor out", async () => {
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    await addEntry(supCookie, 'Petrol for site jeep');
    const viewerCookie = await addViewer();

    const res = await get('/api/admin/export.csv', viewerCookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder().decode(bytes);
    expect(csv).toContain('Petrol for site jeep');
    expect(csv).toContain(TEST_SUPERVISOR.name);

    // Screen filters still apply to the download
    const onlyViewer = await (await get(`/api/admin/export.csv?supervisorId=${VIEWER.id}`, viewerCookie)).text();
    expect(onlyViewer).not.toContain('Petrol for site jeep');

    expect((await get('/api/admin/export.csv', supCookie)).status).toBe(403);
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    expect(await (await get('/api/admin/export.csv', ownerCookie)).text()).toContain('Petrol for site jeep');
  });

  it('needs Salary view for the salary Excel', async () => {
    const viewerCookie = await addViewer();
    expect((await get('/api/salary/export.csv', viewerCookie)).status).toBe(403);

    await db.update(users).set({ canReviewSalary: true }).where(eq(users.id, VIEWER.id));
    const res = await get('/api/salary/export.csv', viewerCookie);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
  });

  it("pauses the Viewer's download while her own cash count is due, until she counts", async () => {
    const viewerCookie = await addViewer({ cashCountStartAt: Date.now() - 8 * DAY_MS });

    const paused = await get('/api/admin/export.csv', viewerCookie);
    expect(paused.status).toBe(409);
    expect(((await paused.json()) as { code: string }).code).toBe('OWN_COUNT_PENDING');

    const count = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
        body: JSON.stringify({ countedPaise: 0 }),
      },
      env
    );
    expect(count.status).toBe(201);
    expect((await get('/api/admin/export.csv', viewerCookie)).status).toBe(200);
  });

  it('refuses a Viewer whose own Cash access is off', async () => {
    const viewerCookie = await addViewer({ hasCashAccess: false });
    expect((await get('/api/admin/export.csv', viewerCookie)).status).toBe(403);
  });
});
