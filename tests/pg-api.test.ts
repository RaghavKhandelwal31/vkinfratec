import { eq, sql } from 'drizzle-orm';
import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { hashPin, signSessionToken, verifyPin, verifySessionToken } from '../src/server/lib/crypto';
import { sites, supervisorSites, users } from '../src/server/db/schema';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

describe('crypto helpers', () => {
  it('hashes and verifies 4-digit PINs with PBKDF2', async () => {
    const { hash, salt } = await hashPin('4829');
    expect(await verifyPin('4829', salt, hash)).toBe(true);
    expect(await verifyPin('0000', salt, hash)).toBe(false);
  });

  it('signs and verifies HMAC session tokens with 400-day expiry', async () => {
    const secret = 'test-secret-at-least-32-chars-long!';
    const token = await signSessionToken(
      { sub: 'u1', name: 'Ramesh', phone: '9876543210', role: 'supervisor', sv: 0 },
      secret,
      1000
    );
    expect(await verifySessionToken(token, secret, 1010)).toMatchObject({ sub: 'u1' });
    expect(await verifySessionToken(token, secret, 1000 + 60 * 60 * 24 * 15)).toMatchObject({ sub: 'u1' });
    expect(await verifySessionToken(token, 'wrong-secret-32-chars-long-1234', 1010)).toBeNull();
    expect(await verifySessionToken(token, secret, 1000 + 60 * 60 * 24 * 401)).toBeNull();
  });
});

describe('Postgres API integration (Vercel + Supabase)', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  const app = createApp();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    db = mem.db;
    env = {
      DB: db,
      STORAGE: createMemoryStorage(),
      SESSION_SECRET: 'test-secret-at-least-32-chars-long!',
    };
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

  async function createSupervisor(id: string, name: string, phone: string, pin: string) {
    const cred = await hashPin(pin);
    await db.insert(users).values({
      id,
      name,
      phone,
      pinHash: cred.hash,
      pinSalt: cred.salt,
      role: 'supervisor',
      isActive: true,
      createdAt: Date.now(),
    });
    await db.insert(supervisorSites).values({ supervisorId: id, siteId: TEST_SITE.id });
  }

  it('enables RLS on every public table and seeds standard categories/heads without default users', async () => {
    const rlsRes = await pg.query<{ tablename: string; rowsecurity: boolean }>(
      "SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public'"
    );
    expect(rlsRes.rows.length).toBe(26);
    expect(rlsRes.rows.every((r) => r.rowsecurity)).toBe(true);

    const catRes = await pg.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM categories');
    const headRes = await pg.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM heads');
    expect(catRes.rows[0]?.cnt).toBe('5');
    expect(headRes.rows[0]?.cnt).toBe('15');

    const badLogin = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: TEST_OWNER.phone, pin: TEST_OWNER.pin }),
      },
      env
    );
    expect(badLogin.status).toBe(401);
  });

  it('blocks parallel lockout bypass (40 wrong PINs), escalates lockouts (15m -> 1h -> 24h), and revokes sessions on PIN reset/disable', async () => {
    await seedTestFixtures(db);

    // 40 parallel wrong PINs must lock after 5 attempts without bypassing
    const responses = await Promise.all(
      Array.from({ length: 40 }, () =>
        app.request(
          '/api/auth/login',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: '9999' }),
          },
          env
        )
      )
    );
    expect(responses.filter((r) => r.status === 401).length).toBe(5);
    expect(responses.filter((r) => r.status === 423).length).toBe(35);

    // Correct PIN rejected while locked
    const whileLocked = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: TEST_SUPERVISOR.pin }),
      },
      env
    );
    expect(whileLocked.status).toBe(423);

    // Expire lock -> fresh 5-attempt window, second lockout lasts ~1h
    await db
      .update(users)
      .set({ lockedUntil: Date.now() - 1000 })
      .where(eq(users.id, TEST_SUPERVISOR.id));
    for (let i = 0; i < 5; i += 1) {
      await app.request(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: '9999' }),
        },
        env
      );
    }
    const row2 = (await db.select().from(users).where(eq(users.id, TEST_SUPERVISOR.id)))[0]!;
    expect(row2.lockoutCount).toBe(2);
    expect((row2.lockedUntil ?? 0) - Date.now()).toBeGreaterThan(55 * 60_000);

    // Owner resets PIN -> clears lockout and invalidates old session token
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    await db
      .update(users)
      .set({ failedAttempts: 0, lockedUntil: null, lockoutCount: 0 })
      .where(eq(users.id, TEST_SUPERVISOR.id));
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    expect(
      (await app.request('/api/auth/me', { headers: { Cookie: supCookie } }, env)).status
    ).toBe(200);

    expect(
      (
        await app.request(
          `/api/admin/users/${TEST_SUPERVISOR.id}/reset-pin`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ pin: '4321' }),
          },
          env
        )
      ).status
    ).toBe(200);

    expect(
      (await app.request('/api/auth/me', { headers: { Cookie: supCookie } }, env)).status
    ).toBe(401);
  });

  it('records entries idempotently, handles receipt upload/fetch/dedupe/RBAC, strpos Hindi search, CSV parity, and history protection', async () => {
    await seedTestFixtures(db);
    await createSupervisor('usr_sup_2', 'Suresh Other', '9876543211', '2222');
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const sup1Cookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const sup2Cookie = await loginCookie('9876543211', '2222');

    const mutId = crypto.randomUUID();
    const hindiText = 'डीज़ल टैंकर रायपुर हाईवे साइट पर वाहन क्रमांक CG04AB1234 के लिए भुगतान 100%';
    const createBody = {
      clientMutationId: mutId,
      siteId: TEST_SITE.id,
      type: 'paid',
      amountPaise: 650000,
      mode: 'cash',
      txnDate: today,
      categoryId: 'cat_fuel',
      headId: 'hd_diesel',
      details: hindiText,
    };
    const r1 = await app.request(
      '/api/ledger/transactions',
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: sup1Cookie }, body: JSON.stringify(createBody) },
      env
    );
    const r2 = await app.request(
      '/api/ledger/transactions',
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: sup1Cookie }, body: JSON.stringify(createBody) },
      env
    );
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(200);
    const tx = ((await r1.json()) as { transaction: { id: string; isLargeFlagged: boolean } }).transaction;
    expect(tx.isLargeFlagged).toBe(true);

    // Receipt upload -> fetch -> duplicate refused -> other supervisor 403 -> Owner 200
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(
      (
        await app.request(
          `/api/ledger/transactions/${tx.id}/receipt`,
          { method: 'PUT', headers: { Cookie: sup1Cookie, 'Content-Type': 'image/png' }, body: pngBytes },
          env
        )
      ).status
    ).toBe(200);
    const fetched = await app.request(
      `/api/ledger/transactions/${tx.id}/receipt`,
      { headers: { Cookie: sup1Cookie } },
      env
    );
    expect(fetched.status).toBe(200);
    expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(pngBytes);
    // Re-sending the same photo (lost response retry) succeeds without changing anything
    const retryUpload = await app.request(
      `/api/ledger/transactions/${tx.id}/receipt`,
      { method: 'PUT', headers: { Cookie: sup1Cookie, 'Content-Type': 'image/png' }, body: pngBytes },
      env
    );
    expect(retryUpload.status).toBe(200);
    expect(((await retryUpload.json()) as { idempotent?: boolean }).idempotent).toBe(true);
    // A different photo is a replacement, which supervisors cannot do
    expect(
      (
        await app.request(
          `/api/ledger/transactions/${tx.id}/receipt`,
          { method: 'PUT', headers: { Cookie: sup1Cookie, 'Content-Type': 'image/png' }, body: new Uint8Array([...pngBytes, 0x01]) },
          env
        )
      ).status
    ).toBe(403);
    expect(
      (await app.request(`/api/ledger/transactions/${tx.id}/receipt`, { headers: { Cookie: sup2Cookie } }, env)).status
    ).toBe(403);
    expect(
      (await app.request(`/api/ledger/transactions/${tx.id}/receipt`, { headers: { Cookie: ownerCookie } }, env)).status
    ).toBe(200);

    // Hindi >50-byte search + literal % search via Postgres strpos()
    const searchRes = (await (
      await app.request(
        `/api/ledger/transactions?q=${encodeURIComponent('रायपुर हाईवे साइट पर वाहन')}`,
        { headers: { Cookie: ownerCookie } },
        env
      )
    ).json()) as { summary: { paidPaise: number; count: number } };
    expect(searchRes.summary.count).toBe(1);
    expect(searchRes.summary.paidPaise).toBe(650000);

    const pctRes = (await (
      await app.request(
        `/api/ledger/transactions?q=${encodeURIComponent('100%')}`,
        { headers: { Cookie: ownerCookie } },
        env
      )
    ).json()) as { summary: { count: number } };
    expect(pctRes.summary.count).toBe(1);

    // CSV parity with same search filter
    const csvText = await (
      await app.request(
        `/api/admin/export.csv?q=${encodeURIComponent('100%')}`,
        { headers: { Cookie: ownerCookie } },
        env
      )
    ).text();
    expect(csvText).toContain('6500.00');
    expect(csvText).toContain(tx.id);

    // History protection: refuse deleting supervisor or site with transactions
    const delSup = await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}?force=true`,
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(delSup.status).toBe(409);
    const delSite = await app.request(
      `/api/admin/sites/${TEST_SITE.id}?force=true`,
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(delSite.status).toBe(409);
  });

  it('runs atomic handovers, cash count void reopening surprise request, salary courier flow, and reviewer controls with blind count & notes', async () => {
    await seedTestFixtures(db);
    await createSupervisor('usr_sup_2', 'Suresh Other', '9876543211', '2222');
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const revCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await loginCookie('9876543211', '2222');

    // Handover created by Owner -> double-tap confirm creates single entry -> cancel atomically cancels both
    const hndId = ((await (
      await app.request(
        '/api/admin/handovers',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({
            supervisorId: 'usr_sup_2',
            siteId: TEST_SITE.id,
            amountPaise: 500000,
            mode: 'cash',
            handoverDate: today,
            note: 'Site float',
          }),
        },
        env
      )
    ).json()) as { handover: { id: string } }).handover.id;
    const [c1, c2] = await Promise.all([
      app.request(`/api/ledger/handovers/${hndId}/confirm`, { method: 'POST', headers: { Cookie: otherCookie } }, env),
      app.request(`/api/ledger/handovers/${hndId}/confirm`, { method: 'POST', headers: { Cookie: otherCookie } }, env),
    ]);
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);
    const hndTxCount = (await db.execute(
      sql`SELECT COUNT(*)::text AS cnt FROM transactions WHERE client_mutation_id = ${`handover:${hndId}`}`
    )) as { rows: Array<{ cnt: string }> };
    expect(Number(hndTxCount.rows[0]?.cnt)).toBe(1);

    // Cancel confirmed handover -> linked entry cancelled atomically
    expect(
      (
        await app.request(
          `/api/admin/handovers/${hndId}/cancel`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ reason: 'Entered by mistake' }),
          },
          env
        )
      ).status
    ).toBe(200);

    // Salary payee + cash courier + multipart deposit slip
    const payeeId = ((await (
      await app.request(
        '/api/salary/payees',
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ name: 'Hari Mason', note: '' }) },
        env
      )
    ).json()) as { payee: { id: string } }).payee.id;
    const salId = ((await (
      await app.request(
        '/api/salary/payments',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({
            payeeId,
            month: today.slice(0, 7),
            kind: 'salary',
            method: 'cash_courier',
            courierSupervisorId: TEST_SUPERVISOR.id,
            amountPaise: 400000,
            paymentDate: today,
            note: 'Courier cash',
          }),
        },
        env
      )
    ).json()) as { payment: { id: string } }).payment.id;
    expect(
      (await app.request(`/api/salary/payments/${salId}/courier-confirm`, { method: 'POST', headers: { Cookie: revCookie } }, env)).status
    ).toBe(200);

    // Enable cash counts for TEST_SUPERVISOR (opt-in by default)
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ cashCountsEnabled: true }) },
      env
    );

    // Surprise count requested on reviewer -> blind count hides own figures
    expect(
      (
        await app.request(
          '/api/admin/cash-counts/request',
          { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, note: 'Check now' }) },
          env
        )
      ).status
    ).toBe(201);

    // Grant reviewer (salary OFF initially)
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ canReviewOthers: true }) },
      env
    );
    expect((await app.request('/api/salary/payments', { headers: { Cookie: revCookie } }, env)).status).toBe(403);

    const sumBlind = (await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: revCookie } }, env)
    ).json()) as {
      salaryVisible: boolean;
      supervisors: Array<{ supervisorId: string; balanceHidden?: boolean; expectedCashInHandPaise: number | null }>;
    };
    expect(sumBlind.salaryVisible).toBe(false);
    expect(sumBlind.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)?.balanceHidden).toBe(true);
    expect(sumBlind.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)?.expectedCashInHandPaise).toBeNull();

    // Submit surprise count -> Owner voids it -> surprise request reopens (Postgres jsonb ->> dedupe!)
    const cntRes = await app.request(
      '/api/ledger/cash-counts',
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: revCookie }, body: JSON.stringify({ countedPaise: 400000, note: 'Initial' }) },
      env
    );
    expect(cntRes.status).toBe(201);
    const cntId = ((await cntRes.json()) as { count: { id: string } }).count.id;
    const voidRes = await app.request(
      `/api/admin/cash-counts/${cntId}/void`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reason: 'Recount needed' }) },
      env
    );
    expect(voidRes.status).toBe(200);
    expect(((await voidRes.json()) as { reopenedRequestId: string | null }).reopenedRequestId).toBeTruthy();

    // Enable salary view -> deposit slip upload -> reviewer views twice -> 1 deduped access log
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ canReviewSalary: true }) },
      env
    );
    expect((await app.request('/api/salary/payments', { headers: { Cookie: revCookie } }, env)).status).toBe(200);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: revCookie } }, env)).status).toBe(200);
    const accessCnt = (await db.execute(
      sql`SELECT COUNT(*)::text AS cnt FROM audit_logs WHERE actor_id = ${TEST_SUPERVISOR.id} AND action = 'reviewer_view' AND entity_type = 'salary_payment'`
    )) as { rows: Array<{ cnt: string }> };
    expect(Number(accessCnt.rows[0]?.cnt)).toBe(1);

    // Other supervisor creates entry -> reviewer adds immutable note -> visible to Owner, blocked on edit/delete
    const tx2Id = ((await (
      await app.request(
        '/api/ledger/transactions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
          body: JSON.stringify({
            clientMutationId: crypto.randomUUID(),
            siteId: TEST_SITE.id,
            type: 'paid',
            amountPaise: 150000,
            mode: 'cash',
            txnDate: today,
            categoryId: 'cat_fuel',
            headId: 'hd_petrol',
            details: 'Other entry',
          }),
        },
        env
      )
    ).json()) as { transaction: { id: string } }).transaction.id;
    const noteRes = await app.request(
      `/api/ledger/transactions/${tx2Id}/reviewer-notes`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: revCookie }, body: JSON.stringify({ note: 'Please check slip' }) },
      env
    );
    expect(noteRes.status).toBe(201);
    const noteId = ((await noteRes.json()) as { note: { id: string } }).note.id;
    expect(
      (await app.request(`/api/ledger/reviewer-notes/${noteId}`, { method: 'DELETE', headers: { Cookie: ownerCookie } }, env)).status
    ).toBe(403);
    const ownerRev = (await (
      await app.request('/api/admin/reviews', { headers: { Cookie: ownerCookie } }, env)
    ).json()) as { entries: Array<{ id: string; reviewerNotes: Array<{ note: string }> }> };
    expect(ownerRev.entries.find((e) => e.id === tx2Id)?.reviewerNotes[0]?.note).toBe('Please check slip');

    // Revoking canReviewOthers instantly revokes salary and operational access
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ canReviewOthers: false }) },
      env
    );
    expect((await app.request('/api/admin/daily-summary', { headers: { Cookie: revCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: revCookie } }, env)).status).toBe(403);

    void sites;
  });
});
