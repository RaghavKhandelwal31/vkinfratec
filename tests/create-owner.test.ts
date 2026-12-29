import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildFirstOwnerInsert,
  buildOwnerPhoneCount,
  buildOwnerResetPin,
  COUNT_OWNERS,
  createOwnerPinResetRecord,
  createOwnerRecord,
  parseOwnerCliArgs,
} from '../scripts/create-owner.ts';
import { verifyPin } from '../src/server/lib/crypto';
import { createMemoryPg } from './pg-shim';

describe('Owner setup script (scripts/create-owner.ts) on Postgres', () => {
  let client: PGlite;

  beforeEach(async () => {
    client = (await createMemoryPg()).client;
  });

  afterEach(async () => {
    await client.close();
  });

  it('parses only safe arguments and points old D1 flags to --confirm-target', () => {
    expect(parseOwnerCliArgs(['--confirm-target=DB.Example.COM', '--reset-pin'])).toEqual({
      help: false,
      resetPin: true,
      confirmTarget: 'db.example.com',
    });
    expect(() => parseOwnerCliArgs(['--pin=1234'])).toThrow(/hidden interactive prompt/);
    expect(() => parseOwnerCliArgs(['--remote'])).toThrow(/confirm-target/);
    expect(() => parseOwnerCliArgs(['--force'])).toThrow(/Unsupported argument/);
  });

  it('creates exactly one first Owner, resets the PIN, and signs out old sessions', async () => {
    const record = await createOwnerRecord({ name: ' Vikram ', phone: '+91 98111 22334', pin: '4826' });
    const first = await client.query<{ id: string }>(buildFirstOwnerInsert(record).text, buildFirstOwnerInsert(record).values);
    expect(first.rows.map((r) => r.id)).toEqual([record.id]);

    const second = await createOwnerRecord({ name: 'Another', phone: '9811122335', pin: '1111' });
    const blocked = await client.query(buildFirstOwnerInsert(second).text, buildFirstOwnerInsert(second).values);
    expect(blocked.rows.length).toBe(0);
    const owners = await client.query<{ cnt: number }>(COUNT_OWNERS.text, COUNT_OWNERS.values);
    expect(owners.rows[0]?.cnt).toBe(1);

    const row = (await client.query<{ name: string; phone: string; is_active: boolean; session_version: number }>(
      'SELECT name, phone, is_active, session_version FROM users WHERE id = $1',
      [record.id]
    )).rows[0]!;
    expect(row).toEqual({ name: 'Vikram', phone: '9811122334', is_active: true, session_version: 0 });

    const match = await client.query<{ cnt: number }>(buildOwnerPhoneCount('9811122334').text, buildOwnerPhoneCount('9811122334').values);
    expect(match.rows[0]?.cnt).toBe(1);

    const reset = await createOwnerPinResetRecord({ phone: '9811122334', pin: '9090' });
    const updated = await client.query(buildOwnerResetPin(reset).text, buildOwnerResetPin(reset).values);
    expect(updated.rows.length).toBe(1);
    const after = (await client.query<{ pin_hash: string; pin_salt: string; session_version: number }>(
      'SELECT pin_hash, pin_salt, session_version FROM users WHERE id = $1',
      [record.id]
    )).rows[0]!;
    expect(after.session_version).toBe(1);
    expect(await verifyPin('9090', after.pin_salt, after.pin_hash)).toBe(true);
    expect(await verifyPin('4826', after.pin_salt, after.pin_hash)).toBe(false);
  });

  it('reports a phone number already used by another account as a unique violation', async () => {
    await client.query(
      "INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, is_active, created_at) VALUES ('usr_s', 'Sup', '9811100000', 'h', 's', 'supervisor', true, 1)"
    );
    const record = await createOwnerRecord({ name: 'Vikram', phone: '9811100000', pin: '4826' });
    await expect(
      client.query(buildFirstOwnerInsert(record).text, buildFirstOwnerInsert(record).values)
    ).rejects.toMatchObject({ code: '23505' });
  });
});
