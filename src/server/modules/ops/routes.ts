import { Hono } from 'hono';
import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import type { AppDatabase, AppEnv, SessionUser } from '../../types';
import {
  attendanceLogs,
  dailyLabourCounts,
  fuelLedgerEntries,
  fuelSuppliers,
  machineLogs,
  materialEntries,
  siteMachines,
  sites,
  siteWorkers,
  supervisorSites,
  users,
} from '../../db/schema';
import {
  CreateFuelEntrySchema,
  CreateFuelSupplierSchema,
  CreateMachineLogSchema,
  CreateMachineSchema,
  CreateMaterialEntrySchema,
  CreateSiteWorkerSchema,
  OpsCancelSchema,
  UpdateFuelSupplierSchema,
  UpdateMachineSchema,
  UpdateSiteWorkerSchema,
  UpsertAttendanceSchema,
  UpsertLabourCountSchema,
} from '../../../shared/schemas';
import { canViewAll, requireOpsAccess, requireOwner } from '../../middleware/auth';
import { recordAudit } from '../../lib/audit';
import { contentAddressedKey, putObjectOnce, readImageFromRequest } from '../../lib/uploads';
import {
  createOnce,
  findPriorUse,
  IDEMPOTENCY_CONFLICT_BODY,
  INVALID_IDEMPOTENCY_KEY_BODY,
  readIdempotencyKey,
} from '../../lib/idempotency';
import { resolveSupervisorTxnDate, todayIST } from '../../../shared/money';

function shiftIstYmd(ymd: string, deltaDays: number): string {
  const dt = new Date(`${ymd}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function isAttendanceEditableBySupervisor(attDate: string): boolean {
  const today = todayIST();
  const yesterday = shiftIstYmd(today, -1);
  return attDate === today || attDate === yesterday;
}

function monthBounds(ym: string): { start: string; end: string } {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${ym}-01`,
    end: `${ym}-${String(lastDay).padStart(2, '0')}`,
  };
}

function isValidMonth(ym?: string | null): ym is string {
  return Boolean(ym && /^\d{4}-(0[1-9]|1[0-2])$/.test(ym));
}

async function isSiteAssigned(db: AppDatabase, userId: string, siteId: string): Promise<boolean> {
  const rows = await db
    .select({ siteId: supervisorSites.siteId })
    .from(supervisorSites)
    .where(and(eq(supervisorSites.supervisorId, userId), eq(supervisorSites.siteId, siteId)))
    .limit(1);
  return rows.length > 0;
}

async function canReadSite(db: AppDatabase, user: SessionUser, siteId: string): Promise<boolean> {
  if (canViewAll(user)) return true;
  return isSiteAssigned(db, user.id, siteId);
}

async function canWriteSite(db: AppDatabase, user: SessionUser, siteId: string): Promise<boolean> {
  if (user.role === 'owner') return true;
  return isSiteAssigned(db, user.id, siteId);
}

async function getSiteInfo(db: AppDatabase, siteId: string) {
  const rows = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  return rows[0] ?? null;
}

function calcFuelAmountPaise(qtyMl: number, ratePaise: number): number {
  if (qtyMl <= 0 || ratePaise <= 0) return 0;
  return Math.round((qtyMl * ratePaise) / 1000);
}

export const opsRoutes = new Hono<AppEnv>();

opsRoutes.use('*', requireOpsAccess);

// === Bootstrap / overview for a site (single fast call) ===
opsRoutes.get('/bootstrap', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const siteId = c.req.query('siteId')?.trim();

  const [allSuppliers, allSites] = await Promise.all([
    db.select().from(fuelSuppliers).orderBy(fuelSuppliers.name),
    canViewAll(user)
      ? db.select().from(sites).orderBy(sites.name)
      : db
          .select({
            id: sites.id,
            name: sites.name,
            code: sites.code,
            isActive: sites.isActive,
            createdAt: sites.createdAt,
          })
          .from(supervisorSites)
          .innerJoin(sites, eq(supervisorSites.siteId, sites.id))
          .where(eq(supervisorSites.supervisorId, user.id))
          .orderBy(sites.name),
  ]);

  let activeSiteId = siteId && allSites.some((s) => s.id === siteId) ? siteId : '';
  if (!activeSiteId && allSites.length > 0) {
    // Prefer the first site that already has machines/ops data instead of an empty site sorting first alphabetically
    const populatedRows = await db
      .select({ siteId: siteMachines.siteId })
      .from(siteMachines)
      .groupBy(siteMachines.siteId);
    const populatedIds = new Set(populatedRows.map((r) => r.siteId));
    activeSiteId = allSites.find((s) => populatedIds.has(s.id))?.id ?? allSites[0]!.id;
  }
  if (!activeSiteId) {
    return c.json({ sites: allSites, suppliers: allSuppliers, machines: [], workers: [], fuelBalances: [], materialBalances: [] });
  }

  if (!(await canReadSite(db, user, activeSiteId))) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  // Keep max 2 concurrent DB queries to stay friendly with Supavisor pool (max: 2)
  const [machines, workers] = await Promise.all([
    db.select().from(siteMachines).where(eq(siteMachines.siteId, activeSiteId)).orderBy(siteMachines.name),
    db.select().from(siteWorkers).where(eq(siteWorkers.siteId, activeSiteId)).orderBy(siteWorkers.name),
  ]);
  const [fuelBalRows, matBalRows] = await Promise.all([
    db
      .select({
        fuelType: fuelLedgerEntries.fuelType,
        inwardMl: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.entryKind} = 'inward' THEN ${fuelLedgerEntries.qtyMl} ELSE 0 END), 0)::text`,
        // Stock is what is in the site's barrel. A machine filled directly at the pump never took
        // diesel from the barrel, so it does not lower the stock (it still counts in the pump bill).
        usedMl: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.entryKind} = 'used' AND NOT (${fuelLedgerEntries.machineLogId} IS NOT NULL AND ${fuelLedgerEntries.supplierId} IS NOT NULL) THEN ${fuelLedgerEntries.qtyMl} ELSE 0 END), 0)::text`,
      })
      .from(fuelLedgerEntries)
      .where(and(eq(fuelLedgerEntries.siteId, activeSiteId), isNull(fuelLedgerEntries.cancelledAt)))
      .groupBy(fuelLedgerEntries.fuelType),
    db
      .select({
        materialType: materialEntries.materialType,
        inQty: sql<string>`COALESCE(SUM(CASE WHEN ${materialEntries.direction} = 'in' THEN ${materialEntries.qtyNum} ELSE 0 END), 0)::text`,
        outQty: sql<string>`COALESCE(SUM(CASE WHEN ${materialEntries.direction} = 'out' THEN ${materialEntries.qtyNum} ELSE 0 END), 0)::text`,
      })
      .from(materialEntries)
      .where(and(eq(materialEntries.siteId, activeSiteId), isNull(materialEntries.cancelledAt)))
      .groupBy(materialEntries.materialType),
  ]);
  // One latest reading per machine (not every log the site has ever had)
  const lastReadings = await db
    .selectDistinctOn([machineLogs.machineId], {
      machineId: machineLogs.machineId,
      closingTenths: machineLogs.closingTenths,
      logDate: machineLogs.logDate,
      createdAt: machineLogs.createdAt,
    })
    .from(machineLogs)
    .where(
      and(
        eq(machineLogs.siteId, activeSiteId),
        isNull(machineLogs.cancelledAt),
        eq(machineLogs.isStopped, false),
        sql`${machineLogs.closingTenths} IS NOT NULL`
      )
    )
    .orderBy(machineLogs.machineId, desc(machineLogs.logDate), desc(machineLogs.createdAt));

  const latestByMachine = new Map<string, number>();
  for (const r of lastReadings) {
    if (!latestByMachine.has(r.machineId) && r.closingTenths !== null) {
      latestByMachine.set(r.machineId, Number(r.closingTenths));
    }
  }

  const visibleSuppliers = canViewAll(user)
    ? allSuppliers
    : allSuppliers.map((s) => ({ ...s, dieselRatePaise: 0, petrolRatePaise: 0 }));

  return c.json({
    sites: allSites,
    activeSiteId,
    suppliers: visibleSuppliers,
    machines: machines.map((m) => ({
      ...m,
      lastClosingTenths: latestByMachine.get(m.id) ?? null,
    })),
    workers,
    fuelBalances: ['diesel', 'petrol'].map((ft) => {
      const row = fuelBalRows.find((r) => r.fuelType === ft);
      const inwardMl = Number(row?.inwardMl ?? 0);
      const usedMl = Number(row?.usedMl ?? 0);
      return { fuelType: ft, inwardMl, usedMl, balanceMl: inwardMl - usedMl };
    }),
    materialBalances: ['cement', 'metal_10mm', 'metal_20mm', 'metal_40mm'].map((mt) => {
      const row = matBalRows.find((r) => r.materialType === mt);
      const inQty = Number(row?.inQty ?? 0);
      const outQty = Number(row?.outQty ?? 0);
      return { materialType: mt, inQty, outQty, balanceQty: inQty - outQty };
    }),
  });
});

// === Machines Config (Owner only) ===
opsRoutes.post('/machines', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const parsed = CreateMachineSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const site = await getSiteInfo(db, parsed.data.siteId);
  if (!site) return c.json({ error: 'Site not found' }, 404);

  const id = `mch_${crypto.randomUUID()}`;
  const row = {
    id,
    siteId: parsed.data.siteId,
    name: parsed.data.name,
    machineType: parsed.data.machineType,
    meterUnit: parsed.data.hasMeter ? parsed.data.meterUnit : 'none',
    ownership: parsed.data.ownership,
    hasMeter: parsed.data.hasMeter,
    isActive: true,
    createdAt: Date.now(),
  };
  await db.insert(siteMachines).values(row);
  await recordAudit(db, { entityType: 'site_machine', entityId: id, actorId: user.id, action: 'create', after: row });
  return c.json({ machine: row }, 201);
});

opsRoutes.patch('/machines/:id', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'Invalid ID' }, 400);
  const parsed = UpdateMachineSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const existing = (await db.select().from(siteMachines).where(eq(siteMachines.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Machine not found' }, 404);

  const patch = {
    ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
    ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
    ...(parsed.data.hasMeter !== undefined ? { hasMeter: parsed.data.hasMeter } : {}),
    ...(parsed.data.meterUnit !== undefined ? { meterUnit: parsed.data.meterUnit } : {}),
    ...(parsed.data.ownership !== undefined ? { ownership: parsed.data.ownership } : {}),
  };
  await db.update(siteMachines).set(patch).where(eq(siteMachines.id, id));
  await recordAudit(db, { entityType: 'site_machine', entityId: id, actorId: user.id, action: 'update', before: existing, after: { ...existing, ...patch } });
  return c.json({ machine: { ...existing, ...patch } });
});

// === Machine Logs ===
opsRoutes.get('/machine-logs', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const siteId = c.req.query('siteId')?.trim();
  const machineId = c.req.query('machineId')?.trim();
  const month = c.req.query('month')?.trim();
  if (!siteId) return c.json({ error: 'siteId is required' }, 400);
  if (!(await canReadSite(db, user, siteId))) return c.json({ error: 'Forbidden' }, 403);

  const conds = [eq(machineLogs.siteId, siteId)];
  if (machineId) conds.push(eq(machineLogs.machineId, machineId));
  if (isValidMonth(month)) {
    const { start, end } = monthBounds(month);
    conds.push(gte(machineLogs.logDate, start), lte(machineLogs.logDate, end));
  }

  const [rows, aggRows] = await Promise.all([
    db
      .select({
        id: machineLogs.id,
        siteId: machineLogs.siteId,
        machineId: machineLogs.machineId,
        machineName: siteMachines.name,
        meterUnit: siteMachines.meterUnit,
        hasMeter: siteMachines.hasMeter,
        supervisorId: machineLogs.supervisorId,
        supervisorName: users.name,
        logDate: machineLogs.logDate,
        isStopped: machineLogs.isStopped,
        stopReason: machineLogs.stopReason,
        openingTenths: machineLogs.openingTenths,
        closingTenths: machineLogs.closingTenths,
        meterOverride: machineLogs.meterOverride,
        dieselMl: machineLogs.dieselMl,
        fuelSupplierId: machineLogs.fuelSupplierId,
        workNote: machineLogs.workNote,
        remark: machineLogs.remark,
        cancelledAt: machineLogs.cancelledAt,
        cancelReason: machineLogs.cancelReason,
        createdAt: machineLogs.createdAt,
      })
      .from(machineLogs)
      .innerJoin(siteMachines, eq(machineLogs.machineId, siteMachines.id))
      .innerJoin(users, eq(machineLogs.supervisorId, users.id))
      .where(and(...conds))
      .orderBy(desc(machineLogs.logDate), desc(machineLogs.createdAt))
      .limit(500),
    db
      .select({
        totalCount: sql<string>`COUNT(*)::text`,
        totalDieselMl: sql<string>`COALESCE(SUM(CASE WHEN ${machineLogs.cancelledAt} IS NULL THEN ${machineLogs.dieselMl} ELSE 0 END), 0)::text`,
        totalWorkingTenths: sql<string>`COALESCE(SUM(CASE WHEN ${machineLogs.cancelledAt} IS NULL AND ${machineLogs.isStopped} = false AND ${siteMachines.hasMeter} = true AND ${machineLogs.openingTenths} IS NOT NULL AND ${machineLogs.closingTenths} IS NOT NULL AND ${machineLogs.closingTenths} >= ${machineLogs.openingTenths} THEN (${machineLogs.closingTenths} - ${machineLogs.openingTenths}) ELSE 0 END), 0)::text`,
      })
      .from(machineLogs)
      .innerJoin(siteMachines, eq(machineLogs.machineId, siteMachines.id))
      .where(and(...conds)),
  ]);

  const totalCount = Number(aggRows[0]?.totalCount ?? rows.length);
  return c.json({
    logs: rows.map((r) => {
      const opening = r.openingTenths !== null ? Number(r.openingTenths) : null;
      const closing = r.closingTenths !== null ? Number(r.closingTenths) : null;
      const workingTenths =
        !r.isStopped && !r.cancelledAt && r.hasMeter && opening !== null && closing !== null && closing >= opening
          ? closing - opening
          : 0;
      return {
        ...r,
        openingTenths: opening,
        closingTenths: closing,
        dieselMl: Number(r.dieselMl),
        workingTenths,
      };
    }),
    totalCount,
    isTruncated: totalCount > rows.length,
    summary: {
      totalDieselMl: Number(aggRows[0]?.totalDieselMl ?? 0),
      totalWorkingTenths: Number(aggRows[0]?.totalWorkingTenths ?? 0),
    },
  });
});

opsRoutes.post('/machine-logs', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const keyRes = readIdempotencyKey(c);
  if (!keyRes.ok) return c.json(INVALID_IDEMPOTENCY_KEY_BODY, 400);
  const replayLog = async (logId: string) => {
    const saved = (await db.select().from(machineLogs).where(eq(machineLogs.id, logId)).limit(1))[0];
    return saved ? c.json({ log: saved, idempotent: true }, 200) : c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  };
  const prior = await findPriorUse(db, keyRes.key, user.id, 'machine_log.create');
  if (prior.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (prior.kind === 'replay') return replayLog(prior.entityId);

  const parsed = CreateMachineLogSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const input = parsed.data;
  if (!(await canWriteSite(db, user, input.siteId))) {
    return c.json({ error: 'Not assigned to this site' }, 403);
  }

  const machine = (await db.select().from(siteMachines).where(eq(siteMachines.id, input.machineId)).limit(1))[0];
  if (!machine || machine.siteId !== input.siteId) {
    return c.json({ error: 'Machine not found for this site' }, 404);
  }
  if (!machine.isActive) {
    return c.json({ error: 'This machine is disabled' }, 400);
  }

  let openingTenths: number | null = null;
  let closingTenths: number | null = null;

  if (!input.isStopped && machine.hasMeter) {
    if (input.openingTenths !== undefined && input.openingTenths !== null) {
      openingTenths = input.openingTenths;
    } else {
      const prev = (
        await db
          .select({ closingTenths: machineLogs.closingTenths })
          .from(machineLogs)
          .where(
            and(
              eq(machineLogs.machineId, machine.id),
              isNull(machineLogs.cancelledAt),
              eq(machineLogs.isStopped, false),
              sql`${machineLogs.closingTenths} IS NOT NULL`
            )
          )
          .orderBy(desc(machineLogs.logDate), desc(machineLogs.createdAt))
          .limit(1)
      )[0];
      openingTenths = prev?.closingTenths !== undefined && prev.closingTenths !== null ? Number(prev.closingTenths) : null;
    }

    closingTenths = input.closingTenths ?? null;
    if (openingTenths === null || closingTenths === null) {
      return c.json({ error: 'Opening and closing readings are required when machine is running' }, 400);
    }
    if (!input.meterOverride && closingTenths < openingTenths) {
      return c.json(
        { error: 'Closing reading cannot be less than opening reading (enable Meter Reset if replaced)' },
        400
      );
    }
  }

  let supplierRatePaise = 0;
  if (input.dieselMl > 0 && input.fuelSupplierId) {
    const sup = (await db.select().from(fuelSuppliers).where(eq(fuelSuppliers.id, input.fuelSupplierId)).limit(1))[0];
    if (!sup) return c.json({ error: 'Fuel supplier not found' }, 404);
    supplierRatePaise = Number(sup.dieselRatePaise);
  }

  const dateResult =
    user.role === 'owner'
      ? { txnDate: input.logDate, adjusted: false as const }
      : resolveSupervisorTxnDate(input.logDate);
  const logDate = dateResult.txnDate;

  const now = Date.now();
  const logId = `mlg_${crypto.randomUUID()}`;
  const logRow = {
    id: logId,
    siteId: input.siteId,
    machineId: input.machineId,
    supervisorId: user.id,
    logDate,
    isStopped: input.isStopped,
    stopReason: input.isStopped ? input.stopReason : '',
    openingTenths,
    closingTenths,
    meterOverride: input.meterOverride,
    dieselMl: input.dieselMl,
    fuelSupplierId: input.dieselMl > 0 ? (input.fuelSupplierId ?? null) : null,
    workNote: input.workNote,
    remark: input.remark,
    createdAt: now,
    updatedAt: now,
  };

  // Single entry: diesel logged on a machine automatically updates fuel stock (& supplier ledger if chosen)
  const fuelEntryId: string | null = input.dieselMl > 0 ? `fl_${crypto.randomUUID()}` : null;
  const outcome = await createOnce(
    db,
    { key: keyRes.key, actorId: user.id, scope: 'machine_log.create', entityId: logId, now },
    async (trx) => {
      await trx.insert(machineLogs).values(logRow);
      if (fuelEntryId) {
        await trx.insert(fuelLedgerEntries).values({
          id: fuelEntryId,
          siteId: input.siteId,
          supplierId: input.fuelSupplierId ?? null,
          machineLogId: logId,
          supervisorId: user.id,
          entryDate: logDate,
          fuelType: 'diesel',
          entryKind: 'used',
          qtyMl: input.dieselMl,
          ratePaise: supplierRatePaise,
          amountPaise: calcFuelAmountPaise(input.dieselMl, supplierRatePaise),
          mode: null,
          vehicleNote: machine.name,
          note: input.workNote || 'Auto from machine log',
          createdAt: now,
        });
      }
      await recordAudit(trx, {
        entityType: 'machine_log',
        entityId: logId,
        actorId: user.id,
        action: 'create',
        after: {
          ...logRow,
          linkedFuelEntryId: fuelEntryId,
          ...(dateResult.adjusted ? { claimedDate: dateResult.claimedTxnDate } : {}),
        },
      });
    }
  );
  if (outcome.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (outcome.kind === 'replay') return replayLog(outcome.entityId);

  const workingTenths =
    !input.isStopped && openingTenths !== null && closingTenths !== null && closingTenths >= openingTenths
      ? closingTenths - openingTenths
      : 0;
  return c.json({ log: { ...logRow, workingTenths, linkedFuelEntryId: fuelEntryId } }, 201);
});

opsRoutes.post('/machine-logs/:id/cancel', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'Invalid ID' }, 400);
  const parsed = OpsCancelSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Reason required' }, 400);

  const existing = (await db.select().from(machineLogs).where(eq(machineLogs.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Log not found' }, 404);
  if (existing.cancelledAt) return c.json({ log: existing });

  const now = Date.now();
  await db.transaction(async (trx) => {
    await trx
      .update(machineLogs)
      .set({ cancelledAt: now, cancelledBy: user.id, cancelReason: parsed.data.reason, updatedAt: now })
      .where(and(eq(machineLogs.id, id), isNull(machineLogs.cancelledAt)));
    await trx
      .update(fuelLedgerEntries)
      .set({ cancelledAt: now, cancelledBy: user.id, cancelReason: `Machine log cancelled: ${parsed.data.reason}` })
      .where(and(eq(fuelLedgerEntries.machineLogId, id), isNull(fuelLedgerEntries.cancelledAt)));
    await recordAudit(trx, {
      entityType: 'machine_log',
      entityId: id,
      actorId: user.id,
      action: 'cancel',
      before: existing,
      after: { cancelledAt: now, cancelReason: parsed.data.reason },
    });
  });
  return c.json({ ok: true });
});

// === Fuel Suppliers & Credit Ledger ===
opsRoutes.post('/fuel-suppliers', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const parsed = CreateFuelSupplierSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const now = Date.now();
  const id = `fsp_${crypto.randomUUID()}`;
  const row = { id, ...parsed.data, isActive: true, createdAt: now, updatedAt: now };
  await db.insert(fuelSuppliers).values(row);
  await recordAudit(db, { entityType: 'fuel_supplier', entityId: id, actorId: user.id, action: 'create', after: row });
  return c.json({ supplier: row }, 201);
});

opsRoutes.patch('/fuel-suppliers/:id', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'Invalid ID' }, 400);
  const parsed = UpdateFuelSupplierSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const existing = (await db.select().from(fuelSuppliers).where(eq(fuelSuppliers.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Supplier not found' }, 404);

  const patch = {
    ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
    ...(parsed.data.dieselRatePaise !== undefined ? { dieselRatePaise: parsed.data.dieselRatePaise } : {}),
    ...(parsed.data.petrolRatePaise !== undefined ? { petrolRatePaise: parsed.data.petrolRatePaise } : {}),
    ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
    updatedAt: Date.now(),
  };
  await db.update(fuelSuppliers).set(patch).where(eq(fuelSuppliers.id, id));
  await recordAudit(db, { entityType: 'fuel_supplier', entityId: id, actorId: user.id, action: 'update', before: existing, after: { ...existing, ...patch } });
  return c.json({ supplier: { ...existing, ...patch } });
});

opsRoutes.get('/fuel', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const siteId = c.req.query('siteId')?.trim();
  const supplierId = c.req.query('supplierId')?.trim();
  const month = c.req.query('month')?.trim();
  if (!siteId && !supplierId) return c.json({ error: 'siteId or supplierId is required' }, 400);
  if (siteId && !(await canReadSite(db, user, siteId))) return c.json({ error: 'Forbidden' }, 403);
  if (!siteId && !canViewAll(user)) return c.json({ error: 'Forbidden' }, 403);

  const allowFinancials = canViewAll(user);
  const conds = [];
  if (siteId) conds.push(eq(fuelLedgerEntries.siteId, siteId));
  if (supplierId) conds.push(eq(fuelLedgerEntries.supplierId, supplierId));
  if (!allowFinancials) {
    conds.push(sql`${fuelLedgerEntries.entryKind} <> 'payment'`);
  }
  if (isValidMonth(month)) {
    const { start, end } = monthBounds(month);
    conds.push(gte(fuelLedgerEntries.entryDate, start), lte(fuelLedgerEntries.entryDate, end));
  }

  // Count billable fuel entries once: inward receipts OR direct pump fills tied to a machine log
  const isBillable = sql`(${fuelLedgerEntries.entryKind} = 'inward' OR (${fuelLedgerEntries.entryKind} = 'used' AND ${fuelLedgerEntries.machineLogId} IS NOT NULL AND ${fuelLedgerEntries.supplierId} IS NOT NULL))`;

  const [entries, aggRows] = await Promise.all([
    db
      .select({
        id: fuelLedgerEntries.id,
        siteId: fuelLedgerEntries.siteId,
        supplierId: fuelLedgerEntries.supplierId,
        supplierName: fuelSuppliers.name,
        machineLogId: fuelLedgerEntries.machineLogId,
        supervisorId: fuelLedgerEntries.supervisorId,
        supervisorName: users.name,
        entryDate: fuelLedgerEntries.entryDate,
        fuelType: fuelLedgerEntries.fuelType,
        entryKind: fuelLedgerEntries.entryKind,
        qtyMl: fuelLedgerEntries.qtyMl,
        ratePaise: fuelLedgerEntries.ratePaise,
        amountPaise: fuelLedgerEntries.amountPaise,
        isAmountFlagged: fuelLedgerEntries.isAmountFlagged,
        expectedAmountPaise: fuelLedgerEntries.expectedAmountPaise,
        mode: fuelLedgerEntries.mode,
        vehicleNote: fuelLedgerEntries.vehicleNote,
        note: fuelLedgerEntries.note,
        cancelledAt: fuelLedgerEntries.cancelledAt,
        cancelReason: fuelLedgerEntries.cancelReason,
        createdAt: fuelLedgerEntries.createdAt,
      })
      .from(fuelLedgerEntries)
      .leftJoin(fuelSuppliers, eq(fuelLedgerEntries.supplierId, fuelSuppliers.id))
      .innerJoin(users, eq(fuelLedgerEntries.supervisorId, users.id))
      .where(and(...conds))
      .orderBy(desc(fuelLedgerEntries.entryDate), desc(fuelLedgerEntries.createdAt))
      .limit(500),
    db
      .select({
        totalCount: sql<string>`COUNT(*)::text`,
        totalInMl: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.cancelledAt} IS NULL AND ${fuelLedgerEntries.entryKind} = 'inward' THEN ${fuelLedgerEntries.qtyMl} ELSE 0 END), 0)::text`,
        totalUsedMl: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.cancelledAt} IS NULL AND ${fuelLedgerEntries.entryKind} = 'used' THEN ${fuelLedgerEntries.qtyMl} ELSE 0 END), 0)::text`,
        billPaise: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.cancelledAt} IS NULL AND ${fuelLedgerEntries.supplierId} IS NOT NULL AND ${isBillable} THEN ${fuelLedgerEntries.amountPaise} ELSE 0 END), 0)::text`,
        paidPaise: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.cancelledAt} IS NULL AND ${fuelLedgerEntries.entryKind} = 'payment' THEN ${fuelLedgerEntries.amountPaise} ELSE 0 END), 0)::text`,
      })
      .from(fuelLedgerEntries)
      .where(and(...conds)),
  ]);

  const totalCount = Number(aggRows[0]?.totalCount ?? entries.length);
  const totalInMl = Number(aggRows[0]?.totalInMl ?? 0);
  const totalUsedMl = Number(aggRows[0]?.totalUsedMl ?? 0);
  const billPaise = allowFinancials ? Number(aggRows[0]?.billPaise ?? 0) : 0;
  const paidPaise = allowFinancials ? Number(aggRows[0]?.paidPaise ?? 0) : 0;

  // Company-wide supplier due is visible only to Owner / Reviewer (canViewAll)
  let supplierSummary: Array<{ supplierId: string; name: string; totalBillPaise: number; totalPaidPaise: number; duePaise: number; dieselMl: number; petrolMl: number }> = [];
  if (allowFinancials) {
    const supRows = await db
      .select({
        supplierId: fuelSuppliers.id,
        name: fuelSuppliers.name,
        totalBillPaise: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.cancelledAt} IS NULL AND ${isBillable} THEN ${fuelLedgerEntries.amountPaise} ELSE 0 END), 0)::text`,
        totalPaidPaise: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.cancelledAt} IS NULL AND ${fuelLedgerEntries.entryKind} = 'payment' THEN ${fuelLedgerEntries.amountPaise} ELSE 0 END), 0)::text`,
        dieselMl: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.cancelledAt} IS NULL AND ${isBillable} AND ${fuelLedgerEntries.fuelType} = 'diesel' THEN ${fuelLedgerEntries.qtyMl} ELSE 0 END), 0)::text`,
        petrolMl: sql<string>`COALESCE(SUM(CASE WHEN ${fuelLedgerEntries.cancelledAt} IS NULL AND ${isBillable} AND ${fuelLedgerEntries.fuelType} = 'petrol' THEN ${fuelLedgerEntries.qtyMl} ELSE 0 END), 0)::text`,
      })
      .from(fuelSuppliers)
      .leftJoin(fuelLedgerEntries, eq(fuelLedgerEntries.supplierId, fuelSuppliers.id))
      .groupBy(fuelSuppliers.id, fuelSuppliers.name)
      .orderBy(fuelSuppliers.name);
    supplierSummary = supRows.map((s) => {
      const totalBill = Number(s.totalBillPaise);
      const totalPaid = Number(s.totalPaidPaise);
      return {
        supplierId: s.supplierId,
        name: s.name,
        totalBillPaise: totalBill,
        totalPaidPaise: totalPaid,
        duePaise: totalBill - totalPaid,
        dieselMl: Number(s.dieselMl),
        petrolMl: Number(s.petrolMl),
      };
    });
  }

  return c.json({
    entries: entries.map((e) => ({
      ...e,
      qtyMl: Number(e.qtyMl),
      ratePaise: allowFinancials ? Number(e.ratePaise) : 0,
      amountPaise: allowFinancials ? Number(e.amountPaise) : 0,
      isAmountFlagged: allowFinancials ? Boolean(e.isAmountFlagged) : false,
      expectedAmountPaise: allowFinancials && e.expectedAmountPaise !== null && e.expectedAmountPaise !== undefined ? Number(e.expectedAmountPaise) : null,
    })),
    totalCount,
    isTruncated: totalCount > entries.length,
    summary: { billPaise, paidPaise, duePaise: billPaise - paidPaise, totalInMl, totalUsedMl },
    supplierSummary,
  });
});

opsRoutes.post('/fuel', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const keyRes = readIdempotencyKey(c);
  if (!keyRes.ok) return c.json(INVALID_IDEMPOTENCY_KEY_BODY, 400);
  const replayFuel = async (entryId: string) => {
    const saved = (await db.select().from(fuelLedgerEntries).where(eq(fuelLedgerEntries.id, entryId)).limit(1))[0];
    return saved ? c.json({ entry: saved, idempotent: true }, 200) : c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  };
  const prior = await findPriorUse(db, keyRes.key, user.id, 'fuel_entry.create');
  if (prior.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (prior.kind === 'replay') return replayFuel(prior.entityId);

  const parsed = CreateFuelEntrySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const input = parsed.data;
  if (!(await canWriteSite(db, user, input.siteId))) {
    return c.json({ error: 'Not assigned to this site' }, 403);
  }
  if (input.entryKind === 'payment' && user.role !== 'owner') {
    return c.json({ error: 'Only Vikram sir can record fuel supplier payments' }, 403);
  }
  if (input.entryKind !== 'payment' && input.qtyMl <= 0) {
    return c.json({ error: 'Litres must be greater than 0' }, 400);
  }
  if (input.entryKind === 'payment' && (!input.amountPaise || input.amountPaise <= 0 || !input.supplierId)) {
    return c.json({ error: 'Supplier and payment amount are required' }, 400);
  }

  // Never silently invent a rate/amount when the user leaves Rate blank
  const ratePaise = input.ratePaise ?? 0;
  if (input.supplierId) {
    const sup = (await db.select().from(fuelSuppliers).where(eq(fuelSuppliers.id, input.supplierId)).limit(1))[0];
    if (!sup) return c.json({ error: 'Supplier not found' }, 404);
  }

  const amountPaise =
    input.entryKind === 'payment'
      ? (input.amountPaise ?? 0)
      : input.amountPaise && input.amountPaise > 0
        ? input.amountPaise
        : ratePaise > 0
          ? calcFuelAmountPaise(input.qtyMl, ratePaise)
          : 0;

  const dateResult =
    user.role === 'owner'
      ? { txnDate: input.entryDate, adjusted: false as const }
      : resolveSupervisorTxnDate(input.entryDate);
  const entryDate = dateResult.txnDate;

  const expectedAmountPaise =
    input.entryKind !== 'payment' && input.qtyMl > 0 && ratePaise > 0
      ? calcFuelAmountPaise(input.qtyMl, ratePaise)
      : null;
  const isAmountFlagged =
    user.role !== 'owner' &&
    expectedAmountPaise !== null &&
    expectedAmountPaise > 0 &&
    input.amountPaise !== undefined &&
    input.amountPaise > 0 &&
    Math.abs(input.amountPaise - expectedAmountPaise) > expectedAmountPaise * 0.02;

  const id = `fl_${crypto.randomUUID()}`;
  const row = {
    id,
    siteId: input.siteId,
    supplierId: input.supplierId ?? null,
    machineLogId: null,
    supervisorId: user.id,
    entryDate,
    fuelType: input.fuelType,
    entryKind: input.entryKind,
    qtyMl: input.entryKind === 'payment' ? 0 : input.qtyMl,
    ratePaise: input.entryKind === 'payment' ? 0 : ratePaise,
    amountPaise,
    expectedAmountPaise,
    isAmountFlagged,
    mode: input.entryKind === 'payment' ? (input.mode ?? 'bank') : null,
    vehicleNote: input.vehicleNote,
    note: input.note,
    createdAt: Date.now(),
  };
  const outcome = await createOnce(
    db,
    { key: keyRes.key, actorId: user.id, scope: 'fuel_entry.create', entityId: id, now: row.createdAt },
    async (trx) => {
      await trx.insert(fuelLedgerEntries).values(row);
      await recordAudit(trx, {
        entityType: 'fuel_entry',
        entityId: id,
        actorId: user.id,
        action: 'create',
        after: {
          ...row,
          ...(dateResult.adjusted ? { claimedDate: dateResult.claimedTxnDate } : {}),
        },
      });
    }
  );
  if (outcome.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (outcome.kind === 'replay') return replayFuel(outcome.entityId);
  return c.json({ entry: row }, 201);
});

opsRoutes.post('/fuel/:id/cancel', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'Invalid ID' }, 400);
  const parsed = OpsCancelSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Reason required' }, 400);

  const existing = (await db.select().from(fuelLedgerEntries).where(eq(fuelLedgerEntries.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Fuel entry not found' }, 404);
  if (existing.cancelledAt) return c.json({ ok: true });
  if (existing.machineLogId) {
    // Otherwise the machine log would still show diesel that fuel stock no longer counts
    return c.json(
      { error: 'This diesel was logged with a machine entry. Cancel the machine log instead.', code: 'LINKED_TO_MACHINE_LOG' },
      409
    );
  }

  const now = Date.now();
  await db
    .update(fuelLedgerEntries)
    .set({ cancelledAt: now, cancelledBy: user.id, cancelReason: parsed.data.reason })
    .where(eq(fuelLedgerEntries.id, id));
  await recordAudit(db, { entityType: 'fuel_entry', entityId: id, actorId: user.id, action: 'cancel', before: existing, after: { cancelledAt: now, cancelReason: parsed.data.reason } });
  return c.json({ ok: true });
});

// === Cement & Metal Material Stock ===
opsRoutes.get('/materials', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const siteId = c.req.query('siteId')?.trim();
  const materialType = c.req.query('materialType')?.trim();
  const month = c.req.query('month')?.trim();
  if (!siteId) return c.json({ error: 'siteId is required' }, 400);
  if (!(await canReadSite(db, user, siteId))) return c.json({ error: 'Forbidden' }, 403);

  const conds = [eq(materialEntries.siteId, siteId)];
  if (materialType) {
    conds.push(eq(materialEntries.materialType, materialType as 'cement' | 'metal_10mm' | 'metal_20mm' | 'metal_40mm'));
  }
  if (isValidMonth(month)) {
    const { start, end } = monthBounds(month);
    conds.push(gte(materialEntries.entryDate, start), lte(materialEntries.entryDate, end));
  }

  const [entries, aggRows] = await Promise.all([
    db
      .select({
        id: materialEntries.id,
        siteId: materialEntries.siteId,
        supervisorId: materialEntries.supervisorId,
        supervisorName: users.name,
        entryDate: materialEntries.entryDate,
        materialType: materialEntries.materialType,
        direction: materialEntries.direction,
        qtyNum: materialEntries.qtyNum,
        usageKind: materialEntries.usageKind,
        challanNo: materialEntries.challanNo,
        partyName: materialEntries.partyName,
        vehicleNo: materialEntries.vehicleNo,
        photoKey: materialEntries.photoKey,
        remark: materialEntries.remark,
        cancelledAt: materialEntries.cancelledAt,
        cancelReason: materialEntries.cancelReason,
        createdAt: materialEntries.createdAt,
      })
      .from(materialEntries)
      .innerJoin(users, eq(materialEntries.supervisorId, users.id))
      .where(and(...conds))
      .orderBy(desc(materialEntries.entryDate), desc(materialEntries.createdAt))
      .limit(500),
    db
      .select({
        totalCount: sql<string>`COUNT(*)::text`,
        inQty: sql<string>`COALESCE(SUM(CASE WHEN ${materialEntries.cancelledAt} IS NULL AND ${materialEntries.direction} = 'in' THEN ${materialEntries.qtyNum} ELSE 0 END), 0)::text`,
        outQty: sql<string>`COALESCE(SUM(CASE WHEN ${materialEntries.cancelledAt} IS NULL AND ${materialEntries.direction} = 'out' THEN ${materialEntries.qtyNum} ELSE 0 END), 0)::text`,
      })
      .from(materialEntries)
      .where(and(...conds)),
  ]);

  const balRows = await db
    .select({
      materialType: materialEntries.materialType,
      inQty: sql<string>`COALESCE(SUM(CASE WHEN ${materialEntries.direction} = 'in' THEN ${materialEntries.qtyNum} ELSE 0 END), 0)::text`,
      outQty: sql<string>`COALESCE(SUM(CASE WHEN ${materialEntries.direction} = 'out' THEN ${materialEntries.qtyNum} ELSE 0 END), 0)::text`,
    })
    .from(materialEntries)
    .where(and(eq(materialEntries.siteId, siteId), isNull(materialEntries.cancelledAt)))
    .groupBy(materialEntries.materialType);

  const totalCount = Number(aggRows[0]?.totalCount ?? entries.length);
  return c.json({
    entries: entries.map((e) => ({ ...e, qtyNum: Number(e.qtyNum) })),
    totalCount,
    isTruncated: totalCount > entries.length,
    summary: {
      inQty: materialType ? Number(aggRows[0]?.inQty ?? 0) : 0,
      outQty: materialType ? Number(aggRows[0]?.outQty ?? 0) : 0,
    },
    balances: ['cement', 'metal_10mm', 'metal_20mm', 'metal_40mm'].map((mt) => {
      const r = balRows.find((b) => b.materialType === mt);
      const inQty = Number(r?.inQty ?? 0);
      const outQty = Number(r?.outQty ?? 0);
      return { materialType: mt, inQty, outQty, balanceQty: inQty - outQty };
    }),
  });
});

opsRoutes.post('/materials', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const keyRes = readIdempotencyKey(c);
  if (!keyRes.ok) return c.json(INVALID_IDEMPOTENCY_KEY_BODY, 400);
  const replayMaterial = async (entryId: string) => {
    const saved = (await db.select().from(materialEntries).where(eq(materialEntries.id, entryId)).limit(1))[0];
    return saved
      ? c.json({ entry: saved, duplicateChallan: false, idempotent: true }, 200)
      : c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  };
  const prior = await findPriorUse(db, keyRes.key, user.id, 'material_entry.create');
  if (prior.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (prior.kind === 'replay') return replayMaterial(prior.entityId);

  const parsed = CreateMaterialEntrySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const input = parsed.data;
  if (!(await canWriteSite(db, user, input.siteId))) {
    return c.json({ error: 'Not assigned to this site' }, 403);
  }

  let duplicateChallan = false;
  if (input.direction === 'in' && input.challanNo) {
    const dup = await db
      .select({ id: materialEntries.id })
      .from(materialEntries)
      .where(
        and(
          eq(materialEntries.siteId, input.siteId),
          eq(materialEntries.challanNo, input.challanNo),
          isNull(materialEntries.cancelledAt)
        )
      )
      .limit(1);
    duplicateChallan = dup.length > 0;
  }

  const dateResult =
    user.role === 'owner'
      ? { txnDate: input.entryDate, adjusted: false as const }
      : resolveSupervisorTxnDate(input.entryDate);
  const entryDate = dateResult.txnDate;

  const id = `mat_${crypto.randomUUID()}`;
  const row = {
    id,
    siteId: input.siteId,
    supervisorId: user.id,
    entryDate,
    materialType: input.materialType,
    direction: input.direction,
    qtyNum: input.qtyNum,
    usageKind: input.direction === 'out' && input.materialType === 'cement' ? (input.usageKind ?? 'concrete') : null,
    challanNo: input.challanNo,
    partyName: input.partyName,
    vehicleNo: input.vehicleNo,
    photoKey: null,
    remark: input.remark,
    createdAt: Date.now(),
  };
  const outcome = await createOnce(
    db,
    { key: keyRes.key, actorId: user.id, scope: 'material_entry.create', entityId: id, now: row.createdAt },
    async (trx) => {
      await trx.insert(materialEntries).values(row);
      await recordAudit(trx, {
        entityType: 'material_entry',
        entityId: id,
        actorId: user.id,
        action: 'create',
        after: {
          ...row,
          duplicateChallan,
          ...(dateResult.adjusted ? { claimedDate: dateResult.claimedTxnDate } : {}),
        },
      });
    }
  );
  if (outcome.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (outcome.kind === 'replay') return replayMaterial(outcome.entityId);
  return c.json({ entry: row, duplicateChallan }, 201);
});

opsRoutes.put('/materials/:id/photo', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'Invalid ID' }, 400);
  const existing = (await db.select().from(materialEntries).where(eq(materialEntries.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Material entry not found' }, 404);
  if (!(await canWriteSite(db, user, existing.siteId))) return c.json({ error: 'Forbidden' }, 403);

  const image = await readImageFromRequest(c, 'Photo');
  if (!image.ok) return c.json({ error: image.error }, 400);

  // Content-addressed key: a retry of the same photo is recognised, and a replacement
  // gets a new key so the old photo stays intact in storage (upsert: false)
  const photoKey = await contentAddressedKey(
    `ops/materials/${existing.entryDate}/${existing.id}`,
    image.bytes,
    image.ext
  );
  if (existing.photoKey === photoKey) {
    return c.json({ photoKey, idempotent: true });
  }
  if (user.role === 'supervisor' && existing.photoKey) {
    return c.json({ error: 'Photo already uploaded' }, 403);
  }
  await putObjectOnce(c.get('storage'), photoKey, image.bytes, image.contentType);
  await db.update(materialEntries).set({ photoKey }).where(eq(materialEntries.id, id));
  await recordAudit(db, {
    entityType: 'material_entry',
    entityId: id,
    actorId: user.id,
    action: 'photo_upload',
    before: { photoKey: existing.photoKey },
    after: { photoKey },
  });
  return c.json({ photoKey });
});

opsRoutes.get('/materials/:id/photo', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'Invalid ID' }, 400);
  const existing = (await db.select().from(materialEntries).where(eq(materialEntries.id, id)).limit(1))[0];
  if (!existing || !existing.photoKey) return c.json({ error: 'Photo not found' }, 404);
  if (!(await canReadSite(db, user, existing.siteId))) return c.json({ error: 'Forbidden' }, 403);

  const obj = await c.get('storage').get(existing.photoKey);
  if (!obj) return c.json({ error: 'Photo missing in storage' }, 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.contentType || 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

opsRoutes.post('/materials/:id/cancel', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'Invalid ID' }, 400);
  const parsed = OpsCancelSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Reason required' }, 400);

  const existing = (await db.select().from(materialEntries).where(eq(materialEntries.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Material entry not found' }, 404);
  if (existing.cancelledAt) return c.json({ ok: true });

  const now = Date.now();
  await db
    .update(materialEntries)
    .set({ cancelledAt: now, cancelledBy: user.id, cancelReason: parsed.data.reason })
    .where(eq(materialEntries.id, id));
  await recordAudit(db, { entityType: 'material_entry', entityId: id, actorId: user.id, action: 'cancel', before: existing, after: { cancelledAt: now, cancelReason: parsed.data.reason } });
  return c.json({ ok: true });
});

// === Workers & Attendance ===
opsRoutes.post('/workers', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const parsed = CreateSiteWorkerSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const site = await getSiteInfo(db, parsed.data.siteId);
  if (!site) return c.json({ error: 'Site not found' }, 404);

  const id = `wrk_${crypto.randomUUID()}`;
  const row = { id, ...parsed.data, isActive: true, createdAt: Date.now() };
  await db.insert(siteWorkers).values(row);
  await recordAudit(db, { entityType: 'site_worker', entityId: id, actorId: user.id, action: 'create', after: row });
  return c.json({ worker: row }, 201);
});

opsRoutes.patch('/workers/:id', requireOwner, async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'Invalid ID' }, 400);
  const parsed = UpdateSiteWorkerSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const existing = (await db.select().from(siteWorkers).where(eq(siteWorkers.id, id)).limit(1))[0];
  if (!existing) return c.json({ error: 'Worker not found' }, 404);

  const patch = {
    ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
    ...(parsed.data.roleLabel !== undefined ? { roleLabel: parsed.data.roleLabel } : {}),
    ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
  };
  await db.update(siteWorkers).set(patch).where(eq(siteWorkers.id, id));
  await recordAudit(db, { entityType: 'site_worker', entityId: id, actorId: user.id, action: 'update', before: existing, after: { ...existing, ...patch } });
  return c.json({ worker: { ...existing, ...patch } });
});

opsRoutes.get('/attendance', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const siteId = c.req.query('siteId')?.trim();
  const date = c.req.query('date')?.trim();
  const monthParam = c.req.query('month')?.trim();
  if (!siteId || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return c.json({ error: 'siteId and valid date (YYYY-MM-DD) are required' }, 400);
  }
  if (!(await canReadSite(db, user, siteId))) return c.json({ error: 'Forbidden' }, 403);

  const ym = isValidMonth(monthParam) ? monthParam : date.slice(0, 7);
  const { start, end } = monthBounds(ym);

  // Max 2 concurrent DB queries per wave for Supavisor pool (max: 2)
  const [workers, dayRows] = await Promise.all([
    db.select().from(siteWorkers).where(eq(siteWorkers.siteId, siteId)).orderBy(siteWorkers.name),
    db
      .select()
      .from(attendanceLogs)
      .where(and(eq(attendanceLogs.siteId, siteId), eq(attendanceLogs.attDate, date))),
  ]);
  const [monthAttRows, monthLabourRows] = await Promise.all([
    db
      .select({
        workerId: attendanceLogs.workerId,
        attDate: attendanceLogs.attDate,
        status: attendanceLogs.status,
      })
      .from(attendanceLogs)
      .where(and(eq(attendanceLogs.siteId, siteId), gte(attendanceLogs.attDate, start), lte(attendanceLogs.attDate, end))),
    db
      .select({
        attDate: dailyLabourCounts.attDate,
        headcount: dailyLabourCounts.headcount,
        note: dailyLabourCounts.note,
      })
      .from(dailyLabourCounts)
      .where(and(eq(dailyLabourCounts.siteId, siteId), gte(dailyLabourCounts.attDate, start), lte(dailyLabourCounts.attDate, end))),
  ]);

  const statusByWorker = new Map(dayRows.map((r) => [r.workerId, r.status]));
  const gridByWorker = new Map<string, { days: Record<number, 'present' | 'half' | 'absent'>; monthDays: number }>();
  for (const r of monthAttRows) {
    let slot = gridByWorker.get(r.workerId);
    if (!slot) {
      slot = { days: {}, monthDays: 0 };
      gridByWorker.set(r.workerId, slot);
    }
    const dayNum = Number(r.attDate.slice(8, 10));
    if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 31) {
      slot.days[dayNum] = r.status;
    }
    slot.monthDays += r.status === 'present' ? 1 : r.status === 'half' ? 0.5 : 0;
  }

  let dayLabour = { headcount: 0, note: '' };
  let monthLabourManDays = 0;
  const labourByDay: Record<number, number> = {};
  for (const l of monthLabourRows) {
    const hc = Number(l.headcount ?? 0);
    monthLabourManDays += hc;
    const dayNum = Number(l.attDate.slice(8, 10));
    if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 31) {
      labourByDay[dayNum] = hc;
    }
    if (l.attDate === date) {
      dayLabour = { headcount: hc, note: l.note ?? '' };
    }
  }

  return c.json({
    date,
    month: ym,
    workers: workers.map((w) => ({
      ...w,
      todayStatus: statusByWorker.get(w.id) ?? null,
      monthDays: gridByWorker.get(w.id)?.monthDays ?? 0,
    })),
    monthGrid: workers.map((w) => ({
      workerId: w.id,
      days: gridByWorker.get(w.id)?.days ?? {},
      monthDays: gridByWorker.get(w.id)?.monthDays ?? 0,
    })),
    labourByDay,
    labourCount: dayLabour,
    monthLabourManDays,
  });
});

opsRoutes.put('/attendance', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const parsed = UpsertAttendanceSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const input = parsed.data;
  if (!(await canWriteSite(db, user, input.siteId))) {
    return c.json({ error: 'Not assigned to this site' }, 403);
  }
  const worker = (await db.select().from(siteWorkers).where(eq(siteWorkers.id, input.workerId)).limit(1))[0];
  if (!worker || worker.siteId !== input.siteId) {
    return c.json({ error: 'Worker not found for this site' }, 404);
  }

  if (user.role !== 'owner' && !isAttendanceEditableBySupervisor(input.attDate)) {
    return c.json({ error: 'Only Vikram sir can edit attendance older than yesterday' }, 403);
  }

  const existing = (
    await db
      .select()
      .from(attendanceLogs)
      .where(and(eq(attendanceLogs.workerId, input.workerId), eq(attendanceLogs.attDate, input.attDate)))
      .limit(1)
  )[0];

  if (user.role !== 'owner' && existing?.ownerLocked) {
    return c.json({ error: 'Vikram sir has locked this day' }, 403);
  }

  const now = Date.now();
  const lockFlag = user.role === 'owner' ? true : Boolean(existing?.ownerLocked);
  await db
    .insert(attendanceLogs)
    .values({
      id: existing?.id ?? `att_${crypto.randomUUID()}`,
      siteId: input.siteId,
      workerId: input.workerId,
      supervisorId: user.id,
      attDate: input.attDate,
      status: input.status,
      ownerLocked: lockFlag,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [attendanceLogs.workerId, attendanceLogs.attDate],
      set: { status: input.status, supervisorId: user.id, ownerLocked: lockFlag, updatedAt: now },
    });

  await recordAudit(db, {
    entityType: 'attendance',
    entityId: `${input.workerId}:${input.attDate}`,
    actorId: user.id,
    action: 'mark',
    before: existing ? { status: existing.status, ownerLocked: existing.ownerLocked } : null,
    after: { ...input, ownerLocked: lockFlag },
  });
  return c.json({ ok: true, status: input.status });
});

opsRoutes.put('/labour-count', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const parsed = UpsertLabourCountSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);

  const input = parsed.data;
  if (!(await canWriteSite(db, user, input.siteId))) {
    return c.json({ error: 'Not assigned to this site' }, 403);
  }
  if (user.role !== 'owner' && !isAttendanceEditableBySupervisor(input.attDate)) {
    return c.json({ error: 'Only Vikram sir can edit labour counts older than yesterday' }, 403);
  }

  const existing = (
    await db
      .select()
      .from(dailyLabourCounts)
      .where(and(eq(dailyLabourCounts.siteId, input.siteId), eq(dailyLabourCounts.attDate, input.attDate)))
      .limit(1)
  )[0];

  if (user.role !== 'owner' && existing?.ownerLocked) {
    return c.json({ error: 'Vikram sir has locked this day' }, 403);
  }

  const now = Date.now();
  const lockFlag = user.role === 'owner' ? true : Boolean(existing?.ownerLocked);
  await db
    .insert(dailyLabourCounts)
    .values({
      id: existing?.id ?? `lbc_${crypto.randomUUID()}`,
      siteId: input.siteId,
      supervisorId: user.id,
      attDate: input.attDate,
      headcount: input.headcount,
      note: input.note,
      ownerLocked: lockFlag,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [dailyLabourCounts.siteId, dailyLabourCounts.attDate],
      set: { headcount: input.headcount, note: input.note, supervisorId: user.id, ownerLocked: lockFlag, updatedAt: now },
    });

  await recordAudit(db, {
    entityType: 'attendance',
    entityId: `labour:${input.siteId}:${input.attDate}`,
    actorId: user.id,
    action: 'labour_count',
    before: existing ? { headcount: existing.headcount, note: existing.note, ownerLocked: existing.ownerLocked } : null,
    after: { ...input, ownerLocked: lockFlag },
  });
  return c.json({ ok: true, headcount: input.headcount });
});
