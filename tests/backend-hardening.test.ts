import type { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import {
  cashCounts,
  cashHandovers,
  fuelLedgerEntries,
  materialEntries,
  salaryPayments,
  supervisorSites,
  users,
} from '../src/server/db/schema';
import { hashPin } from '../src/server/lib/crypto';
import { pgErrorCode, isForeignKeyViolation, isUniqueViolation } from '../src/server/lib/pgErrors';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x0a]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x0b]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('pgErrorCode', () => {
  it('reads SQLSTATE codes through Drizzle cause chains', () => {
    const wrapped = Object.assign(new Error('Failed query: insert ...'), {
      cause: Object.assign(new Error('duplicate key value'), { code: '23505' }),
    });
    expect(pgErrorCode(wrapped)).toBe('23505');
    expect(isUniqueViolation(wrapped)).toBe(true);
    expect(isForeignKeyViolation({ cause: { code: '23503' } })).toBe(true);
    expect(pgErrorCode(new Error('plain'))).toBeNull();
    expect(pgErrorCode({ code: 'ECONNRESET' })).toBeNull();
  });
});

describe('Backend hardening (data-integrity fixes)', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  const app = createApp();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    db = mem.db;
    env = { DB: db, STORAGE: createMemoryStorage(), SESSION_SECRET: 'test-hardening-secret-at-least-32-chars!' };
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

  function call(method: string, url: string, cookie: string, body?: unknown, headers: Record<string, string> = {}) {
    return app.request(
      url,
      {
        method,
        headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      env
    );
  }

  async function addSupervisor(id: string, phone: string, extra: Partial<typeof users.$inferInsert> = {}) {
    const cred = await hashPin('2222');
    await db.insert(users).values({
      id,
      name: `Sup ${id}`,
      phone,
      pinHash: cred.hash,
      pinSalt: cred.salt,
      role: 'supervisor',
      isActive: true,
      createdAt: Date.now(),
      ...extra,
    });
    await db.insert(supervisorSites).values({ supervisorId: id, siteId: TEST_SITE.id });
  }

  async function countAudits(action: string, entityType: string) {
    const res = (await db.execute(
      sql`SELECT COUNT(*)::text AS cnt FROM audit_logs WHERE action = ${action} AND entity_type = ${entityType}`
    )) as { rows: Array<{ cnt: string }> };
    return Number(res.rows[0]?.cnt ?? 0);
  }

  it('returns the saved record for a retried create with the same Idempotency-Key, and refuses reused or invalid keys', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const handoverBody = { supervisorId: TEST_SUPERVISOR.id, siteId: TEST_SITE.id, amountPaise: 500_000, mode: 'cash', handoverDate: today, note: '' };
    const key = crypto.randomUUID();

    const first = await call('POST', '/api/admin/handovers', ownerCookie, handoverBody, { 'Idempotency-Key': key });
    expect(first.status).toBe(201);
    const firstId = ((await first.json()) as { handover: { id: string } }).handover.id;
    const retry = await call('POST', '/api/admin/handovers', ownerCookie, handoverBody, { 'Idempotency-Key': key });
    expect(retry.status).toBe(200);
    const retryBody = (await retry.json()) as { handover: { id: string }; idempotent: boolean };
    expect(retryBody.idempotent).toBe(true);
    expect(retryBody.handover.id).toBe(firstId);
    expect((await db.select().from(cashHandovers)).length).toBe(1);
    expect(await countAudits('create', 'cash_handover')).toBe(1);

    // Same key for a different kind of request, or by a different person, is refused
    const payee = (await (await call('POST', '/api/salary/payees', ownerCookie, { name: 'Ramu', note: '' })).json()) as { payee: { id: string } };
    const reuse = await call(
      'POST',
      '/api/salary/payments',
      ownerCookie,
      { payeeId: payee.payee.id, month: today.slice(0, 7), kind: 'salary', method: 'direct_bank', amountPaise: 1000, paymentDate: today },
      { 'Idempotency-Key': key }
    );
    expect(reuse.status).toBe(409);
    expect(((await reuse.json()) as { code: string }).code).toBe('IDEMPOTENCY_CONFLICT');
    const otherUser = await call(
      'POST',
      '/api/ops/materials',
      supCookie,
      { siteId: TEST_SITE.id, entryDate: today, materialType: 'cement', direction: 'in', qtyNum: 5 },
      { 'Idempotency-Key': key }
    );
    expect(otherUser.status).toBe(409);
    expect((await db.select().from(materialEntries)).length).toBe(0);

    const badKey = await call('POST', '/api/admin/handovers', ownerCookie, handoverBody, { 'Idempotency-Key': 'x' });
    expect(badKey.status).toBe(400);

    // Requests without a key keep the old behaviour (each call creates a record)
    expect((await call('POST', '/api/admin/handovers', ownerCookie, handoverBody)).status).toBe(201);
    expect((await call('POST', '/api/admin/handovers', ownerCookie, handoverBody)).status).toBe(201);
    expect((await db.select().from(cashHandovers)).length).toBe(3);
  });

  it('keeps working (without de-duplication) if code is deployed before the idempotency migration', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    await pg.exec('DROP TABLE idempotency_keys');
    const body = { supervisorId: TEST_SUPERVISOR.id, siteId: TEST_SITE.id, amountPaise: 1000, mode: 'cash', handoverDate: today, note: '' };
    const key = crypto.randomUUID();
    expect((await call('POST', '/api/admin/handovers', ownerCookie, body, { 'Idempotency-Key': key })).status).toBe(201);
    expect((await call('POST', '/api/admin/handovers', ownerCookie, body, { 'Idempotency-Key': key })).status).toBe(201);
    expect((await db.select().from(cashHandovers)).length).toBe(2);
  });

  it('deduplicates retried cash counts, salary payments, and Daily Work entries', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    expect((await call('PATCH', `/api/admin/users/${TEST_SUPERVISOR.id}`, ownerCookie, { cashCountsEnabled: true })).status).toBe(200);

    const countKey = crypto.randomUUID();
    const c1 = await call('POST', '/api/ledger/cash-counts', supCookie, { countedPaise: 12_000, note: '' }, { 'Idempotency-Key': countKey });
    const c2 = await call('POST', '/api/ledger/cash-counts', supCookie, { countedPaise: 12_000, note: '' }, { 'Idempotency-Key': countKey });
    expect([c1.status, c2.status]).toEqual([201, 200]);
    expect((await db.select().from(cashCounts)).length).toBe(1);

    const payee = (await (await call('POST', '/api/salary/payees', ownerCookie, { name: 'Shyam', note: '' })).json()) as { payee: { id: string } };
    const payKey = crypto.randomUUID();
    const payBody = { payeeId: payee.payee.id, month: today.slice(0, 7), kind: 'advance', method: 'direct_bank', amountPaise: 50_000, paymentDate: today };
    const p1 = await call('POST', '/api/salary/payments', ownerCookie, payBody, { 'Idempotency-Key': payKey });
    const p2 = await call('POST', '/api/salary/payments', ownerCookie, payBody, { 'Idempotency-Key': payKey });
    expect([p1.status, p2.status]).toEqual([201, 200]);
    expect((await db.select().from(salaryPayments)).length).toBe(1);

    const matKey = crypto.randomUUID();
    const matBody = { siteId: TEST_SITE.id, entryDate: today, materialType: 'cement', direction: 'in', qtyNum: 40, challanNo: 'CH-1' };
    const m1 = await call('POST', '/api/ops/materials', supCookie, matBody, { 'Idempotency-Key': matKey });
    const m2 = await call('POST', '/api/ops/materials', supCookie, matBody, { 'Idempotency-Key': matKey });
    expect([m1.status, m2.status]).toEqual([201, 200]);
    expect((await db.select().from(materialEntries)).length).toBe(1);

    const fuelKey = crypto.randomUUID();
    const fuelBody = { siteId: TEST_SITE.id, entryDate: today, fuelType: 'diesel', entryKind: 'inward', qtyMl: 20_000 };
    const f1 = await call('POST', '/api/ops/fuel', supCookie, fuelBody, { 'Idempotency-Key': fuelKey });
    const f2 = await call('POST', '/api/ops/fuel', supCookie, fuelBody, { 'Idempotency-Key': fuelKey });
    expect([f1.status, f2.status]).toEqual([201, 200]);
    expect((await db.select().from(fuelLedgerEntries)).length).toBe(1);
  });

  it('never half-deletes a person or site: refuses with 409 and keeps site assignments', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    await addSupervisor('usr_new', '9000000101');

    // Only reference is a pending handover from the Owner (no entries, no own audit rows)
    expect(
      (await call('POST', '/api/admin/handovers', ownerCookie, { supervisorId: 'usr_new', siteId: TEST_SITE.id, amountPaise: 1000, mode: 'cash', handoverDate: today, note: '' })).status
    ).toBe(201);
    const del = await call('DELETE', '/api/admin/users/usr_new', ownerCookie);
    expect(del.status).toBe(409);
    expect(((await del.json()) as { code: string }).code).toBe('HISTORY_PROTECTED');
    expect((await db.select().from(supervisorSites).where(eq(supervisorSites.supervisorId, 'usr_new'))).length).toBe(1);
    expect((await db.select().from(users).where(eq(users.id, 'usr_new'))).length).toBe(1);

    // A manager with reportees gets a specific message
    await addSupervisor('usr_mgr', '9000000102');
    await addSupervisor('usr_team', '9000000103');
    expect((await call('PATCH', '/api/admin/users/usr_team', ownerCookie, { reportsTo: 'usr_mgr' })).status).toBe(200);
    const delMgr = await call('DELETE', '/api/admin/users/usr_mgr', ownerCookie);
    expect(delMgr.status).toBe(409);
    expect(((await delMgr.json()) as { code: string }).code).toBe('HAS_REPORTEES');

    // Site with Daily Work records but no cash entries
    const siteRes = await call('POST', '/api/admin/sites', ownerCookie, { name: 'Bilaspur Bridge', code: 'blb1' });
    expect(siteRes.status).toBe(201);
    const newSiteId = ((await siteRes.json()) as { id: string }).id;
    expect((await call('PATCH', `/api/admin/users/${TEST_SUPERVISOR.id}`, ownerCookie, { siteIds: [TEST_SITE.id, newSiteId] })).status).toBe(200);
    expect(
      (await call('POST', '/api/ops/machines', ownerCookie, { siteId: newSiteId, name: 'JCB 1', machineType: 'jcb', meterUnit: 'hrs', ownership: 'own', hasMeter: true })).status
    ).toBe(201);
    const delSite = await call('DELETE', `/api/admin/sites/${newSiteId}`, ownerCookie);
    expect(delSite.status).toBe(409);
    expect((await db.select().from(supervisorSites).where(eq(supervisorSites.siteId, newSiteId))).length).toBe(1);
  });

  it('validates site lists before changing anything and protects Owner accounts', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);

    const badSites = await call('PATCH', `/api/admin/users/${TEST_SUPERVISOR.id}`, ownerCookie, { siteIds: ['site_missing'] });
    expect(badSites.status).toBe(400);
    expect((await db.select().from(supervisorSites).where(eq(supervisorSites.supervisorId, TEST_SUPERVISOR.id))).length).toBe(1);

    const badCreate = await call('POST', '/api/admin/users', ownerCookie, { name: 'Mohan', phone: '9000000201', pin: '1357', siteIds: ['site_missing'] });
    expect(badCreate.status).toBe(400);
    expect((await db.select().from(users).where(eq(users.phone, '9000000201'))).length).toBe(0);

    expect((await call('PATCH', `/api/admin/users/${TEST_OWNER.id}`, ownerCookie, { isActive: false })).status).toBe(400);
    expect((await call('PATCH', '/api/admin/sites/site_1', ownerCookie, { name: 'A' })).status).toBe(400);
  });

  it('ties Viewer access and cash counts to the person\'s own Cash access', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    await addSupervisor('usr_rev', '9000000301');
    expect((await call('PATCH', '/api/admin/users/usr_rev', ownerCookie, { canReviewOthers: true })).status).toBe(200);
    expect((await call('PATCH', '/api/admin/users/usr_rev', ownerCookie, { canReviewSalary: true })).status).toBe(200);
    expect((await call('PATCH', '/api/admin/users/usr_rev', ownerCookie, { cashCountsEnabled: true })).status).toBe(200);

    expect((await call('PATCH', '/api/admin/users/usr_rev', ownerCookie, { hasCashAccess: false })).status).toBe(200);
    const row = (await db.select().from(users).where(eq(users.id, 'usr_rev')))[0]!;
    expect(row.canReviewOthers).toBe(false);
    expect(row.canReviewSalary).toBe(false);
    expect(row.cashCountStartAt).toBeNull();

    expect((await call('PATCH', '/api/admin/users/usr_rev', ownerCookie, { canReviewOthers: true })).status).toBe(400);
    expect((await call('PATCH', '/api/admin/users/usr_rev', ownerCookie, { cashCountsEnabled: true })).status).toBe(400);
    expect(
      (await call('POST', '/api/admin/handovers', ownerCookie, { supervisorId: 'usr_rev', siteId: TEST_SITE.id, amountPaise: 1000, mode: 'cash', handoverDate: today, note: '' })).status
    ).toBe(400);

    // An older inconsistent row (Viewer on, Cash off) does not grant Viewer access
    await db.update(users).set({ canReviewOthers: true }).where(eq(users.id, 'usr_rev'));
    const revCookie = await login('9000000301', '2222');
    const me = (await (await call('GET', '/api/auth/me', revCookie)).json()) as { user: { canReviewOthers: boolean } };
    expect(me.user.canReviewOthers).toBe(false);
    expect((await call('GET', '/api/admin/daily-summary', revCookie)).status).toBe(403);
  });

  it('clears reviewer notes from the review queue and Daily Summary once the Owner checks the entry', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    await addSupervisor('usr_viewer', '9000000401', { canReviewOthers: true });
    const viewerCookie = await login('9000000401', '2222');

    const tx = (await (
      await call('POST', '/api/ledger/transactions', supCookie, {
        clientMutationId: crypto.randomUUID(), siteId: TEST_SITE.id, type: 'paid', amountPaise: 20_000, mode: 'cash',
        txnDate: today, categoryId: 'cat_site', headId: 'hd_food', details: 'Lunch',
      })
    ).json()) as { transaction: { id: string } };
    const txId = tx.transaction.id;
    const queueIds = async () =>
      ((await (await call('GET', '/api/admin/reviews', ownerCookie)).json()) as { entries: Array<{ id: string }> }).entries.map((e) => e.id);
    const notesCount = async () =>
      ((await (await call('GET', '/api/admin/daily-summary', ownerCookie)).json()) as { pending: { reviewerNotesCount: number } }).pending.reviewerNotesCount;

    expect((await call('POST', `/api/admin/transactions/${txId}/review`, ownerCookie, { action: 'checked' })).status).toBe(200);
    expect(await queueIds()).not.toContain(txId);

    await sleep(5);
    expect((await call('POST', `/api/ledger/transactions/${txId}/reviewer-notes`, viewerCookie, { note: 'Bill missing' })).status).toBe(201);
    expect(await queueIds()).toContain(txId);
    expect(await notesCount()).toBe(1);

    await sleep(5);
    expect((await call('POST', `/api/admin/transactions/${txId}/review`, ownerCookie, { action: 'checked' })).status).toBe(200);
    expect(await queueIds()).not.toContain(txId);
    expect(await notesCount()).toBe(0);
  });

  it('handles photo retries, Owner replacements, and multipart salary proofs without storage errors', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Owner can replace a receipt even though storage never overwrites
    const tx = (await (
      await call('POST', '/api/ledger/transactions', supCookie, {
        clientMutationId: crypto.randomUUID(), siteId: TEST_SITE.id, type: 'paid', amountPaise: 30_000, mode: 'cash',
        txnDate: today, categoryId: 'cat_fuel', headId: 'hd_diesel', details: '',
      })
    ).json()) as { transaction: { id: string } };
    const putReceipt = (cookie: string, bytes: Uint8Array<ArrayBuffer>) =>
      app.request(`/api/ledger/transactions/${tx.transaction.id}/receipt`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'image/png' }, body: bytes }, env);
    expect((await putReceipt(supCookie, PNG_A)).status).toBe(200);
    expect((await putReceipt(ownerCookie, PNG_B)).status).toBe(200);
    const fetched = await app.request(`/api/ledger/transactions/${tx.transaction.id}/receipt`, { headers: { Cookie: ownerCookie } }, env);
    expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(PNG_B);

    // Salary proof as a multipart form (what the Salary screen sends), retried, then a different photo
    const payee = (await (await call('POST', '/api/salary/payees', ownerCookie, { name: 'Gopal', note: '' })).json()) as { payee: { id: string } };
    const pay = (await (
      await call('POST', '/api/salary/payments', ownerCookie, { payeeId: payee.payee.id, month: today.slice(0, 7), kind: 'salary', method: 'direct_bank', amountPaise: 900_000, paymentDate: today })
    ).json()) as { payment: { id: string } };
    const putProof = (bytes: Uint8Array<ArrayBuffer>) => {
      const fd = new FormData();
      fd.set('file', new Blob([bytes], { type: 'image/png' }), 'proof.png');
      return app.request(`/api/salary/payments/${pay.payment.id}/proof`, { method: 'PUT', headers: { Cookie: ownerCookie }, body: fd }, env);
    };
    expect((await putProof(PNG_A)).status).toBe(200);
    const proofRetry = await putProof(PNG_A);
    expect(proofRetry.status).toBe(200);
    expect(((await proofRetry.json()) as { idempotent?: boolean }).idempotent).toBe(true);
    expect((await putProof(PNG_B)).status).toBe(409);

    // Courier deposit retried with the same slip succeeds once
    const courierPay = (await (
      await call('POST', '/api/salary/payments', ownerCookie, { payeeId: payee.payee.id, month: today.slice(0, 7), kind: 'salary', method: 'cash_courier', courierSupervisorId: TEST_SUPERVISOR.id, amountPaise: 400_000, paymentDate: today })
    ).json()) as { payment: { id: string } };
    expect((await call('POST', `/api/salary/payments/${courierPay.payment.id}/courier-confirm`, supCookie)).status).toBe(200);
    const deposit = (bytes: Uint8Array<ArrayBuffer>, amount: string) => {
      const fd = new FormData();
      fd.set('depositedAmountPaise', amount);
      fd.set('file', new Blob([bytes], { type: 'image/png' }), 'slip.png');
      return app.request(`/api/salary/payments/${courierPay.payment.id}/courier-deposit`, { method: 'POST', headers: { Cookie: supCookie }, body: fd }, env);
    };
    expect((await deposit(PNG_A, '400000')).status).toBe(200);
    expect((await deposit(PNG_A, '400000')).status).toBe(200);
    expect((await deposit(PNG_B, '400000')).status).toBe(409);
  });

  it('lets the Owner confirm salary for a payee whose app account was disabled', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    await addSupervisor('usr_payee', '9000000501');
    const payee = (await (
      await call('POST', '/api/salary/payees', ownerCookie, { name: 'Linked Worker', linkedUserId: 'usr_payee', note: '' })
    ).json()) as { payee: { id: string } };
    const pay = (await (
      await call('POST', '/api/salary/payments', ownerCookie, { payeeId: payee.payee.id, month: today.slice(0, 7), kind: 'salary', method: 'cash_courier', courierSupervisorId: TEST_SUPERVISOR.id, amountPaise: 100_000, paymentDate: today })
    ).json()) as { payment: { id: string } };
    expect((await call('POST', `/api/salary/payments/${pay.payment.id}/courier-confirm`, supCookie)).status).toBe(200);
    const fd = new FormData();
    fd.set('depositedAmountPaise', '100000');
    fd.set('file', new Blob([PNG_A], { type: 'image/png' }), 'slip.png');
    expect((await app.request(`/api/salary/payments/${pay.payment.id}/courier-deposit`, { method: 'POST', headers: { Cookie: supCookie }, body: fd }, env)).status).toBe(200);

    expect((await call('POST', `/api/salary/payments/${pay.payment.id}/payee-confirm`, ownerCookie)).status).toBe(403);
    expect((await call('PATCH', '/api/admin/users/usr_payee', ownerCookie, { isActive: false })).status).toBe(200);
    expect((await call('POST', `/api/salary/payments/${pay.payment.id}/payee-confirm`, ownerCookie)).status).toBe(200);
  });

  it('keeps machine-log diesel consistent, verifies money once, reports disabled heads, and adds a BOM to the salary CSV', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    const machine = (await (
      await call('POST', '/api/ops/machines', ownerCookie, { siteId: TEST_SITE.id, name: 'Ajax 1', machineType: 'ajax', meterUnit: 'hrs', ownership: 'own', hasMeter: true })
    ).json()) as { machine: { id: string } };
    const log = (await (
      await call('POST', '/api/ops/machine-logs', supCookie, { siteId: TEST_SITE.id, machineId: machine.machine.id, logDate: today, openingTenths: 0, closingTenths: 80, dieselMl: 15_000 })
    ).json()) as { log: { id: string } };
    const linkedFuel = (await db.select().from(fuelLedgerEntries).where(eq(fuelLedgerEntries.machineLogId, log.log.id)))[0]!;
    const cancelFuel = await call('POST', `/api/ops/fuel/${linkedFuel.id}/cancel`, ownerCookie, { reason: 'Wrong entry' });
    expect(cancelFuel.status).toBe(409);
    expect(((await cancelFuel.json()) as { code: string }).code).toBe('LINKED_TO_MACHINE_LOG');

    const received = (await (
      await call('POST', '/api/ledger/transactions', supCookie, {
        clientMutationId: crypto.randomUUID(), siteId: TEST_SITE.id, type: 'received', amountPaise: 75_000, mode: 'cash',
        txnDate: today, categoryId: 'cat_party', headId: 'hd_party_payment', details: '', payerName: 'Sharma Traders',
      })
    ).json()) as { transaction: { id: string } };
    expect((await call('POST', `/api/admin/transactions/${received.transaction.id}/verify`, ownerCookie)).status).toBe(200);
    const again = await call('POST', `/api/admin/transactions/${received.transaction.id}/verify`, ownerCookie);
    expect(((await again.json()) as { idempotent?: boolean }).idempotent).toBe(true);
    expect(await countAudits('verify', 'transaction')).toBe(1);

    await call('POST', '/api/ledger/transactions', supCookie, {
      clientMutationId: crypto.randomUUID(), siteId: TEST_SITE.id, type: 'paid', amountPaise: 1_000, mode: 'cash',
      txnDate: today, categoryId: 'cat_fuel', headId: 'hd_petrol', details: '',
    });
    const headDel = await call('DELETE', '/api/admin/heads/hd_petrol', ownerCookie);
    expect(((await headDel.json()) as { disabled: boolean }).disabled).toBe(true);

    const csv = await call('GET', '/api/salary/export.csv', ownerCookie);
    expect(Array.from(new Uint8Array(await csv.arrayBuffer()).slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  });
});
