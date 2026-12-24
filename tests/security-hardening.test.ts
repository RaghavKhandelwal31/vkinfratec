import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import { getSessionSecret } from '../src/server/middleware/auth';
import type { AppDatabase, EnvBindings } from '../src/server/types';
import { createMemoryPg, createMemoryStorage } from './pg-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';

const FAKE_HTML_BYTES = new TextEncoder().encode('<script>alert(1)</script>not-an-image');
const REAL_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const REAL_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const REAL_WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

describe('Security review pass (Task 7)', () => {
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

  async function login(phone: string, pin: string) {
    const r = await app.request(
      'https://vkinfratec.com/api/auth/login',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin }) },
      env
    );
    return { setCookie: r.headers.get('set-cookie') ?? '', cookie: (r.headers.get('set-cookie') ?? '').split(';')[0]! };
  }

  it('requires SESSION_SECRET to be at least 32 characters', () => {
    expect(() => getSessionSecret({ SESSION_SECRET: 'short-20-chars-12345' })).toThrow(/32/);
    expect(getSessionSecret({ SESSION_SECRET: 'a'.repeat(32) })).toHaveLength(32);
  });

  it('sets HttpOnly, Secure, SameSite=Lax cookie on HTTPS login and ignores client-supplied role/supervisorId', async () => {
    const { setCookie, cookie } = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/Secure/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);

    // Client tries to spoof supervisorId to Owner when posting a transaction -> server binds signed-in user
    const txRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          supervisorId: TEST_OWNER.id,
          role: 'owner',
          type: 'paid',
          amountPaise: 1000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Spoof attempt',
        }),
      },
      env
    );
    expect(txRes.status).toBe(201);
    const tx = ((await txRes.json()) as { transaction: { supervisorId: string } }).transaction;
    expect(tx.supervisorId).toBe(TEST_SUPERVISOR.id);
  });

  it('rejects spoofed Content-Type uploads (magic bytes check) across ledger receipts, salary slips, and material photos, and sets nosniff on downloads', async () => {
    const owner = await login(TEST_OWNER.phone, TEST_OWNER.pin);
    const sup = await login(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // 1. Ledger receipt
    const txId = ((await (await app.request('/api/ledger/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sup.cookie },
      body: JSON.stringify({
        clientMutationId: crypto.randomUUID(),
        siteId: TEST_SITE.id,
        type: 'paid',
        amountPaise: 5000,
        mode: 'cash',
        txnDate: today,
        categoryId: 'cat_fuel',
        headId: 'hd_diesel',
        details: 'Receipt magic test',
      }),
    }, env)).json()) as { transaction: { id: string } }).transaction.id;

    expect((await app.request(`/api/ledger/transactions/${txId}/receipt`, {
      method: 'PUT',
      headers: { Cookie: sup.cookie, 'Content-Type': 'image/png' },
      body: FAKE_HTML_BYTES,
    }, env)).status).toBe(400);

    expect((await app.request(`/api/ledger/transactions/${txId}/receipt`, {
      method: 'PUT',
      headers: { Cookie: sup.cookie, 'Content-Type': 'image/webp' },
      body: REAL_WEBP,
    }, env)).status).toBe(200);

    const dlReceipt = await app.request(`/api/ledger/transactions/${txId}/receipt`, { headers: { Cookie: owner.cookie } }, env);
    expect(dlReceipt.headers.get('X-Content-Type-Options')).toBe('nosniff');

    // 2. Material photo
    const matId = ((await (await app.request('/api/ops/materials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sup.cookie },
      body: JSON.stringify({ siteId: TEST_SITE.id, entryDate: today, materialType: 'cement', direction: 'in', qtyNum: 10 }),
    }, env)).json()) as { entry: { id: string } }).entry.id;

    expect((await app.request(`/api/ops/materials/${matId}/photo`, {
      method: 'PUT',
      headers: { Cookie: sup.cookie, 'Content-Type': 'image/jpeg' },
      body: FAKE_HTML_BYTES,
    }, env)).status).toBe(400);

    expect((await app.request(`/api/ops/materials/${matId}/photo`, {
      method: 'PUT',
      headers: { Cookie: sup.cookie, 'Content-Type': 'image/jpeg' },
      body: REAL_JPEG,
    }, env)).status).toBe(200);

    const dlMat = await app.request(`/api/ops/materials/${matId}/photo`, { headers: { Cookie: owner.cookie } }, env);
    expect(dlMat.headers.get('X-Content-Type-Options')).toBe('nosniff');

    // 3. Salary proof + courier deposit slip
    const payeeId = ((await (await app.request('/api/salary/payees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ name: 'Magic Payee', note: '' }),
    }, env)).json()) as { payee: { id: string } }).payee.id;
    const salId = ((await (await app.request('/api/salary/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: owner.cookie },
      body: JSON.stringify({ payeeId, month: today.slice(0, 7), kind: 'salary', method: 'cash_courier', courierSupervisorId: TEST_SUPERVISOR.id, amountPaise: 10000, paymentDate: today }),
    }, env)).json()) as { payment: { id: string } }).payment.id;

    expect((await app.request(`/api/salary/payments/${salId}/proof`, {
      method: 'PUT',
      headers: { Cookie: owner.cookie, 'Content-Type': 'image/png' },
      body: FAKE_HTML_BYTES,
    }, env)).status).toBe(400);
    expect((await app.request(`/api/salary/payments/${salId}/proof`, {
      method: 'PUT',
      headers: { Cookie: owner.cookie, 'Content-Type': 'image/png' },
      body: REAL_PNG,
    }, env)).status).toBe(200);

    await app.request(`/api/salary/payments/${salId}/courier-confirm`, { method: 'POST', headers: { Cookie: sup.cookie } }, env);
    const fakeFd = new FormData();
    fakeFd.set('depositedAmountPaise', '10000');
    fakeFd.set('file', new Blob([FAKE_HTML_BYTES], { type: 'image/png' }), 'evil.png');
    expect((await app.request(`/api/salary/payments/${salId}/courier-deposit`, {
      method: 'POST',
      headers: { Cookie: sup.cookie },
      body: fakeFd,
    }, env)).status).toBe(400);

    const realFd = new FormData();
    realFd.set('depositedAmountPaise', '10000');
    realFd.set('file', new Blob([REAL_PNG], { type: 'image/png' }), 'slip.png');
    expect((await app.request(`/api/salary/payments/${salId}/courier-deposit`, {
      method: 'POST',
      headers: { Cookie: sup.cookie },
      body: realFd,
    }, env)).status).toBe(200);

    const dlSlip = await app.request(`/api/salary/payments/${salId}/deposit-slip`, { headers: { Cookie: owner.cookie } }, env);
    expect(dlSlip.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });
});
