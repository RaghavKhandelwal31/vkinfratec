import { eq, sql } from 'drizzle-orm';
import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { hashPin } from '../src/server/lib/crypto';
import { cashCounts, supervisorSites, transactions, users } from '../src/server/db/schema';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

function shiftIstDate(baseYmd: string, deltaDays: number): string {
  const dt = new Date(`${baseYmd}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

describe('Ledger controls, handovers, cash counts, and auth rules on Postgres 17', () => {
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

  async function postTxn(cookie: string, overrides: Record<string, unknown> = {}) {
    const res = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Site entry',
          ...overrides,
        }),
      },
      env
    );
    return res;
  }

  it('enforces supervisor locked fields, 30-minute edit window, and IST 3-day date rule', async () => {
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Date within 3 days back is allowed
    const twoDaysAgo = shiftIstDate(today, -2);
    const okOld = await postTxn(supCookie, { txnDate: twoDaysAgo, details: 'Offline 2d' });
    expect(okOld.status).toBe(201);
    expect(((await okOld.json()) as { transaction: { txnDate: string } }).transaction.txnDate).toBe(twoDaysAgo);

    // Future date clamps to today and records claimedDate in audit_logs
    const tomorrow = shiftIstDate(today, 1);
    const futRes = await postTxn(supCookie, { txnDate: tomorrow, details: 'Future attempt' });
    expect(futRes.status).toBe(201);
    const futTx = ((await futRes.json()) as { transaction: { id: string; txnDate: string } }).transaction;
    expect(futTx.txnDate).toBe(today);

    // >3 days back clamps to today
    const fiveDaysAgo = shiftIstDate(today, -5);
    const oldRes = await postTxn(supCookie, { txnDate: fiveDaysAgo, details: 'Too old' });
    expect(oldRes.status).toBe(201);
    expect(((await oldRes.json()) as { transaction: { txnDate: string } }).transaction.txnDate).toBe(today);

    const auditDates = (await db.execute(
      sql`SELECT after_json FROM audit_logs WHERE entity_id = ${futTx.id} AND action = 'create'`
    )) as { rows: Array<{ after_json: string }> };
    expect(auditDates.rows[0]?.after_json).toContain(tomorrow);

    // Supervisor can edit details within 30 minutes
    const okPatch = await app.request(
      `/api/ledger/transactions/${futTx.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Updated details',
        }),
      },
      env
    );
    expect(okPatch.status).toBe(200);

    // Locked fields (amount/type/mode/site/date) rejected for supervisor
    for (const bad of [
      { amountPaise: 200_000 },
      { type: 'received' },
      { mode: 'upi' },
      { txnDate: twoDaysAgo },
    ]) {
      const denied = await app.request(
        `/api/ledger/transactions/${futTx.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: supCookie },
          body: JSON.stringify({
            siteId: TEST_SITE.id,
            type: 'paid',
            amountPaise: 100_000,
            mode: 'cash',
            txnDate: today,
            categoryId: 'cat_fuel',
            headId: 'hd_petrol',
            details: 'Locked edit',
            ...bad,
          }),
        },
        env
      );
      expect(denied.status).toBe(403);
    }

    // Expire 30-minute edit window -> supervisor PATCH blocked (403)
    await db
      .update(transactions)
      .set({ createdAt: Date.now() - 31 * 60_000 })
      .where(eq(transactions.id, futTx.id));
    const latePatch = await app.request(
      `/api/ledger/transactions/${futTx.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Too late',
        }),
      },
      env
    );
    expect(latePatch.status).toBe(403);
  });

  it('keeps supervisor receipts add-only and preserves large/split flags on edit or photo upload', async () => {
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Large entry flagged (> ₹5,000)
    const tx = ((await (await postTxn(supCookie, { amountPaise: 600_000 })).json()) as {
      transaction: { id: string; isLargeFlagged: boolean };
    }).transaction;
    expect(tx.isLargeFlagged).toBe(true);

    // Owner marks checked
    await app.request(
      `/api/admin/transactions/${tx.id}/review`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ action: 'checked' }) },
      env
    );

    // Supervisor uploads photo -> resets review to unreviewed & keeps large flag
    const up1 = await app.request(
      `/api/ledger/transactions/${tx.id}/receipt`,
      { method: 'PUT', headers: { Cookie: supCookie, 'Content-Type': 'image/png' }, body: PNG_BYTES },
      env
    );
    expect(up1.status).toBe(200);
    const txAfter = (await db.select().from(transactions).where(eq(transactions.id, tx.id)))[0]!;
    expect(txAfter.reviewStatus).toBe('unreviewed');
    expect(txAfter.isLargeFlagged).toBe(true);

    // Same photo again (retry) is accepted without change; a different photo is a replacement (403)
    const retry = await app.request(
      `/api/ledger/transactions/${tx.id}/receipt`,
      { method: 'PUT', headers: { Cookie: supCookie, 'Content-Type': 'image/png' }, body: PNG_BYTES },
      env
    );
    expect(retry.status).toBe(200);
    const up2 = await app.request(
      `/api/ledger/transactions/${tx.id}/receipt`,
      { method: 'PUT', headers: { Cookie: supCookie, 'Content-Type': 'image/png' }, body: new Uint8Array([...PNG_BYTES, 0x02]) },
      env
    );
    expect(up2.status).toBe(403);
  });

  it('manages correction requests, closes open requests on cancel, and excludes cancelled entries from totals', async () => {
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    const tx = ((await (await postTxn(supCookie, { amountPaise: 200_000 })).json()) as { transaction: { id: string } }).transaction;

    // Create correction request
    const cr1 = await app.request(
      `/api/ledger/transactions/${tx.id}/correction-requests`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ amountPaise: 300_000, reason: 'Wrong amount' }) },
      env
    );
    expect(cr1.status).toBe(201);
    const cr1Id = ((await cr1.json()) as { request: { id: string } }).request.id;

    // Second pending request on same entry is refused (409)
    const crDup = await app.request(
      `/api/ledger/transactions/${tx.id}/correction-requests`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ amountPaise: 400_000, reason: 'Duplicate' }) },
      env
    );
    expect(crDup.status).toBe(409);

    // Totals unchanged while pending
    const before = (await (await app.request('/api/ledger/transactions', { headers: { Cookie: ownerCookie } }, env)).json()) as { summary: { paidPaise: number } };
    expect(before.summary.paidPaise).toBe(200_000);

    // Reject keeps original
    expect(
      (await app.request(`/api/admin/correction-requests/${cr1Id}/reject`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reviewNote: 'Check bill' }) }, env)).status
    ).toBe(200);

    // New request approved updates entry & balance
    const cr2Id = ((await (
      await app.request(
        `/api/ledger/transactions/${tx.id}/correction-requests`,
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ amountPaise: 250_000, reason: 'Corrected bill' }) },
        env
      )
    ).json()) as { request: { id: string } }).request.id;
    expect(
      (await app.request(`/api/admin/correction-requests/${cr2Id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({}) }, env)).status
    ).toBe(200);
    const afterApprove = (await (await app.request('/api/ledger/transactions', { headers: { Cookie: ownerCookie } }, env)).json()) as { summary: { paidPaise: number } };
    expect(afterApprove.summary.paidPaise).toBe(250_000);

    // New open request is closed automatically when entry is cancelled, and totals exclude it
    const cr3Id = ((await (
      await app.request(
        `/api/ledger/transactions/${tx.id}/correction-requests`,
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ amountPaise: 280_000, reason: 'Typo again' }) },
        env
      )
    ).json()) as { request: { id: string } }).request.id;
    expect(
      (await app.request(`/api/ledger/transactions/${tx.id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reason: 'Void entry' }) }, env)).status
    ).toBe(200);
    const closedRow = (await db.execute(sql`SELECT status FROM correction_requests WHERE id = ${cr3Id}`)) as { rows: Array<{ status: string }> };
    expect(closedRow.rows[0]?.status).toBe('rejected');
    const afterCancel = (await (await app.request('/api/ledger/transactions', { headers: { Cookie: ownerCookie } }, env)).json()) as { summary: { paidPaise: number; count: number } };
    expect(afterCancel.summary.paidPaise).toBe(0);
    expect(afterCancel.summary.count).toBe(0);
  });

  it('prevents handover cancel vs confirm race and syncs Audit tab cancel back to handover', async () => {
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    const h1 = ((await (
      await app.request(
        '/api/admin/handovers',
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, siteId: TEST_SITE.id, amountPaise: 300_000, mode: 'cash', handoverDate: today }) },
        env
      )
    ).json()) as { handover: { id: string } }).handover.id;

    // Race: Owner cancels while supervisor confirms -> never leaves an active money entry on a cancelled handover
    await Promise.all([
      app.request(`/api/admin/handovers/${h1}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reason: 'Wrong supervisor' }) }, env),
      app.request(`/api/ledger/handovers/${h1}/confirm`, { method: 'POST', headers: { Cookie: supCookie } }, env),
    ]);
    const hRow = (await db.execute(sql`SELECT status, transaction_id FROM cash_handovers WHERE id = ${h1}`)) as { rows: Array<{ status: string; transaction_id: string | null }> };
    expect(hRow.rows[0]?.status).toBe('cancelled');
    if (hRow.rows[0]?.transaction_id) {
      const txRow = (await db.execute(sql`SELECT cancelled_at FROM transactions WHERE id = ${hRow.rows[0].transaction_id}`)) as { rows: Array<{ cancelled_at: number | null }> };
      expect(txRow.rows[0]?.cancelled_at).not.toBeNull();
    }

    // Confirmed handover cancelled via Audit tab (/api/ledger/transactions/:id/cancel) marks handover cancelled too
    const h2 = ((await (
      await app.request(
        '/api/admin/handovers',
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, siteId: TEST_SITE.id, amountPaise: 100_000, mode: 'cash', handoverDate: today }) },
        env
      )
    ).json()) as { handover: { id: string } }).handover.id;
    const cRes = (await (await app.request(`/api/ledger/handovers/${h2}/confirm`, { method: 'POST', headers: { Cookie: supCookie } }, env)).json()) as { transaction?: { id: string }; transactionId?: string; handover?: { transactionId?: string } };
    const h2TxId = cRes.transaction?.id ?? cRes.transactionId ?? cRes.handover?.transactionId;
    expect(h2TxId).toBeTruthy();
    expect(
      (await app.request(`/api/ledger/transactions/${h2TxId}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reason: 'Cancelled in Audit' }) }, env)).status
    ).toBe(200);
    const h2Row = (await db.execute(sql`SELECT status FROM cash_handovers WHERE id = ${h2}`)) as { rows: Array<{ status: string }> };
    expect(h2Row.rows[0]?.status).toBe('cancelled');
  });

  it('blocks cash count while handover is pending, tracks baseline fallback on void, and restores weekly overdue status', async () => {
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Enable cash counts for TEST_SUPERVISOR (opt-in by default)
    await app.request(`/api/admin/users/${TEST_SUPERVISOR.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ cashCountsEnabled: true }),
    }, env);

    // Pending handover blocks cash count
    const hId = ((await (
      await app.request(
        '/api/admin/handovers',
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, siteId: TEST_SITE.id, amountPaise: 400_000, mode: 'cash', handoverDate: today }) },
        env
      )
    ).json()) as { handover: { id: string } }).handover.id;
    expect(
      (await app.request('/api/ledger/cash-counts', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ countedPaise: 0 }) }, env)).status
    ).toBe(409);

    // Confirm handover -> submit count 1 -> Owner accepts as baseline
    await app.request(`/api/ledger/handovers/${hId}/confirm`, { method: 'POST', headers: { Cookie: supCookie } }, env);
    const c1 = ((await (
      await app.request('/api/ledger/cash-counts', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ countedPaise: 400_000 }) }, env)
    ).json()) as { count: { id: string } }).count.id;
    expect((await app.request(`/api/admin/cash-counts/${c1}/accept`, { method: 'POST', headers: { Cookie: ownerCookie } }, env)).status).toBe(200);

    // Submit count 2 -> Owner accepts -> void count 2 -> baseline falls back to count 1
    const c2 = ((await (
      await app.request('/api/ledger/cash-counts', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ countedPaise: 400_000 }) }, env)
    ).json()) as { count: { id: string } }).count.id;
    await app.request(`/api/admin/cash-counts/${c2}/accept`, { method: 'POST', headers: { Cookie: ownerCookie } }, env);
    await app.request(`/api/admin/cash-counts/${c2}/void`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reason: 'Wrong note' }) }, env);

    const cnts = (await db.select().from(cashCounts).where(eq(cashCounts.supervisorId, TEST_SUPERVISOR.id)))!;
    expect(cnts.find((c) => c.id === c1)?.isBaselineAccepted).toBe(true);
    expect(cnts.find((c) => c.id === c2)?.voidedAt).not.toBeNull();

    // Void count 1 (last valid count) after 8 days old -> supervisor is overdue again
    await db.update(cashCounts).set({ createdAt: Date.now() - 8 * 86_400_000 }).where(eq(cashCounts.id, c1));
    await app.request(`/api/admin/cash-counts/${c1}/void`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ reason: 'Recount weekly' }) }, env);
    await db.update(users).set({ cashCountStartAt: Date.now() - 8 * 86_400_000 }).where(eq(users.id, TEST_SUPERVISOR.id));
    const st = (await (await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)).json()) as { isOverdue: boolean };
    expect(st.isOverdue).toBe(true);
  });

  it('refuses offline USER_MISMATCH create/receipt, revokes session on user disable, and escalates 3rd lockout to 24h', async () => {
    await createSupervisor('usr_sup_2', 'Second Sup', '9876543211', '2222');
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const sup1Cookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const sup2Cookie = await loginCookie('9876543211', '2222');

    // Offline USER_MISMATCH on create refuses cleanly without inserting
    const badCreate = await postTxn(sup2Cookie, { entryUserId: TEST_SUPERVISOR.id });
    expect(badCreate.status).toBe(409);
    expect(await badCreate.json()).toMatchObject({ code: 'USER_MISMATCH' });

    // Disable user revokes active session immediately
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ isActive: false }) },
      env
    );
    expect((await app.request('/api/auth/me', { headers: { Cookie: sup1Cookie } }, env)).status).toBe(401);

    // 3rd lockout escalates to 24h
    await db.update(users).set({ isActive: true, lockoutCount: 2, failedAttempts: 4, lockedUntil: null }).where(eq(users.id, 'usr_sup_2'));
    const lock3 = await app.request(
      '/api/auth/login',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '9876543211', pin: '9999' }) },
      env
    );
    expect(lock3.status).toBe(401);
    const u2 = (await db.select().from(users).where(eq(users.id, 'usr_sup_2')))[0]!;
    expect((u2.lockedUntil ?? 0) - Date.now()).toBeGreaterThan(23 * 3600_000);
  });
});
