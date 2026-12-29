import type { PGlite } from '@electric-sql/pglite';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import { auditLogs, supervisorSites, users } from '../src/server/db/schema';
import { hashPin } from '../src/server/lib/crypto';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

describe('New design switch and diesel stock', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  const app = createApp();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    db = mem.db;
    env = { DB: db, STORAGE: createMemoryStorage(), SESSION_SECRET: 'test-new-ui-switch-secret-32-chars!!' };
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

  function call(method: string, url: string, cookie: string, body?: unknown) {
    return app.request(
      url,
      {
        method,
        headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      env
    );
  }

  async function bootUser(cookie: string) {
    return ((await (await call('GET', '/api/ledger/bootstrap', cookie)).json()) as { user: { id: string; newUi: boolean } }).user;
  }

  it('turns the new design on and off per supervisor, records it, and keeps it off for the owner', async () => {
    const cred = await hashPin('2222');
    await db.insert(users).values({
      id: 'usr_other',
      name: 'Other Sup',
      phone: '9000000601',
      pinHash: cred.hash,
      pinSalt: cred.salt,
      role: 'supervisor',
      isActive: true,
      createdAt: Date.now(),
    });
    await db.insert(supervisorSites).values({ supervisorId: 'usr_other', siteId: TEST_SITE.id });

    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await login('9000000601', '2222');

    expect((await bootUser(supCookie)).newUi).toBe(false);

    expect((await call('PATCH', `/api/admin/users/${TEST_SUPERVISOR.id}`, ownerCookie, { newUi: true })).status).toBe(200);
    expect((await bootUser(supCookie)).newUi).toBe(true);
    expect((await bootUser(otherCookie)).newUi).toBe(false);
    expect((await bootUser(ownerCookie)).newUi).toBe(false);

    const overview = (await (await call('GET', '/api/admin/overview', ownerCookie)).json()) as {
      users: Array<{ id: string; newUi: boolean }>;
    };
    expect(overview.users.find((u) => u.id === TEST_SUPERVISOR.id)?.newUi).toBe(true);
    expect(overview.users.find((u) => u.id === 'usr_other')?.newUi).toBe(false);

    const audit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityType, 'user'), eq(auditLogs.entityId, TEST_SUPERVISOR.id)));
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0]!.beforeJson ?? '{}')).toMatchObject({ newUi: false });
    expect(JSON.parse(audit[0]!.afterJson ?? '{}')).toMatchObject({ newUi: true });

    // Only Vikram sir can change it, and only for supervisors
    expect((await call('PATCH', `/api/admin/users/usr_other`, supCookie, { newUi: true })).status).toBe(403);
    expect((await call('PATCH', `/api/admin/users/${TEST_OWNER.id}`, ownerCookie, { newUi: true })).status).toBe(400);

    expect((await call('PATCH', `/api/admin/users/${TEST_SUPERVISOR.id}`, ownerCookie, { newUi: false })).status).toBe(200);
    expect((await bootUser(supCookie)).newUi).toBe(false);
  });

  it('lowers the barrel stock for barrel fills only, while direct pump fills still go on the pump bill', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    const machine = ((await (
      await call('POST', '/api/ops/machines', ownerCookie, { siteId: TEST_SITE.id, name: 'JCB 1', machineType: 'jcb', meterUnit: 'hrs' })
    ).json()) as { machine: { id: string } }).machine;
    const pump = ((await (
      await call('POST', '/api/ops/fuel-suppliers', ownerCookie, { name: 'Shiv Pump', dieselRatePaise: 9_000 })
    ).json()) as { supplier: { id: string } }).supplier;

    // 100 L delivered into the barrel
    expect(
      (await call('POST', '/api/ops/fuel', supCookie, { siteId: TEST_SITE.id, supplierId: pump.id, entryDate: today, fuelType: 'diesel', entryKind: 'inward', qtyMl: 100_000 })).status
    ).toBe(201);
    // 30 L into the machine from the barrel
    expect(
      (await call('POST', '/api/ops/machine-logs', supCookie, { siteId: TEST_SITE.id, machineId: machine.id, logDate: today, openingTenths: 100, closingTenths: 150, dieselMl: 30_000 })).status
    ).toBe(201);
    // 20 L straight from the pump into the machine
    expect(
      (await call('POST', '/api/ops/machine-logs', supCookie, { siteId: TEST_SITE.id, machineId: machine.id, logDate: today, closingTenths: 200, dieselMl: 20_000, fuelSupplierId: pump.id })).status
    ).toBe(201);

    const boot = (await (await call('GET', `/api/ops/bootstrap?siteId=${TEST_SITE.id}`, supCookie)).json()) as {
      fuelBalances: Array<{ fuelType: string; balanceMl: number }>;
    };
    expect(boot.fuelBalances.find((b) => b.fuelType === 'diesel')?.balanceMl).toBe(70_000);

    const fuel = (await (await call('GET', `/api/ops/fuel?siteId=${TEST_SITE.id}`, ownerCookie)).json()) as {
      summary: { billPaise: number; totalUsedMl: number };
    };
    // Machines used 50 L in total; only the direct fill has a price (20 L x ₹90)
    expect(fuel.summary.totalUsedMl).toBe(50_000);
    expect(fuel.summary.billPaise).toBe(180_000);
  });
});
