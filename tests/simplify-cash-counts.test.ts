import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import { auditLogs, cashCounts, supervisorSites, users } from '../src/server/db/schema';
import { hashPin } from '../src/server/lib/crypto';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Optional per-supervisor cash counts (Task 2)', () => {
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
      SESSION_SECRET: 'test-simplify-secret-at-least-32-chars!',
    };
    await seedTestFixtures(db);
  });

  afterEach(async () => {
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

  it('keeps cash counts completely off by default even for 30-day-old accounts with pending handovers', async () => {
    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Backdate account creation 30 days ago; cashCountStartAt stays NULL
    await db.update(users).set({ createdAt: Date.now() - 30 * DAY_MS }).where(eq(users.id, TEST_SUPERVISOR.id));

    // Create a pending handover for the supervisor
    const hRes = await app.request('/api/admin/handovers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, siteId: TEST_SITE.id, amountPaise: 200_000, mode: 'cash', handoverDate: today }),
    }, env);
    expect(hRes.status).toBe(201);

    // Status endpoint: off, not overdue, not hidden, no pending-handover count block
    const status = (await (await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)).json()) as {
      enabled: boolean;
      isOverdue: boolean;
      balanceHidden: boolean;
      hasPendingHandover: boolean;
      pendingSurpriseRequest: unknown;
    };
    expect(status.enabled).toBe(false);
    expect(status.isOverdue).toBe(false);
    expect(status.balanceHidden).toBe(false);
    expect(status.hasPendingHandover).toBe(false);
    expect(status.pendingSurpriseRequest).toBeNull();

    // Ledger balance is NOT hidden
    const txRes = (await (await app.request('/api/ledger/transactions', { headers: { Cookie: supCookie } }, env)).json()) as {
      balanceHidden: boolean;
    };
    expect(txRes.balanceHidden).toBe(false);

    // Server refuses count submission while off
    const postRes = await app.request('/api/ledger/cash-counts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: supCookie },
      body: JSON.stringify({ countedPaise: 100_000 }),
    }, env);
    expect(postRes.status).toBe(403);

    // Server refuses surprise count request while off
    const reqRes = await app.request('/api/admin/cash-counts/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, note: 'Check' }),
    }, env);
    expect(reqRes.status).toBe(400);

    // Daily Summary excludes disabled supervisor from count pending totals
    const sum = (await (await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)).json()) as {
      supervisors: Array<{ supervisorId: string; cashCountsEnabled?: boolean; isOverdue: boolean; hasPendingSurprise: boolean; lastCountDifferencePaise: number | null }>;
      pending: { overdueCountsCount: number; cashCountDifferencesCount: number; pendingSurpriseCountsCount: number };
    };
    expect(sum.pending.overdueCountsCount).toBe(0);
    expect(sum.pending.cashCountDifferencesCount).toBe(0);
    expect(sum.pending.pendingSurpriseCountsCount).toBe(0);
    const supRow = sum.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)!;
    expect(supRow.cashCountsEnabled).toBe(false);
    expect(supRow.isOverdue).toBe(false);
    expect(supRow.hasPendingSurprise).toBe(false);
  });

  it('enables with 7-day anchor, preserves handover block when ON, keeps history on OFF, and enforces Owner-only toggle with audit', async () => {
    const revCred = await hashPin('5678');
    await db.insert(users).values({
      id: 'usr_rev_cc',
      name: 'Reviewer CC',
      phone: '9000000099',
      pinHash: revCred.hash,
      pinSalt: revCred.salt,
      role: 'supervisor',
      canReviewOthers: true,
      isActive: true,
      createdAt: Date.now(),
    });
    await db.insert(supervisorSites).values({ supervisorId: 'usr_rev_cc', siteId: TEST_SITE.id });

    const ownerCookie = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const revCookie = await login('9000000099', '5678');

    // Normal supervisor & reviewer cannot toggle cash counts
    expect((await app.request(`/api/admin/users/${TEST_SUPERVISOR.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ cashCountsEnabled: true }),
    }, env)).status).toBe(403);
    expect((await app.request(`/api/admin/users/${TEST_SUPERVISOR.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: revCookie }, body: JSON.stringify({ cashCountsEnabled: true }),
    }, env)).status).toBe(403);

    // Owner cannot enable cash counts on Owner account
    expect((await app.request(`/api/admin/users/${TEST_OWNER.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ cashCountsEnabled: true }),
    }, env)).status).toBe(400);

    // Owner switches cash counts ON for TEST_SUPERVISOR
    const beforeMs = Date.now();
    expect((await app.request(`/api/admin/users/${TEST_SUPERVISOR.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ cashCountsEnabled: true }),
    }, env)).status).toBe(200);
    const uAfterOn = (await db.select({ cashCountStartAt: users.cashCountStartAt }).from(users).where(eq(users.id, TEST_SUPERVISOR.id)))[0]!;
    expect(uAfterOn.cashCountStartAt).toBeGreaterThanOrEqual(beforeMs);

    // Not overdue immediately, nor after 6 days
    await db.update(users).set({ cashCountStartAt: Date.now() - 6 * DAY_MS }).where(eq(users.id, TEST_SUPERVISOR.id));
    const st6 = (await (await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)).json()) as { enabled: boolean; isOverdue: boolean; balanceHidden: boolean };
    expect(st6.enabled).toBe(true);
    expect(st6.isOverdue).toBe(false);
    expect(st6.balanceHidden).toBe(false);

    // Overdue after 7+ days
    await db.update(users).set({ cashCountStartAt: Date.now() - 8 * DAY_MS }).where(eq(users.id, TEST_SUPERVISOR.id));
    const st8 = (await (await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)).json()) as { isOverdue: boolean; balanceHidden: boolean };
    expect(st8.isOverdue).toBe(true);
    expect(st8.balanceHidden).toBe(true);

    // Pending handover blocks count when ON
    const hId = ((await (await app.request('/api/admin/handovers', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, siteId: TEST_SITE.id, amountPaise: 100_000, mode: 'cash', handoverDate: today }),
    }, env)).json()) as { handover: { id: string } }).handover.id;
    const stHandover = (await (await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)).json()) as { hasPendingHandover: boolean };
    expect(stHandover.hasPendingHandover).toBe(true);
    expect((await app.request('/api/ledger/cash-counts', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ countedPaise: 0 }),
    }, env)).status).toBe(409);

    // Confirm handover -> submit count with difference -> Daily Summary counts difference
    await app.request(`/api/ledger/handovers/${hId}/confirm`, { method: 'POST', headers: { Cookie: supCookie } }, env);
    expect((await app.request('/api/ledger/cash-counts', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: supCookie }, body: JSON.stringify({ countedPaise: 90_000 }),
    }, env)).status).toBe(201);

    const sumOn = (await (await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)).json()) as {
      pending: { cashCountDifferencesCount: number };
    };
    expect(sumOn.pending.cashCountDifferencesCount).toBe(1);

    // Switch OFF -> history stays visible to Owner, Daily Summary drops difference count
    expect((await app.request(`/api/admin/users/${TEST_SUPERVISOR.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: JSON.stringify({ cashCountsEnabled: false }),
    }, env)).status).toBe(200);
    const savedCounts = await db.select().from(cashCounts).where(eq(cashCounts.supervisorId, TEST_SUPERVISOR.id));
    expect(savedCounts.length).toBe(1);
    const adminCounts = (await (await app.request('/api/admin/cash-counts', { headers: { Cookie: ownerCookie } }, env)).json()) as { counts: Array<{ supervisorId: string }> };
    expect(adminCounts.counts.some((c) => c.supervisorId === TEST_SUPERVISOR.id)).toBe(true);
    const sumOff = (await (await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)).json()) as {
      pending: { cashCountDifferencesCount: number; overdueCountsCount: number };
    };
    expect(sumOff.pending.cashCountDifferencesCount).toBe(0);
    expect(sumOff.pending.overdueCountsCount).toBe(0);

    // Verify audit entries recorded before/after cashCountStartAt
    const logs = await db.select().from(auditLogs).where(eq(auditLogs.entityId, TEST_SUPERVISOR.id));
    const parsed = logs.map((l) => ({
      before: l.beforeJson ? JSON.parse(l.beforeJson) : null,
      after: l.afterJson ? JSON.parse(l.afterJson) : null,
    }));
    expect(parsed.some((p) => p.before?.cashCountStartAt === null && typeof p.after?.cashCountStartAt === 'number')).toBe(true);
    expect(parsed.some((p) => typeof p.before?.cashCountStartAt === 'number' && p.after?.cashCountStartAt === null)).toBe(true);
  });
});
