import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../types';
import { categories, heads, sites, supervisorSites, users } from './schema';
import { hashPin } from '../lib/crypto';

export const STARTER_CATEGORIES = [
  { id: 'cat_fuel', nameEn: 'Vehicle & Machine', nameHi: 'गाड़ी और मशीन', sortOrder: 10, isActive: true },
  { id: 'cat_labor', nameEn: 'Labour & Staff', nameHi: 'मजदूरी और स्टाफ', sortOrder: 20, isActive: true },
  { id: 'cat_site', nameEn: 'Food & Site', nameHi: 'राशन और साइट', sortOrder: 30, isActive: true },
  { id: 'cat_party', nameEn: 'Transfer & Party', nameHi: 'ट्रांसफर और पार्टी', sortOrder: 40, isActive: true },
  { id: 'cat_office', nameEn: 'Office & Others', nameHi: 'ऑफिस और अन्य', sortOrder: 50, isActive: true },
] as const;

export const STARTER_HEADS = [
  { id: 'hd_maintenance', categoryId: 'cat_fuel', nameEn: 'Maintenance', nameHi: 'मेंटेनेंस / मरम्मत', sortOrder: 10, isActive: true },
  { id: 'hd_petrol', categoryId: 'cat_fuel', nameEn: 'Petrol', nameHi: 'पेट्रोल', sortOrder: 20, isActive: true },
  { id: 'hd_diesel', categoryId: 'cat_fuel', nameEn: 'Diesel', nameHi: 'डीज़ल', sortOrder: 30, isActive: true },
  { id: 'hd_machine_rent', categoryId: 'cat_fuel', nameEn: 'Machine Rent', nameHi: 'मशीन किराया', sortOrder: 40, isActive: true },
  { id: 'hd_peti_contractor', categoryId: 'cat_labor', nameEn: 'Peti Contractor', nameHi: 'पेटी ठेकेदार', sortOrder: 50, isActive: true },
  { id: 'hd_labour', categoryId: 'cat_labor', nameEn: 'Labour', nameHi: 'लेबर / मजदूरी', sortOrder: 60, isActive: true },
  { id: 'hd_salary', categoryId: 'cat_labor', nameEn: 'Salary', nameHi: 'सैलरी / वेतन', sortOrder: 70, isActive: true },
  { id: 'hd_food', categoryId: 'cat_site', nameEn: 'Food', nameHi: 'खाना / नाश्ता', sortOrder: 80, isActive: true },
  { id: 'hd_ration', categoryId: 'cat_site', nameEn: 'Ration', nameHi: 'राशन', sortOrder: 90, isActive: true },
  { id: 'hd_rent', categoryId: 'cat_site', nameEn: 'Rent', nameHi: 'किराया', sortOrder: 100, isActive: true },
  { id: 'hd_electricity', categoryId: 'cat_site', nameEn: 'Electricity', nameHi: 'बिजली बिल', sortOrder: 110, isActive: true },
  { id: 'hd_transfer', categoryId: 'cat_party', nameEn: 'Transfer', nameHi: 'ट्रांसफर', sortOrder: 120, isActive: true },
  { id: 'hd_party_payment', categoryId: 'cat_party', nameEn: 'Party Payment', nameHi: 'पार्टी पेमेंट', sortOrder: 130, isActive: true },
  { id: 'hd_office', categoryId: 'cat_office', nameEn: 'Office', nameHi: 'ऑफिस खर्च', sortOrder: 140, isActive: true },
  { id: 'hd_others', categoryId: 'cat_office', nameEn: 'Others', nameHi: 'अन्य खर्च', sortOrder: 150, isActive: true },
] as const;

/**
 * Idempotently seeds starter Owner, sample Supervisor, Sites, Categories, and Heads
 * when the database has no users yet. Safe to run alongside SQL migrations.
 */
export async function ensureStarterSeed(db: AppDatabase): Promise<void> {
  const existing = await db.select({ id: users.id }).from(users).limit(1);
  if (existing.length > 0) return;

  const now = Date.now();
  const ownerPin = await hashPin('1234');
  const supPin = await hashPin('1111');

  await db
    .insert(users)
    .values([
      {
        id: 'usr_owner_1',
        name: 'Owner (VK Infratec)',
        phone: '9999999999',
        pinHash: ownerPin.hash,
        pinSalt: ownerPin.salt,
        role: 'owner',
        failedAttempts: 0,
        isActive: true,
        createdAt: now,
      },
      {
        id: 'usr_sup_1',
        name: 'Ramesh Verma',
        phone: '9876543210',
        pinHash: supPin.hash,
        pinSalt: supPin.salt,
        role: 'supervisor',
        failedAttempts: 0,
        isActive: true,
        createdAt: now,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(sites)
    .values([
      { id: 'site_1', name: 'Durg Highway NH-53', code: 'DRG-53', isActive: true, createdAt: now },
      { id: 'site_2', name: 'Bhilai Civic Overbridge', code: 'BHL-OB', isActive: true, createdAt: now },
    ])
    .onConflictDoNothing();

  await db
    .insert(supervisorSites)
    .values([
      { supervisorId: 'usr_sup_1', siteId: 'site_1' },
      { supervisorId: 'usr_sup_1', siteId: 'site_2' },
    ])
    .onConflictDoNothing();

  await db.insert(categories).values([...STARTER_CATEGORIES]).onConflictDoNothing();
  await db.insert(heads).values([...STARTER_HEADS]).onConflictDoNothing();

  await db.select({ id: users.id }).from(users).where(eq(users.id, 'usr_owner_1')).limit(1);
}
