/**
 * Demo data for the local test server (npm run dev:local). Everything lives in an in-memory
 * database and disappears when the server stops. Never point this at a real database.
 */
import { sites, supervisorSites, users } from '../../src/server/db/schema';
import { hashPin } from '../../src/server/lib/crypto';
import type { AppDatabase, EnvBindings } from '../../src/server/types';
import { todayIST } from '../../src/shared/money';

interface HonoLike {
  request(input: string, init: RequestInit, env: EnvBindings): Response | Promise<Response>;
}

export const DEMO_LOGINS = [
  { who: 'Vikram sir (owner, current design)', phone: '9999999999', pin: '1234' },
  { who: 'Ramesh (supervisor, NEW design, cash + site work)', phone: '9876543210', pin: '1111' },
  { who: 'Mahesh (munshi, NEW design, site work only)', phone: '9876543212', pin: '3333' },
  { who: 'Suresh (supervisor, current design)', phone: '9876543211', pin: '2222' },
] as const;

function shiftYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function seedDemo(app: HonoLike, env: EnvBindings, db: AppDatabase): Promise<void> {
  const now = Date.now();
  const people = [
    { id: 'usr_owner', name: 'विक्रम सर', phone: '9999999999', pin: '1234', role: 'owner' as const },
    { id: 'usr_ramesh', name: 'रमेश कुमार', phone: '9876543210', pin: '1111', role: 'supervisor' as const },
    { id: 'usr_mahesh', name: 'महेश साहू', phone: '9876543212', pin: '3333', role: 'supervisor' as const, workRole: 'मुंशी', hasCashAccess: false },
    { id: 'usr_suresh', name: 'सुरेश यादव', phone: '9876543211', pin: '2222', role: 'supervisor' as const },
  ];
  for (const p of people) {
    const cred = await hashPin(p.pin);
    await db.insert(users).values({
      id: p.id,
      name: p.name,
      phone: p.phone,
      pinHash: cred.hash,
      pinSalt: cred.salt,
      role: p.role,
      workRole: 'workRole' in p ? p.workRole : null,
      hasCashAccess: 'hasCashAccess' in p ? p.hasCashAccess : true,
      isActive: true,
      createdAt: now,
    });
  }
  await db.insert(sites).values([
    { id: 'site_rhs', name: 'रायपुर हाईवे', code: 'RHS', isActive: true, createdAt: now },
    { id: 'site_blb', name: 'बिलासपुर पुल', code: 'BLB', isActive: true, createdAt: now },
  ]);
  await db.insert(supervisorSites).values([
    { supervisorId: 'usr_ramesh', siteId: 'site_rhs' },
    { supervisorId: 'usr_ramesh', siteId: 'site_blb' },
    { supervisorId: 'usr_mahesh', siteId: 'site_rhs' },
    { supervisorId: 'usr_suresh', siteId: 'site_rhs' },
  ]);

  const login = async (phone: string, pin: string) => {
    const res = await app.request(
      '/api/auth/login',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, pin }) },
      env
    );
    if (res.status !== 200) throw new Error(`demo login failed for ${phone}: ${res.status}`);
    return (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  };
  const call = async <T>(cookie: string, method: string, url: string, body?: unknown): Promise<T> => {
    const res = await app.request(
      url,
      {
        method,
        headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      env
    );
    const text = await res.text();
    if (!res.ok) throw new Error(`demo seed ${method} ${url} -> ${res.status} ${text}`);
    return (text ? JSON.parse(text) : {}) as T;
  };

  const owner = await login('9999999999', '1234');
  const ramesh = await login('9876543210', '1111');
  const today = todayIST();
  const yesterday = shiftYmd(today, -1);
  const twoDaysAgo = shiftYmd(today, -2);

  for (const id of ['usr_ramesh', 'usr_mahesh']) {
    await call(owner, 'PATCH', `/api/admin/users/${id}`, { newUi: true });
  }
  await call(owner, 'PATCH', '/api/admin/users/usr_ramesh', { cashCountsEnabled: true });

  // Site work setup (Vikram sir does this in the current design)
  const mk = async (siteId: string, name: string, machineType: string, meterUnit: string, ownership = 'own') =>
    (await call<{ machine: { id: string } }>(owner, 'POST', '/api/ops/machines', {
      siteId,
      name,
      machineType,
      meterUnit,
      ownership,
      hasMeter: meterUnit !== 'none',
    })).machine.id;
  const jcb = await mk('site_rhs', 'JCB 3DX', 'jcb', 'hrs');
  const hyva = await mk('site_rhs', 'हाइवा CG04-1234', 'hyva', 'km');
  const genset = await mk('site_rhs', 'जनरेटर 62kVA', 'generator', 'none');
  const poklain = await mk('site_rhs', 'पोकलेन PC210', 'excavator', 'hrs', 'rented');
  await mk('site_blb', 'मिक्सर मशीन', 'ajax', 'hrs');
  const pump = (await call<{ supplier: { id: string } }>(owner, 'POST', '/api/ops/fuel-suppliers', {
    name: 'शिव फ्यूल्स',
    dieselRatePaise: 9_050,
    petrolRatePaise: 10_200,
  })).supplier.id;
  const workerIds: string[] = [];
  for (const [name, roleLabel] of [
    ['राजू', 'ऑपरेटर'],
    ['संतोष', 'ड्राइवर'],
    ['मुकेश', 'हेल्पर'],
    ['प्रकाश', 'मिस्त्री'],
    ['गोपाल', 'चौकीदार'],
    ['विनोद', 'हेल्पर'],
  ] as const) {
    workerIds.push((await call<{ worker: { id: string } }>(owner, 'POST', '/api/ops/workers', { siteId: 'site_rhs', name, roleLabel })).worker.id);
  }

  // Yesterday's site work by Ramesh
  await call(ramesh, 'POST', '/api/ops/fuel', { siteId: 'site_rhs', supplierId: pump, entryDate: yesterday, fuelType: 'diesel', entryKind: 'inward', qtyMl: 200_000, note: 'बिल नं. 552' });
  await call(ramesh, 'POST', '/api/ops/machine-logs', { siteId: 'site_rhs', machineId: jcb, logDate: yesterday, openingTenths: 45_150, closingTenths: 45_215, dieselMl: 40_000, workNote: 'मिट्टी खुदाई' });
  await call(ramesh, 'POST', '/api/ops/machine-logs', { siteId: 'site_rhs', machineId: hyva, logDate: yesterday, openingTenths: 881_500, closingTenths: 882_100, dieselMl: 35_000, fuelSupplierId: pump, workNote: '8 ट्रिप मुरुम' });
  await call(ramesh, 'POST', '/api/ops/machine-logs', { siteId: 'site_rhs', machineId: genset, logDate: yesterday, dieselMl: 10_000, workNote: 'लाइट' });
  await call(ramesh, 'POST', '/api/ops/machine-logs', { siteId: 'site_rhs', machineId: poklain, logDate: yesterday, isStopped: true, stopReason: 'खराब है' });
  await call(ramesh, 'POST', '/api/ops/materials', { siteId: 'site_rhs', entryDate: yesterday, materialType: 'cement', direction: 'in', qtyNum: 100, challanNo: '1452', partyName: 'अंबुजा डीलर', vehicleNo: 'CG04 AB 7788' });
  await call(ramesh, 'POST', '/api/ops/materials', { siteId: 'site_rhs', entryDate: yesterday, materialType: 'cement', direction: 'out', qtyNum: 55, usageKind: 'concrete' });
  await call(ramesh, 'POST', '/api/ops/materials', { siteId: 'site_rhs', entryDate: yesterday, materialType: 'metal_20mm', direction: 'in', qtyNum: 300, challanNo: '88', partyName: 'साहू क्रशर' });
  for (const [i, workerId] of workerIds.entries()) {
    await call(ramesh, 'PUT', '/api/ops/attendance', { siteId: 'site_rhs', workerId, attDate: yesterday, status: i === 4 ? 'half' : 'present' });
  }
  await call(ramesh, 'PUT', '/api/ops/labour-count', { siteId: 'site_rhs', attDate: yesterday, headcount: 14 });
  await call(ramesh, 'PUT', '/api/ops/attendance', { siteId: 'site_rhs', workerId: workerIds[0], attDate: today, status: 'present' });
  await call(ramesh, 'PUT', '/api/ops/attendance', { siteId: 'site_rhs', workerId: workerIds[1], attDate: today, status: 'present' });

  // Money: an older handover Ramesh already confirmed, today's entries, one waiting handover, one question
  const oldHandover = (await call<{ handover: { id: string } }>(owner, 'POST', '/api/admin/handovers', {
    supervisorId: 'usr_ramesh', siteId: 'site_rhs', amountPaise: 1_500_000, mode: 'cash', handoverDate: twoDaysAgo, note: 'साइट खर्च',
  })).handover.id;
  await call(ramesh, 'POST', `/api/ledger/handovers/${oldHandover}/confirm`);
  const entry = async (over: Record<string, unknown>) =>
    (await call<{ transaction: { id: string } }>(ramesh, 'POST', '/api/ledger/transactions', {
      clientMutationId: crypto.randomUUID(), siteId: 'site_rhs', mode: 'cash', txnDate: today, details: '', ...over,
    })).transaction.id;
  await entry({ type: 'paid', amountPaise: 120_000, mode: 'upi', txnDate: yesterday, categoryId: 'cat_site', headId: 'hd_ration' });
  const diesel = await entry({ type: 'paid', amountPaise: 320_000, categoryId: 'cat_fuel', headId: 'hd_diesel', details: 'JCB 3DX' });
  await entry({ type: 'paid', amountPaise: 45_000, categoryId: 'cat_site', headId: 'hd_food', details: 'मज़दूरों का नाश्ता' });
  await entry({ type: 'received', amountPaise: 200_000, mode: 'upi', categoryId: 'cat_party', headId: 'hd_party_payment', receivedSource: 'party_client', payerName: 'शर्मा ट्रेडर्स' });
  // Money from Vikram sir that Ramesh wrote himself, waiting for Vikram sir's tick
  await entry({ type: 'received', amountPaise: 1_000_000, mode: 'upi', txnDate: yesterday, categoryId: 'cat_party', headId: 'hd_transfer', receivedSource: 'owner_handover' });
  const labour = await entry({ type: 'paid', amountPaise: 280_000, categoryId: 'cat_labor', headId: 'hd_labour', details: '7 मज़दूर' });
  await call(owner, 'POST', `/api/admin/transactions/${diesel}/review`, { action: 'checked' });
  await call(owner, 'POST', `/api/admin/transactions/${labour}/review`, { action: 'query', note: 'कल भी 7 मज़दूर थे? हाज़िरी में 5 हैं।' });
  await call(owner, 'POST', '/api/admin/handovers', {
    supervisorId: 'usr_ramesh', siteId: 'site_rhs', amountPaise: 500_000, mode: 'cash', handoverDate: today, note: 'डीज़ल और मज़दूरी के लिए',
  });
}
