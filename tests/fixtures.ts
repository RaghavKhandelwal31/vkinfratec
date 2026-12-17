import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hashPin } from '../src/server/lib/crypto';

export const TEST_OWNER = {
  id: 'usr_owner_1',
  name: 'Owner (VK Infratec)',
  phone: '9999999999',
  pin: '4321',
} as const;

export const TEST_SUPERVISOR = {
  id: 'usr_sup_1',
  name: 'Ramesh Verma',
  phone: '9876543210',
  pin: '5678',
} as const;

export const TEST_SITE = {
  id: 'site_1',
  name: 'NH-53 Highway Expansion',
  code: 'NH53-DRG',
} as const;

const HEADS_MIGRATION_SQL = readFileSync(
  resolve(process.cwd(), 'drizzle', '0001_standard_heads.sql'),
  'utf8'
);

export async function seedTestFixtures(db: D1Database): Promise<void> {
  const now = Date.now();
  const [ownerCreds, supCreds] = await Promise.all([
    hashPin(TEST_OWNER.pin),
    hashPin(TEST_SUPERVISOR.pin),
  ]);

  await db
    .prepare(
      `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, failed_attempts, locked_until, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 'owner', 0, NULL, 1, ?)`
    )
    .bind(
      TEST_OWNER.id,
      TEST_OWNER.name,
      TEST_OWNER.phone,
      ownerCreds.hash,
      ownerCreds.salt,
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO users (id, name, phone, pin_hash, pin_salt, role, failed_attempts, locked_until, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 'supervisor', 0, NULL, 1, ?)`
    )
    .bind(
      TEST_SUPERVISOR.id,
      TEST_SUPERVISOR.name,
      TEST_SUPERVISOR.phone,
      supCreds.hash,
      supCreds.salt,
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO sites (id, name, code, is_active, created_at) VALUES (?, ?, ?, 1, ?)`
    )
    .bind(TEST_SITE.id, TEST_SITE.name, TEST_SITE.code, now)
    .run();

  await db
    .prepare(`INSERT INTO supervisor_sites (supervisor_id, site_id) VALUES (?, ?)`)
    .bind(TEST_SUPERVISOR.id, TEST_SITE.id)
    .run();

  await db.exec(HEADS_MIGRATION_SQL);
}
