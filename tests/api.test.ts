import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/index';
import type { EnvBindings } from '../src/server/types';
import { hashPin, signSessionToken, verifyPin, verifySessionToken } from '../src/server/lib/crypto';
import { createMemoryD1, INITIAL_SCHEMA_SQL } from './d1-shim';
import { seedTestFixtures, TEST_OWNER, TEST_SITE, TEST_SUPERVISOR } from './fixtures';
import {
  assertNoEnvPin,
  buildFirstOwnerInsertSql,
  buildOwnerResetPinSql,
  buildWranglerD1Args,
  createOwnerPinResetRecord,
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

  it('signs and verifies HMAC session tokens with 400-day expiry', async () => {
    const secret = 'test-secret-at-least-32-chars-long!';
    const token = await signSessionToken(
      { sub: 'u1', name: 'Ramesh', phone: '9876543210', role: 'supervisor' },
      secret,
      1000
    );
    expect(await verifySessionToken(token, secret, 1010)).toMatchObject({ sub: 'u1' });
    // Still valid after 15 days (400-day TTL)
    expect(await verifySessionToken(token, secret, 1000 + 60 * 60 * 24 * 15)).toMatchObject({ sub: 'u1' });
    expect(await verifySessionToken(token, 'wrong-secret-32-chars-long-1234', 1010)).toBeNull();
    expect(await verifySessionToken(token, secret, 1000 + 60 * 60 * 24 * 401)).toBeNull();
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
    expect(ownerDelTxn.status).toBe(403);

    const ownerCancelTxn = await app.request(
      `/api/ledger/transactions/${created.transaction.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Entered twice by mistake' }),
      },
      env
    );
    expect(ownerCancelTxn.status).toBe(200);

    // Even after cancelling their transaction, supervisor with audit history cannot be deleted (even with ?force=true)
    const delSupWithAudit = await app.request(
      '/api/admin/users/usr_sup_1?force=true',
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(delSupWithAudit.status).toBe(409);
    const delSupAuditBody = (await delSupWithAudit.json()) as { error: string; canDisable?: boolean };
    expect(delSupAuditBody.canDisable).toBe(true);
    expect(delSupAuditBody.error).toMatch(/disable/i);
    expect(delSupAuditBody.error).toMatch(/ऑडिट|बंद/);

    const supAuditRows = await db
      .prepare('SELECT COUNT(*) AS cnt FROM audit_logs WHERE actor_id = ?')
      .bind('usr_sup_1')
      .first<{ cnt: number }>();
    expect(supAuditRows?.cnt).toBeGreaterThanOrEqual(2);
  });

  it('refuses permanent deletion of supervisor or site with transactions even with ?force=true, leaves data untouched, and offers disable in EN and HI', async () => {
    await seedTestFixtures(db);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);

    // Create a real transaction under usr_sup_1 and site_1
    const createRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: 'site_1',
          type: 'paid',
          amountPaise: 75_000,
          mode: 'cash',
          txnDate: '2026-12-17',
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'History protected txn',
        }),
      },
      env
    );
    expect(createRes.status).toBe(201);

    const txnBefore = await db.prepare('SELECT COUNT(*) AS cnt FROM transactions').first<{ cnt: number }>();
    const auditBefore = await db
      .prepare('SELECT id, actor_id FROM audit_logs ORDER BY created_at ASC')
      .all<{ id: string; actor_id: string }>();

    // Force-deleting supervisor with transactions must return 409, bilingual error, canDisable: true
    const forceDelSup = await app.request(
      '/api/admin/users/usr_sup_1?force=true',
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(forceDelSup.status).toBe(409);
    const supErr = (await forceDelSup.json()) as { error: string; canDisable?: boolean };
    expect(supErr.canDisable).toBe(true);
    expect(supErr.error).toMatch(/disable/i);
    expect(supErr.error).toMatch(/लेन-देन|बंद/);

    // Force-deleting site with transactions must return 409, bilingual error, canDisable: true
    const forceDelSite = await app.request(
      '/api/admin/sites/site_1?force=true',
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect(forceDelSite.status).toBe(409);
    const siteErr = (await forceDelSite.json()) as { error: string; canDisable?: boolean };
    expect(siteErr.canDisable).toBe(true);
    expect(siteErr.error).toMatch(/disable/i);
    expect(siteErr.error).toMatch(/लेन-देन|बंद/);

    // Transactions and audit_logs (including actor_id) must be completely unchanged
    const txnAfter = await db.prepare('SELECT COUNT(*) AS cnt FROM transactions').first<{ cnt: number }>();
    const auditAfter = await db
      .prepare('SELECT id, actor_id FROM audit_logs ORDER BY created_at ASC')
      .all<{ id: string; actor_id: string }>();
    expect(txnAfter?.cnt).toBe(txnBefore?.cnt);
    expect(auditAfter.results).toEqual(auditBefore.results);
    expect(auditAfter.results.some((a) => a.actor_id === 'usr_sup_1')).toBe(true);

    // Owner can still disable both supervisor and site cleanly
    const disableSup = await app.request(
      '/api/admin/users/usr_sup_1',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ isActive: false }),
      },
      env
    );
    expect(disableSup.status).toBe(200);

    const disableSite = await app.request(
      '/api/admin/sites/site_1',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ isActive: false }),
      },
      env
    );
    expect(disableSite.status).toBe(200);
  });

  it('creates first Owner securely via CLI helpers without touching categories/heads or exposing PIN', async () => {
    expect(parseOwnerCliArgs([])).toEqual({ target: 'local', help: false, resetPin: false });
    expect(parseOwnerCliArgs(['--remote'])).toEqual({ target: 'remote', help: false, resetPin: false });
    expect(parseOwnerCliArgs(['--reset-pin'])).toEqual({ target: 'local', help: false, resetPin: true });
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

    // Owner PIN reset helper updates hash/salt, clears lockouts, increments session_version, without logging PIN
    const nextPin = '9182';
    const resetRec = await createOwnerPinResetRecord({ phone: chosenPhone, pin: nextPin });
    expect(JSON.stringify(resetRec)).not.toContain(nextPin);
    const resetSql = buildOwnerResetPinSql(resetRec);
    expect(resetSql).not.toContain(nextPin);
    await db.exec(resetSql);

    // Old session cookie invalidated, old PIN fails, new PIN logs in
    expect(
      (await app.request('/api/ledger/bootstrap', { headers: { Cookie: cookie } }, env)).status
    ).toBe(401);
    const newCookie = await loginCookie(chosenPhone, nextPin);
    expect(newCookie).toContain('vk_session=');
  });

  it('preserves duplicate column names in d1-shim raw() JOIN queries', async () => {
    await seedTestFixtures(db);
    const rows = await db
      .prepare(
        'SELECT u.id, s.id FROM users u JOIN supervisor_sites ss ON ss.supervisor_id = u.id JOIN sites s ON s.id = ss.site_id'
      )
      .raw<[string, string]>();
    expect(rows).toEqual([[TEST_SUPERVISOR.id, 'site_1']]);
  });

  it('computes SQL totals, server search with escaped wildcards, truncation metadata, and CSV parity over >500 entries including Hindi search', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const { hash: sup2Hash, salt: sup2Salt } = await hashPin('6789');

    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, failed_attempts, locked_until, is_active, created_at)
         VALUES ('usr_sup_2', 'Suresh Patel', '9800000002', ?, ?, 'supervisor', 0, NULL, 1, ?)`
      )
      .bind(sup2Hash, sup2Salt, now)
      .run();
    await db
      .prepare(`INSERT INTO sites (id, name, code, is_active, created_at) VALUES ('site_2', 'Raipur Bypass', 'RPR-2', 1, ?)`)
      .bind(now)
      .run();

    // Seed 520 entries:
    // - 300 older (rank > 200): usr_sup_2 / site_2 / received 50_000 / hd_petrol ('पेट्रोल') / 'plain entry'
    // - 10 older (rank > 200): usr_sup_1 / site_1 / paid 20_000 / hd_maintenance / '100% tank' (literal %)
    // - 10 older (rank > 200): usr_sup_1 / site_1 / paid 30_000 / hd_maintenance / 'pump_check' (literal _)
    // - 200 newest (latest 200 returned by default): usr_sup_1 / site_1 / paid 10_000 / hd_diesel ('डीज़ल') / 'latest diesel'
    const stmt = db.prepare(
      `INSERT INTO transactions
       (id, client_mutation_id, supervisor_id, site_id, type, amount_paise, mode, txn_date, category_id, head_id, details, receipt_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    );

    const inserts: Array<{
      id: string;
      supId: string;
      siteId: string;
      type: 'received' | 'paid';
      amount: number;
      mode: 'cash' | 'upi';
      date: string;
      headId: string;
      details: string;
      ts: number;
    }> = [];

    for (let i = 0; i < 300; i += 1) {
      inserts.push({
        id: `txn_old_pet_${i}`,
        supId: 'usr_sup_2',
        siteId: 'site_2',
        type: 'received',
        amount: 50_000,
        mode: 'bank' as unknown as 'cash',
        date: '2026-12-01',
        headId: 'hd_petrol',
        details: 'plain fill',
        ts: 1_700_000_000_000 + i,
      });
    }
    for (let i = 0; i < 10; i += 1) {
      inserts.push({
        id: `txn_old_pct_${i}`,
        supId: TEST_SUPERVISOR.id,
        siteId: 'site_1',
        type: 'paid',
        amount: 20_000,
        mode: 'upi',
        date: '2026-12-05',
        headId: 'hd_maintenance',
        details: '100% tank work',
        ts: 1_700_000_100_000 + i,
      });
    }
    for (let i = 0; i < 10; i += 1) {
      inserts.push({
        id: `txn_old_und_${i}`,
        supId: TEST_SUPERVISOR.id,
        siteId: 'site_1',
        type: 'paid',
        amount: 30_000,
        mode: 'upi',
        date: '2026-12-06',
        headId: 'hd_maintenance',
        details: 'pump_check repair',
        ts: 1_700_000_200_000 + i,
      });
    }
    for (let i = 0; i < 200; i += 1) {
      inserts.push({
        id: `txn_new_dsl_${i}`,
        supId: TEST_SUPERVISOR.id,
        siteId: 'site_1',
        type: 'paid',
        amount: 10_000,
        mode: 'cash',
        date: '2026-12-20',
        headId: 'hd_diesel',
        details: 'latest diesel',
        ts: 1_700_000_300_000 + i,
      });
    }

    for (const row of inserts) {
      await stmt
        .bind(
          row.id,
          crypto.randomUUID(),
          row.supId,
          row.siteId,
          row.type,
          row.amount,
          row.mode,
          row.date,
          'cat_fuel',
          row.headId,
          row.details,
          row.ts,
          row.ts
        )
        .run();
    }

    const expectedAllReceived = 300 * 50_000;
    const expectedAllPaid = 10 * 20_000 + 10 * 30_000 + 200 * 10_000;

    type LedgerPayload = {
      transactions: Array<{ id: string; details: string }>;
      summary: { receivedPaise: number; paidPaise: number; balancePaise: number; count: number };
      totalCount?: number;
      isTruncated?: boolean;
      bySupervisor: Array<{
        supervisorId: string;
        receivedPaise: number;
        paidPaise: number;
        count: number;
      }>;
      bySite: Array<{ siteId: string; receivedPaise: number; paidPaise: number; count: number }>;
    };

    const parseCsvTotals = (csvText: string) => {
      const clean = csvText.replace(/^\uFEFF/, '');
      const lines = clean.split(/\r?\n/).filter((l) => l.length > 0);
      const parseLine = (line: string): string[] => {
        const cols: string[] = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i += 1) {
          const ch = line[i]!;
          if (inQuotes) {
            if (ch === '"' && line[i + 1] === '"') {
              cur += '"';
              i += 1;
            } else if (ch === '"') {
              inQuotes = false;
            } else {
              cur += ch;
            }
          } else if (ch === '"') {
            inQuotes = true;
          } else if (ch === ',') {
            cols.push(cur);
            cur = '';
          } else {
            cur += ch;
          }
        }
        cols.push(cur);
        return cols;
      };

      const dataLines = lines.slice(1); // skip header
      let receivedPaise = 0;
      let paidPaise = 0;
      for (const line of dataLines) {
        const cols = parseLine(line);
        receivedPaise += Math.round(Number(cols[4] ?? 0) * 100);
        paidPaise += Math.round(Number(cols[5] ?? 0) * 100);
      }
      return {
        count: dataLines.length,
        receivedPaise,
        paidPaise,
        balancePaise: receivedPaise - paidPaise,
      };
    };

    const fetchScreenAndCsv = async (qs: string) => {
      const suffix = qs ? `?${qs}` : '';
      const [screenRes, csvRes] = await Promise.all([
        app.request(`/api/ledger/transactions${suffix}`, { headers: { Cookie: ownerCookie } }, env),
        app.request(`/api/admin/export.csv${suffix}`, { headers: { Cookie: ownerCookie } }, env),
      ]);
      expect(screenRes.status).toBe(200);
      expect(csvRes.status).toBe(200);
      const screen = (await screenRes.json()) as LedgerPayload;
      const csvTotals = parseCsvTotals(await csvRes.text());
      return { screen, csvTotals };
    };

    // 1. Default 520 entries: list shows latest 200, totals/breakdowns cover ALL 520, matches CSV
    const all = await fetchScreenAndCsv('');
    expect(all.screen.transactions).toHaveLength(200);
    expect(all.screen.isTruncated).toBe(true);
    expect(all.screen.totalCount).toBe(520);
    expect(all.screen.summary).toEqual({
      receivedPaise: expectedAllReceived,
      paidPaise: expectedAllPaid,
      balancePaise: expectedAllReceived - expectedAllPaid,
      count: 520,
    });
    expect(all.screen.bySupervisor.find((s) => s.supervisorId === 'usr_sup_2')).toMatchObject({
      receivedPaise: expectedAllReceived,
      paidPaise: 0,
      count: 300,
    });
    expect(all.screen.bySite.find((s) => s.siteId === 'site_2')).toMatchObject({
      receivedPaise: expectedAllReceived,
      paidPaise: 0,
      count: 300,
    });
    expect(all.csvTotals).toEqual(all.screen.summary);

    // 2. Server text search covers rows beyond latest 200, including Hindi head search, and CSV matches screen
    const hindiSearch = await fetchScreenAndCsv(`q=${encodeURIComponent('पेट्रोल')}`);
    expect(hindiSearch.screen.summary).toEqual({
      receivedPaise: expectedAllReceived,
      paidPaise: 0,
      balancePaise: expectedAllReceived,
      count: 300,
    });
    expect(hindiSearch.screen.transactions).toHaveLength(200);
    expect(hindiSearch.screen.isTruncated).toBe(true);
    expect(hindiSearch.csvTotals).toEqual(hindiSearch.screen.summary);

    const hindiFiltered = await fetchScreenAndCsv(
      `siteId=site_1&type=paid&q=${encodeURIComponent('डीज़ल')}`
    );
    expect(hindiFiltered.screen.summary.count).toBe(200);
    expect(hindiFiltered.screen.summary.paidPaise).toBe(200 * 10_000);
    expect(hindiFiltered.screen.isTruncated).toBe(false);
    expect(hindiFiltered.csvTotals).toEqual(hindiFiltered.screen.summary);

    // 3. Search escapes SQL LIKE wildcards % and _ cleanly
    const pctSearch = await fetchScreenAndCsv(`q=${encodeURIComponent('%')}`);
    expect(pctSearch.screen.summary).toEqual({
      receivedPaise: 0,
      paidPaise: 10 * 20_000,
      balancePaise: -(10 * 20_000),
      count: 10,
    });
    expect(pctSearch.csvTotals).toEqual(pctSearch.screen.summary);

    const undSearch = await fetchScreenAndCsv(`q=${encodeURIComponent('_')}`);
    expect(undSearch.screen.summary).toEqual({
      receivedPaise: 0,
      paidPaise: 10 * 30_000,
      balancePaise: -(10 * 30_000),
      count: 10,
    });
    expect(undSearch.csvTotals).toEqual(undSearch.screen.summary);

    // 4. Long searches (>50-byte Hindi and >60-char English) work without D1's LIKE limit on screen & CSV
    const longHindiText = 'हाईवे निर्माण कार्य मशीनरी डीजल और मरम्मत भुगतान विवरण';
    expect(Buffer.byteLength(longHindiText, 'utf8')).toBeGreaterThan(50);

    const longEnglishText =
      'Long_English_Search_Phrase_Exceeding_Sixty_Characters_With_100%_Match_Target';
    expect(longEnglishText.length).toBeGreaterThan(60);

    await stmt
      .bind(
        'txn_long_hi_1',
        crypto.randomUUID(),
        TEST_SUPERVISOR.id,
        'site_1',
        'paid',
        12_500,
        'cash',
        '2026-12-21',
        'cat_fuel',
        'hd_diesel',
        longHindiText,
        1_700_000_400_000,
        1_700_000_400_000
      )
      .run();

    await stmt
      .bind(
        'txn_long_en_1',
        crypto.randomUUID(),
        TEST_SUPERVISOR.id,
        'site_1',
        'received',
        45_000,
        'upi',
        '2026-12-22',
        'cat_fuel',
        'hd_petrol',
        longEnglishText,
        1_700_000_400_001,
        1_700_000_400_001
      )
      .run();

    const longHindiRes = await fetchScreenAndCsv(`q=${encodeURIComponent(longHindiText)}`);
    expect(longHindiRes.screen.summary).toEqual({
      receivedPaise: 0,
      paidPaise: 12_500,
      balancePaise: -12_500,
      count: 1,
    });
    expect(longHindiRes.screen.transactions.map((t) => t.id)).toEqual(['txn_long_hi_1']);
    expect(longHindiRes.csvTotals).toEqual(longHindiRes.screen.summary);

    // Query with differing ASCII case to verify lower() case-insensitivity on >60-char search
    const longEnglishRes = await fetchScreenAndCsv(
      `q=${encodeURIComponent(longEnglishText.toLowerCase())}`
    );
    expect(longEnglishRes.screen.summary).toEqual({
      receivedPaise: 45_000,
      paidPaise: 0,
      balancePaise: 45_000,
      count: 1,
    });
    expect(longEnglishRes.screen.transactions.map((t) => t.id)).toEqual(['txn_long_en_1']);
    expect(longEnglishRes.csvTotals).toEqual(longEnglishRes.screen.summary);
  });

  it('refuses transaction create and receipt upload when entryUserId does not match signed-in user without saving', async () => {
    await seedTestFixtures(db);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // 1. POST transaction with mismatched entryUserId -> refused (409 USER_MISMATCH), zero rows saved
    const badCreate = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          entryUserId: TEST_OWNER.id,
          siteId: 'site_1',
          type: 'paid',
          amountPaise: 25_000,
          mode: 'cash',
          txnDate: '2026-12-17',
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Mismatched user post',
        }),
      },
      env
    );
    expect(badCreate.status).toBe(409);
    expect(await badCreate.json()).toMatchObject({ code: 'USER_MISMATCH' });

    const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM transactions').first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(0);

    // 2. Valid create with matching entryUserId succeeds, then receipt PUT with mismatched X-Entry-User-Id refuses without saving
    const okCreate = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          entryUserId: TEST_SUPERVISOR.id,
          siteId: 'site_1',
          type: 'paid',
          amountPaise: 25_000,
          mode: 'cash',
          txnDate: '2026-12-17',
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Matched user post',
        }),
      },
      env
    );
    expect(okCreate.status).toBe(201);
    const created = (await okCreate.json()) as { transaction: { id: string } };

    const badReceipt = await app.request(
      `/api/ledger/transactions/${created.transaction.id}/receipt`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/jpeg',
          'X-Entry-User-Id': TEST_OWNER.id,
          Cookie: supCookie,
        },
        body: new Uint8Array([1, 2, 3, 4]),
      },
      env
    );
    expect(badReceipt.status).toBe(409);
    expect(await badReceipt.json()).toMatchObject({ code: 'USER_MISMATCH' });

    const txnRow = await db
      .prepare('SELECT receipt_key FROM transactions WHERE id = ?')
      .bind(created.transaction.id)
      .first<{ receipt_key: string | null }>();
    expect(txnRow?.receipt_key).toBeNull();
  });

  it('invalidates existing sessions on PIN reset and user disable, while accepting legacy tokens without sv', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Pre-deploy token without sv must still authenticate as version 0
    const legacyToken = await signSessionToken(
      {
        sub: TEST_SUPERVISOR.id,
        name: TEST_SUPERVISOR.name,
        phone: TEST_SUPERVISOR.phone,
        role: 'supervisor',
      },
      env.SESSION_SECRET!
    );
    const legacyBoot = await app.request(
      '/api/ledger/bootstrap',
      { headers: { Cookie: `vk_session=${legacyToken}` } },
      env
    );
    expect(legacyBoot.status).toBe(200);

    // Resetting PIN must immediately invalidate both current and legacy supervisor sessions
    const resetRes = await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}/reset-pin`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ pin: '8888' }),
      },
      env
    );
    expect(resetRes.status).toBe(200);

    expect(
      (await app.request('/api/ledger/bootstrap', { headers: { Cookie: supCookie } }, env)).status
    ).toBe(401);
    expect(
      (
        await app.request(
          '/api/ledger/bootstrap',
          { headers: { Cookie: `vk_session=${legacyToken}` } },
          env
        )
      ).status
    ).toBe(401);

    // Re-login with new PIN succeeds, and disabling user also increments session version permanently
    const freshCookie = await loginCookie(TEST_SUPERVISOR.phone, '8888');
    expect(
      (await app.request('/api/ledger/bootstrap', { headers: { Cookie: freshCookie } }, env)).status
    ).toBe(200);

    const disableRes = await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ isActive: false }),
      },
      env
    );
    expect(disableRes.status).toBe(200);
    expect(
      (await app.request('/api/ledger/bootstrap', { headers: { Cookie: freshCookie } }, env)).status
    ).toBe(401);

    // Even after re-enabling, the pre-disable session remains signed out
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ isActive: true }),
      },
      env
    );
    expect(
      (await app.request('/api/ledger/bootstrap', { headers: { Cookie: freshCookie } }, env)).status
    ).toBe(401);
  });

  it('escalates repeated lockouts (15m -> 1h -> 24h) and resets lockout_count on login, unlock, and PIN reset', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);

    const failFiveTimes = async () => {
      for (let i = 0; i < 5; i += 1) {
        const res = await app.request(
          '/api/auth/login',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: '9999' }),
          },
          env
        );
        expect(res.status).toBe(401);
      }
    };

    const getLockState = async () =>
      await db
        .prepare('SELECT failed_attempts, locked_until, lockout_count FROM users WHERE id = ?')
        .bind(TEST_SUPERVISOR.id)
        .first<{ failed_attempts: number; locked_until: number | null; lockout_count: number }>();

    // Lockout 1: 15 minutes
    const t1 = Date.now();
    await failFiveTimes();
    const s1 = await getLockState();
    expect(s1?.lockout_count).toBe(1);
    expect(s1!.locked_until! - t1).toBeGreaterThanOrEqual(14 * 60_000);
    expect(s1!.locked_until! - t1).toBeLessThanOrEqual(15 * 60_000 + 10_000);

    // Expire lock -> Lockout 2: 1 hour
    await db
      .prepare('UPDATE users SET locked_until = ? WHERE id = ?')
      .bind(Date.now() - 1_000, TEST_SUPERVISOR.id)
      .run();
    const t2 = Date.now();
    await failFiveTimes();
    const s2 = await getLockState();
    expect(s2?.lockout_count).toBe(2);
    expect(s2!.locked_until! - t2).toBeGreaterThanOrEqual(59 * 60_000);
    expect(s2!.locked_until! - t2).toBeLessThanOrEqual(60 * 60_000 + 10_000);

    // Expire lock -> Lockout 3: 24 hours
    await db
      .prepare('UPDATE users SET locked_until = ? WHERE id = ?')
      .bind(Date.now() - 1_000, TEST_SUPERVISOR.id)
      .run();
    const t3 = Date.now();
    await failFiveTimes();
    const s3 = await getLockState();
    expect(s3?.lockout_count).toBe(3);
    expect(s3!.locked_until! - t3).toBeGreaterThanOrEqual(23 * 60 * 60_000);
    expect(s3!.locked_until! - t3).toBeLessThanOrEqual(24 * 60 * 60_000 + 10_000);

    // 1. Owner unlock resets lockout_count to 0 -> next lock is 15 minutes again
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ unlock: true }),
      },
      env
    );
    expect(await getLockState()).toEqual({ failed_attempts: 0, locked_until: null, lockout_count: 0 });
    await failFiveTimes();
    expect((await getLockState())?.lockout_count).toBe(1);

    // 2. PIN reset resets lockout_count to 0
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}/reset-pin`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ pin: TEST_SUPERVISOR.pin }),
      },
      env
    );
    expect(await getLockState()).toEqual({ failed_attempts: 0, locked_until: null, lockout_count: 0 });

    // 3. Successful login after expiry resets lockout_count to 0
    await failFiveTimes();
    expect((await getLockState())?.lockout_count).toBe(1);
    await db
      .prepare('UPDATE users SET locked_until = ? WHERE id = ?')
      .bind(Date.now() - 1_000, TEST_SUPERVISOR.id)
      .run();
    await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    expect(await getLockState()).toEqual({ failed_attempts: 0, locked_until: null, lockout_count: 0 });
  });

  it('migrates an existing pre-0002 database without data loss and honors pre-deploy tokens', async () => {
    const migDb = createMemoryD1();
    const m0 = readFileSync(resolve(process.cwd(), 'drizzle', '0000_broad_wong.sql'), 'utf8').replaceAll(
      '--> statement-breakpoint',
      ''
    );
    const m1 = readFileSync(resolve(process.cwd(), 'drizzle', '0001_standard_heads.sql'), 'utf8');
    await migDb.exec(m0);
    await migDb.exec(m1);

    const migEnv: EnvBindings = {
      ...env,
      DB: migDb,
    };

    await seedTestFixtures(migDb);
    await migDb
      .prepare(
        `INSERT INTO transactions
         (id, client_mutation_id, supervisor_id, site_id, type, amount_paise, mode, txn_date, category_id, head_id, details, receipt_key, created_at, updated_at)
         VALUES ('txn_pre', ?, ?, 'site_1', 'paid', 42000, 'cash', '2026-12-10', 'cat_fuel', 'hd_petrol', 'Pre-migration entry', NULL, 1700000000000, 1700000000000)`
      )
      .bind(crypto.randomUUID(), TEST_SUPERVISOR.id)
      .run();

    const preDeployToken = await signSessionToken(
      {
        sub: TEST_SUPERVISOR.id,
        name: TEST_SUPERVISOR.name,
        phone: TEST_SUPERVISOR.phone,
        role: 'supervisor',
      },
      env.SESSION_SECRET!
    );

    const m2 = readFileSync(
      resolve(process.cwd(), 'drizzle', '0002_session_and_lockout.sql'),
      'utf8'
    );
    await migDb.exec(m2);

    const userRow = await migDb
      .prepare('SELECT id, session_version, lockout_count FROM users WHERE id = ?')
      .bind(TEST_SUPERVISOR.id)
      .first<{ id: string; session_version: number; lockout_count: number }>();
    expect(userRow).toEqual({ id: TEST_SUPERVISOR.id, session_version: 0, lockout_count: 0 });

    const txnRow = await migDb
      .prepare('SELECT amount_paise, details FROM transactions WHERE id = ?')
      .bind('txn_pre')
      .first<{ amount_paise: number; details: string }>();
    expect(txnRow).toEqual({ amount_paise: 42000, details: 'Pre-migration entry' });

    const bootAfterMigrate = await app.request(
      '/api/ledger/bootstrap',
      { headers: { Cookie: `vk_session=${preDeployToken}` } },
      migEnv
    );
    expect(bootAfterMigrate.status).toBe(200);
  });

  it('returns active assigned sites for supervisor and marks disabled sites in ledger bySite summary (Task 1)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Create 3 more sites (total 4), disable 2 of them, and assign all 4 to TEST_SUPERVISOR
    const createSite = async (name: string, code: string) => {
      const res = await app.request(
        '/api/admin/sites',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({ name, code }),
        },
        env
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as { id: string }).id;
    };

    const s2 = await createSite('Balenga Site', 'BAL');
    const s3 = await createSite('Jhartarai Site', 'JHR');
    const s4 = await createSite('Jonk Site', 'JONK');

    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ siteIds: [TEST_SITE.id, s2, s3, s4] }),
      },
      env
    );

    // Record a transaction on s2 before disabling it
    const txRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: s2,
          type: 'paid',
          amountPaise: 50000,
          mode: 'cash',
          txnDate: '2026-12-17',
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Petrol on Balenga',
        }),
      },
      env
    );
    expect(txRes.status).toBe(201);

    for (const disabledId of [s2, s3]) {
      const dis = await app.request(
        `/api/admin/sites/${disabledId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({ isActive: false }),
        },
        env
      );
      expect(dis.status).toBe(200);
    }

    const bootWhileDisabled = await app.request(
      '/api/ledger/bootstrap',
      { headers: { Cookie: supCookie } },
      env
    );
    const bootJson1 = (await bootWhileDisabled.json()) as { sites: Array<{ id: string }> };
    expect(bootJson1.sites.map((s) => s.id).sort()).toEqual([TEST_SITE.id, s4].sort());

    // Owner transactions bySite must expose isActive so Owner UI marks disabled sites
    const ledgerRes = await app.request(
      '/api/ledger/transactions',
      { headers: { Cookie: ownerCookie } },
      env
    );
    const ledgerJson = (await ledgerRes.json()) as {
      bySite: Array<{ siteId: string; isActive?: boolean }>;
    };
    const s2Summary = ledgerJson.bySite.find((b) => b.siteId === s2);
    expect(s2Summary?.isActive).toBe(false);

    // Re-enable s2 and s3 -> supervisor sees all 4
    for (const id of [s2, s3]) {
      await app.request(
        `/api/admin/sites/${id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({ isActive: true }),
        },
        env
      );
    }
    const bootAfterEnable = await app.request(
      '/api/ledger/bootstrap',
      { headers: { Cookie: supCookie } },
      env
    );
    const bootJson2 = (await bootAfterEnable.json()) as { sites: Array<{ id: string }> };
    expect(bootJson2.sites.map((s) => s.id).sort()).toEqual([TEST_SITE.id, s2, s3, s4].sort());
  });

  it('issues 400-day HttpOnly Secure SameSite cookie, upgrades legacy tokens, renews on use, and still revokes on PIN reset or disable (Task 2)', async () => {
    await seedTestFixtures(db);

    // 1. Login on HTTPS origin sets 400-day HttpOnly, Secure, SameSite=Lax cookie
    const loginRes = await app.request(
      'https://vkinfratec.com/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: TEST_SUPERVISOR.phone, pin: TEST_SUPERVISOR.pin }),
      },
      env
    );
    expect(loginRes.status).toBe(200);
    const loginCookieHeader = loginRes.headers.get('set-cookie') ?? '';
    expect(loginCookieHeader).toContain('HttpOnly');
    expect(loginCookieHeader).toContain('Secure');
    expect(loginCookieHeader).toContain('SameSite=Lax');
    expect(loginCookieHeader).toContain('Max-Age=34560000');

    // 2. Legacy token without sv (simulating old 14-day session signed before deploy) upgrades on use
    const legacyToken = await signSessionToken(
      {
        sub: TEST_SUPERVISOR.id,
        name: TEST_SUPERVISOR.name,
        phone: TEST_SUPERVISOR.phone,
        role: 'supervisor',
      },
      env.SESSION_SECRET!,
      Math.floor(Date.now() / 1000) - 60 * 60 * 24 * 5 // issued 5 days ago
    );

    const sessionRes = await app.request(
      'https://vkinfratec.com/api/auth/session',
      { headers: { Cookie: `vk_session=${legacyToken}` } },
      env
    );
    expect(sessionRes.status).toBe(200);
    const upgradedSetCookie = sessionRes.headers.get('set-cookie') ?? '';
    expect(upgradedSetCookie).toContain('Max-Age=34560000');
    expect(upgradedSetCookie).toContain('HttpOnly');
    expect(upgradedSetCookie).toContain('Secure');
    expect(upgradedSetCookie).toContain('SameSite=Lax');

    const upgradedToken = upgradedSetCookie.split(';')[0]!.replace(/^vk_session=/, '');
    const verifiedUpgraded = await verifySessionToken(upgradedToken, env.SESSION_SECRET!);
    expect(verifiedUpgraded?.sv).toBe(0);

    // 3. Subsequent API call renews cookie on use
    const bootRes = await app.request(
      'https://vkinfratec.com/api/ledger/bootstrap',
      { headers: { Cookie: `vk_session=${upgradedToken}` } },
      env
    );
    expect(bootRes.status).toBe(200);
    const renewedSetCookie = bootRes.headers.get('set-cookie') ?? '';
    expect(renewedSetCookie).toContain('Max-Age=34560000');

    // 4. Sign out deletes cookie and does not renew
    const logoutRes = await app.request(
      'https://vkinfratec.com/api/auth/logout',
      { method: 'POST', headers: { Cookie: `vk_session=${upgradedToken}` } },
      env
    );
    expect(logoutRes.status).toBe(200);
    const logoutCookieHeader = logoutRes.headers.get('set-cookie') ?? '';
    expect(logoutCookieHeader).toContain('Max-Age=0');
    expect(logoutCookieHeader).not.toContain('Max-Age=34560000');

    // 5. PIN reset and disabling still sign out the 400-day session
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}/reset-pin`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ pin: '2468' }),
      },
      env
    );
    const afterReset = await app.request(
      'https://vkinfratec.com/api/ledger/bootstrap',
      { headers: { Cookie: `vk_session=${upgradedToken}` } },
      env
    );
    expect(afterReset.status).toBe(401);

    const supNewCookie = await loginCookie(TEST_SUPERVISOR.phone, '2468');
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ isActive: false }),
      },
      env
    );
    const afterDisable = await app.request(
      'https://vkinfratec.com/api/ledger/bootstrap',
      { headers: { Cookie: supNewCookie } },
      env
    );
    expect(afterDisable.status).toBe(401);
  });

  it('enforces locked fields, photo-add-only, IST 3-day offline date rule, and cancel-with-reason exclusion (Task 3)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Create second site & assign to supervisor
    const s2Res = await app.request(
      '/api/admin/sites',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Second Site', code: 'SITE2' }),
      },
      env
    );
    const { id: site2Id } = (await s2Res.json()) as { id: string };
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ siteIds: [TEST_SITE.id, site2Id] }),
      },
      env
    );

    const { todayIST } = await import('../src/shared/money');
    const todayStr = todayIST();
    const shiftDays = (ymd: string, delta: number) => {
      const [y, m, d] = ymd.split('-').map(Number);
      const dt = new Date(Date.UTC(y!, m! - 1, d! + delta));
      return dt.toISOString().slice(0, 10);
    };
    const twoDaysAgo = shiftDays(todayStr, -2);
    const fiveDaysAgo = shiftDays(todayStr, -5);
    const tomorrow = shiftDays(todayStr, 1);

    // 1. Offline date within last 3 days is preserved
    const withinRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 50_000,
          mode: 'cash',
          txnDate: twoDaysAgo,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Offline 2d ago',
        }),
      },
      env
    );
    expect(withinRes.status).toBe(201);
    const withinJson = (await withinRes.json()) as { transaction: { id: string; txnDate: string } };
    expect(withinJson.transaction.txnDate).toBe(twoDaysAgo);

    // 2. Entry older than 3 days or future is NOT rejected: uses todayIST() and audits claimed date
    for (const badDate of [fiveDaysAgo, tomorrow]) {
      const res = await app.request(
        '/api/ledger/transactions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: supCookie },
          body: JSON.stringify({
            clientMutationId: crypto.randomUUID(),
            siteId: TEST_SITE.id,
            type: 'paid',
            amountPaise: 25_000,
            mode: 'cash',
            txnDate: badDate,
            categoryId: 'cat_fuel',
            headId: 'hd_diesel',
            details: `Claimed ${badDate}`,
          }),
        },
        env
      );
      expect(res.status).toBe(201);
      const j = (await res.json()) as { transaction: { id: string; txnDate: string } };
      expect(j.transaction.txnDate).toBe(todayStr);

      const audit = await db
        .prepare('SELECT after_json FROM audit_logs WHERE entity_id = ? AND action = ? LIMIT 1')
        .bind(j.transaction.id, 'create')
        .first<{ after_json: string }>();
      expect(audit?.after_json).toContain(badDate);
    }

    // Owner CAN set arbitrary past/future dates
    const ownerDated = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 10_000,
          mode: 'upi',
          txnDate: fiveDaysAgo,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Owner dated entry',
        }),
      },
      env
    );
    expect(ownerDated.status).toBe(201);
    expect(((await ownerDated.json()) as { transaction: { txnDate: string } }).transaction.txnDate).toBe(
      fiveDaysAgo
    );

    // 3. Supervisor PATCH within 30m: allowed for details/category/head, rejected (403) for locked fields
    const okPatch = await app.request(
      `/api/ledger/transactions/${withinJson.transaction.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 50_000,
          mode: 'cash',
          txnDate: twoDaysAgo,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Updated description only',
        }),
      },
      env
    );
    expect(okPatch.status).toBe(200);

    for (const badPatch of [
      { amountPaise: 99_900 },
      { txnDate: todayStr },
      { type: 'received' },
      { siteId: site2Id },
      { mode: 'upi' },
      { supervisorId: TEST_OWNER.id },
    ]) {
      const res = await app.request(
        `/api/ledger/transactions/${withinJson.transaction.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: supCookie },
          body: JSON.stringify({
            siteId: TEST_SITE.id,
            type: 'paid',
            amountPaise: 50_000,
            mode: 'cash',
            txnDate: twoDaysAgo,
            categoryId: 'cat_fuel',
            headId: 'hd_diesel',
            details: 'Attempt forbidden edit',
            ...badPatch,
          }),
        },
        env
      );
      expect(res.status).toBe(403);
    }

    // 4. Photo: supervisor can add when none exists, cannot replace or remove
    const firstPhoto = await app.request(
      `/api/ledger/transactions/${withinJson.transaction.id}/receipt`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg', Cookie: supCookie },
        body: new Uint8Array([1, 2, 3, 4]),
      },
      env
    );
    expect(firstPhoto.status).toBe(200);

    const replacePhoto = await app.request(
      `/api/ledger/transactions/${withinJson.transaction.id}/receipt`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg', Cookie: supCookie },
        body: new Uint8Array([5, 6, 7, 8]),
      },
      env
    );
    expect(replacePhoto.status).toBe(403);

    const deletePhoto = await app.request(
      `/api/ledger/transactions/${withinJson.transaction.id}/receipt`,
      { method: 'DELETE', headers: { Cookie: supCookie } },
      env
    );
    expect([403, 404, 405]).toContain(deletePhoto.status);

    // 5. Nobody can delete; Owner cancels with required reason; cancelled entry stays visible & excluded from totals + CSV
    const emptyCancel = await app.request(
      `/api/ledger/transactions/${withinJson.transaction.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: '' }),
      },
      env
    );
    expect(emptyCancel.status).toBe(400);

    const cancelOk = await app.request(
      `/api/ledger/transactions/${withinJson.transaction.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Wrong pump slip' }),
      },
      env
    );
    expect(cancelOk.status).toBe(200);

    const afterCancelLedger = await app.request(
      '/api/ledger/transactions',
      { headers: { Cookie: ownerCookie } },
      env
    );
    const afterJson = (await afterCancelLedger.json()) as {
      transactions: Array<{ id: string; cancelledAt?: number | null; cancelReason?: string | null }>;
      summary: { paidPaise: number; count: number };
    };
    const cancelledRow = afterJson.transactions.find((t) => t.id === withinJson.transaction.id);
    expect(cancelledRow?.cancelledAt).toBeTruthy();
    expect(cancelledRow?.cancelReason).toBe('Wrong pump slip');
    // Excluded 50_000 cancelled row: remaining are 25_000 + 25_000 + 10_000 = 60_000
    expect(afterJson.summary.paidPaise).toBe(60_000);
    expect(afterJson.summary.count).toBe(3);

    const csvAfterCancel = await app.request(
      '/api/admin/export.csv',
      { headers: { Cookie: ownerCookie } },
      env
    );
    const csvLines = (await csvAfterCancel.text()).replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1);
    let csvPaidPaise = 0;
    let sawCancelledRow = false;
    for (const line of csvLines) {
      const cols = line.split(',').map((c) => c.replace(/^"|"$/g, ''));
      csvPaidPaise += Math.round(Number(cols[5] ?? 0) * 100);
      if (line.includes(withinJson.transaction.id)) {
        sawCancelledRow = true;
        expect(cols[5]).toBe('0.00');
      }
    }
    expect(sawCancelledRow).toBe(true);
    expect(csvPaidPaise).toBe(60_000);
  });

  it('enforces correction requests: required reason, one open per entry, unchanged balance until Owner approves, reject keeps original, full history (Task 4)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // Create second assigned site
    const s2Res = await app.request(
      '/api/admin/sites',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Site Two', code: 'S2' }),
      },
      env
    );
    const { id: site2Id } = (await s2Res.json()) as { id: string };
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ siteIds: [TEST_SITE.id, site2Id] }),
      },
      env
    );

    const { todayIST } = await import('../src/shared/money');
    const createRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: todayIST(),
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Initial fuel bill',
        }),
      },
      env
    );
    const { transaction: tx } = (await createRes.json()) as { transaction: { id: string } };

    // 1. Requires a reason
    const noReason = await app.request(
      `/api/ledger/transactions/${tx.id}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ amountPaise: 120_000, reason: '' }),
      },
      env
    );
    expect(noReason.status).toBe(400);

    // 2. Create valid request changing amount, mode, and site
    const req1Res = await app.request(
      `/api/ledger/transactions/${tx.id}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          amountPaise: 120_000,
          mode: 'upi',
          siteId: site2Id,
          reason: 'Slip actually ₹1,200 via UPI at Site Two',
        }),
      },
      env
    );
    expect(req1Res.status).toBe(201);
    const { request: req1 } = (await req1Res.json()) as { request: { id: string } };

    // 3. Only ONE open request per entry
    const dupReq = await app.request(
      `/api/ledger/transactions/${tx.id}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ amountPaise: 130_000, reason: 'Another open change' }),
      },
      env
    );
    expect(dupReq.status).toBe(409);

    // 4. Supervisor CANNOT approve/reject their own request
    const supApprove = await app.request(
      `/api/admin/correction-requests/${req1.id}/approve`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(supApprove.status).toBe(403);

    // 5. Entry & balance remain UNCHANGED while pending
    const ledgerPending = await app.request(
      '/api/ledger/transactions',
      { headers: { Cookie: ownerCookie } },
      env
    );
    const pendingJson = (await ledgerPending.json()) as {
      summary: { paidPaise: number; balancePaise: number };
      transactions: Array<{ id: string; amountPaise: number; mode: string; siteId: string }>;
    };
    expect(pendingJson.summary.paidPaise).toBe(100_000);
    expect(pendingJson.summary.balancePaise).toBe(-100_000);
    expect(pendingJson.transactions[0]?.amountPaise).toBe(100_000);

    // 6. Owner rejects req1 -> entry still unchanged; new request is now allowed
    const rejRes = await app.request(
      `/api/admin/correction-requests/${req1.id}/reject`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reviewNote: 'Check pump receipt again' }),
      },
      env
    );
    expect(rejRes.status).toBe(200);

    const afterRejLedger = await app.request(
      '/api/ledger/transactions',
      { headers: { Cookie: ownerCookie } },
      env
    );
    expect(((await afterRejLedger.json()) as { summary: { paidPaise: number } }).summary.paidPaise).toBe(
      100_000
    );

    // Submit second correction request (150_000, mode bank, site2Id) and Owner approves
    const req2Res = await app.request(
      `/api/ledger/transactions/${tx.id}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          amountPaise: 150_000,
          mode: 'bank',
          siteId: site2Id,
          reason: 'Verified bank transfer ₹1,500',
        }),
      },
      env
    );
    expect(req2Res.status).toBe(201);
    const { request: req2 } = (await req2Res.json()) as { request: { id: string } };

    const appRes = await app.request(
      `/api/admin/correction-requests/${req2.id}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reviewNote: 'Approved after bank check' }),
      },
      env
    );
    expect(appRes.status).toBe(200);

    // Balance & transaction reflect approved update
    const afterAppLedger = await app.request(
      '/api/ledger/transactions',
      { headers: { Cookie: ownerCookie } },
      env
    );
    const appJson = (await afterAppLedger.json()) as {
      summary: { paidPaise: number; balancePaise: number };
      transactions: Array<{ id: string; amountPaise: number; mode: string; siteId: string }>;
    };
    expect(appJson.summary.paidPaise).toBe(150_000);
    expect(appJson.transactions[0]?.mode).toBe('bank');
    expect(appJson.transactions[0]?.siteId).toBe(site2Id);

    // Both rejected & approved history kept with original, new, reason, who, and when
    const histRes = await app.request(
      `/api/ledger/correction-requests?transactionId=${tx.id}`,
      { headers: { Cookie: supCookie } },
      env
    );
    expect(histRes.status).toBe(200);
    const histJson = (await histRes.json()) as {
      requests: Array<{
        id: string;
        status: string;
        origAmountPaise: number;
        newAmountPaise: number | null;
        reason: string;
        requesterName: string;
        reviewerName: string | null;
        createdAt: number;
        reviewedAt: number | null;
      }>;
    };
    expect(histJson.requests.length).toBe(2);
    const approvedItem = histJson.requests.find((r) => r.id === req2.id)!;
    expect(approvedItem.status).toBe('approved');
    expect(approvedItem.origAmountPaise).toBe(100_000);
    expect(approvedItem.newAmountPaise).toBe(150_000);
    expect(approvedItem.reason).toBe('Verified bank transfer ₹1,500');
    expect(approvedItem.requesterName).toBe(TEST_SUPERVISOR.name);
    expect(approvedItem.reviewerName).toBe(TEST_OWNER.name);
    expect(approvedItem.reviewedAt).toBeGreaterThan(0);
  });

  it('handles cash handovers (single receipt on double-tap confirm, dispute exclusion) and client-only supervisor received entries (Task 5)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const { todayIST } = await import('../src/shared/money');
    const today = todayIST();

    // 1. Owner records two handovers to TEST_SUPERVISOR
    const h1Res = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: TEST_SITE.id,
          amountPaise: 500_000,
          mode: 'cash',
          handoverDate: today,
          note: 'Morning site cash',
        }),
      },
      env
    );
    expect(h1Res.status).toBe(201);
    const { handover: h1 } = (await h1Res.json()) as { handover: { id: string; status: string } };
    expect(h1.status).toBe('pending');

    const h2Res = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: TEST_SITE.id,
          amountPaise: 300_000,
          mode: 'cash',
          handoverDate: today,
          note: 'Wrong amount entry',
        }),
      },
      env
    );
    expect(h2Res.status).toBe(201);
    const { handover: h2 } = (await h2Res.json()) as { handover: { id: string } };

    // Unconfirmed handovers do NOT count in ledger balance
    const beforeConfirm = await app.request(
      '/api/ledger/transactions',
      { headers: { Cookie: ownerCookie } },
      env
    );
    expect(((await beforeConfirm.json()) as { summary: { balancePaise: number } }).summary.balancePaise).toBe(0);

    // Supervisor cannot edit a handover
    const editH1 = await app.request(
      `/api/ledger/handovers/${h1.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ amountPaise: 999_900 }),
      },
      env
    );
    expect([403, 405]).toContain(editH1.status);

    // 2. Parallel double-tap confirm creates EXACTLY ONE received entry
    const [c1, c2] = await Promise.all([
      app.request(`/api/ledger/handovers/${h1.id}/confirm`, { method: 'POST', headers: { Cookie: supCookie } }, env),
      app.request(`/api/ledger/handovers/${h1.id}/confirm`, { method: 'POST', headers: { Cookie: supCookie } }, env),
    ]);
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);

    // 3. Supervisor disputes h2 -> does NOT count in balance and stays visible as disputed
    const dispRes = await app.request(
      `/api/ledger/handovers/${h2.id}/dispute`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ reason: 'Only received ₹2,000 not ₹3,000' }),
      },
      env
    );
    expect(dispRes.status).toBe(200);

    const listH = await app.request('/api/ledger/handovers', { headers: { Cookie: ownerCookie } }, env);
    const listHJson = (await listH.json()) as { handovers: Array<{ id: string; status: string }> };
    expect(listHJson.handovers.find((x) => x.id === h1.id)?.status).toBe('confirmed');
    expect(listHJson.handovers.find((x) => x.id === h2.id)?.status).toBe('disputed');

    // Only h1 (500_000) is in transactions/balance
    const afterConfirm = await app.request('/api/ledger/transactions', { headers: { Cookie: ownerCookie } }, env);
    const afterJson = (await afterConfirm.json()) as {
      summary: { receivedPaise: number; balancePaise: number; count: number };
    };
    expect(afterJson.summary.receivedPaise).toBe(500_000);
    expect(afterJson.summary.balancePaise).toBe(500_000);
    expect(afterJson.summary.count).toBe(1);

    // 4. Supervisor cannot manually record money from Owner, and client money requires payerName & starts unverified
    const supOwnerRecv = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'received',
          receivedSource: 'owner',
          payerName: 'Owner',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_party',
          headId: 'hd_transfer',
          details: 'Cash from owner',
        }),
      },
      env
    );
    expect(supOwnerRecv.status).toBe(403);

    const noPayerRecv = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'received',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_party',
          headId: 'hd_party_payment',
          details: 'Site scrap',
        }),
      },
      env
    );
    expect(noPayerRecv.status).toBe(400);

    const clientRecv = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'received',
          receivedSource: 'party_client',
          payerName: 'Sharma Traders',
          amountPaise: 120_000,
          mode: 'upi',
          txnDate: today,
          categoryId: 'cat_party',
          headId: 'hd_party_payment',
          details: 'Scrap sale',
        }),
      },
      env
    );
    expect(clientRecv.status).toBe(201);
    const clientJson = (await clientRecv.json()) as {
      transaction: { id: string; verificationStatus: string; payerName: string };
    };
    expect(clientJson.transaction.verificationStatus).toBe('unverified');
    expect(clientJson.transaction.payerName).toBe('Sharma Traders');

    // Supervisor cannot verify their own client entry
    const supVerify = await app.request(
      `/api/admin/transactions/${clientJson.transaction.id}/verify`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(supVerify.status).toBe(403);

    // Owner verifies it
    const ownerVerify = await app.request(
      `/api/admin/transactions/${clientJson.transaction.id}/verify`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );
    expect(ownerVerify.status).toBe(200);
    const afterVerify = await app.request('/api/ledger/transactions', { headers: { Cookie: ownerCookie } }, env);
    const verifiedRow = (
      (await afterVerify.json()) as { transactions: Array<{ id: string; verificationStatus: string }> }
    ).transactions.find((t) => t.id === clientJson.transaction.id);
    expect(verifiedRow?.verificationStatus).toBe('verified');
  });

  it('tracks cash-mode-only weekly cash counts, immutable count, Owner-accepted opening baseline, unsynced block, and 7-day overdue reminder (Task 6)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const { todayIST } = await import('../src/shared/money');
    const today = todayIST();

    // Set supervisor createdAt to 8 days ago so 7-day overdue check can be observed
    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
    await db
      .prepare('UPDATE users SET created_at = ? WHERE id = ?')
      .bind(eightDaysAgo, TEST_SUPERVISOR.id)
      .run();

    // Handover 1,000,000 paise (₹10,000) in CASH + 500,000 (₹5,000) in UPI (must be excluded from cash count!)
    const hCash = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: TEST_SITE.id,
          amountPaise: 1_000_000,
          mode: 'cash',
          handoverDate: today,
          note: 'Opening cash',
        }),
      },
      env
    );
    const hCashJson = (await hCash.json()) as { handover: { id: string } };
    await app.request(
      `/api/ledger/handovers/${hCashJson.handover.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );

    const hUpi = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: TEST_SITE.id,
          amountPaise: 500_000,
          mode: 'upi',
          handoverDate: today,
          note: 'UPI transfer',
        }),
      },
      env
    );
    const hUpiJson = (await hUpi.json()) as { handover: { id: string } };
    await app.request(
      `/api/ledger/handovers/${hUpiJson.handover.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );

    // Spend 100,000 paise CASH (expected cash = 900,000) and 200,000 paise UPI (ignored by cash balance)
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 100_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Cash petrol',
        }),
      },
      env
    );
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 200_000,
          mode: 'upi',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'UPI diesel',
        }),
      },
      env
    );

    // Status shows 7-day overdue before first count, AND hides expectedBalancePaise before submitting!
    const statusBefore = await app.request(
      '/api/ledger/cash-counts/status',
      { headers: { Cookie: supCookie } },
      env
    );
    expect(statusBefore.status).toBe(200);
    const statusBeforeJson = (await statusBefore.json()) as {
      isOverdue: boolean;
      expectedCashPaise?: number;
    };
    expect(statusBeforeJson.isOverdue).toBe(true);
    expect(statusBeforeJson.expectedCashPaise).toBeUndefined();

    // Unsynced entries block submission
    const blockedUnsynced = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 850_000, hasUnsynced: true }),
      },
      env
    );
    expect(blockedUnsynced.status).toBe(409);

    // Submit FIRST count: holds ₹8,500 (850,000 paise) vs expected ₹9,000 -> diff -50,000
    const count1Res = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 850_000, note: 'First cash box check' }),
      },
      env
    );
    expect(count1Res.status).toBe(201);
    const count1Json = (await count1Res.json()) as {
      count: { id: string; countedPaise: number; expectedPaise: number; differencePaise: number };
    };
    expect(count1Json.count.countedPaise).toBe(850_000);
    expect(count1Json.count.expectedPaise).toBe(900_000);
    expect(count1Json.count.differencePaise).toBe(-50_000);

    // Count cannot be edited or deleted
    const editCount = await app.request(
      `/api/ledger/cash-counts/${count1Json.count.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ countedPaise: 900_000 }),
      },
      env
    );
    expect([403, 404, 405]).toContain(editCount.status);
    const delCount = await app.request(
      `/api/ledger/cash-counts/${count1Json.count.id}`,
      { method: 'DELETE', headers: { Cookie: ownerCookie } },
      env
    );
    expect([403, 404, 405]).toContain(delCount.status);

    // Owner accepts first count as opening baseline -> later comparison uses 850,000 as base!
    const acceptRes = await app.request(
      `/api/admin/cash-counts/${count1Json.count.id}/accept`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );
    expect(acceptRes.status).toBe(200);

    // Ensure post-baseline cash expense has strictly greater timestamp than baseline
    await new Promise((r) => setTimeout(r, 5));

    // Spend 150,000 paise cash AFTER baseline -> expected cash = 850,000 - 150,000 = 700,000
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 150_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_labor',
          headId: 'hd_labour',
          details: 'Post-baseline labour',
        }),
      },
      env
    );

    const count2Res = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 700_000, note: 'Second count matches baseline' }),
      },
      env
    );
    expect(count2Res.status).toBe(201);
    const count2Json = (await count2Res.json()) as {
      count: { expectedPaise: number; differencePaise: number };
    };
    expect(count2Json.count.expectedPaise).toBe(700_000);
    expect(count2Json.count.differencePaise).toBe(0);

    // Owner dashboard sees supervisor's last count, difference, and non-overdue status
    const ownerCountsRes = await app.request(
      '/api/admin/cash-counts',
      { headers: { Cookie: ownerCookie } },
      env
    );
    expect(ownerCountsRes.status).toBe(200);
    const ownerCountsJson = (await ownerCountsRes.json()) as {
      supervisors: Array<{
        supervisorId: string;
        isOverdue: boolean;
        lastCount: { countedPaise: number; differencePaise: number } | null;
      }>;
    };
    const supSummary = ownerCountsJson.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id);
    expect(supSummary?.isOverdue).toBe(false);
    expect(supSummary?.lastCount?.countedPaise).toBe(700_000);
    expect(supSummary?.lastCount?.differencePaise).toBe(0);
  });

  it('flags large expenses above Owner limit (default ₹5,000), catches split same-day same-head totals across any mode, and preserves historical limit-in-force (Task 7)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const { todayIST } = await import('../src/shared/money');
    const today = todayIST();

    // 1. Default limit starts at ₹5,000 (500,000 paise)
    const overviewRes = await app.request('/api/admin/overview', { headers: { Cookie: ownerCookie } }, env);
    const overviewJson = (await overviewRes.json()) as { largeExpenseLimitPaise?: number };
    expect(overviewJson.largeExpenseLimitPaise).toBe(500_000);

    // Supervisor cannot change limit
    const supLimit = await app.request(
      '/api/admin/settings',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ largeExpenseLimitPaise: 900_000 }),
      },
      env
    );
    expect(supLimit.status).toBe(403);

    // 2. Single paid UPI entry of ₹6,000 (600,000 paise) saves normally (201) AND is flagged
    const bigRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 600_000,
          mode: 'upi',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Bulk diesel UPI',
        }),
      },
      env
    );
    expect(bigRes.status).toBe(201);
    const bigJson = (await bigRes.json()) as {
      transaction: { id: string; isLargeFlagged: boolean; limitAtSavePaise: number };
    };
    expect(bigJson.transaction.isLargeFlagged).toBe(true);
    expect(bigJson.transaction.limitAtSavePaise).toBe(500_000);

    // 3. Split same-day same-head payments: ₹3,000 cash + ₹3,000 bank = ₹6,000 > ₹5,000 -> both flagged!
    const p1Res = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 300_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_labor',
          headId: 'hd_labour',
          details: 'Labour batch 1',
        }),
      },
      env
    );
    expect(p1Res.status).toBe(201);
    const p1Json = (await p1Res.json()) as { transaction: { id: string; isLargeFlagged: boolean } };
    expect(p1Json.transaction.isLargeFlagged).toBe(false);

    const p2Res = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 300_000,
          mode: 'bank',
          txnDate: today,
          categoryId: 'cat_labor',
          headId: 'hd_labour',
          details: 'Labour batch 2',
        }),
      },
      env
    );
    expect(p2Res.status).toBe(201);
    const p2Json = (await p2Res.json()) as { transaction: { id: string; isLargeFlagged: boolean } };
    expect(p2Json.transaction.isLargeFlagged).toBe(true);

    // 4. Raise limit to ₹10,000 (1,000,000 paise): old ₹6,000 stays flagged, new ₹6,000 on fresh head is NOT flagged
    const raiseRes = await app.request(
      '/api/admin/settings',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ largeExpenseLimitPaise: 1_000_000 }),
      },
      env
    );
    expect(raiseRes.status).toBe(200);

    const afterRaiseRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 600_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Petrol under 10k limit',
        }),
      },
      env
    );
    expect(afterRaiseRes.status).toBe(201);
    const afterRaiseJson = (await afterRaiseRes.json()) as {
      transaction: { id: string; isLargeFlagged: boolean; limitAtSavePaise: number };
    };
    expect(afterRaiseJson.transaction.limitAtSavePaise).toBe(1_000_000);
    expect(afterRaiseJson.transaction.isLargeFlagged).toBe(false);

    // Verify all flags persisted on list query (including split p1 updated to true)
    const listRes = await app.request('/api/ledger/transactions', { headers: { Cookie: ownerCookie } }, env);
    const listJson = (await listRes.json()) as {
      transactions: Array<{ id: string; isLargeFlagged: boolean; limitAtSavePaise: number }>;
    };
    expect(listJson.transactions.find((t) => t.id === bigJson.transaction.id)?.isLargeFlagged).toBe(true);
    expect(listJson.transactions.find((t) => t.id === p1Json.transaction.id)?.isLargeFlagged).toBe(true);
    expect(listJson.transactions.find((t) => t.id === p2Json.transaction.id)?.isLargeFlagged).toBe(true);
  });

  it('orders daily review with flagged entries first, supports Query -> Supervisor Reply + photo without mutating entry, preserves history, and reopens on approved correction or cancellation (Task 8)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const { todayIST } = await import('../src/shared/money');
    const today = todayIST();

    // Small normal entry saved BEFORE flagged entry
    const smallRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 50_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_site',
          headId: 'hd_food',
          details: 'Tea snacks',
        }),
      },
      env
    );
    const { transaction: smallTx } = (await smallRes.json()) as { transaction: { id: string } };

    await new Promise((r) => setTimeout(r, 5));

    // Newer normal entry
    const small2Res = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 40_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Bike petrol',
        }),
      },
      env
    );
    const { transaction: small2Tx } = (await small2Res.json()) as { transaction: { id: string } };

    // Flagged large entry saved earlier or in between: must sort BEFORE unflagged entries
    const bigRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 700_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Excavator diesel',
        }),
      },
      env
    );
    const { transaction: bigTx } = (await bigRes.json()) as {
      transaction: { id: string; amountPaise: number; details: string; createdAt: number };
    };

    const reviewListRes = await app.request(
      '/api/admin/reviews',
      { headers: { Cookie: ownerCookie } },
      env
    );
    expect(reviewListRes.status).toBe(200);
    const reviewListJson = (await reviewListRes.json()) as {
      entries: Array<{ id: string; isLargeFlagged: boolean; createdAt: number }>;
    };
    // Flagged bigTx MUST appear first
    expect(reviewListJson.entries[0]?.id).toBe(bigTx.id);
    expect(reviewListJson.entries[0]?.isLargeFlagged).toBe(true);
    expect(reviewListJson.entries[0]?.createdAt).toBe(bigTx.createdAt);

    // Owner marks small2Tx as Checked -> leaves pending review list
    const checkSmall2 = await app.request(
      `/api/admin/transactions/${small2Tx.id}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ action: 'checked' }),
      },
      env
    );
    expect(checkSmall2.status).toBe(200);

    // Owner Queries bigTx with a required note
    const queryBig = await app.request(
      `/api/admin/transactions/${bigTx.id}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ action: 'query', note: 'Attach pump meter photo' }),
      },
      env
    );
    expect(queryBig.status).toBe(200);

    // Supervisor replies with explanation + extra photo WITHOUT mutating original entry
    const replyRes = await app.request(
      `/api/ledger/transactions/${bigTx.id}/review-reply`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ note: 'Pump meter reading photo attached' }),
      },
      env
    );
    expect(replyRes.status).toBe(201);
    const replyJson = (await replyRes.json()) as { review: { id: string } };

    const extraPhotoRes = await app.request(
      `/api/ledger/reviews/${replyJson.review.id}/photo`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg', Cookie: supCookie },
        body: new Uint8Array([9, 8, 7, 6]),
      },
      env
    );
    expect(extraPhotoRes.status).toBe(200);

    // Verify original bigTx is unchanged & full review history (query + reply + photo) is kept
    const reviewsAfterReply = await app.request(
      '/api/admin/reviews',
      { headers: { Cookie: ownerCookie } },
      env
    );
    const afterReplyJson = (await reviewsAfterReply.json()) as {
      entries: Array<{
        id: string;
        amountPaise: number;
        details: string;
        receiptKey: string | null;
        reviews: Array<{ action: string; note: string; photoKey: string | null }>;
      }>;
    };
    const bigItem = afterReplyJson.entries.find((e) => e.id === bigTx.id)!;
    expect(bigItem.amountPaise).toBe(700_000);
    expect(bigItem.details).toBe('Excavator diesel');
    expect(bigItem.receiptKey).toBeNull();
    expect(bigItem.reviews.map((r) => r.action)).toEqual(['query', 'reply']);
    expect(bigItem.reviews[1]?.photoKey).toBeTruthy();

    // Mark bigTx checked, then approve a correction on small2Tx (already checked) & cancel smallTx -> both reopen for review!
    await app.request(
      `/api/admin/transactions/${bigTx.id}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ action: 'checked' }),
      },
      env
    );

    const crRes = await app.request(
      `/api/ledger/transactions/${small2Tx.id}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ amountPaise: 45_000, reason: 'Fuel slip ₹450' }),
      },
      env
    );
    const { request: cr } = (await crRes.json()) as { request: { id: string } };
    await app.request(
      `/api/admin/correction-requests/${cr.id}/approve`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );

    await app.request(
      `/api/admin/transactions/${smallTx.id}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ action: 'checked' }),
      },
      env
    );
    await app.request(
      `/api/ledger/transactions/${smallTx.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Duplicate snacks bill' }),
      },
      env
    );

    const reopenedList = await (
      await app.request('/api/admin/reviews', { headers: { Cookie: ownerCookie } }, env)
    ).json() as { entries: Array<{ id: string; reviewStatus: string }> };
    expect(reopenedList.entries.map((e) => e.id)).toContain(small2Tx.id);
    expect(reopenedList.entries.map((e) => e.id)).toContain(smallTx.id);
  });

  it('supports Owner surprise cash count requests and hides supervisor balance across endpoints while surprise or overdue weekly count is pending (Task 9)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const { todayIST } = await import('../src/shared/money');
    const today = todayIST();

    // Give supervisor ₹10,000 cash via confirmed handover
    const hRes = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: TEST_SITE.id,
          amountPaise: 1_000_000,
          mode: 'cash',
          handoverDate: today,
          note: 'Cash float',
        }),
      },
      env
    );
    const hJson = (await hRes.json()) as { handover: { id: string } };
    await app.request(
      `/api/ledger/handovers/${hJson.handover.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );

    // Spend ₹2,500 cash -> expected cash balance = ₹7,500 (750,000 paise)
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 250_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Petrol',
        }),
      },
      env
    );

    // While weekly count is NOT overdue and no surprise count pending, supervisor sees balance normally
    const beforeSurpriseLedger = await (
      await app.request('/api/ledger/transactions', { headers: { Cookie: supCookie } }, env)
    ).json() as { balanceHidden?: boolean; summary: { balancePaise: number } };
    expect(beforeSurpriseLedger.balanceHidden).toBe(false);
    expect(beforeSurpriseLedger.summary.balancePaise).toBe(750_000);

    // Owner requests a surprise count
    const reqRes = await app.request(
      '/api/admin/cash-counts/request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, note: 'Evening box check' }),
      },
      env
    );
    expect(reqRes.status).toBe(201);
    const reqJson = (await reqRes.json()) as { request: { id: string; requestedAt: number } };

    // Supervisor sees pending surprise request in status & balance is HIDDEN across /transactions too!
    const supStatusPending = await (
      await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)
    ).json() as {
      balanceHidden?: boolean;
      pendingSurpriseRequest?: { id: string; note: string } | null;
      expectedCashPaise?: number;
    };
    expect(supStatusPending.balanceHidden).toBe(true);
    expect(supStatusPending.pendingSurpriseRequest?.id).toBe(reqJson.request.id);
    expect(supStatusPending.expectedCashPaise).toBeUndefined();

    const supLedgerHidden = await (
      await app.request('/api/ledger/transactions', { headers: { Cookie: supCookie } }, env)
    ).json() as {
      balanceHidden?: boolean;
      summary: { receivedPaise: number; paidPaise: number; balancePaise: number };
      bySupervisor: unknown[];
      bySite: unknown[];
    };
    expect(supLedgerHidden.balanceHidden).toBe(true);
    expect(supLedgerHidden.summary.receivedPaise).toBe(0);
    expect(supLedgerHidden.summary.paidPaise).toBe(0);
    expect(supLedgerHidden.summary.balancePaise).toBe(0);
    expect(supLedgerHidden.bySupervisor).toEqual([]);
    expect(supLedgerHidden.bySite).toEqual([]);

    // Owner STILL sees full unhidden balance
    const ownerLedger = await (
      await app.request('/api/ledger/transactions', { headers: { Cookie: ownerCookie } }, env)
    ).json() as { summary: { balancePaise: number } };
    expect(ownerLedger.summary.balancePaise).toBe(750_000);

    // Supervisor submits count (₹7,200 = 720,000 -> difference -30,000)
    const submitRes = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 720_000, note: 'Counted box' }),
      },
      env
    );
    expect(submitRes.status).toBe(201);
    const submitJson = (await submitRes.json()) as {
      count: { countKind: string; expectedPaise: number; differencePaise: number };
    };
    expect(submitJson.count.countKind).toBe('surprise');
    expect(submitJson.count.expectedPaise).toBe(750_000);
    expect(submitJson.count.differencePaise).toBe(-30_000);

    // Once submitted, balance is visible again
    const supLedgerAfter = await (
      await app.request('/api/ledger/transactions', { headers: { Cookie: supCookie } }, env)
    ).json() as { balanceHidden?: boolean; summary: { balancePaise: number } };
    expect(supLedgerAfter.balanceHidden).toBe(false);
    expect(supLedgerAfter.summary.balancePaise).toBe(750_000);

    // Owner sees request time, submission time, and difference
    const ownerCounts = await (
      await app.request('/api/admin/cash-counts', { headers: { Cookie: ownerCookie } }, env)
    ).json() as {
      surpriseRequests: Array<{
        id: string;
        requestedAt: number;
        submittedAt: number | null;
        differencePaise: number | null;
      }>;
    };
    const sr = ownerCounts.surpriseRequests.find((r) => r.id === reqJson.request.id);
    expect(sr?.requestedAt).toBeGreaterThan(0);
    expect(sr?.submittedAt).toBeGreaterThan(0);
    expect(sr?.differencePaise).toBe(-30_000);

    // Also verify weekly overdue count (>7 days) hides supervisor balance too!
    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
    await db
      .prepare('UPDATE cash_counts SET created_at = ? WHERE supervisor_id = ?')
      .bind(eightDaysAgo, TEST_SUPERVISOR.id)
      .run();
    const overdueLedger = await (
      await app.request('/api/ledger/transactions', { headers: { Cookie: supCookie } }, env)
    ).json() as { balanceHidden?: boolean; summary: { balancePaise: number } };
    expect(overdueLedger.balanceHidden).toBe(true);
    expect(overdueLedger.summary.balancePaise).toBe(0);
  });

  it('computes Owner daily summary with per-supervisor today cash totals, expected cash in hand, and all pending item counts (Task 10)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const { todayIST } = await import('../src/shared/money');
    const today = todayIST();

    // Confirmed ₹10,000 cash handover today -> +₹10,000 cash received
    const hConf = await (
      await app.request(
        '/api/admin/handovers',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({
            supervisorId: TEST_SUPERVISOR.id,
            siteId: TEST_SITE.id,
            amountPaise: 1_000_000,
            mode: 'cash',
            handoverDate: today,
            note: 'Confirmed cash',
          }),
        },
        env
      )
    ).json() as { handover: { id: string } };
    await app.request(
      `/api/ledger/handovers/${hConf.handover.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );

    // Unconfirmed handover (pending) + disputed handover
    const hDisp = await (
      await app.request(
        '/api/admin/handovers',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({
            supervisorId: TEST_SUPERVISOR.id,
            siteId: TEST_SITE.id,
            amountPaise: 300_000,
            mode: 'cash',
            handoverDate: today,
            note: 'Disputed handover',
          }),
        },
        env
      )
    ).json() as { handover: { id: string } };
    await app.request(
      `/api/ledger/handovers/${hDisp.handover.id}/dispute`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ reason: 'Did not get cash' }),
      },
      env
    );

    // Unverified client cash ₹1,500 received today -> +₹1,500 today cash received
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'received',
          receivedSource: 'party_client',
          payerName: 'Metro Client',
          amountPaise: 150_000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_party',
          headId: 'hd_party_payment',
          details: 'Advance from client',
        }),
      },
      env
    );

    // Large flagged cash expense ₹6,000 today -> +₹6,000 today cash spent
    const bigPaid = await (
      await app.request(
        '/api/ledger/transactions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: supCookie },
          body: JSON.stringify({
            clientMutationId: crypto.randomUUID(),
            siteId: TEST_SITE.id,
            type: 'paid',
            amountPaise: 600_000,
            mode: 'cash',
            txnDate: today,
            categoryId: 'cat_fuel',
            headId: 'hd_diesel',
            details: 'Diesel drum',
          }),
        },
        env
      )
    ).json() as { transaction: { id: string } };

    // Correction request on bigPaid
    await app.request(
      `/api/ledger/transactions/${bigPaid.transaction.id}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ amountPaise: 620_000, reason: 'Actual ₹6,200' }),
      },
      env
    );

    // Cash count with ₹200 difference (counted ₹5,300 vs expected ₹5,500 = 1_000_000 + 150_000 - 600_000 = 550_000)
    await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 530_000, note: 'Evening check' }),
      },
      env
    );

    // Unconfirmed handover created after count
    await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: TEST_SITE.id,
          amountPaise: 200_000,
          mode: 'cash',
          handoverDate: today,
          note: 'Pending handover',
        }),
      },
      env
    );

    // Supervisor forbidden from daily-summary
    const supDenied = await app.request(
      '/api/admin/daily-summary',
      { headers: { Cookie: supCookie } },
      env
    );
    expect(supDenied.status).toBe(403);

    const sumRes = await app.request(
      '/api/admin/daily-summary',
      { headers: { Cookie: ownerCookie } },
      env
    );
    expect(sumRes.status).toBe(200);
    const sumJson = (await sumRes.json()) as {
      today: string;
      supervisors: Array<{
        supervisorId: string;
        todayCashReceivedPaise: number;
        todayCashSpentPaise: number;
        todayTotalReceivedPaise: number;
        todayTotalSpentPaise: number;
        expectedCashInHandPaise: number;
        netBalancePaise: number;
      }>;
      pending: {
        unreviewedCount: number;
        flaggedCount: number;
        correctionRequestsCount: number;
        unconfirmedHandoversCount: number;
        disputedHandoversCount: number;
        unverifiedClientMoneyCount: number;
        cashCountDifferencesCount: number;
        overdueCountsCount: number;
      };
    };

    expect(sumJson.today).toBe(today);
    const supRow = sumJson.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)!;
    expect(supRow.todayCashReceivedPaise).toBe(1_150_000);
    expect(supRow.todayCashSpentPaise).toBe(600_000);
    expect(supRow.todayTotalReceivedPaise).toBe(1_150_000);
    expect(supRow.todayTotalSpentPaise).toBe(600_000);
    expect(supRow.expectedCashInHandPaise).toBe(550_000);
    expect(supRow.netBalancePaise).toBe(550_000);

    // Record a Bank payment exceeding Cash in Hand: all-mode Net Balance becomes negative (-₹500),
    // todayTotalSpentPaise includes Bank, while Cash-only expectedCashInHandPaise remains ₹5,500
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 600_000,
          mode: 'bank',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Bank payment from own pocket',
        }),
      },
      env
    );
    const afterBankRes = await app.request(
      '/api/admin/daily-summary',
      { headers: { Cookie: ownerCookie } },
      env
    );
    expect(afterBankRes.status).toBe(200);
    const afterBankJson = (await afterBankRes.json()) as typeof sumJson;
    const afterBankSup = afterBankJson.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)!;
    expect(afterBankSup.todayCashSpentPaise).toBe(600_000);
    expect(afterBankSup.todayTotalSpentPaise).toBe(1_200_000);
    expect(afterBankSup.expectedCashInHandPaise).toBe(550_000);
    expect(afterBankSup.netBalancePaise).toBe(-50_000);

    expect(sumJson.pending.unreviewedCount).toBe(3); // confirmed handover txn + client money + diesel
    expect(sumJson.pending.flaggedCount).toBe(1);
    expect(sumJson.pending.correctionRequestsCount).toBe(1);
    expect(sumJson.pending.unconfirmedHandoversCount).toBe(1);
    expect(sumJson.pending.disputedHandoversCount).toBe(1);
    expect(sumJson.pending.unverifiedClientMoneyCount).toBe(1);
    expect(sumJson.pending.cashCountDifferencesCount).toBe(1);
    expect(sumJson.pending.overdueCountsCount).toBe(0);
  });

  it('applies migrations 0003..0009 sequentially on an existing populated database without data loss', async () => {
    const migDb = createMemoryD1();
    const readMig = (name: string) =>
      readFileSync(resolve(process.cwd(), 'drizzle', name), 'utf8');

    await migDb.exec(readMig('0000_broad_wong.sql'));
    await migDb.exec(readMig('0001_standard_heads.sql'));
    await migDb.exec(readMig('0002_session_and_lockout.sql'));

    const { hash, salt } = await hashPin('4321');
    const now = Date.now();
    await migDb
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, failed_attempts, locked_until, is_active, created_at)
         VALUES ('usr_owner_mig', 'Existing Owner', '9999999998', ?, ?, 'owner', 0, NULL, 1, ?)`
      )
      .bind(hash, salt, now)
      .run();
    await migDb
      .prepare(
        `INSERT INTO sites (id, name, code, is_active, created_at) VALUES ('site_mig', 'Existing Site', 'MIG1', 1, ?)`
      )
      .bind(now)
      .run();
    await migDb
      .prepare(
        `INSERT INTO transactions
         (id, client_mutation_id, supervisor_id, site_id, type, amount_paise, mode, txn_date, category_id, head_id, details, receipt_key, created_at, updated_at)
         VALUES ('txn_existing_1', ?, 'usr_owner_mig', 'site_mig', 'paid', 123400, 'cash', '2026-12-15', 'cat_fuel', 'hd_petrol', 'Preserved row', NULL, ?, ?)`
      )
      .bind(crypto.randomUUID(), now, now)
      .run();

    for (const file of [
      '0003_locked_entries.sql',
      '0004_correction_requests.sql',
      '0005_handovers_and_client_money.sql',
      '0006_cash_counts.sql',
      '0007_large_expense_flags.sql',
      '0008_daily_reviews.sql',
      '0009_surprise_cash_counts.sql',
    ]) {
      await migDb.exec(readMig(file));
    }

    const row = await migDb
      .prepare(
        'SELECT amount_paise, details, review_status, is_large_flagged, limit_at_save_paise, cancelled_at FROM transactions WHERE id = ?'
      )
      .bind('txn_existing_1')
      .first<{
        amount_paise: number;
        details: string;
        review_status: string;
        is_large_flagged: number;
        limit_at_save_paise: number;
        cancelled_at: number | null;
      }>();
    expect(row).toEqual({
      amount_paise: 123400,
      details: 'Preserved row',
      review_status: 'unreviewed',
      is_large_flagged: 0,
      limit_at_save_paise: 500000,
      cancelled_at: null,
    });

    const migEnv: EnvBindings = { ...env, DB: migDb };
    const loginRes = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '9999999998', pin: '4321' }),
      },
      migEnv
    );
    expect(loginRes.status).toBe(200);
    const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]!;
    const sumRes = await app.request(
      '/api/admin/daily-summary',
      { headers: { Cookie: cookie } },
      migEnv
    );
    expect(sumRes.status).toBe(200);
  });

  it('resets review status and preserves large/split flags on supervisor edit or photo upload', async () => {
    await seedTestFixtures(db);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);

    const today = new Date().toISOString().slice(0, 10);
    // 1. Create two split-payment entries on same head/day (total 6000 > 5000 limit)
    const createSplit = async (details: string) => {
      const res = await app.request(
        '/api/ledger/transactions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: supCookie },
          body: JSON.stringify({
            clientMutationId: crypto.randomUUID(),
            siteId: 'site_1',
            type: 'paid',
            amountPaise: 300000,
            mode: 'cash',
            txnDate: today,
            categoryId: 'cat_fuel',
            headId: 'hd_petrol',
            details,
          }),
        },
        env
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as { transaction: { id: string; isLargeFlagged: boolean; flagReason: string | null } };
      return body.transaction;
    };

    const t1 = await createSplit('Split A');
    const t2 = await createSplit('Split B');
    expect(t2.isLargeFlagged).toBe(true);

    // Owner marks t1 as checked
    const chk1 = await app.request(
      `/api/admin/transactions/${t1.id}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ action: 'checked', note: 'OK' }),
      },
      env
    );
    expect(chk1.status).toBe(200);

    // Supervisor edits t1 (changes headId to hd_diesel and details)
    const patchRes = await app.request(
      `/api/ledger/transactions/${t1.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          siteId: 'site_1',
          type: 'paid',
          amountPaise: 300000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Split A edited',
        }),
      },
      env
    );
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      transaction: {
        reviewStatus: string;
        isLargeFlagged: boolean;
        flagReason: string | null;
      };
    };
    const patched = patchBody.transaction;
    expect(patched.reviewStatus).toBe('unreviewed');
    expect(patched.isLargeFlagged).toBe(true);
    expect(patched.flagReason).toBeTruthy();

    const rev1 = await env.DB.prepare(
      `SELECT action, note FROM transaction_reviews WHERE transaction_id = ? ORDER BY created_at DESC LIMIT 1`
    )
      .bind(t1.id)
      .first<{ action: string; note: string | null }>();
    expect(rev1?.action).toBe('reopened');

    // 2. Owner marks t2 as checked, then supervisor uploads a photo
    const chk2 = await app.request(
      `/api/admin/transactions/${t2.id}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ action: 'checked', note: 'OK 2' }),
      },
      env
    );
    expect(chk2.status).toBe(200);

    const photoRes = await app.request(
      `/api/ledger/transactions/${t2.id}/receipt`,
      {
        method: 'PUT',
        headers: {
          Cookie: supCookie,
          'Content-Type': 'image/jpeg',
          'X-Entry-User-Id': TEST_SUPERVISOR.id,
        },
        body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      },
      env
    );
    expect(photoRes.status).toBe(200);

    const row2 = await env.DB.prepare(
      `SELECT review_status FROM transactions WHERE id = ?`
    )
      .bind(t2.id)
      .first<{ review_status: string }>();
    expect(row2?.review_status).toBe('unreviewed');

    const rev2 = await env.DB.prepare(
      `SELECT action, note FROM transaction_reviews WHERE transaction_id = ? ORDER BY created_at DESC LIMIT 1`
    )
      .bind(t2.id)
      .first<{ action: string; note: string | null }>();
    expect(rev2?.action).toBe('reopened');
  });

  it('blocks cash count while handover is pending and never double-counts across handover, count, baseline, and confirmation order', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const today = new Date().toISOString().slice(0, 10);

    // 1. Owner creates a pending cash handover (₹5,000)
    const ho1Res = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: 'site_1',
          amountPaise: 500000,
          handoverDate: today,
          mode: 'cash',
          note: 'Initial cash',
        }),
      },
      env
    );
    expect(ho1Res.status).toBe(201);
    const ho1 = ((await ho1Res.json()) as { handover: { id: string } }).handover;

    // 2. Status reports hasPendingHandover = true and weekly count is blocked (409)
    const statusBefore = await app.request(
      '/api/ledger/cash-counts/status',
      { headers: { Cookie: supCookie } },
      env
    );
    expect(statusBefore.status).toBe(200);
    const statusBody = (await statusBefore.json()) as { hasPendingHandover?: boolean };
    expect(statusBody.hasPendingHandover).toBe(true);

    const blockedWeekly = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 0, note: 'Attempt during pending handover' }),
      },
      env
    );
    expect(blockedWeekly.status).toBe(409);

    // 3. Owner creates a surprise count request; supervisor is still blocked while handover is pending
    const reqRes = await app.request(
      '/api/admin/cash-counts/request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, note: 'Surprise check' }),
      },
      env
    );
    expect(reqRes.status).toBe(201);

    const blockedSurprise = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 0 }),
      },
      env
    );
    expect(blockedSurprise.status).toBe(409);

    // 4. Supervisor confirms handover 1 -> creates ₹5,000 received entry
    const conf1 = await app.request(
      `/api/ledger/handovers/${ho1.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(conf1.status).toBe(200);

    // 5. Now supervisor can submit first count (matches surprise request)
    const count1Res = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 500000, note: 'First count' }),
      },
      env
    );
    expect(count1Res.status).toBe(201);
    const count1 = ((await count1Res.json()) as {
      count: { id: string; expectedPaise: number; differencePaise: number };
    }).count;
    expect(count1.expectedPaise).toBe(500000);
    expect(count1.differencePaise).toBe(0);

    // 6. Owner accepts first count as opening baseline
    const baseRes = await app.request(
      `/api/admin/cash-counts/${count1.id}/accept`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );
    expect(baseRes.status).toBe(200);

    // 7. Owner sends handover 2 (₹2,000), supervisor confirms it
    const ho2Res = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: 'site_1',
          amountPaise: 200000,
          handoverDate: today,
          mode: 'cash',
          note: 'Second cash',
        }),
      },
      env
    );
    expect(ho2Res.status).toBe(201);
    const ho2 = ((await ho2Res.json()) as { handover: { id: string } }).handover;
    const conf2 = await app.request(
      `/api/ledger/handovers/${ho2.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(conf2.status).toBe(200);

    // 8. Second count must expect ₹7,000 (5000 baseline + 2000 new handover, never double-counting ho1)
    const count2Res = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 700000, note: 'Second count' }),
      },
      env
    );
    expect(count2Res.status).toBe(201);
    const count2 = ((await count2Res.json()) as {
      count: { expectedPaise: number; differencePaise: number };
    }).count;
    expect(count2.expectedPaise).toBe(700000);
    expect(count2.differencePaise).toBe(0);
  });

  it('uses atomic batch for handover confirm (with retry repair), correction approval, and cash count submission', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const today = new Date().toISOString().slice(0, 10);

    // 1. Handover confirm atomicity + repair on retry
    const hoRes = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: TEST_SUPERVISOR.id,
          siteId: TEST_SITE.id,
          amountPaise: 400000,
          handoverDate: today,
          mode: 'cash',
          note: 'Atomic batch test',
        }),
      },
      env
    );
    expect(hoRes.status).toBe(201);
    const ho = ((await hoRes.json()) as { handover: { id: string } }).handover;

    await db.exec(`
      CREATE TRIGGER fail_handover_tx_update
      BEFORE UPDATE ON cash_handovers
      WHEN NEW.transaction_id IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'simulated handover failure');
      END;
    `);
    const failConfirm = await app.request(
      `/api/ledger/handovers/${ho.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(failConfirm.status).toBe(500);

    // Both status and transaction must be rolled back (status remains pending, 0 transactions created)
    const hoAfterFail = await db
      .prepare('SELECT status, transaction_id FROM cash_handovers WHERE id = ?')
      .bind(ho.id)
      .first<{ status: string; transaction_id: string | null }>();
    expect(hoAfterFail).toEqual({ status: 'pending', transaction_id: null });
    const txCountAfterFail = await db
      .prepare('SELECT COUNT(*) AS cnt FROM transactions WHERE client_mutation_id = ?')
      .bind(`handover:${ho.id}`)
      .first<{ cnt: number }>();
    expect(txCountAfterFail?.cnt).toBe(0);

    await db.exec('DROP TRIGGER fail_handover_tx_update;');

    // Simulate broken pre-fix row: confirmed handover with no transaction -> retry must repair it
    await db
      .prepare("UPDATE cash_handovers SET status = 'confirmed', responded_at = ? WHERE id = ?")
      .bind(Date.now(), ho.id)
      .run();

    const repairRes = await app.request(
      `/api/ledger/handovers/${ho.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(repairRes.status).toBe(200);
    const repairBody = (await repairRes.json()) as {
      handover: { status: string; transactionId: string | null };
      transaction: { id: string; amountPaise: number } | null;
    };
    expect(repairBody.handover.status).toBe('confirmed');
    expect(repairBody.handover.transactionId).toBeTruthy();
    expect(repairBody.transaction?.amountPaise).toBe(400000);

    const txCountAfterRepair = await db
      .prepare('SELECT COUNT(*) AS cnt FROM transactions WHERE client_mutation_id = ?')
      .bind(`handover:${ho.id}`)
      .first<{ cnt: number }>();
    expect(txCountAfterRepair?.cnt).toBe(1);

    // 2. Correction approval atomicity
    const txCreate = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 100000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Correction atomicity',
        }),
      },
      env
    );
    expect(txCreate.status).toBe(201);
    const txn = ((await txCreate.json()) as { transaction: { id: string } }).transaction;

    const crCreate = await app.request(
      `/api/ledger/transactions/${txn.id}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ amountPaise: 150000, reason: 'Typo in bill' }),
      },
      env
    );
    expect(crCreate.status).toBe(201);
    const cr = ((await crCreate.json()) as { request: { id: string } }).request;

    await db.exec(`
      CREATE TRIGGER fail_review_insert
      BEFORE INSERT ON transaction_reviews
      BEGIN
        SELECT RAISE(ABORT, 'simulated review failure');
      END;
    `);
    const failApprove = await app.request(
      `/api/admin/correction-requests/${cr.id}/approve`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: '{}' },
      env
    );
    expect(failApprove.status).toBe(500);

    const crAfterFail = await db
      .prepare('SELECT status FROM correction_requests WHERE id = ?')
      .bind(cr.id)
      .first<{ status: string }>();
    expect(crAfterFail?.status).toBe('pending');
    const txAfterFail = await db
      .prepare('SELECT amount_paise FROM transactions WHERE id = ?')
      .bind(txn.id)
      .first<{ amount_paise: number }>();
    expect(txAfterFail?.amount_paise).toBe(100000);

    await db.exec('DROP TRIGGER fail_review_insert;');
    const okApprove = await app.request(
      `/api/admin/correction-requests/${cr.id}/approve`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: '{}' },
      env
    );
    expect(okApprove.status).toBe(200);

    // 3. Cash count + surprise request atomicity
    const reqRes = await app.request(
      '/api/admin/cash-counts/request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, note: 'Atomic count' }),
      },
      env
    );
    expect(reqRes.status).toBe(201);

    await db.exec(`
      CREATE TRIGGER fail_req_update
      BEFORE UPDATE ON cash_count_requests
      BEGIN
        SELECT RAISE(ABORT, 'simulated req failure');
      END;
    `);
    const failCount = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 250000 }),
      },
      env
    );
    expect(failCount.status).toBe(500);

    const cntRowsAfterFail = await db
      .prepare('SELECT COUNT(*) AS cnt FROM cash_counts WHERE supervisor_id = ?')
      .bind(TEST_SUPERVISOR.id)
      .first<{ cnt: number }>();
    expect(cntRowsAfterFail?.cnt).toBe(0);
    const reqAfterFail = await db
      .prepare('SELECT status FROM cash_count_requests WHERE supervisor_id = ?')
      .bind(TEST_SUPERVISOR.id)
      .first<{ status: string }>();
    expect(reqAfterFail?.status).toBe('pending');

    await db.exec('DROP TRIGGER fail_req_update;');
    const okCount = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 250000 }),
      },
      env
    );
    expect(okCount.status).toBe(201);
  });

  it('cancelling an entry closes its open correction request', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const today = new Date().toISOString().slice(0, 10);

    const txRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 120000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Entry to cancel',
        }),
      },
      env
    );
    expect(txRes.status).toBe(201);
    const tx = ((await txRes.json()) as { transaction: { id: string } }).transaction;

    const crRes = await app.request(
      `/api/ledger/transactions/${tx.id}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ amountPaise: 140000, reason: 'Wrong amount' }),
      },
      env
    );
    expect(crRes.status).toBe(201);
    const cr = ((await crRes.json()) as { request: { id: string } }).request;

    const sumBefore = await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)
    ).json() as { pending: { correctionRequestsCount: number } };
    expect(sumBefore.pending.correctionRequestsCount).toBe(1);

    const cancelRes = await app.request(
      `/api/ledger/transactions/${tx.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Duplicate voucher' }),
      },
      env
    );
    expect(cancelRes.status).toBe(200);

    const crAfter = await db
      .prepare('SELECT status, reviewed_by, review_note FROM correction_requests WHERE id = ?')
      .bind(cr.id)
      .first<{ status: string; reviewed_by: string | null; review_note: string | null }>();
    expect(crAfter?.status).toBe('rejected');
    expect(crAfter?.reviewed_by).toBe(TEST_OWNER.id);
    expect(crAfter?.review_note).toContain('Duplicate voucher');

    const sumAfter = await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)
    ).json() as { pending: { correctionRequestsCount: number } };
    expect(sumAfter.pending.correctionRequestsCount).toBe(0);
  });

  it('applies migration 0010 on an existing populated 0009 database without data loss', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const readMig = (name: string) =>
      readFileSync(resolve(process.cwd(), 'drizzle', name), 'utf8').replace(/-->\s*statement-breakpoint/g, '');

    const migDb = createMemoryD1();
    for (const file of [
      '0000_broad_wong.sql',
      '0001_standard_heads.sql',
      '0002_session_and_lockout.sql',
      '0003_locked_entries.sql',
      '0004_correction_requests.sql',
      '0005_handovers_and_client_money.sql',
      '0006_cash_counts.sql',
      '0007_large_expense_flags.sql',
      '0008_daily_reviews.sql',
      '0009_surprise_cash_counts.sql',
    ]) {
      await migDb.exec(readMig(file));
    }

    const { hash, salt } = await hashPin('1234');
    const now = Date.now();
    await migDb
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_m_owner', 'Owner Mig', '9000000001', ?, ?, 'owner', 1, ?),
                ('usr_m_sup', 'Sup Mig', '9000000002', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(hash, salt, now, hash, salt, now)
      .run();
    await migDb
      .prepare(`INSERT INTO sites (id, name, code, is_active, created_at) VALUES ('site_m1', 'Site M1', 'SM1', 1, ?)`)
      .bind(now)
      .run();
    await migDb
      .prepare(
        `INSERT INTO cash_handovers (id, owner_id, supervisor_id, site_id, amount_paise, mode, handover_date, note, status, created_at)
         VALUES ('hnd_m1', 'usr_m_owner', 'usr_m_sup', 'site_m1', 500000, 'cash', '2026-12-18', 'Keep me', 'pending', ?)`
      )
      .bind(now)
      .run();
    await migDb
      .prepare(
        `INSERT INTO cash_counts (id, supervisor_id, counted_paise, expected_paise, difference_paise, note, count_kind, is_baseline_accepted, created_at)
         VALUES ('cnt_m1', 'usr_m_sup', 500000, 500000, 0, 'Initial count', 'weekly', 1, ?)`
      )
      .bind(now)
      .run();

    await migDb.exec(readMig('0010_handover_cancel_and_void_counts.sql'));

    const hndRow = await migDb
      .prepare('SELECT amount_paise, status, cancelled_at, cancelled_by, cancel_reason FROM cash_handovers WHERE id = ?')
      .bind('hnd_m1')
      .first<{
        amount_paise: number;
        status: string;
        cancelled_at: number | null;
        cancelled_by: string | null;
        cancel_reason: string | null;
      }>();
    expect(hndRow).toEqual({
      amount_paise: 500000,
      status: 'pending',
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
    });

    const cntRow = await migDb
      .prepare('SELECT counted_paise, is_baseline_accepted, voided_at, voided_by, void_reason FROM cash_counts WHERE id = ?')
      .bind('cnt_m1')
      .first<{
        counted_paise: number;
        is_baseline_accepted: number;
        voided_at: number | null;
        voided_by: string | null;
        void_reason: string | null;
      }>();
    expect(cntRow).toEqual({
      counted_paise: 500000,
      is_baseline_accepted: 1,
      voided_at: null,
      voided_by: null,
      void_reason: null,
    });
  });

  it('cancels pending, disputed, and confirmed handovers atomically with audit logs, repeat idempotency, and Audit tab reverse sync (Item 1)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const today = new Date().toISOString().slice(0, 10);

    const createHo = async (amountPaise: number, note: string) => {
      const res = await app.request(
        '/api/admin/handovers',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({
            supervisorId: TEST_SUPERVISOR.id,
            siteId: TEST_SITE.id,
            amountPaise,
            mode: 'cash',
            handoverDate: today,
            note,
          }),
        },
        env
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as { handover: { id: string } }).handover;
    };

    // 1. Pending handover: supervisor cannot cancel (403); empty reason rejected (400)
    const hPending = await createHo(200000, 'Pending cancel test');
    const supTry = await app.request(
      `/api/admin/handovers/${hPending.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ reason: 'Supervisor attempt' }),
      },
      env
    );
    expect(supTry.status).toBe(403);

    const badReason = await app.request(
      `/api/admin/handovers/${hPending.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'ab' }),
      },
      env
    );
    expect(badReason.status).toBe(400);

    const cancelPending = await app.request(
      `/api/admin/handovers/${hPending.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Cash not sent today' }),
      },
      env
    );
    expect(cancelPending.status).toBe(200);
    const cpBody = (await cancelPending.json()) as { handover: { status: string; cancelReason: string | null } };
    expect(cpBody.handover.status).toBe('cancelled');
    expect(cpBody.handover.cancelReason).toBe('Cash not sent today');

    // No transaction created; cash count unblocked; supervisor confirm/dispute blocked (409)
    const txForPending = await db
      .prepare('SELECT COUNT(*) AS cnt FROM transactions WHERE client_mutation_id = ?')
      .bind(`handover:${hPending.id}`)
      .first<{ cnt: number }>();
    expect(txForPending?.cnt).toBe(0);

    const countStatus = await (
      await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)
    ).json() as { hasPendingHandover?: boolean };
    expect(countStatus.hasPendingHandover).toBe(false);

    const confirmCancelled = await app.request(
      `/api/ledger/handovers/${hPending.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(confirmCancelled.status).toBe(409);

    // Repeat cancel does nothing a second time (no extra audit logs)
    const repeatPending = await app.request(
      `/api/admin/handovers/${hPending.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Different second reason' }),
      },
      env
    );
    expect(repeatPending.status).toBe(200);
    const repeatBody = (await repeatPending.json()) as { idempotent?: boolean; handover: { cancelReason: string } };
    expect(repeatBody.idempotent).toBe(true);
    expect(repeatBody.handover.cancelReason).toBe('Cash not sent today');

    const pendingCancelAudits = await db
      .prepare("SELECT COUNT(*) AS cnt FROM audit_logs WHERE entity_type = 'cash_handover' AND entity_id = ? AND action = 'cancel'")
      .bind(hPending.id)
      .first<{ cnt: number }>();
    expect(pendingCancelAudits?.cnt).toBe(1);

    // 2. Disputed handover cancel
    const hDisputed = await createHo(150000, 'Dispute cancel test');
    const dispRes = await app.request(
      `/api/ledger/handovers/${hDisputed.id}/dispute`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ reason: 'Wrong amount claimed' }),
      },
      env
    );
    expect(dispRes.status).toBe(200);

    const cancelDisputed = await app.request(
      `/api/admin/handovers/${hDisputed.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Re-issuing correct handover' }),
      },
      env
    );
    expect(cancelDisputed.status).toBe(200);

    // 3. Confirmed handover: atomic cancel with linked transaction
    const hConf = await createHo(500000, 'Confirmed cancel test');
    const confRes = await app.request(
      `/api/ledger/handovers/${hConf.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(confRes.status).toBe(200);
    const confBody = (await confRes.json()) as { transaction: { id: string } };

    // Simulate failure mid-batch on transactions update -> handover must remain confirmed
    await db.exec(`
      CREATE TRIGGER fail_tx_cancel_atomic
      BEFORE UPDATE ON transactions
      WHEN NEW.cancelled_at IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'simulated tx cancel fail');
      END;
    `);
    const failConfCancel = await app.request(
      `/api/admin/handovers/${hConf.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Rollback check' }),
      },
      env
    );
    expect(failConfCancel.status).toBe(500);
    const hoStillConf = await db
      .prepare('SELECT status FROM cash_handovers WHERE id = ?')
      .bind(hConf.id)
      .first<{ status: string }>();
    expect(hoStillConf?.status).toBe('confirmed');
    await db.exec('DROP TRIGGER fail_tx_cancel_atomic;');

    const cancelConf = await app.request(
      `/api/admin/handovers/${hConf.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Cheque bounced / void' }),
      },
      env
    );
    expect(cancelConf.status).toBe(200);

    const txAfterCancel = await db
      .prepare('SELECT cancelled_at, cancel_reason FROM transactions WHERE id = ?')
      .bind(confBody.transaction.id)
      .first<{ cancelled_at: number | null; cancel_reason: string | null }>();
    expect(txAfterCancel?.cancelled_at).toBeTruthy();
    expect(txAfterCancel?.cancel_reason).toContain('Cheque bounced / void');

    // Balance and Daily Summary ignore cancelled handover & its cancelled entry
    const ledgerAfter = await (
      await app.request('/api/ledger/transactions', { headers: { Cookie: supCookie } }, env)
    ).json() as { summary: { balancePaise: number }; transactions: Array<{ id: string; cancelledAt: number | null }> };
    expect(ledgerAfter.summary.balancePaise).toBe(0);
    expect(ledgerAfter.transactions.some((t) => t.id === confBody.transaction.id && t.cancelledAt)).toBe(true);

    // 4. Reverse direction: cancelling linked transaction from Audit tab marks handover cancelled too
    const hAudit = await createHo(300000, 'Audit cancel sync');
    const confAuditRes = await app.request(
      `/api/ledger/handovers/${hAudit.id}/confirm`,
      { method: 'POST', headers: { Cookie: supCookie } },
      env
    );
    expect(confAuditRes.status).toBe(200);
    const confAuditBody = (await confAuditRes.json()) as { transaction: { id: string } };

    const auditCancelTx = await app.request(
      `/api/ledger/transactions/${confAuditBody.transaction.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Cancelled from Owner Audit tab' }),
      },
      env
    );
    expect(auditCancelTx.status).toBe(200);

    const hAuditRow = await db
      .prepare('SELECT status, cancel_reason FROM cash_handovers WHERE id = ?')
      .bind(hAudit.id)
      .first<{ status: string; cancel_reason: string | null }>();
    expect(hAuditRow).toEqual({
      status: 'cancelled',
      cancel_reason: 'Cancelled from Owner Audit tab',
    });

    const sumRes = await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)
    ).json() as {
      supervisors: Array<{ supervisorId: string; expectedCashInHandPaise: number }>;
      pending: { unconfirmedHandoversCount: number; disputedHandoversCount: number };
    };
    expect(sumRes.pending.unconfirmedHandoversCount).toBe(0);
    expect(sumRes.pending.disputedHandoversCount).toBe(0);
    expect(sumRes.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)?.expectedCashInHandPaise).toBe(0);

    const listHo = await (
      await app.request('/api/ledger/handovers', { headers: { Cookie: supCookie } }, env)
    ).json() as { handovers: Array<{ id: string; status: string; cancelReason: string | null }> };
    expect(listHo.handovers.filter((h) => h.status === 'cancelled').length).toBe(4);
  });

  it('allows Owner only to void cash counts with required reason, ignores voided counts, falls back baseline, reopens surprise requests, and restores weekly due status (Item 2)', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const today = new Date().toISOString().slice(0, 10);

    // Give supervisor ₹5,000 cash received (verified client entry for clean cash balance)
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'received',
          amountPaise: 500000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_party',
          headId: 'hd_party_payment',
          payerName: 'Client Start',
          details: 'Float',
        }),
      },
      env
    );

    // 1. Supervisor submits weekly count with ₹500 difference (counted ₹4,500 vs expected ₹5,000)
    const wkRes = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 450000, note: 'Weekly miscounted' }),
      },
      env
    );
    expect(wkRes.status).toBe(201);
    const wkCount = ((await wkRes.json()) as { count: { id: string } }).count;

    // Owner accepts wkCount as baseline
    const acc1 = await app.request(
      `/api/admin/cash-counts/${wkCount.id}/accept`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );
    expect(acc1.status).toBe(200);

    // Supervisor cannot void or edit
    const supVoidTry = await app.request(
      `/api/admin/cash-counts/${wkCount.id}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ reason: 'Supervisor trying void' }),
      },
      env
    );
    expect(supVoidTry.status).toBe(403);
    const supVoidLedger = await app.request(
      `/api/ledger/cash-counts/${wkCount.id}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ reason: 'Supervisor trying void' }),
      },
      env
    );
    expect(supVoidLedger.status).toBe(403);

    // Short/missing reason fails (400)
    const badVoid = await app.request(
      `/api/admin/cash-counts/${wkCount.id}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'no' }),
      },
      env
    );
    expect(badVoid.status).toBe(400);

    // Owner voids weekly count
    const voidWk = await app.request(
      `/api/admin/cash-counts/${wkCount.id}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Entered wrong denomination' }),
      },
      env
    );
    expect(voidWk.status).toBe(200);

    // Voided weekly count stays in history, ignored for lastCount/overdue/differences/baseline, AND makes supervisor due again
    const supStatusAfterVoid = await (
      await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)
    ).json() as {
      lastCount: unknown;
      hasAcceptedBaseline: boolean;
      isOverdue: boolean;
      balanceHidden: boolean;
      recentCounts: Array<{ id: string; voidedAt: number | null; voidReason: string | null }>;
    };
    expect(supStatusAfterVoid.lastCount).toBeNull();
    expect(supStatusAfterVoid.hasAcceptedBaseline).toBe(false);
    expect(supStatusAfterVoid.isOverdue).toBe(true);
    expect(supStatusAfterVoid.balanceHidden).toBe(true);
    const stayedInSupHist = supStatusAfterVoid.recentCounts.find((c) => c.id === wkCount.id);
    expect(stayedInSupHist?.voidedAt).toBeTruthy();
    expect(stayedInSupHist?.voidReason).toBe('Entered wrong denomination');

    const adminAfterVoid = await (
      await app.request('/api/admin/cash-counts', { headers: { Cookie: ownerCookie } }, env)
    ).json() as {
      supervisors: Array<{ supervisorId: string; expectedCashPaise: number; lastCount: unknown; isOverdue: boolean; hasAcceptedBaseline: boolean }>;
      counts: Array<{ id: string; voidedAt: number | null; canAcceptBaseline?: boolean }>;
    };
    const supMeta = adminAfterVoid.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)!;
    expect(supMeta.expectedCashPaise).toBe(500000); // falls back to no baseline (₹5,000 ledger)
    expect(supMeta.lastCount).toBeNull();
    expect(supMeta.isOverdue).toBe(true);
    expect(supMeta.hasAcceptedBaseline).toBe(false);
    expect(adminAfterVoid.counts.find((c) => c.id === wkCount.id)?.canAcceptBaseline).toBe(false);

    const sumAfterVoid = await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)
    ).json() as {
      supervisors: Array<{ supervisorId: string; expectedCashInHandPaise: number; lastCountDifferencePaise: number | null; isOverdue: boolean }>;
      pending: { cashCountDifferencesCount: number; overdueCountsCount: number };
    };
    expect(sumAfterVoid.pending.cashCountDifferencesCount).toBe(0);
    expect(sumAfterVoid.pending.overdueCountsCount).toBeGreaterThanOrEqual(1);
    expect(sumAfterVoid.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)?.lastCountDifferencePaise).toBeNull();

    // Audit recorded once (repeat void does nothing)
    const voidRepeat = await app.request(
      `/api/admin/cash-counts/${wkCount.id}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Repeat void' }),
      },
      env
    );
    expect(voidRepeat.status).toBe(200);
    const auditVoids = await db
      .prepare("SELECT COUNT(*) AS cnt FROM audit_logs WHERE entity_type = 'cash_count' AND entity_id = ? AND action = 'void'")
      .bind(wkCount.id)
      .first<{ cnt: number }>();
    expect(auditVoids?.cnt).toBe(1);

    // Accepting voided count as baseline blocked (409)
    const accVoided = await app.request(
      `/api/admin/cash-counts/${wkCount.id}/accept`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );
    expect(accVoided.status).toBe(409);

    // 2. Supervisor submits replacement weekly count #2 -> clears due status and can be accepted as baseline
    const wk2Res = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 500000, note: 'Replacement count' }),
      },
      env
    );
    expect(wk2Res.status).toBe(201);
    const wk2 = ((await wk2Res.json()) as { count: { id: string } }).count;

    const supStatusAfterWk2 = await (
      await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)
    ).json() as { isOverdue: boolean; balanceHidden: boolean; firstCountId: string };
    expect(supStatusAfterWk2.isOverdue).toBe(false);
    expect(supStatusAfterWk2.balanceHidden).toBe(false);
    expect(supStatusAfterWk2.firstCountId).toBe(wk2.id);

    const acc2 = await app.request(
      `/api/admin/cash-counts/${wk2.id}/accept`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );
    expect(acc2.status).toBe(200);

    // Also verify next-oldest valid accepted count fallback directly
    const nextAccId = 'cnt_next_accepted';
    await db
      .prepare(
        `INSERT INTO cash_counts (id, supervisor_id, counted_paise, expected_paise, difference_paise, note, count_kind, is_baseline_accepted, accepted_by, accepted_at, created_at)
         VALUES (?, ?, 480000, 500000, -20000, 'Second accepted baseline', 'weekly', 1, ?, ?, ?)`
      )
      .bind(nextAccId, TEST_SUPERVISOR.id, TEST_OWNER.id, Date.now(), Date.now() + 5)
      .run();

    // Void wk2 -> nextAccId automatically becomes the active baseline
    const voidWk2 = await app.request(
      `/api/admin/cash-counts/${wk2.id}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Switch to next accepted' }),
      },
      env
    );
    expect(voidWk2.status).toBe(200);
    const adminFallback = await (
      await app.request('/api/admin/cash-counts', { headers: { Cookie: ownerCookie } }, env)
    ).json() as { supervisors: Array<{ supervisorId: string; expectedCashPaise: number; hasAcceptedBaseline: boolean }> };
    const fbSup = adminFallback.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)!;
    expect(fbSup.hasAcceptedBaseline).toBe(true);
    expect(fbSup.expectedCashPaise).toBe(480000);

    // Void nextAccId -> now none remains as accepted baseline
    await app.request(
      `/api/admin/cash-counts/${nextAccId}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Void second baseline' }),
      },
      env
    );
    // Cleanly submit a non-overdue baseline or test surprise request reopen
    // 3. Surprise count voiding reopens its cash_count_request so supervisor must count again
    const reqSurp = await app.request(
      '/api/admin/cash-counts/request',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, note: 'Surprise check' }),
      },
      env
    );
    expect(reqSurp.status).toBe(201);
    const surpReq = ((await reqSurp.json()) as { request: { id: string } }).request;

    const submitSurp = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 490000, note: 'Rushed count' }),
      },
      env
    );
    expect(submitSurp.status).toBe(201);
    const surpCount = ((await submitSurp.json()) as { count: { id: string } }).count;

    const voidSurp = await app.request(
      `/api/admin/cash-counts/${surpCount.id}/void`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Photo or count was wrong' }),
      },
      env
    );
    expect(voidSurp.status).toBe(200);

    const statusAfterSurpVoid = await (
      await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: supCookie } }, env)
    ).json() as { pendingSurpriseRequest: { id: string; status: string } | null; balanceHidden: boolean };
    expect(statusAfterSurpVoid.pendingSurpriseRequest?.id).toBe(surpReq.id);
    expect(statusAfterSurpVoid.pendingSurpriseRequest?.status).toBe('pending');
    expect(statusAfterSurpVoid.balanceHidden).toBe(true);

    // Supervisor can now submit against reopened surprise request
    const resubmitSurp = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ countedPaise: 500000, note: 'Proper surprise count' }),
      },
      env
    );
    expect(resubmitSurp.status).toBe(201);
    const resubmitted = ((await resubmitSurp.json()) as { count: { countKind: string } }).count;
    expect(resubmitted.countKind).toBe('surprise');
  });

  it('applies migration 0011 on an existing populated 0010 database without data loss (Salary Module)', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const readMig = (name: string) =>
      readFileSync(resolve(process.cwd(), 'drizzle', name), 'utf8').replace(/-->\s*statement-breakpoint/g, '');

    const migDb = createMemoryD1();
    for (const file of [
      '0000_broad_wong.sql',
      '0001_standard_heads.sql',
      '0002_session_and_lockout.sql',
      '0003_locked_entries.sql',
      '0004_correction_requests.sql',
      '0005_handovers_and_client_money.sql',
      '0006_cash_counts.sql',
      '0007_large_expense_flags.sql',
      '0008_daily_reviews.sql',
      '0009_surprise_cash_counts.sql',
      '0010_handover_cancel_and_void_counts.sql',
    ]) {
      await migDb.exec(readMig(file));
    }

    const { hash, salt } = await hashPin('1234');
    const now = Date.now();
    await migDb
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_s_owner', 'Owner Sal', '9000000011', ?, ?, 'owner', 1, ?)`
      )
      .bind(hash, salt, now)
      .run();
    await migDb
      .prepare(`INSERT INTO sites (id, name, code, is_active, created_at) VALUES ('site_s1', 'Site S1', 'SS1', 1, ?)`)
      .bind(now)
      .run();
    await migDb
      .prepare(
        `INSERT INTO transactions
         (id, client_mutation_id, supervisor_id, site_id, type, amount_paise, mode, txn_date, category_id, head_id, details, created_at, updated_at)
         VALUES ('txn_pre_sal', ?, 'usr_s_owner', 'site_s1', 'paid', 100000, 'cash', '2026-12-18', 'cat_fuel', 'hd_petrol', 'Keep pre-salary row', ?, ?)`
      )
      .bind(crypto.randomUUID(), now, now)
      .run();

    await migDb.exec(readMig('0011_salary_module.sql'));

    const preserved = await migDb
      .prepare('SELECT amount_paise, details FROM transactions WHERE id = ?')
      .bind('txn_pre_sal')
      .first<{ amount_paise: number; details: string }>();
    expect(preserved).toEqual({ amount_paise: 100000, details: 'Keep pre-salary row' });

    const tables = await migDb
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('salary_payees', 'salary_payments') ORDER BY name`)
      .all<{ name: string }>();
    expect(tables.results.map((r) => r.name)).toEqual(['salary_payees', 'salary_payments']);
  });

  it('manages salary payees, direct bank payments, advances/recoveries, courier atomic flow with deposit slip/mismatch, and payee confirmation with audit logs (Salary Core)', async () => {
    await seedTestFixtures(db);
    // Add second supervisor: courier supervisor & a third supervisor (linked as payee)
    const { hash, salt } = await hashPin('3333');
    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_courier', 'Raju Courier', '8888888882', ?, ?, 'supervisor', 1, ?),
                ('usr_payee_acc', 'Mohan Foreman', '8888888883', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(hash, salt, now, hash, salt, now)
      .run();

    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const courierCookie = await loginCookie('8888888882', '3333');
    const payeeUserCookie = await loginCookie('8888888883', '3333');
    const otherSupCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    // 1. Only Owner can create/list/update payees
    const supCreatePayee = await app.request(
      '/api/salary/payees',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: otherSupCookie },
        body: JSON.stringify({ name: 'Blocked Payee' }),
      },
      env
    );
    expect(supCreatePayee.status).toBe(403);

    const p1Res = await app.request(
      '/api/salary/payees',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Hari Mason', linkedUserId: null, note: 'No app account' }),
      },
      env
    );
    expect(p1Res.status).toBe(201);
    const p1 = ((await p1Res.json()) as { payee: { id: string } }).payee;

    const p2Res = await app.request(
      '/api/salary/payees',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Mohan Foreman', linkedUserId: 'usr_payee_acc', note: 'Has account' }),
      },
      env
    );
    expect(p2Res.status).toBe(201);
    const p2 = ((await p2Res.json()) as { payee: { id: string } }).payee;

    // 2. Direct bank advance & recovery (moves no cash) + running advance balance across months
    const advDec = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId: p1.id,
          month: '2026-11',
          kind: 'advance',
          method: 'direct_bank',
          amountPaise: 500000,
          paymentDate: '2026-11-10',
          note: 'Nov advance',
        }),
      },
      env
    );
    expect(advDec.status).toBe(201);

    // Recovery cannot use cash_courier (moves no cash)
    const badRec = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId: p1.id,
          month: '2026-12',
          kind: 'recovery',
          method: 'cash_courier',
          courierSupervisorId: 'usr_courier',
          amountPaise: 200000,
          paymentDate: '2026-12-05',
          note: 'Bad courier recovery',
        }),
      },
      env
    );
    expect(badRec.status).toBe(400);

    const recDec = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId: p1.id,
          month: '2026-12',
          kind: 'recovery',
          method: 'recovery',
          amountPaise: 200000,
          paymentDate: '2026-12-05',
          note: 'Deducted from Dec salary',
        }),
      },
      env
    );
    expect(recDec.status).toBe(201);

    // Owner records Dec salary via cash courier for Mohan (linked account)
    const salCourier = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId: p2.id,
          month: '2026-12',
          kind: 'salary',
          method: 'cash_courier',
          courierSupervisorId: 'usr_courier',
          amountPaise: 1000000,
          paymentDate: '2026-12-18',
          note: 'Dec wages',
          siteId: TEST_SITE.id,
        }),
      },
      env
    );
    expect(salCourier.status).toBe(201);
    const salJob = ((await salCourier.json()) as { payment: { id: string } }).payment;

    // Never edited or deleted (even by Owner)
    expect((await app.request(`/api/salary/payments/${salJob.id}`, { method: 'PATCH', headers: { Cookie: ownerCookie }, body: '{}' }, env)).status).toBe(403);
    expect((await app.request(`/api/salary/payments/${salJob.id}`, { method: 'DELETE', headers: { Cookie: ownerCookie } }, env)).status).toBe(403);

    // 3. Courier double-tap confirm: concurrent calls succeed atomically with 1 confirm audit log & 0 ledger transactions
    const [c1, c2] = await Promise.all([
      app.request(`/api/salary/payments/${salJob.id}/courier-confirm`, { method: 'POST', headers: { Cookie: courierCookie } }, env),
      app.request(`/api/salary/payments/${salJob.id}/courier-confirm`, { method: 'POST', headers: { Cookie: courierCookie } }, env),
    ]);
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);
    const cAudits = await db
      .prepare("SELECT COUNT(*) AS cnt FROM audit_logs WHERE entity_type = 'salary_payment' AND entity_id = ? AND action = 'courier_confirm'")
      .bind(salJob.id)
      .first<{ cnt: number }>();
    expect(cAudits?.cnt).toBe(1);

    // No rows created in normal site transactions!
    const ledgerTxCount = await db.prepare('SELECT COUNT(*) AS cnt FROM transactions').first<{ cnt: number }>();
    expect(ledgerTxCount?.cnt).toBe(0);

    // 4. Courier deposit requires slip photo & flags mismatched amount to Owner
    const noSlipForm = new FormData();
    noSlipForm.append('depositedAmountPaise', '1000000');
    const noSlipRes = await app.request(
      `/api/salary/payments/${salJob.id}/courier-deposit`,
      { method: 'POST', headers: { Cookie: courierCookie }, body: noSlipForm },
      env
    );
    expect(noSlipRes.status).toBe(400);

    const depForm = new FormData();
    depForm.append('depositedAmountPaise', '950000'); // ₹9,500 vs ₹10,000 mismatch!
    depForm.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'slip.jpg', { type: 'image/jpeg' }));
    const depRes = await app.request(
      `/api/salary/payments/${salJob.id}/courier-deposit`,
      { method: 'POST', headers: { Cookie: courierCookie }, body: depForm },
      env
    );
    expect(depRes.status).toBe(200);
    const depBody = (await depRes.json()) as { payment: { depositMismatchFlag: boolean; depositedAmountPaise: number } };
    expect(depBody.payment.depositMismatchFlag).toBe(true);
    expect(depBody.payment.depositedAmountPaise).toBe(950000);

    const mismatchAudit = await db
      .prepare("SELECT COUNT(*) AS cnt FROM audit_logs WHERE entity_type = 'salary_payment' AND entity_id = ? AND action = 'deposit_mismatch'")
      .bind(salJob.id)
      .first<{ cnt: number }>();
    expect(mismatchAudit?.cnt).toBe(1);

    // 5. Payee confirm: linked payee MUST confirm their own; Owner is blocked on linked payee
    const ownerPayeeConfBlocked = await app.request(
      `/api/salary/payments/${salJob.id}/payee-confirm`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );
    expect(ownerPayeeConfBlocked.status).toBe(403);

    const linkedPayeeConf = await app.request(
      `/api/salary/payments/${salJob.id}/payee-confirm`,
      { method: 'POST', headers: { Cookie: payeeUserCookie } },
      env
    );
    expect(linkedPayeeConf.status).toBe(200);

    // For payee WITHOUT app account (Hari Mason), courier deposits & Owner marks payee confirmed
    const p1Cash = await (
      await app.request(
        '/api/salary/payments',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({
            payeeId: p1.id,
            month: '2026-12',
            kind: 'salary',
            method: 'cash_courier',
            courierSupervisorId: 'usr_courier',
            amountPaise: 800000,
            paymentDate: '2026-12-18',
            note: 'Dec pay',
          }),
        },
        env
      )
    ).json() as { payment: { id: string } };
    await app.request(`/api/salary/payments/${p1Cash.payment.id}/courier-confirm`, { method: 'POST', headers: { Cookie: courierCookie } }, env);
    const slip2 = new FormData();
    slip2.append('depositedAmountPaise', '800000');
    slip2.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'slip2.jpg', { type: 'image/jpeg' }));
    await app.request(`/api/salary/payments/${p1Cash.payment.id}/courier-deposit`, { method: 'POST', headers: { Cookie: courierCookie }, body: slip2 }, env);

    const ownerMarksUnlinked = await app.request(
      `/api/salary/payments/${p1Cash.payment.id}/payee-confirm`,
      { method: 'POST', headers: { Cookie: ownerCookie } },
      env
    );
    expect(ownerMarksUnlinked.status).toBe(200);

    // 6. Owner register monthly breakdown & running advance balance (Nov +5000 adv -> 5000; Dec +8000 salary, -2000 rec -> running balance 3000)
    const reg = await (
      await app.request('/api/salary/payments', { headers: { Cookie: ownerCookie } }, env)
    ).json() as {
      monthlySummary: Array<{ payeeId: string; month: string; salaryPaidPaise: number; advancesPaise: number; recoveriesPaise: number; runningAdvanceBalancePaise: number }>;
      advanceBalances: Array<{ payeeId: string; currentAdvanceBalancePaise: number }>;
    };
    const hariNov = reg.monthlySummary.find((m) => m.payeeId === p1.id && m.month === '2026-11')!;
    const hariDec = reg.monthlySummary.find((m) => m.payeeId === p1.id && m.month === '2026-12')!;
    expect(hariNov).toMatchObject({ advancesPaise: 500000, salaryPaidPaise: 0, recoveriesPaise: 0, runningAdvanceBalancePaise: 500000 });
    expect(hariDec).toMatchObject({ advancesPaise: 0, salaryPaidPaise: 800000, recoveriesPaise: 200000, runningAdvanceBalancePaise: 300000 });
    expect(reg.advanceBalances.find((a) => a.payeeId === p1.id)?.currentAdvanceBalancePaise).toBe(300000);

    // 7. Cancel keeps history & excludes from totals/balances; disable payee keeps history & blocks new payments
    const cancelAdv = await app.request(
      `/api/salary/payments/${((await advDec.json()) as { payment: { id: string } }).payment.id}/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ reason: 'Entered twice' }),
      },
      env
    );
    expect(cancelAdv.status).toBe(200);

    await app.request(
      `/api/salary/payees/${p1.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ isActive: false }),
      },
      env
    );
    const payDisabled = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId: p1.id,
          month: '2026-12',
          kind: 'salary',
          method: 'direct_bank',
          amountPaise: 100000,
          paymentDate: '2026-12-18',
        }),
      },
      env
    );
    expect(payDisabled.status).toBe(400);

    // Disabled payee payments stay in history & CSV export works for Owner only
    const regAfterDisable = await (
      await app.request('/api/salary/payments', { headers: { Cookie: ownerCookie } }, env)
    ).json() as { payments: Array<{ payeeId: string; cancelledAt: number | null }> };
    expect(regAfterDisable.payments.filter((p) => p.payeeId === p1.id).length).toBe(3);

    const csvOwner = await app.request('/api/salary/export.csv', { headers: { Cookie: ownerCookie } }, env);
    expect(csvOwner.status).toBe(200);
    expect(await csvOwner.text()).toContain('Hari Mason');
  });

  it('integrates courier held salary cash into cash counts (with pending block and separate line), enforces strict privacy, and computes salary Daily Summary items', async () => {
    await seedTestFixtures(db);
    const { hash, salt } = await hashPin('3333');
    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_courier2', 'Courier Kishan', '8888888884', ?, ?, 'supervisor', 1, ?),
                ('usr_payee_a', 'Payee Asha', '8888888885', ?, ?, 'supervisor', 1, ?),
                ('usr_payee_b', 'Payee Bala', '8888888886', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(hash, salt, now, hash, salt, now, hash, salt, now)
      .run();

    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const courierCookie = await loginCookie('8888888884', '3333');
    const payeeACookie = await loginCookie('8888888885', '3333');
    const payeeBCookie = await loginCookie('8888888886', '3333');
    const otherSupCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const today = new Date().toISOString().slice(0, 10);

    const payeeA = ((await (
      await app.request('/api/salary/payees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Asha Worker', linkedUserId: 'usr_payee_a' }),
      }, env)
    ).json()) as { payee: { id: string } }).payee;
    const payeeB = ((await (
      await app.request('/api/salary/payees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Bala Worker', linkedUserId: 'usr_payee_b' }),
      }, env)
    ).json()) as { payee: { id: string } }).payee;

    // Owner records courier job ₹7,000 for Asha via Courier Kishan (+ proof photo)
    const job1 = ((await (
      await app.request('/api/salary/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId: payeeA.id,
          month: '2026-12',
          kind: 'salary',
          method: 'cash_courier',
          courierSupervisorId: 'usr_courier2',
          amountPaise: 700000,
          paymentDate: today,
          note: 'Secret private salary note',
          siteId: TEST_SITE.id,
        }),
      }, env)
    ).json()) as { payment: { id: string } }).payment;

    const proofPut = await app.request(`/api/salary/payments/${job1.id}/proof`, {
      method: 'PUT',
      headers: { Cookie: ownerCookie, 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    }, env);
    expect(proofPut.status).toBe(200);

    // Job 2: Direct bank ₹4,000 for Bala
    const job2 = ((await (
      await app.request('/api/salary/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId: payeeB.id,
          month: '2026-12',
          kind: 'advance',
          method: 'direct_bank',
          amountPaise: 400000,
          paymentDate: today,
          note: 'Secret Bala advance',
        }),
      }, env)
    ).json()) as { payment: { id: string } }).payment;

    // --- PRIVACY CHECKS ---
    // Other supervisor & Payee B cannot hit Owner register, Payees, CSV, Daily Summary, or Asha's proof
    for (const badCookie of [otherSupCookie, payeeBCookie, courierCookie]) {
      expect((await app.request('/api/salary/payments', { headers: { Cookie: badCookie } }, env)).status).toBe(403);
      expect((await app.request('/api/salary/payees', { headers: { Cookie: badCookie } }, env)).status).toBe(403);
      expect((await app.request('/api/salary/export.csv', { headers: { Cookie: badCookie } }, env)).status).toBe(403);
      expect((await app.request('/api/admin/daily-summary', { headers: { Cookie: badCookie } }, env)).status).toBe(403);
    }
    // Courier & Payee B & Other Sup cannot read Asha's proof photo; Asha & Owner CAN
    expect((await app.request(`/api/salary/payments/${job1.id}/proof`, { headers: { Cookie: payeeBCookie } }, env)).status).toBe(403);
    expect((await app.request(`/api/salary/payments/${job1.id}/proof`, { headers: { Cookie: courierCookie } }, env)).status).toBe(403);
    expect((await app.request(`/api/salary/payments/${job1.id}/proof`, { headers: { Cookie: payeeACookie } }, env)).status).toBe(200);

    // Other supervisor has 0 courier jobs and 0 my-payments
    const otherJobs = await (await app.request('/api/salary/courier-jobs', { headers: { Cookie: otherSupCookie } }, env)).json() as { jobs: unknown[] };
    const otherMy = await (await app.request('/api/salary/my-payments', { headers: { Cookie: otherSupCookie } }, env)).json() as { payments: unknown[] };
    expect(otherJobs.jobs.length).toBe(0);
    expect(otherMy.payments.length).toBe(0);

    // Payee A sees ONLY Asha's job, never Bala's
    const ashaMy = await (await app.request('/api/salary/my-payments', { headers: { Cookie: payeeACookie } }, env)).json() as {
      payments: Array<{ id: string }>;
    };
    expect(ashaMy.payments.map((p) => p.id)).toEqual([job1.id]);

    // Payee B cannot confirm Asha's job or deposit/confirm courier's job
    expect((await app.request(`/api/salary/payments/${job1.id}/payee-confirm`, { method: 'POST', headers: { Cookie: payeeBCookie } }, env)).status).toBe(403);
    expect((await app.request(`/api/salary/payments/${job1.id}/courier-confirm`, { method: 'POST', headers: { Cookie: payeeBCookie } }, env)).status).toBe(403);

    // Courier sees ONLY payeeName & amountPaise of jobs assigned to him (no kind, month, note, siteName, etc.)
    const courierJobs = await (await app.request('/api/salary/courier-jobs', { headers: { Cookie: courierCookie } }, env)).json() as {
      jobs: Array<Record<string, unknown>>;
    };
    expect(courierJobs.jobs.length).toBe(1);
    expect(courierJobs.jobs[0]!.payeeName).toBe('Asha Worker');
    expect(courierJobs.jobs[0]!.amountPaise).toBe(700000);
    expect(courierJobs.jobs[0]!).not.toHaveProperty('kind');
    expect(courierJobs.jobs[0]!).not.toHaveProperty('month');
    expect(courierJobs.jobs[0]!).not.toHaveProperty('note');
    expect(courierJobs.jobs[0]!).not.toHaveProperty('siteName');

    // Salary NEVER leaks into site ledger, CSV, large flags, or daily review
    const siteLedger = await (await app.request('/api/ledger/transactions', { headers: { Cookie: ownerCookie } }, env)).json() as {
      summary: { receivedPaise: number; paidPaise: number; count: number };
      bySite: unknown[];
    };
    expect(siteLedger.summary.count).toBe(0);
    expect(siteLedger.summary.paidPaise).toBe(0);
    const ledgerCsv = await (await app.request('/api/admin/export.csv', { headers: { Cookie: ownerCookie } }, env)).text();
    expect(ledgerCsv).not.toContain('Asha Worker');
    expect(ledgerCsv).not.toContain('Secret private salary note');
    const revQueue = await (await app.request('/api/admin/reviews', { headers: { Cookie: ownerCookie } }, env)).json() as { entries: unknown[] };
    expect(revQueue.entries.length).toBe(0);

    // --- CASH COUNT & DAILY SUMMARY INTEGRATION ---
    // While job1 awaits courier confirm: status hasPendingSalaryConfirmation = true & cash count blocked (409)
    const statusBeforeConfirm = await (
      await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: courierCookie } }, env)
    ).json() as { hasPendingSalaryConfirmation?: boolean; heldSalaryCashPaise?: number };
    expect(statusBeforeConfirm.hasPendingSalaryConfirmation).toBe(true);
    expect(statusBeforeConfirm.heldSalaryCashPaise).toBe(0);

    const blockedCount = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: courierCookie },
        body: JSON.stringify({ countedPaise: 0 }),
      },
      env
    );
    expect(blockedCount.status).toBe(409);

    // Courier confirms "I received ₹7,000" -> unblocked & heldSalaryCashPaise = 700,000
    await app.request(`/api/salary/payments/${job1.id}/courier-confirm`, { method: 'POST', headers: { Cookie: courierCookie } }, env);
    const statusAfterConfirm = await (
      await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: courierCookie } }, env)
    ).json() as { hasPendingSalaryConfirmation?: boolean; heldSalaryCashPaise?: number };
    expect(statusAfterConfirm.hasPendingSalaryConfirmation).toBe(false);
    expect(statusAfterConfirm.heldSalaryCashPaise).toBe(700000);

    // Cash count expects ₹7,000 (0 site cash + 7,000 held salary cash), separate from courier's normal ledger balance (still 0!)
    const courierLedger = await (await app.request('/api/ledger/transactions', { headers: { Cookie: courierCookie } }, env)).json() as {
      summary: { balancePaise: number };
    };
    expect(courierLedger.summary.balancePaise).toBe(0);

    const cntRes = await app.request(
      '/api/ledger/cash-counts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: courierCookie },
        body: JSON.stringify({ countedPaise: 700000, note: 'Holding salary cash' }),
      },
      env
    );
    expect(cntRes.status).toBe(201);
    const cntJson = (await cntRes.json()) as { count: { id: string; expectedPaise: number; differencePaise: number } };
    expect(cntJson.count.expectedPaise).toBe(700000);
    expect(cntJson.count.differencePaise).toBe(0);

    // Accept baseline while holding ₹7,000 salary cash, then confirm it does NOT double-count (expected still 700,000; drops to 0 after deposit!)
    await app.request(`/api/admin/cash-counts/${cntJson.count.id}/accept`, { method: 'POST', headers: { Cookie: ownerCookie } }, env);

    const adminCountsWhileHeld = await (
      await app.request('/api/admin/cash-counts', { headers: { Cookie: ownerCookie } }, env)
    ).json() as { supervisors: Array<{ supervisorId: string; expectedCashPaise: number; siteExpectedCashPaise?: number; heldSalaryCashPaise?: number }> };
    const kishanWhileHeld = adminCountsWhileHeld.supervisors.find((s) => s.supervisorId === 'usr_courier2')!;
    expect(kishanWhileHeld.heldSalaryCashPaise).toBe(700000);
    expect(kishanWhileHeld.expectedCashPaise).toBe(700000);

    // Simulate > 2 days passing before deposit -> Daily Summary detects salaryOverdueDepositCount = 1
    await db
      .prepare('UPDATE salary_payments SET courier_confirmed_at = ? WHERE id = ?')
      .bind(Date.now() - 3 * 24 * 60 * 60 * 1000, job1.id)
      .run();
    // Adjust baseline created_at earlier slightly or leave baseline later? Keeping baseline earlier so heldAtBaseline stays valid!
    await db
      .prepare('UPDATE cash_counts SET created_at = ? WHERE id = ?')
      .bind(Date.now() - 2 * 24 * 60 * 60 * 1000, cntJson.count.id)
      .run();

    const sumOverdue = await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)
    ).json() as {
      supervisors: Array<{ supervisorId: string; expectedCashInHandPaise: number; heldSalaryCashPaise?: number }>;
      pending: { salaryAwaitingCourierCount: number; salaryOverdueDepositCount: number; salaryMismatchCount: number; salaryAwaitingPayeeCount: number };
    };
    expect(sumOverdue.pending.salaryOverdueDepositCount).toBe(1);
    expect(sumOverdue.pending.salaryAwaitingCourierCount).toBe(0);
    expect(sumOverdue.supervisors.find((s) => s.supervisorId === 'usr_courier2')?.heldSalaryCashPaise).toBe(700000);

    // Courier deposits ₹6,800 (mismatch!) -> heldSalaryCashPaise drops to 0, expectedCashInHand drops to 0, mismatch = 1 & awaitingPayee = 1
    const slip = new FormData();
    slip.append('depositedAmountPaise', '680000');
    slip.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 's.jpg', { type: 'image/jpeg' }));
    await app.request(`/api/salary/payments/${job1.id}/courier-deposit`, { method: 'POST', headers: { Cookie: courierCookie }, body: slip }, env);

    const sumAfterDep = await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)
    ).json() as {
      supervisors: Array<{ supervisorId: string; expectedCashInHandPaise: number; heldSalaryCashPaise?: number }>;
      pending: { salaryOverdueDepositCount: number; salaryMismatchCount: number; salaryAwaitingPayeeCount: number };
    };
    expect(sumAfterDep.pending.salaryOverdueDepositCount).toBe(0);
    expect(sumAfterDep.pending.salaryMismatchCount).toBe(1);
    expect(sumAfterDep.pending.salaryAwaitingPayeeCount).toBe(1);
    expect(sumAfterDep.supervisors.find((s) => s.supervisorId === 'usr_courier2')?.heldSalaryCashPaise).toBe(0);
    expect(sumAfterDep.supervisors.find((s) => s.supervisorId === 'usr_courier2')?.expectedCashInHandPaise).toBe(0);
    expect(job2.id).toBeTruthy();
  });

  it('allows Owner to rename a user display name with before/after audit log and blocks supervisors', async () => {
    await seedTestFixtures(db);
    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const supCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);

    const supDenied = await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: supCookie },
        body: JSON.stringify({ name: 'Hacked Name' }),
      },
      env
    );
    expect(supDenied.status).toBe(403);

    const renameRes = await app.request(
      `/api/admin/users/${TEST_OWNER.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Vikram sir' }),
      },
      env
    );
    expect(renameRes.status).toBe(200);

    const boot = await (
      await app.request('/api/ledger/bootstrap', { headers: { Cookie: ownerCookie } }, env)
    ).json() as { user: { name: string } };
    expect(boot.user.name).toBe('Vikram sir');

    const auditRow = await db
      .prepare("SELECT action, before_json, after_json FROM audit_logs WHERE entity_type = 'user' AND entity_id = ? ORDER BY created_at DESC LIMIT 1")
      .bind(TEST_OWNER.id)
      .first<{ action: string; before_json: string | null; after_json: string | null }>();
    expect(auditRow?.action).toBe('update');
    expect(JSON.parse(auditRow?.before_json ?? 'null')).toMatchObject({ name: TEST_OWNER.name });
    expect(JSON.parse(auditRow?.after_json ?? 'null')).toMatchObject({ name: 'Vikram sir' });
  });

  it('applies migration 0012 on an existing populated 0011 database without data loss', async () => {
    const legacyDb = createMemoryD1();
    const migrations = [
      '0000_broad_wong.sql',
      '0001_standard_heads.sql',
      '0002_session_and_lockout.sql',
      '0003_locked_entries.sql',
      '0004_correction_requests.sql',
      '0005_handovers_and_client_money.sql',
      '0006_cash_counts.sql',
      '0007_large_expense_flags.sql',
      '0008_daily_reviews.sql',
      '0009_surprise_cash_counts.sql',
      '0010_handover_cancel_and_void_counts.sql',
      '0011_salary_module.sql',
    ];
    for (const file of migrations) {
      await legacyDb.exec(readFileSync(resolve(process.cwd(), 'drizzle', file), 'utf8'));
    }
    const creds = await hashPin('4321');
    await legacyDb
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('u_leg', 'Legacy Sup', '9111111111', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(creds.hash, creds.salt, Date.now())
      .run();

    await legacyDb.exec(
      readFileSync(resolve(process.cwd(), 'drizzle', '0012_supervisor_viewer.sql'), 'utf8')
    );

    const row = await legacyDb
      .prepare('SELECT id, name, can_review_others FROM users WHERE id = ?')
      .bind('u_leg')
      .first<{ id: string; name: string; can_review_others: number }>();
    expect(row).toEqual({ id: 'u_leg', name: 'Legacy Sup', can_review_others: 0 });
  });

  it('enforces reviewer supervisor read-only access across all operational and salary views, blocks all writes/manage/phones/CSV, and revokes immediately', async () => {
    await seedTestFixtures(db);
    const now = Date.now();
    const otherCreds = await hashPin('2222');
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_sup_2', 'Suresh Other', '9876543211', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(otherCreds.hash, otherCreds.salt, now)
      .run();
    await db
      .prepare('INSERT INTO supervisor_sites (supervisor_id, site_id) VALUES (?, ?)')
      .bind('usr_sup_2', TEST_SITE.id)
      .run();

    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const reviewerCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await loginCookie('9876543211', '2222');

    // Create an entry, receipt, query+reply photo, correction, handover, and salary payment for Suresh
    const otherTxnRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
        body: JSON.stringify({
          clientMutationId: '11111111-1111-4111-8111-111111111111',
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 600000,
          mode: 'cash',
          txnDate: new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10),
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Other supervisor fuel',
        }),
      },
      env
    );
    expect(otherTxnRes.status).toBe(201);
    const otherTxnId = ((await otherTxnRes.json()) as { transaction: { id: string } }).transaction.id;

    expect(
      (
        await app.request(
          `/api/ledger/transactions/${otherTxnId}/receipt`,
          {
            method: 'PUT',
            headers: { Cookie: otherCookie, 'Content-Type': 'image/jpeg' },
            body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
          },
          env
        )
      ).status
    ).toBe(200);

    const hndRes = await app.request(
      '/api/admin/handovers',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          supervisorId: 'usr_sup_2',
          siteId: TEST_SITE.id,
          amountPaise: 500000,
          mode: 'cash',
          handoverDate: new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10),
          note: 'Test handover',
        }),
      },
      env
    );
    const hndId = ((await hndRes.json()) as { handover: { id: string } }).handover.id;

    const corrRes = await app.request(
      `/api/ledger/transactions/${otherTxnId}/correction-requests`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
        body: JSON.stringify({ amountPaise: 650000, reason: 'Slip says 6500' }),
      },
      env
    );
    const corrId = ((await corrRes.json()) as { request: { id: string } }).request.id;

    const payeeRes = await app.request(
      '/api/salary/payees',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Hari Mason', note: '' }),
      },
      env
    );
    const payeeId = ((await payeeRes.json()) as { payee: { id: string } }).payee.id;
    const salRes = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId,
          month: '2026-12',
          kind: 'salary',
          method: 'direct_bank',
          amountPaise: 900000,
          paymentDate: new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10),
          note: 'Dec salary',
        }),
      },
      env
    );
    const salId = ((await salRes.json()) as { payment: { id: string } }).payment.id;

    // Normal supervisor MUST be blocked on reviewer endpoints and ?scope=all must stay scoped to self
    expect((await app.request('/api/admin/daily-summary', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/admin/reviews', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/admin/cash-counts', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/ledger/review-directory', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    const nonRevScope = (await (
      await app.request('/api/ledger/transactions?scope=all', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as { transactions: Array<{ id: string }> };
    expect(nonRevScope.transactions).toHaveLength(0);

    // Owner enables canReviewOthers on TEST_SUPERVISOR
    const grantRes = await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewOthers: true }),
      },
      env
    );
    expect(grantRes.status).toBe(200);

    const grantAudit = await db
      .prepare("SELECT before_json, after_json FROM audit_logs WHERE entity_type = 'user' AND entity_id = ? ORDER BY created_at DESC LIMIT 1")
      .bind(TEST_SUPERVISOR.id)
      .first<{ before_json: string | null; after_json: string | null }>();
    expect(JSON.parse(grantAudit?.before_json ?? 'null')).toMatchObject({ canReviewOthers: false });
    expect(JSON.parse(grantAudit?.after_json ?? 'null')).toMatchObject({ canReviewOthers: true });

    // Bootstrap exposes canReviewOthers
    const bootRev = (await (
      await app.request('/api/ledger/bootstrap', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as { user: { canReviewOthers?: boolean } };
    expect(bootRev.user.canReviewOthers).toBe(true);

    // Reviewer CAN read operational views (with phone redacted!) and salary
    const sumRes = await app.request('/api/admin/daily-summary', { headers: { Cookie: reviewerCookie } }, env);
    expect(sumRes.status).toBe(200);
    const sumJson = (await sumRes.json()) as { supervisors: Array<{ supervisorId: string; phone: string }> };
    expect(sumJson.supervisors.every((s) => s.phone === '')).toBe(true);

    const revRes = await app.request('/api/admin/reviews', { headers: { Cookie: reviewerCookie } }, env);
    expect(revRes.status).toBe(200);

    const cntRes = await app.request('/api/admin/cash-counts', { headers: { Cookie: reviewerCookie } }, env);
    expect(cntRes.status).toBe(200);
    const cntJson = (await cntRes.json()) as { supervisors: Array<{ phone: string }> };
    expect(cntJson.supervisors.every((s) => s.phone === '')).toBe(true);

    const dirRes = await app.request('/api/ledger/review-directory', { headers: { Cookie: reviewerCookie } }, env);
    expect(dirRes.status).toBe(200);
    const dirJson = (await dirRes.json()) as { supervisors: Array<Record<string, unknown>> };
    expect(dirJson.supervisors.every((s) => !('phone' in s) && !('pinHash' in s))).toBe(true);

    // ?scope=all returns Suresh's data; omitted scope still returns ONLY reviewer's own entries
    const allTxns = (await (
      await app.request('/api/ledger/transactions?scope=all', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as { transactions: Array<{ id: string }> };
    expect(allTxns.transactions.map((x) => x.id)).toContain(otherTxnId);
    const ownTxns = (await (
      await app.request('/api/ledger/transactions', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as { transactions: Array<{ id: string }> };
    expect(ownTxns.transactions).toHaveLength(0);

    const allCorr = (await (
      await app.request('/api/ledger/correction-requests?scope=all', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as { requests: Array<{ id: string }> };
    expect(allCorr.requests.map((r) => r.id)).toContain(corrId);

    const allHnd = (await (
      await app.request('/api/ledger/handovers?scope=all', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as { handovers: Array<{ id: string }> };
    expect(allHnd.handovers.map((h) => h.id)).toContain(hndId);

    expect((await app.request(`/api/ledger/transactions/${otherTxnId}/receipt`, { headers: { Cookie: reviewerCookie } }, env)).status).toBe(200);
    // Salary switch defaults to OFF for reviewers
    expect((await app.request('/api/salary/payees', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);

    // Owner enables canReviewSalary on TEST_SUPERVISOR; takes effect immediately
    expect(
      (
        await app.request(
          `/api/admin/users/${TEST_SUPERVISOR.id}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ canReviewSalary: true }),
          },
          env
        )
      ).status
    ).toBe(200);
    expect((await app.request('/api/salary/payees', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(200);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(200);

    // Reviewer MUST be blocked (403) on ALL manage, CSV export, and write endpoints
    const forbiddenChecks: Array<[string, RequestInit]> = [
      ['/api/admin/overview', {}],
      ['/api/admin/export.csv', {}],
      ['/api/salary/export.csv', {}],
      ['/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ largeExpenseLimitPaise: 100000 }) }],
      ['/api/admin/users', { method: 'POST', body: JSON.stringify({ name: 'X', phone: '9123456789', pin: '1234' }) }],
      [`/api/admin/users/${otherTxnId}`, { method: 'PATCH', body: JSON.stringify({ name: 'Hack' }) }],
      [`/api/admin/correction-requests/${corrId}/approve`, { method: 'POST' }],
      [`/api/admin/correction-requests/${corrId}/reject`, { method: 'POST', body: JSON.stringify({ note: 'No' }) }],
      ['/api/admin/handovers', { method: 'POST', body: JSON.stringify({ supervisorId: 'usr_sup_2', siteId: TEST_SITE.id, amountPaise: 10000, mode: 'cash', handoverDate: '2026-12-18' }) }],
      [`/api/admin/handovers/${hndId}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'No perm' }) }],
      [`/api/admin/transactions/${otherTxnId}/verify`, { method: 'POST' }],
      [`/api/admin/transactions/${otherTxnId}/review`, { method: 'POST', body: JSON.stringify({ action: 'checked' }) }],
      ['/api/admin/cash-counts/request', { method: 'POST', body: JSON.stringify({ supervisorId: 'usr_sup_2' }) }],
      [`/api/ledger/transactions/${otherTxnId}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'No perm' }) }],
      [`/api/ledger/transactions/${otherTxnId}`, { method: 'PATCH', body: JSON.stringify({ siteId: TEST_SITE.id, type: 'paid', amountPaise: 100, mode: 'cash', txnDate: '2026-12-18', categoryId: 'cat_fuel', headId: 'hd_diesel', details: 'hack' }) }],
      [`/api/ledger/transactions/${otherTxnId}/review-reply`, { method: 'POST', body: JSON.stringify({ note: 'Cannot reply for other' }) }],
      [`/api/ledger/handovers/${hndId}/confirm`, { method: 'POST' }],
      ['/api/salary/payees', { method: 'POST', body: JSON.stringify({ name: 'Bad' }) }],
      [`/api/salary/payments/${salId}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'Bad' }) }],
    ];
    for (const [url, init] of forbiddenChecks) {
      const res = await app.request(
        url,
        {
          ...init,
          headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
        },
        env
      );
      expect(res.status, `Expected 403 for ${init.method ?? 'GET'} ${url}`).toBe(403);
    }

    // Reviewer CAN still add their own entry
    const ownCreate = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
        body: JSON.stringify({
          clientMutationId: '22222222-2222-4222-8222-222222222222',
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 50000,
          mode: 'cash',
          txnDate: new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10),
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Own bike fuel',
        }),
      },
      env
    );
    expect(ownCreate.status).toBe(201);

    // Revoking canReviewOthers immediately revokes access on the existing session cookie
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewOthers: false }),
      },
      env
    );
    expect((await app.request('/api/admin/daily-summary', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
  });

  it('applies migration 0013 on a populated 0012 database keeping existing reviewers with salary off', async () => {
    const legacyDb = createMemoryD1();
    const migrations = [
      '0000_broad_wong.sql',
      '0001_standard_heads.sql',
      '0002_session_and_lockout.sql',
      '0003_locked_entries.sql',
      '0004_correction_requests.sql',
      '0005_handovers_and_client_money.sql',
      '0006_cash_counts.sql',
      '0007_large_expense_flags.sql',
      '0008_daily_reviews.sql',
      '0009_surprise_cash_counts.sql',
      '0010_handover_cancel_and_void_counts.sql',
      '0011_salary_module.sql',
      '0012_supervisor_viewer.sql',
    ];
    for (const file of migrations) {
      await legacyDb.exec(readFileSync(resolve(process.cwd(), 'drizzle', file), 'utf8'));
    }
    const creds = await hashPin('4321');
    await legacyDb
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, can_review_others, is_active, created_at)
         VALUES ('u_rev_old', 'Existing Reviewer', '9111111112', ?, ?, 'supervisor', 1, 1, ?)`
      )
      .bind(creds.hash, creds.salt, Date.now())
      .run();

    await legacyDb.exec(
      readFileSync(resolve(process.cwd(), 'drizzle', '0013_reviewer_salary.sql'), 'utf8')
    );

    const row = await legacyDb
      .prepare('SELECT id, can_review_others, can_review_salary FROM users WHERE id = ?')
      .bind('u_rev_old')
      .first<{ id: string; can_review_others: number; can_review_salary: number }>();
    expect(row).toEqual({ id: 'u_rev_old', can_review_others: 1, can_review_salary: 0 });
  });

  it('gates all reviewer salary data, proofs, deposit slips, held salary cash, and summary counts behind canReviewSalary with instant same-session revocation', async () => {
    await seedTestFixtures(db);
    const now = Date.now();
    const today = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
    const otherCreds = await hashPin('2222');
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_courier_1', 'Courier Sup', '9876543212', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(otherCreds.hash, otherCreds.salt, now)
      .run();

    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const reviewerCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const courierCookie = await loginCookie('9876543212', '2222');

    // Grant reviewer ONLY canReviewOthers (salary remains off)
    expect(
      (
        await app.request(
          `/api/admin/users/${TEST_SUPERVISOR.id}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ canReviewOthers: true }),
          },
          env
        )
      ).status
    ).toBe(200);

    // Owner cannot have canReviewSalary toggled
    expect(
      (
        await app.request(
          `/api/admin/users/${TEST_OWNER.id}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ canReviewSalary: true }),
          },
          env
        )
      ).status
    ).toBe(400);

    // Create payee, cash courier salary payment, proof photo, confirm receipt, and deposit slip
    const payeeRes = await app.request(
      '/api/salary/payees',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Ramesh Carpenter', note: '' }),
      },
      env
    );
    const payeeId = ((await payeeRes.json()) as { payee: { id: string } }).payee.id;

    const sal1Res = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId,
          month: today.slice(0, 7),
          kind: 'salary',
          method: 'cash_courier',
          courierSupervisorId: 'usr_courier_1',
          amountPaise: 800000,
          paymentDate: today,
          note: 'Held cash',
        }),
      },
      env
    );
    const sal1Id = ((await sal1Res.json()) as { payment: { id: string } }).payment.id;

    // Upload proof photo
    expect(
      (
        await app.request(
          `/api/salary/payments/${sal1Id}/proof`,
          {
            method: 'PUT',
            headers: { Cookie: ownerCookie, 'Content-Type': 'image/jpeg' },
            body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
          },
          env
        )
      ).status
    ).toBe(200);

    // Confirm courier receipt so heldSalaryCashPaise = 800000
    expect(
      (
        await app.request(
          `/api/salary/payments/${sal1Id}/courier-confirm`,
          { method: 'POST', headers: { Cookie: courierCookie } },
          env
        )
      ).status
    ).toBe(200);

    // Create a second salary payment and deposit it to test deposit-slip gating
    const sal2Res = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId,
          month: today.slice(0, 7),
          kind: 'advance',
          method: 'cash_courier',
          courierSupervisorId: 'usr_courier_1',
          amountPaise: 300000,
          paymentDate: today,
          note: 'Deposited advance',
        }),
      },
      env
    );
    const sal2Id = ((await sal2Res.json()) as { payment: { id: string } }).payment.id;
    await app.request(
      `/api/salary/payments/${sal2Id}/courier-confirm`,
      { method: 'POST', headers: { Cookie: courierCookie } },
      env
    );
    const fd = new FormData();
    fd.append('depositedAmountPaise', '300000');
    fd.append('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }), 'slip.jpg');
    expect(
      (
        await app.request(
          `/api/salary/payments/${sal2Id}/courier-deposit`,
          { method: 'POST', headers: { Cookie: courierCookie }, body: fd },
          env
        )
      ).status
    ).toBe(200);

    // While canReviewSalary is OFF: reviewer sees NO salary endpoints, proofs, slips, summary counts, or held salary cash
    expect((await app.request('/api/salary/payees', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request(`/api/salary/payments/${sal1Id}/proof`, { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request(`/api/salary/payments/${sal2Id}/deposit-slip`, { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);

    const sumOff = (await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as {
      salaryVisible?: boolean;
      supervisors: Array<{ supervisorId: string; expectedCashInHandPaise: number; heldSalaryCashPaise?: number }>;
      pending: Record<string, unknown>;
    };
    expect(sumOff.salaryVisible).toBe(false);
    expect('salaryAwaitingCourierCount' in sumOff.pending).toBe(false);
    expect('salaryOverdueDepositCount' in sumOff.pending).toBe(false);
    expect('salaryMismatchCount' in sumOff.pending).toBe(false);
    expect('salaryAwaitingPayeeCount' in sumOff.pending).toBe(false);
    const courierOffSum = sumOff.supervisors.find((s) => s.supervisorId === 'usr_courier_1')!;
    expect('heldSalaryCashPaise' in courierOffSum).toBe(false);
    expect(courierOffSum.expectedCashInHandPaise).toBe(0);

    const cntOff = (await (
      await app.request('/api/admin/cash-counts', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as {
      salaryVisible?: boolean;
      supervisors: Array<{ supervisorId: string; expectedCashPaise: number; heldSalaryCashPaise?: number }>;
    };
    expect(cntOff.salaryVisible).toBe(false);
    const courierOffCnt = cntOff.supervisors.find((s) => s.supervisorId === 'usr_courier_1')!;
    expect('heldSalaryCashPaise' in courierOffCnt).toBe(false);
    expect(courierOffCnt.expectedCashPaise).toBe(0);

    // Enabling canReviewSalary takes effect immediately on the same session cookie
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewSalary: true }),
      },
      env
    );
    const bootOn = (await (
      await app.request('/api/ledger/bootstrap', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as { user: { canReviewSalary?: boolean } };
    expect(bootOn.user.canReviewSalary).toBe(true);

    expect((await app.request('/api/salary/payees', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(200);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(200);
    expect((await app.request(`/api/salary/payments/${sal1Id}/proof`, { headers: { Cookie: reviewerCookie } }, env)).status).toBe(200);
    expect((await app.request(`/api/salary/payments/${sal2Id}/deposit-slip`, { headers: { Cookie: reviewerCookie } }, env)).status).toBe(200);

    const sumOn = (await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as {
      salaryVisible?: boolean;
      supervisors: Array<{ supervisorId: string; expectedCashInHandPaise: number; heldSalaryCashPaise?: number }>;
      pending: Record<string, unknown>;
    };
    expect(sumOn.salaryVisible).toBe(true);
    expect(sumOn.pending.salaryAwaitingPayeeCount).toBe(1);
    const courierOnSum = sumOn.supervisors.find((s) => s.supervisorId === 'usr_courier_1')!;
    expect(courierOnSum.heldSalaryCashPaise).toBe(800000);
    expect(courierOnSum.expectedCashInHandPaise).toBe(800000);

    // Switching canReviewSalary OFF takes effect immediately on the SAME session cookie
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewSalary: false }),
      },
      env
    );
    expect((await app.request('/api/salary/payees', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request(`/api/salary/payments/${sal1Id}/proof`, { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);
    expect((await app.request(`/api/salary/payments/${sal2Id}/deposit-slip`, { headers: { Cookie: reviewerCookie } }, env)).status).toBe(403);

    // Operational reviewer access remains active when only salary switch is turned off
    expect((await app.request('/api/admin/daily-summary', { headers: { Cookie: reviewerCookie } }, env)).status).toBe(200);
  });

  it('hides reviewer own expected cash, difference, held salary cash, and net balance while weekly or surprise count is pending, keeping others visible', async () => {
    await seedTestFixtures(db);
    const now = Date.now();
    const today = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
    const otherCreds = await hashPin('2222');
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_other_sup', 'Other Sup', '9876543213', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(otherCreds.hash, otherCreds.salt, now)
      .run();
    await db
      .prepare('INSERT INTO supervisor_sites (supervisor_id, site_id) VALUES (?, ?)')
      .bind('usr_other_sup', TEST_SITE.id)
      .run();

    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const reviewerCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await loginCookie('9876543213', '2222');

    // Grant reviewer + salary review so we also verify heldSalaryCashPaise is hidden while blind
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewOthers: true, canReviewSalary: true }),
      },
      env
    );

    // Record cash entries for both reviewer (TEST_SUPERVISOR) and other supervisor
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 250000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Reviewer petrol',
        }),
      },
      env
    );
    await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 120000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Other diesel',
        }),
      },
      env
    );

    // Give reviewer a confirmed held salary cash job (500000)
    const pRes = await app.request(
      '/api/salary/payees',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Mason A', note: '' }),
      },
      env
    );
    const pId = ((await pRes.json()) as { payee: { id: string } }).payee.id;
    const sRes = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId: pId,
          month: today.slice(0, 7),
          kind: 'salary',
          method: 'cash_courier',
          courierSupervisorId: TEST_SUPERVISOR.id,
          amountPaise: 500000,
          paymentDate: today,
          note: 'Salary hold',
        }),
      },
      env
    );
    const sId = ((await sRes.json()) as { payment: { id: string } }).payment.id;
    await app.request(
      `/api/salary/payments/${sId}/courier-confirm`,
      { method: 'POST', headers: { Cookie: reviewerCookie } },
      env
    );

    // Submit an initial count with a difference so lastCountDifferencePaise is non-zero
    expect(
      (
        await app.request(
          '/api/ledger/cash-counts',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
            body: JSON.stringify({ countedPaise: 200000, note: 'Initial' }),
          },
          env
        )
      ).status
    ).toBe(201);

    // Now request a surprise cash count on the reviewer -> balanceHidden MUST be true!
    expect(
      (
        await app.request(
          '/api/admin/cash-counts/request',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ supervisorId: TEST_SUPERVISOR.id, note: 'Check now' }),
          },
          env
        )
      ).status
    ).toBe(201);

    // 1. Daily Summary: reviewer row hidden, other row visible, diff counter excludes reviewer
    const sumBlind = (await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as {
      supervisors: Array<{
        supervisorId: string;
        balanceHidden?: boolean;
        expectedCashInHandPaise: number | null;
        siteExpectedCashInHandPaise: number | null;
        heldSalaryCashPaise?: number | null;
        netBalancePaise: number | null;
        lastCountDifferencePaise: number | null;
      }>;
      pending: { cashCountDifferencesCount: number };
    };
    const selfSum = sumBlind.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)!;
    const otherSum = sumBlind.supervisors.find((s) => s.supervisorId === 'usr_other_sup')!;
    expect(selfSum.balanceHidden).toBe(true);
    expect(selfSum.expectedCashInHandPaise).toBeNull();
    expect(selfSum.siteExpectedCashInHandPaise).toBeNull();
    expect(selfSum.heldSalaryCashPaise ?? null).toBeNull();
    expect(selfSum.netBalancePaise).toBeNull();
    expect(selfSum.lastCountDifferencePaise).toBeNull();
    expect(sumBlind.pending.cashCountDifferencesCount).toBe(0);
    expect(otherSum.expectedCashInHandPaise).toBe(-120000);
    expect(otherSum.netBalancePaise).toBe(-120000);

    // 2. Cash Counts: reviewer row & historical counts redacted, other visible
    const cntBlind = (await (
      await app.request('/api/admin/cash-counts', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as {
      supervisors: Array<{
        supervisorId: string;
        balanceHidden?: boolean;
        expectedCashPaise: number | null;
        heldSalaryCashPaise?: number | null;
        lastCount: { expectedPaise: number | null; differencePaise: number | null } | null;
      }>;
      counts: Array<{ supervisorId: string; expectedPaise: number | null; differencePaise: number | null }>;
    };
    const selfCnt = cntBlind.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)!;
    const otherCnt = cntBlind.supervisors.find((s) => s.supervisorId === 'usr_other_sup')!;
    expect(selfCnt.balanceHidden).toBe(true);
    expect(selfCnt.expectedCashPaise).toBeNull();
    expect(selfCnt.heldSalaryCashPaise ?? null).toBeNull();
    expect(selfCnt.lastCount?.expectedPaise).toBeNull();
    expect(selfCnt.lastCount?.differencePaise).toBeNull();
    expect(cntBlind.counts.filter((c) => c.supervisorId === TEST_SUPERVISOR.id).every((c) => c.expectedPaise === null && c.differencePaise === null)).toBe(true);
    expect(otherCnt.expectedCashPaise).toBe(-120000);

    // 3. Ledger ?scope=all: reviewer excluded from summary/bySupervisor so balance cannot be deduced by subtraction
    const ledgerAll = (await (
      await app.request('/api/ledger/transactions?scope=all', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as {
      selfBalanceHidden?: boolean;
      summary: { paidPaise: number; balancePaise: number };
      bySupervisor: Array<{ supervisorId: string }>;
    };
    expect(ledgerAll.selfBalanceHidden).toBe(true);
    expect(ledgerAll.summary.paidPaise).toBe(120000);
    expect(ledgerAll.summary.balancePaise).toBe(-120000);
    expect(ledgerAll.bySupervisor.some((s) => s.supervisorId === TEST_SUPERVISOR.id)).toBe(false);
    expect(ledgerAll.bySupervisor.some((s) => s.supervisorId === 'usr_other_sup')).toBe(true);

    // Filtering explicitly to self while blind returns balanceHidden: true & zeroed summary
    const ledgerSelf = (await (
      await app.request(
        `/api/ledger/transactions?scope=all&supervisorId=${TEST_SUPERVISOR.id}`,
        { headers: { Cookie: reviewerCookie } },
        env
      )
    ).json()) as {
      balanceHidden: boolean;
      summary: { paidPaise: number; balancePaise: number };
    };
    expect(ledgerSelf.balanceHidden).toBe(true);
    expect(ledgerSelf.summary.paidPaise).toBe(0);
    expect(ledgerSelf.summary.balancePaise).toBe(0);

    // 4. Own cash-counts/status redacts recentCounts expected/difference while blind
    const statusBlind = (await (
      await app.request('/api/ledger/cash-counts/status', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as {
      balanceHidden: boolean;
      recentCounts: Array<{ expectedPaise: number | null; differencePaise: number | null }>;
    };
    expect(statusBlind.balanceHidden).toBe(true);
    expect(statusBlind.recentCounts.every((c) => c.expectedPaise === null && c.differencePaise === null)).toBe(true);

    // 5. Submit surprise count -> reviewer's own row shows normally again!
    expect(
      (
        await app.request(
          '/api/ledger/cash-counts',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
            body: JSON.stringify({ countedPaise: 250000, note: 'Submitted surprise' }),
          },
          env
        )
      ).status
    ).toBe(201);

    const sumAfter = (await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as typeof sumBlind;
    const selfAfter = sumAfter.supervisors.find((s) => s.supervisorId === TEST_SUPERVISOR.id)!;
    expect(selfAfter.balanceHidden ?? false).toBe(false);
    expect(selfAfter.expectedCashInHandPaise).toBe(250000);
    expect(selfAfter.heldSalaryCashPaise).toBe(500000);
    expect(selfAfter.netBalancePaise).toBe(-250000);
    expect(selfAfter.lastCountDifferencePaise).toBe(0);
  });

  it('logs reviewer access to salary data, bill photos, reply photos, and deposit slips in audit_logs deduped to once per item per 10 minutes', async () => {
    await seedTestFixtures(db);
    const now = Date.now();
    const today = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
    const otherCreds = await hashPin('2222');
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_acc_other', 'Other Sup', '9876543214', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(otherCreds.hash, otherCreds.salt, now)
      .run();
    await db
      .prepare('INSERT INTO supervisor_sites (supervisor_id, site_id) VALUES (?, ?)')
      .bind('usr_acc_other', TEST_SITE.id)
      .run();

    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const reviewerCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await loginCookie('9876543214', '2222');

    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewOthers: true, canReviewSalary: true }),
      },
      env
    );

    // Create other supervisor transaction + bill photo
    const txRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 100000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_petrol',
          details: 'Bill access test',
        }),
      },
      env
    );
    const txId = ((await txRes.json()) as { transaction: { id: string } }).transaction.id;
    await app.request(
      `/api/ledger/transactions/${txId}/receipt`,
      {
        method: 'PUT',
        headers: { Cookie: otherCookie, 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      },
      env
    );

    // Create salary payment + proof + deposit slip
    const payeeRes = await app.request(
      '/api/salary/payees',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ name: 'Worker Log', note: '' }),
      },
      env
    );
    const payeeId = ((await payeeRes.json()) as { payee: { id: string } }).payee.id;
    const salRes = await app.request(
      '/api/salary/payments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({
          payeeId,
          month: today.slice(0, 7),
          kind: 'salary',
          method: 'cash_courier',
          courierSupervisorId: 'usr_acc_other',
          amountPaise: 400000,
          paymentDate: today,
          note: 'Log test',
        }),
      },
      env
    );
    const salId = ((await salRes.json()) as { payment: { id: string } }).payment.id;
    await app.request(
      `/api/salary/payments/${salId}/proof`,
      {
        method: 'PUT',
        headers: { Cookie: ownerCookie, 'Content-Type': 'image/jpeg' },
        body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      },
      env
    );
    await app.request(
      `/api/salary/payments/${salId}/courier-confirm`,
      { method: 'POST', headers: { Cookie: otherCookie } },
      env
    );
    const fd = new FormData();
    fd.append('depositedAmountPaise', '400000');
    fd.append('file', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }), 'slip.jpg');
    await app.request(
      `/api/salary/payments/${salId}/courier-deposit`,
      { method: 'POST', headers: { Cookie: otherCookie }, body: fd },
      env
    );

    // Owner opening these must NOT log reviewer_view entries
    await app.request(`/api/ledger/transactions/${txId}/receipt`, { headers: { Cookie: ownerCookie } }, env);
    await app.request('/api/salary/payments', { headers: { Cookie: ownerCookie } }, env);
    // Supervisor opening their own bill photo must NOT log reviewer_view entries
    await app.request(`/api/ledger/transactions/${txId}/receipt`, { headers: { Cookie: otherCookie } }, env);

    // Reviewer opens each item TWICE within 10 minutes
    await app.request('/api/salary/payees', { headers: { Cookie: reviewerCookie } }, env);
    await app.request('/api/salary/payees', { headers: { Cookie: reviewerCookie } }, env);
    await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env);
    await app.request('/api/salary/payments', { headers: { Cookie: reviewerCookie } }, env);
    await app.request(`/api/salary/payments/${salId}/proof`, { headers: { Cookie: reviewerCookie } }, env);
    await app.request(`/api/salary/payments/${salId}/proof`, { headers: { Cookie: reviewerCookie } }, env);
    await app.request(`/api/salary/payments/${salId}/deposit-slip`, { headers: { Cookie: reviewerCookie } }, env);
    await app.request(`/api/salary/payments/${salId}/deposit-slip`, { headers: { Cookie: reviewerCookie } }, env);
    await app.request(`/api/ledger/transactions/${txId}/receipt`, { headers: { Cookie: reviewerCookie } }, env);
    await app.request(`/api/ledger/transactions/${txId}/receipt`, { headers: { Cookie: reviewerCookie } }, env);

    const overview = (await (
      await app.request('/api/admin/overview', { headers: { Cookie: ownerCookie } }, env)
    ).json()) as {
      auditLogs: Array<{ actorId: string; entityType: string; entityId: string; action: string }>;
    };
    const revViews = overview.auditLogs.filter((l) => l.action.startsWith('reviewer_view'));
    expect(revViews.length).toBe(5);
    expect(revViews.every((l) => l.actorId === TEST_SUPERVISOR.id)).toBe(true);
    expect(revViews.some((l) => l.entityType === 'transaction' && l.entityId === txId && l.action === 'reviewer_view_receipt')).toBe(true);
    expect(revViews.some((l) => l.entityType === 'salary_payment' && l.entityId === salId && l.action === 'reviewer_view_proof')).toBe(true);
    expect(revViews.some((l) => l.entityType === 'salary_payment' && l.entityId === salId && l.action === 'reviewer_view_deposit_slip')).toBe(true);
    expect(revViews.some((l) => l.entityType === 'salary_payee' && l.action === 'reviewer_view')).toBe(true);
    expect(revViews.some((l) => l.entityType === 'salary_payment' && l.action === 'reviewer_view')).toBe(true);

    // Push the bill receipt access log back 11 minutes -> next open writes a second entry
    await db
      .prepare("UPDATE audit_logs SET created_at = ? WHERE action = 'reviewer_view_receipt' AND entity_id = ?")
      .bind(now - 11 * 60 * 1000, txId)
      .run();
    await app.request(`/api/ledger/transactions/${txId}/receipt`, { headers: { Cookie: reviewerCookie } }, env);
    const receiptLogs = await db
      .prepare("SELECT COUNT(*) as cnt FROM audit_logs WHERE action = 'reviewer_view_receipt' AND entity_id = ?")
      .bind(txId)
      .first<{ cnt: number }>();
    expect(receiptLogs?.cnt).toBe(2);
  });

  it('applies migration 0014 on a populated 0013 database without data loss', async () => {
    const legacyDb = createMemoryD1();
    const migrations = [
      '0000_broad_wong.sql',
      '0001_standard_heads.sql',
      '0002_session_and_lockout.sql',
      '0003_locked_entries.sql',
      '0004_correction_requests.sql',
      '0005_handovers_and_client_money.sql',
      '0006_cash_counts.sql',
      '0007_large_expense_flags.sql',
      '0008_daily_reviews.sql',
      '0009_surprise_cash_counts.sql',
      '0010_handover_cancel_and_void_counts.sql',
      '0011_salary_module.sql',
      '0012_supervisor_viewer.sql',
      '0013_reviewer_salary.sql',
    ];
    for (const file of migrations) {
      await legacyDb.exec(readFileSync(resolve(process.cwd(), 'drizzle', file), 'utf8'));
    }
    const creds = await hashPin('4321');
    await legacyDb
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, can_review_others, can_review_salary, is_active, created_at)
         VALUES ('u_note_mig', 'Mig Sup', '9111111115', ?, ?, 'supervisor', 1, 0, 1, ?)`
      )
      .bind(creds.hash, creds.salt, Date.now())
      .run();

    await legacyDb.exec(
      readFileSync(resolve(process.cwd(), 'drizzle', '0014_reviewer_notes.sql'), 'utf8')
    );

    const row = await legacyDb
      .prepare('SELECT id, name FROM users WHERE id = ?')
      .bind('u_note_mig')
      .first<{ id: string; name: string }>();
    expect(row).toEqual({ id: 'u_note_mig', name: 'Mig Sup' });

    const countRow = await legacyDb
      .prepare('SELECT COUNT(*) AS cnt FROM reviewer_notes')
      .first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(0);
  });

  it('supports immutable reviewer notes visible only to Owner and reviewer without changing entry, review status, or totals', async () => {
    await seedTestFixtures(db);
    const now = Date.now();
    const today = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
    const otherCreds = await hashPin('2222');
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_note_other', 'Other Sup', '9876543215', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(otherCreds.hash, otherCreds.salt, now)
      .run();
    await db
      .prepare('INSERT INTO supervisor_sites (supervisor_id, site_id) VALUES (?, ?)')
      .bind('usr_note_other', TEST_SITE.id)
      .run();

    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const reviewerCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const otherCookie = await loginCookie('9876543215', '2222');

    // Create an entry as other supervisor and mark it Checked by Owner
    const txRes = await app.request(
      '/api/ledger/transactions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
        body: JSON.stringify({
          clientMutationId: crypto.randomUUID(),
          siteId: TEST_SITE.id,
          type: 'paid',
          amountPaise: 300000,
          mode: 'cash',
          txnDate: today,
          categoryId: 'cat_fuel',
          headId: 'hd_diesel',
          details: 'Checked entry for reviewer note',
        }),
      },
      env
    );
    const txId = ((await txRes.json()) as { transaction: { id: string } }).transaction.id;
    expect(
      (
        await app.request(
          `/api/admin/transactions/${txId}/review`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
            body: JSON.stringify({ action: 'checked' }),
          },
          env
        )
      ).status
    ).toBe(200);

    // Normal supervisor CANNOT add a reviewer note
    expect(
      (
        await app.request(
          `/api/ledger/transactions/${txId}/reviewer-notes`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
            body: JSON.stringify({ note: 'Sneaky note' }),
          },
          env
        )
      ).status
    ).toBe(403);

    // Enable reviewer on TEST_SUPERVISOR
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewOthers: true }),
      },
      env
    );

    // Validation rejects empty/1-char note
    expect(
      (
        await app.request(
          `/api/ledger/transactions/${txId}/reviewer-notes`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
            body: JSON.stringify({ note: 'a' }),
          },
          env
        )
      ).status
    ).toBe(400);

    // Reviewer adds a note on the Checked entry
    const noteRes = await app.request(
      `/api/ledger/transactions/${txId}/reviewer-notes`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
        body: JSON.stringify({ note: 'Verify diesel slip vehicle number' }),
      },
      env
    );
    expect(noteRes.status).toBe(201);
    const noteId = ((await noteRes.json()) as { note: { id: string } }).note.id;

    // Note CANNOT be edited or deleted (even by reviewer or Owner)
    expect(
      (
        await app.request(
          `/api/ledger/reviewer-notes/${noteId}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie },
            body: JSON.stringify({ note: 'Changed' }),
          },
          env
        )
      ).status
    ).toBe(403);
    expect(
      (
        await app.request(`/api/ledger/reviewer-notes/${noteId}`, {
          method: 'DELETE',
          headers: { Cookie: ownerCookie },
        }, env)
      ).status
    ).toBe(403);

    // Entry itself, review status, and totals remain completely unchanged
    const txRow = await db
      .prepare('SELECT amount_paise, review_status FROM transactions WHERE id = ?')
      .bind(txId)
      .first<{ amount_paise: number; review_status: string }>();
    expect(txRow).toEqual({ amount_paise: 300000, review_status: 'checked' });

    // Owner sees entry WITH note in Daily Review even though review_status is 'checked'
    const ownerRev = (await (
      await app.request('/api/admin/reviews', { headers: { Cookie: ownerCookie } }, env)
    ).json()) as {
      entries: Array<{ id: string; reviewerNotes?: Array<{ id: string; note: string; authorName: string }> }>;
    };
    const revEntry = ownerRev.entries.find((e) => e.id === txId);
    expect(revEntry).toBeTruthy();
    expect(revEntry?.reviewerNotes?.[0]?.note).toBe('Verify diesel slip vehicle number');

    // Daily Summary includes reviewerNotesCount
    const sumJson = (await (
      await app.request('/api/admin/daily-summary', { headers: { Cookie: ownerCookie } }, env)
    ).json()) as { pending: { reviewerNotesCount?: number } };
    expect(sumJson.pending.reviewerNotesCount).toBe(1);

    // Reviewer sees note in ?scope=all, normal supervisor does NOT see reviewer notes
    const revLedger = (await (
      await app.request('/api/ledger/transactions?scope=all', { headers: { Cookie: reviewerCookie } }, env)
    ).json()) as {
      transactions: Array<{ id: string; reviewerNotes?: Array<{ note: string }> }>;
    };
    expect(revLedger.transactions.find((x) => x.id === txId)?.reviewerNotes?.[0]?.note).toBe(
      'Verify diesel slip vehicle number'
    );

    const supLedger = (await (
      await app.request('/api/ledger/transactions', { headers: { Cookie: otherCookie } }, env)
    ).json()) as {
      transactions: Array<{ id: string; reviewerNotes?: unknown }>;
    };
    expect(supLedger.transactions.find((x) => x.id === txId)?.reviewerNotes).toBeUndefined();

    // Reviewer still blocked on Checked/Query/cancel/edit
    expect(
      (
        await app.request(
          `/api/admin/transactions/${txId}/review`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie }, body: JSON.stringify({ action: 'checked' }) },
          env
        )
      ).status
    ).toBe(403);
    expect(
      (
        await app.request(
          `/api/ledger/transactions/${txId}/cancel`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: reviewerCookie }, body: JSON.stringify({ reason: 'No perm' }) },
          env
        )
      ).status
    ).toBe(403);
  });

  it('passes the complete reviewer permission matrix across every route, normal supervisor ?scope=all, and instant revocation', async () => {
    await seedTestFixtures(db);
    const now = Date.now();
    const today = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
    const otherCreds = await hashPin('2222');
    await db
      .prepare(
        `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at)
         VALUES ('usr_mtx_other', 'Matrix Other', '9876543216', ?, ?, 'supervisor', 1, ?)`
      )
      .bind(otherCreds.hash, otherCreds.salt, now)
      .run();
    await db
      .prepare('INSERT INTO supervisor_sites (supervisor_id, site_id) VALUES (?, ?)')
      .bind('usr_mtx_other', TEST_SITE.id)
      .run();

    const ownerCookie = await loginCookie(TEST_OWNER.phone, TEST_OWNER.pin);
    const revCookie = await loginCookie(TEST_SUPERVISOR.phone, TEST_SUPERVISOR.pin);
    const normCookie = await loginCookie('9876543216', '2222');

    // Create resources under Matrix Other & Owner
    const txId = ((await (
      await app.request(
        '/api/ledger/transactions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: normCookie },
          body: JSON.stringify({
            clientMutationId: crypto.randomUUID(),
            siteId: TEST_SITE.id,
            type: 'paid',
            amountPaise: 50000,
            mode: 'cash',
            txnDate: today,
            categoryId: 'cat_fuel',
            headId: 'hd_petrol',
            details: 'Matrix entry',
          }),
        },
        env
      )
    ).json()) as { transaction: { id: string } }).transaction.id;
    const hndId = ((await (
      await app.request(
        '/api/admin/handovers',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({
            supervisorId: 'usr_mtx_other',
            siteId: TEST_SITE.id,
            amountPaise: 100000,
            mode: 'cash',
            handoverDate: today,
            note: 'Matrix hnd',
          }),
        },
        env
      )
    ).json()) as { handover: { id: string } }).handover.id;
    const corrId = ((await (
      await app.request(
        `/api/ledger/transactions/${txId}/correction-requests`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: normCookie },
          body: JSON.stringify({ amountPaise: 60000, reason: 'Matrix corr' }),
        },
        env
      )
    ).json()) as { request: { id: string } }).request.id;
    const payeeId = ((await (
      await app.request(
        '/api/salary/payees',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({ name: 'Matrix Worker', note: '' }),
        },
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
            method: 'direct_bank',
            amountPaise: 200000,
            paymentDate: today,
            note: 'Matrix sal',
          }),
        },
        env
      )
    ).json()) as { payment: { id: string } }).payment.id;

    // 1. Normal supervisor passing ?scope=all MUST stay scoped to self; reviewer routes return 403
    const normTxns = (await (
      await app.request('/api/ledger/transactions?scope=all', { headers: { Cookie: revCookie } }, env)
    ).json()) as { transactions: Array<{ id: string }> };
    expect(normTxns.transactions).toHaveLength(0);
    const normHnd = (await (
      await app.request('/api/ledger/handovers?scope=all', { headers: { Cookie: revCookie } }, env)
    ).json()) as { handovers: Array<{ id: string }> };
    expect(normHnd.handovers).toHaveLength(0);
    const normCorr = (await (
      await app.request('/api/ledger/correction-requests?scope=all', { headers: { Cookie: revCookie } }, env)
    ).json()) as { requests: Array<{ id: string }> };
    expect(normCorr.requests).toHaveLength(0);

    for (const url of [
      '/api/admin/daily-summary',
      '/api/admin/reviews',
      '/api/admin/cash-counts',
      '/api/ledger/review-directory',
      '/api/salary/payees',
      '/api/salary/payments',
    ]) {
      expect((await app.request(url, { headers: { Cookie: revCookie } }, env)).status, url).toBe(403);
    }

    // 2. Grant reviewer WITH salary OFF -> operational reads 200, salary reads 403, ALL writes 403
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewOthers: true, canReviewSalary: false }),
      },
      env
    );
    expect((await app.request('/api/salary/payees', { headers: { Cookie: revCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: revCookie } }, env)).status).toBe(403);

    // 3. Grant salary ON -> salary GETs 200, ALL write/admin/CSV endpoints still 403
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewSalary: true }),
      },
      env
    );
    expect((await app.request('/api/salary/payees', { headers: { Cookie: revCookie } }, env)).status).toBe(200);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: revCookie } }, env)).status).toBe(200);

    const allForbiddenWrites: Array<[string, string, unknown?]> = [
      ['GET', '/api/admin/overview'],
      ['GET', '/api/admin/export.csv'],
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
      expect(res.status, `${method} ${url} must be 403`).toBe(403);
    }

    // 4. Instant revocation of canReviewOthers clears BOTH operational AND salary access on SAME cookie
    await app.request(
      `/api/admin/users/${TEST_SUPERVISOR.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ canReviewOthers: false }),
      },
      env
    );
    expect((await app.request('/api/admin/daily-summary', { headers: { Cookie: revCookie } }, env)).status).toBe(403);
    expect((await app.request('/api/salary/payments', { headers: { Cookie: revCookie } }, env)).status).toBe(403);
    expect((await app.request(`/api/ledger/transactions/${txId}/reviewer-notes`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: revCookie }, body: JSON.stringify({ note: 'Revoked' }) }, env)).status).toBe(403);
  });
});
