import { eq, sql } from 'drizzle-orm';
import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import type { AppDatabase, EnvBindings, ObjectStorage } from '../src/server/types';
import { hashPin } from '../src/server/lib/crypto';
import { ObjectExistsError } from '../src/server/lib/uploads';
import { fuelLedgerEntries, sites, supervisorSites, users } from '../src/server/db/schema';
import { createMemoryPg } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

const PNG_1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
const PNG_2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x02]);

function shiftIst(ymd: string, delta: number): string {
  const dt = new Date(`${ymd}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

/** Storage mock matching Supabase Storage upsert:false (rejects overwriting existing key). */
function createNoOverwriteStorage(): { storage: ObjectStorage; keys: () => string[] } {
  const map = new Map<string, { data: Uint8Array; contentType: string }>();
  return {
    keys: () => Array.from(map.keys()),
    storage: {
      async put(key, data, contentType) {
        if (map.has(key)) throw new ObjectExistsError(key);
        map.set(key, { data: new Uint8Array(data.slice(0)), contentType });
      },
      async get(key) {
        const hit = map.get(key);
        if (!hit) return null;
        const copy = hit.data.slice();
        return {
          body: new ReadableStream({ start(c) { c.enqueue(copy); c.close(); } }),
          contentType: hit.contentType,
        };
      },
    },
  };
}

describe('Daily Work rules (Task 5)', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  let storageKeys: () => string[];
  const app = createApp();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    db = mem.db;
    const s = createNoOverwriteStorage();
    storageKeys = s.keys;
    env = {
      DB: db,
      STORAGE: s.storage,
      SESSION_SECRET: 'test-secret-at-least-32-chars-long!',
    };
    await seedTestFixtures(db);

    // Second unassigned supervisor
    await db.insert(sites).values({ id: 'site_other', name: 'Other Site', code: 'OTH', isActive: true, createdAt: Date.now() });
    const cred = await hashPin('5555');
    await db.insert(users).values({
      id: 'usr_unassigned',
      name: 'Unassigned Sup',
      phone: '9000000088',
      pinHash: cred.hash,
      pinSalt: cred.salt,
      role: 'supervisor',
      isActive: true,
      createdAt: Date.now(),
    });
    await db.insert(supervisorSites).values({ supervisorId: 'usr_unassigned', siteId: 'site_other' });
  });

  afterEach(async () => {
    await pg.close();
  });

  async function login(phone: string, pin: string) {
    const r = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin }) }, env);
    return (r.headers.get('set-cookie') ?? '').split(';')[0]!;
  }

  it('clamps future or >3-day-old supervisor dates to IST today and audits claimedDate, while Owner may use any date', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await login('9000000088', '5555');
    const oldDate = shiftIst(today, -10);
    const futureDate = shiftIst(today, 3);

    // Unassigned supervisor refused (403)
    expect((await app.request('/api/ops/materials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: today, materialType: 'cement', direction: 'in', qtyNum: 10 }),
    }, env)).status).toBe(403);

    // Supervisor material future date -> clamped to today, claimedDate audited
    const matRes = await app.request('/api/ops/materials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: futureDate, materialType: 'cement', direction: 'in', qtyNum: 20 }),
    }, env);
    expect(matRes.status).toBe(201);
    const matEntry = ((await matRes.json()) as { entry: { id: string; entryDate: string } }).entry;
    expect(matEntry.entryDate).toBe(today);
    const matAudit = (await db.execute(sql`SELECT after_json FROM audit_logs WHERE entity_id = ${matEntry.id} AND action = 'create'`)) as { rows: Array<{ after_json: string }> };
    expect(matAudit.rows[0]?.after_json).toContain(futureDate);

    // Supervisor fuel >3 days back -> clamped to today
    const fuelRes = await app.request('/api/ops/fuel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: oldDate, fuelType: 'diesel', entryKind: 'inward', qtyMl: 10_000 }),
    }, env);
    expect(fuelRes.status).toBe(201);
    expect(((await fuelRes.json()) as { entry: { entryDate: string } }).entry.entryDate).toBe(today);

    // Owner CAN set an old date directly
    const ownerFuel = await app.request('/api/ops/fuel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: oldDate, fuelType: 'diesel', entryKind: 'inward', qtyMl: 10_000 }),
    }, env);
    expect(ownerFuel.status).toBe(201);
    expect(((await ownerFuel.json()) as { entry: { entryDate: string } }).entry.entryDate).toBe(oldDate);
  });

  it('restricts supervisor attendance/labour edits to today or yesterday before Owner lock, and audits before/after', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await login('9000000088', '5555');

    const wId = ((await (await app.request('/api/ops/workers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, name: 'Karan', roleLabel: 'Guard', workerKind: 'staff' }),
    }, env)).json()) as { worker: { id: string } }).worker.id;

    const yesterday = shiftIst(today, -1);
    const twoDaysAgo = shiftIst(today, -2);

    // Unassigned supervisor denied
    expect((await app.request('/api/ops/attendance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, workerId: wId, attDate: today, status: 'present' }),
    }, env)).status).toBe(403);

    // Supervisor marks yesterday present -> updates to half -> before/after audited
    expect((await app.request('/api/ops/attendance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, workerId: wId, attDate: yesterday, status: 'present' }),
    }, env)).status).toBe(200);
    expect((await app.request('/api/ops/attendance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, workerId: wId, attDate: yesterday, status: 'half' }),
    }, env)).status).toBe(200);
    const attAudit = (await db.execute(sql`SELECT before_json, after_json FROM audit_logs WHERE entity_type = 'attendance' AND entity_id = ${`${wId}:${yesterday}`} ORDER BY created_at DESC LIMIT 1`)) as { rows: Array<{ before_json: string | null; after_json: string }> };
    expect(attAudit.rows[0]?.before_json).toContain('present');
    expect(attAudit.rows[0]?.after_json).toContain('half');

    // Supervisor CANNOT edit an older day (2 days ago)
    expect((await app.request('/api/ops/attendance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, workerId: wId, attDate: twoDaysAgo, status: 'present' }),
    }, env)).status).toBe(403);
    expect((await app.request('/api/ops/labour-count', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, attDate: twoDaysAgo, headcount: 5 }),
    }, env)).status).toBe(403);

    // Owner updates yesterday -> locks it -> supervisor can no longer modify yesterday
    expect((await app.request('/api/ops/attendance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, workerId: wId, attDate: yesterday, status: 'absent' }),
    }, env)).status).toBe(200);
    expect((await app.request('/api/ops/attendance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, workerId: wId, attDate: yesterday, status: 'present' }),
    }, env)).status).toBe(403);

    // Owner updates yesterday labour count -> supervisor blocked afterwards
    expect((await app.request('/api/ops/labour-count', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, attDate: yesterday, headcount: 8 }),
    }, env)).status).toBe(200);
    expect((await app.request('/api/ops/labour-count', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, attDate: yesterday, headcount: 2 }),
    }, env)).status).toBe(403);
  });

  it('flags fuel entry when supervisor amount differs from litres * rate by >2% and surfaces count in Daily Summary', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // 100 L * ₹100/L = ₹10,000 (1_000_000 paise); supervisor enters ₹10,500 (+5% > 2%)
    const flaggedRes = await app.request('/api/ops/fuel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({
        siteId: TEST_SITE.id,
        entryDate: today,
        fuelType: 'diesel',
        entryKind: 'inward',
        qtyMl: 100_000,
        ratePaise: 10_000,
        amountPaise: 1_050_000,
      }),
    }, env);
    expect(flaggedRes.status).toBe(201);
    const fId = ((await flaggedRes.json()) as { entry: { id: string } }).entry.id;
    const fRow = (await db.select().from(fuelLedgerEntries).where(eq(fuelLedgerEntries.id, fId)))[0]!;
    expect((fRow as unknown as { isAmountFlagged?: boolean }).isAmountFlagged).toBe(true);

    // Within 2% (₹10,100 = +1%) is NOT flagged
    const okRes = await app.request('/api/ops/fuel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({
        siteId: TEST_SITE.id,
        entryDate: today,
        fuelType: 'diesel',
        entryKind: 'inward',
        qtyMl: 100_000,
        ratePaise: 10_000,
        amountPaise: 1_010_000,
      }),
    }, env);
    expect(okRes.status).toBe(201);
    const okId = ((await okRes.json()) as { entry: { id: string } }).entry.id;
    const okRow = (await db.select().from(fuelLedgerEntries).where(eq(fuelLedgerEntries.id, okId)))[0]!;
    expect((okRow as unknown as { isAmountFlagged?: boolean }).isAmountFlagged).toBe(false);

    // Daily Summary includes fuelAmountMismatchCount = 1
    const sum = (await (await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)).json()) as {
      pending: { fuelAmountMismatchCount?: number };
    };
    expect(sum.pending.fuelAmountMismatchCount).toBe(1);

    // Owner sees isAmountFlagged and expectedAmountPaise in GET /api/ops/fuel
    const ownerFuel = (await (await app.request(`/api/ops/fuel?siteId=${TEST_SITE.id}`, { headers: { Cookie: ownerCookie } }, env)).json()) as {
      entries: Array<{ id: string; isAmountFlagged?: boolean; expectedAmountPaise?: number | null }>;
    };
    const ownerFlagged = ownerFuel.entries.find((e) => e.id === fId);
    expect(ownerFlagged?.isAmountFlagged).toBe(true);
    expect(ownerFlagged?.expectedAmountPaise).toBe(1_000_000);

    // Normal supervisor MUST NOT see mismatch flag or expected amount
    const supFuel = (await (await app.request(`/api/ops/fuel?siteId=${TEST_SITE.id}`, { headers: { Cookie: supCookie } }, env)).json()) as {
      entries: Array<{ id: string; isAmountFlagged?: boolean; expectedAmountPaise?: number | null }>;
    };
    const supFlagged = supFuel.entries.find((e) => e.id === fId);
    expect(supFlagged?.isAmountFlagged).toBe(false);
    expect(supFlagged?.expectedAmountPaise).toBeNull();

    // Reviewer supervisor sees mismatch flag and expected amount
    expect((await app.request(`/api/admin/users/${TEST_SUPERVISOR.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ canReviewOthers: true }),
    }, env)).status).toBe(200);
    const revFuel = (await (await app.request(`/api/ops/fuel?siteId=${TEST_SITE.id}`, { headers: { Cookie: supCookie } }, env)).json()) as {
      entries: Array<{ id: string; isAmountFlagged?: boolean; expectedAmountPaise?: number | null }>;
    };
    const revFlagged = revFuel.entries.find((e) => e.id === fId);
    expect(revFlagged?.isAmountFlagged).toBe(true);
    expect(revFlagged?.expectedAmountPaise).toBe(1_000_000);
  });

  it('allows Owner to replace a material photo without overwriting storage, keeps old photo, audits both keys, and blocks supervisor replace', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    const matId = ((await (await app.request('/api/ops/materials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: today, materialType: 'cement', direction: 'in', qtyNum: 50 }),
    }, env)).json()) as { entry: { id: string } }).entry.id;

    // Supervisor uploads first photo
    const u1 = await app.request(`/api/ops/materials/${matId}/photo`, { method: 'PUT', headers: { Cookie: supCookie, 'Content-Type': 'image/png' }, body: PNG_1 }, env);
    expect(u1.status).toBe(200);
    const key1 = ((await u1.json()) as { photoKey: string }).photoKey;

    // Supervisor cannot replace (403)
    expect((await app.request(`/api/ops/materials/${matId}/photo`, { method: 'PUT', headers: { Cookie: supCookie, 'Content-Type': 'image/png' }, body: PNG_2 }, env)).status).toBe(403);

    // Owner replaces -> succeeds even with upsert:false, keeps old photo key in storage, audits before & after keys
    const u2 = await app.request(`/api/ops/materials/${matId}/photo`, { method: 'PUT', headers: { Cookie: ownerCookie, 'Content-Type': 'image/png' }, body: PNG_2 }, env);
    expect(u2.status).toBe(200);
    const key2 = ((await u2.json()) as { photoKey: string }).photoKey;
    expect(key2).not.toBe(key1);
    expect(storageKeys()).toContain(key1);
    expect(storageKeys()).toContain(key2);

    const audit = (await db.execute(sql`SELECT before_json, after_json FROM audit_logs WHERE entity_type = 'material_entry' AND entity_id = ${matId} AND action = 'photo_upload' ORDER BY created_at DESC LIMIT 1`)) as { rows: Array<{ before_json: string; after_json: string }> };
    expect(audit.rows[0]?.before_json).toContain(key1);
    expect(audit.rows[0]?.after_json).toContain(key2);
  });
});
