import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { hashPin } from '../src/server/lib/crypto';
import { sites, supervisorSites, users } from '../src/server/db/schema';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

describe('Site Operations (/api/ops/*) on Postgres 17', () => {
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
      SESSION_SECRET: 'test-secret-at-least-32-chars-long!',
    };
    await seedTestFixtures(db);
  });

  afterEach(async () => {
    await pg.close();
  });

  async function loginCookie(phone: string, pin: string): Promise<string> {
    const res = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, pin }),
      },
      env
    );
    expect(res.status).toBe(200);
    return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  }

  async function createUnassignedSupervisorAndSite() {
    await db.insert(sites).values({
      id: 'site_other',
      name: 'Other Site',
      code: 'OTH',
      isActive: true,
      createdAt: Date.now(),
    });
    const { hash, salt } = await hashPin('5555');
    await db.insert(users).values({
      id: 'usr_other',
      name: 'Other Sup',
      phone: '9000000099',
      pinHash: hash,
      pinSalt: salt,
      role: 'supervisor',
      canReviewOthers: false,
      canReviewSalary: false,
      isActive: true,
      createdAt: Date.now(),
    });
    await db.insert(supervisorSites).values({ supervisorId: 'usr_other', siteId: 'site_other' });
  }

  it('tracks machines, auto-carries opening reading, stops bogus negatives, and links fuel atomically', async () => {
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Owner creates supplier + machine
    const supRes = await app.request(
      '/api/ops/fuel-suppliers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Shivam Fuels', dieselRatePaise: 10222, petrolRatePaise: 10897 }),
      },
      env
    );
    expect(supRes.status).toBe(201);
    const supplierId = ((await supRes.json()) as { supplier: { id: string } }).supplier.id;

    // Supervisor cannot create machines or suppliers
    expect(
      (
        await app.request(
          '/api/ops/machines',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: supCookie },
            body: JSON.stringify({ siteId: TEST_SITE.id, name: 'Unauthorized', machineType: 'jcb' }),
          },
          env
        )
      ).status
    ).toBe(403);

    const mRes = await app.request(
      '/api/ops/machines',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ siteId: TEST_SITE.id, name: 'Anil Ajax 4500', machineType: 'ajax', meterUnit: 'hrs', hasMeter: true }),
      },
      env
    );
    expect(mRes.status).toBe(201);
    const machineId = ((await mRes.json()) as { machine: { id: string } }).machine.id;

    // Inward diesel 100 L from Shivam Fuels with explicit rate (₹102.22/L)
    expect(
      (
        await app.request(
          '/api/ops/fuel',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: supCookie },
            body: JSON.stringify({
              siteId: TEST_SITE.id,
              supplierId,
              entryDate: '2026-12-20',
              fuelType: 'diesel',
              entryKind: 'inward',
              qtyMl: 100_000,
              ratePaise: 10222,
            }),
          },
          env
        )
      ).status
    ).toBe(201);

    // Day 1 machine log: 1000.4 -> 1007.3 = 6.9 hrs (69 tenths), 50 L diesel from barrel stock
    const log1Res = await app.request(
      '/api/ops/machine-logs',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          machineId,
          logDate: '2026-12-20',
          openingTenths: 10004,
          closingTenths: 10073,
          dieselMl: 50_000,
          workNote: '6 load concrete',
        }),
      },
      env
    );
    expect(log1Res.status).toBe(201);
    const log1 = ((await log1Res.json()) as { log: { id: string; workingTenths: number } }).log;
    expect(log1.workingTenths).toBe(69);

    // Stopped / Breakdown day produces 0 working hours (never negative!)
    const stopRes = await app.request(
      '/api/ops/machine-logs',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          machineId,
          logDate: '2026-12-21',
          isStopped: true,
          stopReason: 'Breakdown',
        }),
      },
      env
    );
    expect(stopRes.status).toBe(201);
    expect(((await stopRes.json()) as { log: { workingTenths: number } }).log.workingTenths).toBe(0);

    // Closing < auto-carried opening (10073) is rejected unless meterOverride
    expect(
      (
        await app.request(
          '/api/ops/machine-logs',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: supCookie },
            body: JSON.stringify({
              siteId: TEST_SITE.id,
              machineId,
              logDate: '2026-12-22',
              closingTenths: 10050,
            }),
          },
          env
        )
      ).status
    ).toBe(400);

    // Day 2 auto-carries 10073 cleanly (drawn from stock)
    const log2Res = await app.request(
      '/api/ops/machine-logs',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          machineId,
          logDate: '2026-12-22',
          closingTenths: 10143,
          dieselMl: 25_000,
        }),
      },
      env
    );
    expect(log2Res.status).toBe(201);
    expect(((await log2Res.json()) as { log: { openingTenths: number; workingTenths: number } }).log).toMatchObject({
      openingTenths: 10073,
      workingTenths: 70,
    });

    // Check fuel stock balance: 100 L in - (50 + 25) L used = 25 L
    const boot1 = (await (
      await app.request(`/api/ops/bootstrap?siteId=${TEST_SITE.id}`, { headers: { Cookie: supCookie } }, env)
    ).json()) as { fuelBalances: Array<{ fuelType: string; balanceMl: number }> };
    expect(boot1.fuelBalances.find((b) => b.fuelType === 'diesel')?.balanceMl).toBe(25_000);

    // Owner records ₹2,500 payment to Shivam Fuels; supervisor is blocked (403)
    expect(
      (
        await app.request(
          '/api/ops/fuel',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: supCookie },
            body: JSON.stringify({
              siteId: TEST_SITE.id,
              supplierId,
              entryDate: '2026-12-22',
              fuelType: 'diesel',
              entryKind: 'payment',
              amountPaise: 250_000,
              mode: 'bank',
            }),
          },
          env
        )
      ).status
    ).toBe(403);

    expect(
      (
        await app.request(
          '/api/ops/fuel',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({
              siteId: TEST_SITE.id,
              supplierId,
              entryDate: '2026-12-22',
              fuelType: 'diesel',
              entryKind: 'payment',
              amountPaise: 250_000,
              mode: 'bank',
            }),
          },
          env
        )
      ).status
    ).toBe(201);

    // Supplier due = 100 L * ₹102.22 (10,22,200 paise) - ₹2,500 (2,50,000 paise) = 7,72,200 paise
    const fuelJson = (await (
      await app.request(`/api/ops/fuel?siteId=${TEST_SITE.id}`, { headers: { Cookie: ownerCookie } }, env)
    ).json()) as { supplierSummary: Array<{ duePaise: number }> };
    expect(fuelJson.supplierSummary[0]?.duePaise).toBe(772_200);

    // Owner cancels log1 -> linked 50 L diesel entry is also cancelled atomically -> balance jumps to 75 L
    expect(
      (
        await app.request(
          `/api/ops/machine-logs/${log1.id}/cancel`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ reason: 'Wrong date' }),
          },
          env
        )
      ).status
    ).toBe(200);
    const boot2 = (await (
      await app.request(`/api/ops/bootstrap?siteId=${TEST_SITE.id}`, { headers: { Cookie: supCookie } }, env)
    ).json()) as { fuelBalances: Array<{ fuelType: string; balanceMl: number }> };
    expect(boot2.fuelBalances.find((b) => b.fuelType === 'diesel')?.balanceMl).toBe(75_000);
  });

  it('tracks cement/metal stock, warns on duplicate challan, handles private photos, and enforces site RBAC', async () => {
    await createUnassignedSupervisorAndSite();
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await loginCookie('9000000099', '5555');

    // Inward 720 cement bags + 60 used concrete + 2 used repair = 658 left
    const in1 = await app.request(
      '/api/ops/materials',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          entryDate: '2026-12-20',
          materialType: 'cement',
          direction: 'in',
          qtyNum: 720,
          challanNo: 'CH-1690',
          partyName: 'Ultratech',
        }),
      },
      env
    );
    expect(in1.status).toBe(201);
    const matBody = (await in1.json()) as { entry: { id: string }; duplicateChallan: boolean };
    expect(matBody.duplicateChallan).toBe(false);

    // Duplicate challan warns without blocking split truck
    const dup = (await (
      await app.request(
        '/api/ops/materials',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: supCookie },
          body: JSON.stringify({
            siteId: TEST_SITE.id,
            entryDate: '2026-12-20',
            materialType: 'metal_20mm',
            direction: 'in',
            qtyNum: 496,
            challanNo: 'CH-1690',
          }),
        },
        env
      )
    ).json()) as { duplicateChallan: boolean };
    expect(dup.duplicateChallan).toBe(true);

    await app.request(
      '/api/ops/materials',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: '2026-12-20', materialType: 'cement', direction: 'out', qtyNum: 62, usageKind: 'concrete' }),
      },
      env
    );

    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);
    expect(
      (
        await app.request(
          `/api/ops/materials/${matBody.entry.id}/photo`,
          { method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: supCookie }, body: png },
          env
        )
      ).status
    ).toBe(200);

    // Other supervisor cannot read site materials or photo
    expect(
      (await app.request(`/api/ops/materials?siteId=${TEST_SITE.id}`, { headers: { Cookie: otherCookie } }, env)).status
    ).toBe(403);
    expect(
      (await app.request(`/api/ops/materials/${matBody.entry.id}/photo`, { headers: { Cookie: otherCookie } }, env)).status
    ).toBe(403);
    // Owner can read photo
    expect(
      (await app.request(`/api/ops/materials/${matBody.entry.id}/photo`, { headers: { Cookie: ownerCookie } }, env)).status
    ).toBe(200);

    const matList = (await (
      await app.request(`/api/ops/materials?siteId=${TEST_SITE.id}`, { headers: { Cookie: ownerCookie } }, env)
    ).json()) as { balances: Array<{ materialType: string; balanceQty: number }> };
    expect(matList.balances.find((b) => b.materialType === 'cement')?.balanceQty).toBe(658);
    expect(matList.balances.find((b) => b.materialType === 'metal_20mm')?.balanceQty).toBe(496);
  });

  it('upserts attendance idempotently and tracks monthly days plus daily labour headcount', async () => {
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    const wRes = await app.request(
      '/api/ops/workers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ siteId: TEST_SITE.id, name: 'Aditya', roleLabel: 'Staff', workerKind: 'staff' }),
      },
      env
    );
    expect(wRes.status).toBe(201);
    const workerId = ((await wRes.json()) as { worker: { id: string } }).worker.id;

    // Mark historical attendance as Owner (supervisors can only edit today or yesterday)
    await app.request(
      '/api/ops/attendance',
      { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ siteId: TEST_SITE.id, workerId, attDate: '2026-12-20', status: 'present' }) },
      env
    );
    await app.request(
      '/api/ops/attendance',
      { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ siteId: TEST_SITE.id, workerId, attDate: '2026-12-20', status: 'half' }) },
      env
    );
    await app.request(
      '/api/ops/attendance',
      { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ siteId: TEST_SITE.id, workerId, attDate: '2026-12-21', status: 'present' }) },
      env
    );
    await app.request(
      '/api/ops/labour-count',
      { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ siteId: TEST_SITE.id, attDate: '2026-12-20', headcount: 7 }) },
      env
    );
    await app.request(
      '/api/ops/labour-count',
      { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ siteId: TEST_SITE.id, attDate: '2026-12-21', headcount: 5 }) },
      env
    );

    const att = (await (
      await app.request(`/api/ops/attendance?siteId=${TEST_SITE.id}&date=2026-12-21`, { headers: { Cookie: supCookie } }, env)
    ).json()) as {
      workers: Array<{ todayStatus: string; monthDays: number }>;
      monthGrid: Array<{ workerId: string; days: Record<string, string>; monthDays: number }>;
      labourByDay: Record<string, number>;
      labourCount: { headcount: number };
      monthLabourManDays: number;
    };
    expect(att.workers[0]?.todayStatus).toBe('present');
    expect(att.workers[0]?.monthDays).toBe(1.5);
    expect(att.monthGrid[0]?.days['20']).toBe('half');
    expect(att.monthGrid[0]?.days['21']).toBe('present');
    expect(att.labourByDay['20']).toBe(7);
    expect(att.labourByDay['21']).toBe(5);
    expect(att.labourCount.headcount).toBe(5);
    expect(att.monthLabourManDays).toBe(12);
  });

  it('keeps blank fuel rates at 0, counts direct pump fills once in duePaise, hides financials from supervisors, filters by month, and supports rented machines', async () => {
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Owner creates supplier with default rate ₹100/L
    const supRes = await app.request(
      '/api/ops/fuel-suppliers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Pump A', dieselRatePaise: 10_000, petrolRatePaise: 11_000 }),
      },
      env
    );
    const supplierId = ((await supRes.json()) as { supplier: { id: string } }).supplier.id;

    // Bug #4: Leaving rate blank on inward fuel must NOT invent ratePaise/amountPaise (Owner backfills Nov 15)
    const blankRateRes = await app.request(
      '/api/ops/fuel',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          supplierId,
          entryDate: '2026-11-15',
          fuelType: 'diesel',
          entryKind: 'inward',
          qtyMl: 50_000,
        }),
      },
      env
    );
    expect(blankRateRes.status).toBe(201);
    const blankEntry = ((await blankRateRes.json()) as { entry: { ratePaise: number; amountPaise: number } }).entry;
    expect(blankEntry.ratePaise).toBe(0);
    expect(blankEntry.amountPaise).toBe(0);

    // Bug #11: Owner adds a rented machine and updates ownership
    const mRes = await app.request(
      '/api/ops/machines',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          name: 'JCB 5123',
          machineType: 'jcb',
          ownership: 'rented',
          meterUnit: 'hrs',
          hasMeter: true,
        }),
      },
      env
    );
    expect(mRes.status).toBe(201);
    const machine = ((await mRes.json()) as { machine: { id: string; ownership: string } }).machine;
    expect(machine.ownership).toBe('rented');

    // Bug #3: Direct machine fill from Pump A (20 L * ₹100 = ₹2,000 = 200_000 paise) updates supplierSummary & summary (Owner backfills Dec 5)
    const logRes = await app.request(
      '/api/ops/machine-logs',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          machineId: machine.id,
          logDate: '2026-12-05',
          openingTenths: 1000,
          closingTenths: 1050,
          dieselMl: 20_000,
          fuelSupplierId: supplierId,
        }),
      },
      env
    );
    expect(logRes.status).toBe(201);

    // Owner sees full supplierSummary & month filter totals (Dec only vs All)
    const ownerAll = (await (
      await app.request(`/api/ops/fuel?siteId=${TEST_SITE.id}`, { headers: { Cookie: ownerCookie } }, env)
    ).json()) as { totalCount: number; isTruncated: boolean; summary: { billPaise: number; duePaise: number }; supplierSummary: Array<{ duePaise: number; dieselMl: number }> };
    expect(ownerAll.totalCount).toBe(2);
    expect(ownerAll.isTruncated).toBe(false);
    expect(ownerAll.summary.billPaise).toBe(200_000);
    expect(ownerAll.supplierSummary[0]?.duePaise).toBe(200_000);
    expect(ownerAll.supplierSummary[0]?.dieselMl).toBe(70_000); // 50 L blank-rate inward + 20 L direct fill

    // Bug #5: Month filter narrows machine logs & fuel entries accurately
    const decFuel = (await (
      await app.request(`/api/ops/fuel?siteId=${TEST_SITE.id}&month=2026-12`, { headers: { Cookie: ownerCookie } }, env)
    ).json()) as { totalCount: number; entries: Array<{ entryDate: string }> };
    expect(decFuel.totalCount).toBe(1);
    expect(decFuel.entries[0]?.entryDate).toBe('2026-12-05');

    const decLogs = (await (
      await app.request(`/api/ops/machine-logs?siteId=${TEST_SITE.id}&month=2026-12`, { headers: { Cookie: ownerCookie } }, env)
    ).json()) as { totalCount: number; isTruncated: boolean; summary: { totalDieselMl: number; totalWorkingTenths: number } };
    expect(decLogs.totalCount).toBe(1);
    expect(decLogs.isTruncated).toBe(false);
    expect(decLogs.summary.totalDieselMl).toBe(20_000);
    expect(decLogs.summary.totalWorkingTenths).toBe(50);

    // Bug #10: Regular supervisor must NOT see global supplierSummary, pump prices, or payment amounts
    const supFuel = (await (
      await app.request(`/api/ops/fuel?siteId=${TEST_SITE.id}`, { headers: { Cookie: supCookie } }, env)
    ).json()) as { supplierSummary: unknown[]; summary: { billPaise: number; duePaise: number }; entries: Array<{ ratePaise: number; amountPaise: number }> };
    expect(supFuel.supplierSummary).toEqual([]);
    expect(supFuel.summary.billPaise).toBe(0);
    expect(supFuel.summary.duePaise).toBe(0);
    expect(supFuel.entries.every((e) => e.ratePaise === 0 && e.amountPaise === 0)).toBe(true);

    const supBoot = (await (
      await app.request(`/api/ops/bootstrap?siteId=${TEST_SITE.id}`, { headers: { Cookie: supCookie } }, env)
    ).json()) as { suppliers: Array<{ dieselRatePaise: number; petrolRatePaise: number }> };
    expect(supBoot.suppliers[0]?.dieselRatePaise).toBe(0);
    expect(supBoot.suppliers[0]?.petrolRatePaise).toBe(0);
  });

  it('supports custom work roles and enforces Daily Work vs Cash Ledger access flags on the same session', async () => {
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);

    // Owner creates a custom work role category
    const roleRes = await app.request(
      '/api/admin/work-roles',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Munshi' }),
      },
      env
    );
    expect(roleRes.status).toBe(201);

    // Owner adds a Daily-Work-only member tagged 'Munshi'
    const userRes = await app.request(
      '/api/admin/users',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          name: 'Suresh Munshi',
          phone: '9111122222',
          pin: '2468',
          role: 'supervisor',
          workRole: 'Munshi',
          hasOpsAccess: true,
          hasCashAccess: false,
          siteIds: [TEST_SITE.id],
        }),
      },
      env
    );
    expect(userRes.status).toBe(201);
    const munshiId = ((await userRes.json()) as { id: string }).id;

    const munshiCookie = await loginCookie('9111122222', '2468');

    // Allowed: Daily Work bootstrap & materials write
    const bootRes = await app.request(`/api/ops/bootstrap?siteId=${TEST_SITE.id}`, { headers: { Cookie: munshiCookie } }, env);
    expect(bootRes.status).toBe(200);
    const matRes = await app.request(
      '/api/ops/materials',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: munshiCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          entryDate: '2026-12-23',
          materialType: 'cement',
          direction: 'in',
          qtyNum: 100,
        }),
      },
      env
    );
    expect(matRes.status).toBe(201);

    // Blocked: Cash ledger endpoints return 403 while bootstrap still works for login UI
    expect((await app.request('/api/ledger/bootstrap', { headers: { Cookie: munshiCookie } }, env)).status).toBe(200);
    expect((await app.request('/api/ledger/transactions', { headers: { Cookie: munshiCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/ledger/handovers', { headers: { Cookie: munshiCookie } }, env)).status).toBe(403);

    // Instant revocation: Owner turns Daily Work OFF -> same session immediately gets 403
    expect(
      (
        await app.request(
          `/api/admin/users/${munshiId}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ hasOpsAccess: false }),
          },
          env
        )
      ).status
    ).toBe(200);
    expect((await app.request(`/api/ops/bootstrap?siteId=${TEST_SITE.id}`, { headers: { Cookie: munshiCookie } }, env)).status).toBe(403);
  });
});
