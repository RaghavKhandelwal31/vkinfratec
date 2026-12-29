import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import { transactions } from '../src/server/db/schema';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

describe('Money from Vikram sir written by the supervisor', () => {
  let pg: PGlite;
  let db: AppDatabase;
  let env: EnvBindings;
  const app = createApp();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const mem = await createMemoryPg();
    pg = mem.client;
    db = mem.db;
    env = { DB: db, STORAGE: createMemoryStorage(), SESSION_SECRET: 'test-owner-money-secret-32-chars!!!!' };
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

  function moneyIn(amountPaise: number, extra: Record<string, unknown> = {}) {
    return {
      clientMutationId: crypto.randomUUID(),
      siteId: TEST_SITE.id,
      type: 'received',
      amountPaise,
      mode: 'cash',
      txnDate: today,
      categoryId: 'cat_party',
      headId: 'hd_transfer',
      details: '',
      ...extra,
    };
  }

  interface Summary {
    pending: { ownerMoneyToCheckCount: number; unverifiedClientMoneyCount: number };
    ownerMoneyToCheck: Array<{ id: string; supervisorName: string; amountPaise: number; similarHandoverDate: string | null }>;
  }

  async function summary(cookie: string): Promise<Summary> {
    const res = await call('GET', '/api/admin/daily-summary', cookie);
    expect(res.status).toBe(200);
    return (await res.json()) as Summary;
  }

  it('counts at once, waits for the owner tick, and stays apart from client money', async () => {
    const owner = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const sup = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    const res = await call('POST', '/api/ledger/transactions', sup, moneyIn(5_000_000, { receivedSource: 'owner_handover' }));
    expect(res.status).toBe(201);
    const id = ((await res.json()) as { transaction: { id: string } }).transaction.id;
    const row = (await db.select().from(transactions).where(eq(transactions.id, id)))[0]!;
    expect(row.receivedSource).toBe('owner_handover');
    expect(row.verificationStatus).toBe('unverified');
    expect(row.payerName).toBe(TEST_OWNER.name);

    // Counts in the supervisor's balance straight away
    const ledger = (await (await call('GET', '/api/ledger/transactions', sup)).json()) as { summary: { balancePaise: number } };
    expect(ledger.summary.balancePaise).toBe(5_000_000);

    // Client money keeps its own count
    expect((await call('POST', '/api/ledger/transactions', sup, moneyIn(100_000, { headId: 'hd_party_payment', payerName: 'Sharma Traders' }))).status).toBe(201);
    const s1 = await summary(owner);
    expect(s1.pending.ownerMoneyToCheckCount).toBe(1);
    expect(s1.pending.unverifiedClientMoneyCount).toBe(1);
    expect(s1.ownerMoneyToCheck.map((m) => [m.id, m.supervisorName, m.amountPaise])).toEqual([[id, TEST_SUPERVISOR.name, 5_000_000]]);

    // Only the owner can tick it
    expect((await call('POST', `/api/admin/transactions/${id}/verify`, sup)).status).toBe(403);
    expect((await call('POST', `/api/admin/transactions/${id}/verify`, owner)).status).toBe(200);
    const s2 = await summary(owner);
    expect(s2.pending.ownerMoneyToCheckCount).toBe(0);
    expect(s2.ownerMoneyToCheck).toEqual([]);
  });

  it('stops the same money being counted twice from either side', async () => {
    const owner = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const sup = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const handover = (amountPaise: number, extra: Record<string, unknown> = {}) => ({
      supervisorId: TEST_SUPERVISOR.id,
      siteId: TEST_SITE.id,
      amountPaise,
      mode: 'cash',
      handoverDate: today,
      note: '',
      ...extra,
    });

    // Supervisor wrote ₹20,000; Vikram sir then tries to enter the same handover
    expect((await call('POST', '/api/ledger/transactions', sup, moneyIn(2_000_000, { receivedSource: 'owner' }))).status).toBe(201);
    const dup = await call('POST', '/api/admin/handovers', owner, handover(2_000_000));
    expect(dup.status).toBe(409);
    const dupBody = (await dup.json()) as { code: string; matches: Array<{ amountPaise: number; txnDate: string }> };
    expect(dupBody.code).toBe('POSSIBLE_DUPLICATE');
    expect(dupBody.matches).toEqual([expect.objectContaining({ amountPaise: 2_000_000, txnDate: today })]);
    // A different amount, or "this is different money", goes through
    expect((await call('POST', '/api/admin/handovers', owner, handover(700_000))).status).toBe(201);
    expect((await call('POST', '/api/admin/handovers', owner, handover(2_000_000, { allowPossibleDuplicate: true }))).status).toBe(201);
    // The list warns about the look-alike handover
    const s = await summary(owner);
    expect(s.ownerMoneyToCheck[0]?.similarHandoverDate).toBe(today);

    // Vikram sir's ₹7,000 handover is waiting: the supervisor must confirm it, not write it again
    const waiting = await call('POST', '/api/ledger/transactions', sup, moneyIn(700_000, { receivedSource: 'owner_handover' }));
    expect(waiting.status).toBe(409);
    expect(((await waiting.json()) as { code: string }).code).toBe('HANDOVER_WAITING');
    expect((await call('POST', '/api/ledger/transactions', sup, moneyIn(800_000, { receivedSource: 'owner_handover' }))).status).toBe(201);
  });
});
