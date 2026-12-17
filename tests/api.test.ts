import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import type { EnvBindings } from '../src/server/types';
import { hashPin, signSessionToken, verifyPin, verifySessionToken } from '../src/server/lib/crypto';
import { createMemoryD1, INITIAL_SCHEMA_SQL } from './d1-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SUPERVISOR } from './fixtures';
import {
  assertNoEnvPin,
  buildFirstOwnerInsertSql,
  buildWranglerD1Args,
  createOwnerRecord,
  extractWranglerError,
  parseOwnerCliArgs,
} from '../scripts/create-owner';

function createMemoryR2(): R2Bucket {
  const store = new Map<string, { data: ArrayBuffer; contentType: string }>();
  return {
    async put(key: string, value: ArrayBuffer | string, opts?: R2PutOptions) {
      const data =
        typeof value === 'string' ? new TextEncoder().encode(value).buffer : value;
      store.set(key, {
        data,
        contentType: opts?.httpMetadata && 'contentType' in opts.httpMetadata
          ? (opts.httpMetadata.contentType ?? 'application/octet-stream')
          : 'application/octet-stream',
      });
      return null as unknown as R2Object;
    },
    async get(key: string) {
      const hit = store.get(key);
      if (!hit) return null;
      return {
        body: new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(new Uint8Array(hit.data));
            ctrl.close();
          },
        }),
        httpMetadata: { contentType: hit.contentType },
      } as unknown as R2ObjectBody;
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        store.delete(k);
      }
    },
  } as unknown as R2Bucket;
}

describe('crypto helpers', () => {
  it('hashes and verifies 4-digit PINs with PBKDF2', async () => {
    const { hash, salt } = await hashPin('4829');
    expect(await verifyPin('4829', salt, hash)).toBe(true);
    expect(await verifyPin('0000', salt, hash)).toBe(false);
  });

  it('signs and verifies HMAC session tokens with expiry', async () => {
    const secret = 'test-secret-at-least-32-chars-long!';
    const token = await signSessionToken(
      { sub: 'u1', name: 'Ramesh', phone: '9876543210', role: 'supervisor' },
      secret,
      1000
    );
    expect(await verifySessionToken(token, secret, 1010)).toMatchObject({ sub: 'u1' });
    expect(await verifySessionToken(token, 'wrong-secret-32-chars-long-1234', 1010)).toBeNull();
    expect(await verifySessionToken(token, secret, 1000 + 60 * 60 * 24 * 15)).toBeNull();
  });
});

describe('API integration', () => {
  let db: D1Database;
  let env: EnvBindings;
  const app = createApp();

  beforeEach(async () => {
    db = createMemoryD1();
    await db.exec(INITIAL_SCHEMA_SQL);
    env = {
      DB: db,
      RECEIPTS: createMemoryR2(),
      ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
      SESSION_SECRET: 'test-secret-at-least-32-chars-long!',
    };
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
    const cookie = res.headers.get('set-cookie') ?? '';
    return cookie.split(';')[0]!;
  }

  it('does not auto-create default accounts on an empty database', async () => {
    for (const creds of [
      { phone: '9999999999', pin: '1234' },
      { phone: '9876543210', pin: '1111' },
    ]) {
      const res = await app.request(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(creds),
        },
        env
      );
      expect(res.status).toBe(401);
    }

    const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM users').first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(0);
  });

  it('locks PIN after 5 wrong attempts and rejects unauthenticated requests', async () => {
    await seedTestFixtures(db);
    const unauth = await app.request('/api/ledger/bootstrap', {}, env);
    expect(unauth.status).toBe(401);

    for (let i = 0; i < 5; i += 1) {
      const bad = await app.request(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: '9999' }),
        },
        env
      );
      expect(bad.status).toBe(401);
    }

    const locked = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: TEST_SUPERVISOR.pin }),
      },
      env
    );
    expect(locked.status).toBe(423);
  });

  it('blocks parallel lockout bypass across 40 concurrent wrong PINs and rejects correct PIN while locked', async () => {
    await seedTestFixtures(db);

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

    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 423)).toHaveLength(35);

    const row = await db
      .prepare('SELECT failed_attempts, locked_until FROM users WHERE id = ?')
      .bind(TEST_SUPERVISOR.id)
      .first<{ failed_attempts: number; locked_until: number | null }>();
    expect(row?.failed_attempts).toBe(5);
    expect(row?.locked_until).toBeGreaterThan(Date.now());

    // Even correct PIN is rejected while locked, and counters stay intact
    const correctWhileLocked = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: TEST_SUPERVISOR.pin }),
      },
      env
    );
    expect(correctWhileLocked.status).toBe(423);
  });

  it('grants a fresh 5-attempt window after lock expiry and resets counter on correct PIN', async () => {
    await seedTestFixtures(db);

    // Put user into an expired lock (5 prior failures, locked_until in the past)
    await db
      .prepare('UPDATE users SET failed_attempts = 5, locked_until = ? WHERE id = ?')
      .bind(Date.now() - 1_000, TEST_SUPERVISOR.id)
      .run();

    // First 4 wrong PINs after expiry must be 401 and must NOT immediately re-lock
    for (let i = 1; i <= 4; i += 1) {
      const bad = await app.request(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: '9999' }),
        },
        env
      );
      expect(bad.status).toBe(401);
      const state = await db
        .prepare('SELECT failed_attempts, locked_until FROM users WHERE id = ?')
        .bind(TEST_SUPERVISOR.id)
        .first<{ failed_attempts: number; locked_until: number | null }>();
      expect(state?.failed_attempts).toBe(i);
      expect(state?.locked_until).toBeNull();
    }

    // 5th try with the correct PIN must succeed and reset failed_attempts to 0
    const fifthGood = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: TEST_SUPERVISOR.pin }),
      },
      env
    );
    expect(fifthGood.status).toBe(200);

    const afterReset = await db
      .prepare('SELECT failed_attempts, locked_until FROM users WHERE id = ?')
      .bind(TEST_SUPERVISOR.id)
      .first<{ failed_attempts: number; locked_until: number | null }>();
    expect(afterReset?.failed_attempts).toBe(0);
    expect(afterReset?.locked_until).toBeNull();

    // Full 5 wrong attempts allowed again after reset; 6th rejects even correct PIN
    for (let i = 0; i < 5; i += 1) {
      const bad = await app.request(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: '9999' }),
        },
        env
      );
      expect(bad.status).toBe(401);
    }
    const lockedAgain = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: TEST_SUPERVISOR.pin }),
      },
      env
    );
    expect(lockedAgain.status).toBe(423);
  });

  it('records transactions idempotently, attaches receipt, edits, and exports CSV safely', async () => {
    await seedTestFixtures(db);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const mutationId = crypto.randomUUID();

    // First POST creates
    const createRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: mutationId,
          siteId: 'site_1',
          type: 'paid',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: '2026-12-30',
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'CG07AB1234',
        }),
      },
      env
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { transaction: { id: string } };

    // Retry with same clientMutationId returns 200 idempotently (no duplicate)
    const retryRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: mutationId,
          siteId: 'site_1',
          type: 'paid',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: '2026-12-30',
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'CG07AB1234',
        }),
      },
      env
    );
    expect(retryRes.status).toBe(200);
    const retried = (await retryRes.json()) as { idempotent: boolean; transaction: { id: string } };
    expect(retried.idempotent).toBe(true);
    expect(retried.transaction.id).toBe(created.transaction.id);

    // Receipt upload to R2 & fetch back
    const receiptRes = await app.request(
      `/api/ledger/transactions/${created.transaction.id}/receipt`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg', Cookie: supCookie },
        body: new Uint8Array([1, 2, 3, 4]),
      },
      env
    );
    expect(receiptRes.status).toBe(200);

    // Supervisor blocked from Owner admin routes
    const forbiddenAdmin = await app.request(
      '/api/admin/overview',
      { headers: { Cookie: supCookie } },
      env
    );
    expect(forbiddenAdmin.status).toBe(403);

    // Owner logs in, views ledger and exports CSV
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const listRes = await app.request(
      '/api/ledger/transactions',
      { headers: { Cookie: ownerCookie } },
      env
    );
    const listJson = (await listRes.json()) as {
      summary: { count: number; paidPaise: number };
    };
    expect(listJson.summary.count).toBe(1);
    expect(listJson.summary.paidPaise).toBe(100_000);

    const csvRes = await app.request(
      '/api/admin/export.csv',
      { headers: { Cookie: ownerCookie } },
      env
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain('CG07AB1234');
    expect(csvText).toContain('1000.00');

    // Session endpoint returns 200 user:null when unauthenticated and user when authenticated
    const anonSess = await app.request('/api/auth/session', {}, env);
    expect(anonSess.status).toBe(200);
    expect(await anonSess.json()).toEqual({ user: null });

    // Owner updates supervisor site assignments via PATCH /api/admin/users/:id
    const patchSites = await app.request(
      '/api/admin/users/usr_sup_1',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ siteIds: ['site_1'] }),
      },
      env
    );
    expect(patchSites.status).toBe(200);

    const overviewRes = await app.request(
      '/api/admin/overview',
      { headers: { Cookie: ownerCookie } },
      env
    );
    expect(overviewRes.status).toBe(200);
    const overviewJson = (await overviewRes.json()) as {
      users: Array<{ id: string; siteIds: string[] }>;
      sites: Array<{ id: string }>;
      categories: Array<{ id: string }>;
      heads: Array<{ id: string }>;
      auditLogs: Array<{ id: string }>;
    };
    expect(overviewJson.users.find((u) => u.id === 'usr_sup_1')?.siteIds).toEqual(['site_1']);
    expect(overviewJson.categories.length).toBe(5);
    expect(overviewJson.heads.length).toBe(15);
    expect(overviewJson.auditLogs.length).toBeGreaterThanOrEqual(2);

    // Deleting supervisor or site with existing transactions is blocked (409)
    const delUsedSup = await app.request(
      '/api/admin/users/usr_sup_1',
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(delUsedSup.status).toBe(409);

    const delUsedSite = await app.request(
      '/api/admin/sites/site_1',
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(delUsedSite.status).toBe(409);

    // Unused supervisor and unused site can be cleanly deleted
    const createTempSite = await app.request(
      '/api/admin/sites',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Temp Site', code: 'TMP-1' }),
      },
      env
    );
    expect(createTempSite.status).toBe(201);
    const { id: tempSiteId } = (await createTempSite.json()) as { id: string };

    const createTempSup = await app.request(
      '/api/admin/users',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          name: 'Temp Sup',
          phone: '9123456789',
          pin: '2222',
          role: 'supervisor',
          siteIds: [tempSiteId],
        }),
      },
      env
    );
    expect(createTempSup.status).toBe(201);
    const { id: tempSupId } = (await createTempSup.json()) as { id: string };

    const delTempSup = await app.request(
      `/api/admin/users/${tempSupId}`,
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(delTempSup.status).toBe(200);

    const delTempSite = await app.request(
      `/api/admin/sites/${tempSiteId}`,
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(delTempSite.status).toBe(200);

    // Owner can rename site & update code
    const renameSite = await app.request(
      '/api/admin/sites/site_1',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'NH-53 Expanded', code: 'DRG-99' }),
      },
      env
    );
    expect(renameSite.status).toBe(200);

    // Supervisor cannot delete transactions (403); Owner can edit and delete any transaction
    const supDelTxn = await app.request(
      `/api/ledger/transactions/${created.transaction.id}`,
      { method: 'DELETE', headers: { Cookie: supCookie } },
      env
    );
    expect(supDelTxn.status).toBe(403);

    const ownerEditTxn = await app.request(
      `/api/ledger/transactions/${created.transaction.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          siteId: 'site_1',
          type: 'paid',
          amountPaise: 150_000,
          mode: 'upi',
          txnDate: '2026-12-30',
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'CG07AB1234 updated',
        }),
      },
      env
    );
    expect(ownerEditTxn.status).toBe(200);

    const ownerDelTxn = await app.request(
      `/api/ledger/transactions/${created.transaction.id}`,
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(ownerDelTxn.status).toBe(200);

    // After deleting transaction, supervisor can be force-deleted cleanly (preserving audit log)
    const forceDelSup = await app.request(
      '/api/admin/users/usr_sup_1?force=true',
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(forceDelSup.status).toBe(200);
  });

  it('creates first Owner securely via CLI helpers without touching categories/heads or exposing PIN', async () => {
    expect(parseOwnerCliArgs([])).toEqual({ target: 'local', help: false });
    expect(parseOwnerCliArgs(['--remote'])).toEqual({ target: 'remote', help: false });
    expect(() => parseOwnerCliArgs(['--pin', '4321'])).toThrow(/command arguments/i);
    expect(() => parseOwnerCliArgs(['-p', '4321'])).toThrow(/command arguments/i);
    expect(() => parseOwnerCliArgs(['--local', '--remote'])).toThrow(/both/i);

    expect(() => assertNoEnvPin({ OWNER_PIN: '4321' })).toThrow(/OWNER_PIN/);
    expect(() => assertNoEnvPin({ PIN: '4321' })).toThrow(/PIN/);
    expect(() => assertNoEnvPin({})).not.toThrow();

    expect(buildWranglerD1Args('local', { file: '/tmp/o.sql' })).toContain('--local');
    expect(buildWranglerD1Args('remote', { file: '/tmp/o.sql' })).toContain('--remote');
    expect(
      extractWranglerError({
        stdout: JSON.stringify({ error: { text: 'no such table: users: SQLITE_ERROR' } }),
        stderr: '',
      })
    ).toContain('no such table: users');

    const chosenPin = '7391';
    const chosenPhone = '9811223344';
    const record = await createOwnerRecord({
      name: "Vikas 'Owner' Kumar",
      phone: `+91 ${chosenPhone}`,
      pin: chosenPin,
      now: 1_700_000_000_000,
    });
    expect(record.phone).toBe(chosenPhone);
    expect(JSON.stringify(record)).not.toContain(chosenPin);

    const sql = buildFirstOwnerInsertSql(record);
    expect(sql).not.toContain(chosenPin);
    expect(sql).not.toContain('categories');
    expect(sql).not.toContain('heads');

    await db.exec(sql);

    // Owner can now log in with chosen phone & PIN
    const cookie = await loginCookie(chosenPhone, chosenPin);
    expect(cookie).toContain('vk_session=');

    // Second owner insert is ignored because an owner already exists
    const secondRecord = await createOwnerRecord({
      name: 'Duplicate Owner',
      phone: '9822334455',
      pin: '8462',
    });
    await db.exec(buildFirstOwnerInsertSql(secondRecord));
    const ownerCnt = await db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'owner'")
      .first<{ cnt: number }>();
    expect(ownerCnt?.cnt).toBe(1);
  });
});
