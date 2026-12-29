import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { hashPin } from '../src/server/lib/crypto';
import { supervisorSites, users } from '../src/server/db/schema';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);

describe('Salary courier flow, privacy, and 38-route reviewer permission matrix on Postgres 17', () => {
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
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin }) },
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

  it('runs salary advance/recovery, courier deposit slip mismatch, held salary cash in counts, and strict privacy', async () => {
    await createSupervisor('usr_other', 'Other Sup', '9876543211', '2222');
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const courierCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await loginCookie('9876543211', '2222');

    // Enable cash counts for courier supervisor (opt-in by default)
    await app.request(`/api/admin/users/${TEST_SUPERVISOR.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ cashCountsEnabled: true }),
    }, env);

    // Payee without app account
    const payeeId = ((await (
      await app.request('/api/salary/payees', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ name: 'Raju Mason', note: '' }) }, env)
    ).json()) as { payee: { id: string } }).payee.id;

    // Advance ₹5,000 + recovery ₹2,000 -> running advance balance ₹3,000
    const ym = today.slice(0, 7);
    await app.request('/api/salary/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ payeeId, month: ym, kind: 'advance', method: 'direct_bank', amountPaise: 500_000, paymentDate: today }),
    }, env);
    await app.request('/api/salary/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ payeeId, month: ym, kind: 'recovery', method: 'recovery', amountPaise: 200_000, paymentDate: today }),
    }, env);

    // Cash courier job ₹4,000 -> pending confirmation blocks courier cash count
    const jobId = ((await (
      await app.request('/api/salary/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ payeeId, month: ym, kind: 'salary', method: 'cash_courier', courierSupervisorId: TEST_SUPERVISOR.id, amountPaise: 400_000, paymentDate: today }),
      }, env)
    ).json()) as { payment: { id: string } }).payment.id;

    expect((await app.request('/api/ledger/cash-counts', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: courierCookie }, body: JSON.stringify({ countedPaise: 0 }) }, env)).status).toBe(409);

    // Other supervisor cannot view salary register or courier job
    expect((await app.request('/api/salary/payments', { headers: { Cookie: otherCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/export.csv', { headers: { Cookie: otherCookie } }, env)).status).toBe(403);

    // Courier confirms -> held salary cash appears in expected cash
    await app.request(`/api/salary/payments/${jobId}/courier-confirm`, { method: 'POST', headers: { Cookie: courierCookie } }, env);
    const cntStatus = (await (await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: courierCookie } }, env)).json()) as { heldSalaryCashPaise: number };
    expect(cntStatus.heldSalaryCashPaise).toBe(400_000);

    // Deposit ₹3,800 (mismatch vs ₹4,000) with real PNG slip -> flagged in Daily Summary
    const fd = new FormData();
    fd.set('depositedAmountPaise', '380000');
    fd.set('file', new Blob([PNG_BYTES], { type: 'image/png' }), 'slip.png');
    const depRes = await app.request(`/api/salary/payments/${jobId}/courier-deposit`, { method: 'POST', headers: { Cookie: courierCookie }, body: fd }, env);
    expect(depRes.status).toBe(200);

    const ownerSummary = (await (await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)).json()) as { pending: { salaryMismatchCount: number; salaryAwaitingPayeeCount: number } };
    expect(ownerSummary.pending.salaryMismatchCount).toBe(1);
    expect(ownerSummary.pending.salaryAwaitingPayeeCount).toBe(1);

    const salList = (await (await app.request('/api/salary/payments', { headers: { Cookie: ownerCookie } }, env)).json()) as { advanceBalances: Array<{ payeeId: string; currentAdvanceBalancePaise: number }> };
    expect(salList.advanceBalances.find((a) => a.payeeId === payeeId)?.currentAdvanceBalancePaise).toBe(300_000);
  });

  it('blocks all 38 forbidden reviewer routes and prevents normal supervisor ?scope=all escalation', async () => {
    await createSupervisor('usr_mtx_other', 'Other Sup', '9876543211', '2222');
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const revCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await loginCookie('9876543211', '2222');

    // Seed entities referenced by forbidden routes
    const txId = ((await (
      await app.request('/api/ledger/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 50_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Private other entry',
        }),
      }, env)
    ).json()) as { transaction: { id: string } }).transaction.id;

    // Normal supervisor passing ?scope=all still sees only own entries (0)
    const normalScopeAll = (await (await app.request('/api/ledger/transactions?scope=all', { headers: { Cookie: revCookie } }, env)).json()) as { summary: { count: number } };
    expect(normalScopeAll.summary.count).toBe(0);

    const corrId = ((await (
      await app.request(`/api/ledger/transactions/${txId}/correction-requests`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: otherCookie }, body: JSON.stringify({ amountPaise: 60_000, reason: 'Fix' }) }, env)
    ).json()) as { request: { id: string } }).request.id;
    const hndId = ((await (
      await app.request('/api/admin/handovers', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ supervisorId: 'usr_mtx_other', siteId: TEST_SITE.id, amountPaise: 1000, mode: 'cash', handoverDate: today }) }, env)
    ).json()) as { handover: { id: string } }).handover.id;
    const payeeId = ((await (
      await app.request('/api/salary/payees', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ name: 'Worker', note: '' }) }, env)
    ).json()) as { payee: { id: string } }).payee.id;
    const salId = ((await (
      await app.request('/api/salary/payments', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ payeeId, month: today.slice(0, 7), kind: 'salary', method: 'direct_bank', amountPaise: 1000, paymentDate: today }) }, env)
    ).json()) as { payment: { id: string } }).payment.id;

    // Grant reviewer role (salary OFF)
    await app.request(`/api/admin/users/${TEST_SUPERVISOR.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ canReviewOthers: true }) }, env);

    // Reviewer with ?scope=all CAN read other's entry
    const revScopeAll = (await (await app.request('/api/ledger/transactions?scope=all', { headers: { Cookie: revCookie } }, env)).json()) as { summary: { count: number } };
    expect(revScopeAll.summary.count).toBe(1);

    // A Viewer may download the same entries as Excel (salary Excel still needs Salary view)
    expect((await app.request('/api/admin/export.csv', { headers: { Cookie: revCookie } }, env)).status).toBe(200);

    // All 38 forbidden requests must return 403
    const allForbiddenWrites: Array<[string, string, unknown?]> = [
      ['GET', '/api/admin/overview'],
      ['GET', '/api/salary/export.csv'],
      ['PATCH', '/api/admin/settings', { largeExpenseLimitPaise: 999999 }],
      ['POST', '/api/admin/users', { name: 'Bad', phone: '9000000009', pin: '1234' }],
      ['PATCH', '/api/admin/users/usr_mtx_other', { name: 'Bad' }],
      ['POST', '/api/admin/users/usr_mtx_other/reset-pin', { pin: '9999' }],
      ['DELETE', '/api/admin/users/usr_mtx_other'],
      ['POST', '/api/admin/sites', { name: 'Bad Site', code: 'BAD' }],
      ['PATCH', `/api/admin/sites/${TEST_SITE.id}`, { name: 'Bad' }],
      ['DELETE', `/api/admin/sites/${TEST_SITE.id}`],
      ['POST', '/api/admin/categories', { nameEn: 'Bad', nameHi: 'गलत' }],
      ['POST', '/api/admin/heads', { categoryId: 'cat_fuel', nameEn: 'Bad', nameHi: 'गलत' }],
      ['DELETE', '/api/admin/heads/hd_petrol'],
      ['POST', `/api/admin/correction-requests/${corrId}/approve`, {}],
      ['POST', `/api/admin/correction-requests/${corrId}/reject`, { reviewNote: 'No' }],
      ['POST', '/api/admin/handovers', { supervisorId: 'usr_mtx_other', siteId: TEST_SITE.id, amountPaise: 1000, mode: 'cash', handoverDate: today }],
      ['POST', `/api/admin/handovers/${hndId}/cancel`, { reason: 'No perm' }],
      ['POST', `/api/admin/transactions/${txId}/verify`],
      ['POST', `/api/admin/transactions/${txId}/review`, { action: 'checked' }],
      ['POST', `/api/admin/transactions/${txId}/review`, { action: 'query', note: 'Nope' }],
      ['POST', '/api/admin/cash-counts/request', { supervisorId: 'usr_mtx_other' }],
      ['POST', '/api/admin/cash-counts/cnt_fake/accept'],
      ['POST', '/api/admin/cash-counts/cnt_fake/void', { reason: 'No perm' }],
      ['POST', `/api/ledger/transactions/${txId}/cancel`, { reason: 'No perm' }],
      ['PATCH', `/api/ledger/transactions/${txId}`, { siteId: TEST_SITE.id, type: 'paid', amountPaise: 50000, mode: 'cash', txnDate: today, categoryId: 'cat_fuel', headId: 'hd_petrol', details: 'hack' }],
      ['DELETE', `/api/ledger/transactions/${txId}`],
      ['POST', `/api/ledger/transactions/${txId}/review-reply`, { note: 'No perm' }],
      ['POST', `/api/ledger/handovers/${hndId}/confirm`],
      ['POST', `/api/ledger/handovers/${hndId}/dispute`, { reason: 'No perm' }],
      ['POST', '/api/ledger/cash-counts/cnt_fake/void', { reason: 'No perm' }],
      ['POST', '/api/salary/payees', { name: 'Bad' }],
      ['PATCH', `/api/salary/payees/${payeeId}`, { name: 'Bad' }],
      ['POST', '/api/salary/payments', { payeeId, month: today.slice(0, 7), kind: 'salary', method: 'direct_bank', amountPaise: 1000, paymentDate: today }],
      ['PUT', `/api/salary/payments/${salId}/proof`, {}],
      ['PATCH', `/api/salary/payments/${salId}`, {}],
      ['DELETE', `/api/salary/payments/${salId}`],
      ['POST', `/api/salary/payments/${salId}/cancel`, { reason: 'No perm' }],
      ['POST', `/api/salary/payments/${salId}/resolve-mismatch`],
    ];
    expect(allForbiddenWrites).toHaveLength(38);
    for (const [method, url, body] of allForbiddenWrites) {
      const res = await app.request(
        url,
        {
          method,
          headers: { 'Content-Type': 'application/json', Cookie: revCookie },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        },
        env
      );
      expect(res.status, `${method} ${url}`).toBe(403);
    }
  });
});
