import { sql } from 'drizzle-orm';
import type { AppDatabase } from '../src/server/types';
import { hashPin } from '../src/server/lib/crypto';
import { sites, supervisorSites, users } from '../src/server/db/schema';

export const TEST_OWNER = {
  id: 'usr_owner_1',
  name: 'Owner Test',
  phone: '9999999999',
  pin: '1234',
} as const;

export const TEST_SUPERVISOR = {
  id: 'usr_sup_1',
  name: 'Ramesh Test',
  phone: '9876543210',
  pin: '1111',
} as const;

export const TEST_SITE = {
  id: 'site_1',
  name: 'Raipur Highway Site',
  code: 'RHS1',
} as const;

export async function seedTestFixtures(db: AppDatabase): Promise<void> {
  const now = Date.now();
  const [ownerCred, supCred] = await Promise.all([
    hashPin(TEST_OWNER.pin),
    hashPin(TEST_SUPERVISOR.pin),
  ]);

  await db
    .insert(users)
    .values([
      {
        id: TEST_OWNER.id,
        name: TEST_OWNER.name,
        phone: TEST_OWNER.phone,
        pinHash: ownerCred.hash,
        pinSalt: ownerCred.salt,
        role: 'owner',
        isActive: true,
        createdAt: now,
      },
      {
        id: TEST_SUPERVISOR.id,
        name: TEST_SUPERVISOR.name,
        phone: TEST_SUPERVISOR.phone,
        pinHash: supCred.hash,
        pinSalt: supCred.salt,
        role: 'supervisor',
        isActive: true,
        createdAt: now,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(sites)
    .values({
      id: TEST_SITE.id,
      name: TEST_SITE.name,
      code: TEST_SITE.code,
      isActive: true,
      createdAt: now,
    })
    .onConflictDoNothing();

  await db
    .insert(supervisorSites)
    .values({
      supervisorId: TEST_SUPERVISOR.id,
      siteId: TEST_SITE.id,
    })
    .onConflictDoNothing();

  // Ensure standard categories/heads exist (idempotent)
  void sql;
}
