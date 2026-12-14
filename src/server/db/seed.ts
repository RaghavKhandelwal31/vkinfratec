import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../types';
import { categories, heads, sites, supervisorSites, users } from './schema';
import { hashPin } from '../lib/crypto';

/**
 * Idempotently seeds starter Owner, sample Supervisor, Sites, Categories, and Heads
 * when the database has no users yet. Safe to run on first API boot or local dev.
 */
export async function ensureStarterSeed(db: AppDatabase): Promise<void> {
  const existing = await db.select({ id: users.id }).from(users).limit(1);
  if (existing.length > 0) return;

  const now = Date.now();
  const ownerPin = await hashPin('1234');
  const supPin = await hashPin('1111');

  await db.insert(users).values([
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
  ]);

  await db.insert(sites).values([
    { id: 'site_1', name: 'Durg Highway NH-53', code: 'DRG-53', isActive: true, createdAt: now },
    { id: 'site_2', name: 'Bhilai Civic Overbridge', code: 'BHL-OB', isActive: true, createdAt: now },
  ]);

  await db.insert(supervisorSites).values([
    { supervisorId: 'usr_sup_1', siteId: 'site_1' },
    { supervisorId: 'usr_sup_1', siteId: 'site_2' },
  ]);

  await db.insert(categories).values([
    { id: 'cat_fuel', nameEn: 'Vehicle & Fuel', nameHi: 'गाड़ी और ईंधन', sortOrder: 10, isActive: true },
    { id: 'cat_labor', nameEn: 'Labor & Wages', nameHi: 'मजदूरी और मिस्त्री', sortOrder: 20, isActive: true },
    { id: 'cat_mat', nameEn: 'Material & Hardware', nameHi: 'सामान और मटेरियल', sortOrder: 30, isActive: true },
    { id: 'cat_fund', nameEn: 'Funds Received', nameHi: 'पैसे मिले (प्राप्ति)', sortOrder: 40, isActive: true },
    { id: 'cat_misc', nameEn: 'Site Expense', nameHi: 'साइट खर्च', sortOrder: 50, isActive: true },
  ]);

  await db.insert(heads).values([
    { id: 'hd_petrol', categoryId: 'cat_fuel', nameEn: 'Petrol', nameHi: 'पेट्रोल', sortOrder: 10, isActive: true },
    { id: 'hd_diesel', categoryId: 'cat_fuel', nameEn: 'Diesel', nameHi: 'डीज़ल', sortOrder: 20, isActive: true },
    { id: 'hd_repair', categoryId: 'cat_fuel', nameEn: 'Vehicle Repair', nameHi: 'गाड़ी रिपेयर', sortOrder: 30, isActive: true },
    { id: 'hd_mason', categoryId: 'cat_labor', nameEn: 'Mason / Mistri', nameHi: 'मिस्त्री', sortOrder: 10, isActive: true },
    { id: 'hd_helper', categoryId: 'cat_labor', nameEn: 'Helper / Labour', nameHi: 'मजदूर / रेजा', sortOrder: 20, isActive: true },
    { id: 'hd_advance', categoryId: 'cat_labor', nameEn: 'Worker Advance', nameHi: 'एडवांस / खर्ची', sortOrder: 30, isActive: true },
    { id: 'hd_cement', categoryId: 'cat_mat', nameEn: 'Cement / Sand / Aggregate', nameHi: 'सीमेंट / रेत / गिट्टी', sortOrder: 10, isActive: true },
    { id: 'hd_steel', categoryId: 'cat_mat', nameEn: 'Steel / Hardware', nameHi: 'सरिया / हार्डवेयर', sortOrder: 20, isActive: true },
    { id: 'hd_owner', categoryId: 'cat_fund', nameEn: 'From Owner', nameHi: 'मालिक से मिले', sortOrder: 10, isActive: true },
    { id: 'hd_other_in', categoryId: 'cat_fund', nameEn: 'Other Source', nameHi: 'अन्य स्रोत से', sortOrder: 20, isActive: true },
    { id: 'hd_tea', categoryId: 'cat_misc', nameEn: 'Tea / Food / Misc', nameHi: 'चाय / नाश्ता / अन्य', sortOrder: 10, isActive: true },
  ]);

  // Verify owner exists
  await db.select({ id: users.id }).from(users).where(eq(users.id, 'usr_owner_1')).limit(1);
}
