import { Hono } from 'hono';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { AppEnv, DbOrTx } from '../../types';
import {
  appSettings,
  auditLogs,
  cashCountRequests,
  cashCounts,
  cashHandovers,
  categories,
  correctionRequests,
  fuelLedgerEntries,
  heads,
  reviewerNotes,
  sites,
  supervisorSites,
  transactionReviews,
  transactions,
  users,
  workRoles,
} from '../../db/schema';
import { todayIST } from '../../../shared/money';
import { computeExpectedCashBalance, getSupervisorCashCountMeta } from '../ledger/cashCount';
import { getSalaryDailySummaryCounts } from '../salary/helpers';
import {
  getLargeExpenseLimitPaise,
  LARGE_EXPENSE_LIMIT_KEY,
  refreshDailyHeadFlags,
} from '../ledger/flags';
import {
  CancelHandoverSchema,
  CreateCategorySchema,
  CreateHandoverSchema,
  CreateHeadSchema,
  CreateSiteSchema,
  CreateUserSchema,
  CreateWorkRoleSchema,
  OwnerReviewActionSchema,
  RequestSurpriseCountSchema,
  ResetPinSchema,
  ReviewCorrectionRequestSchema,
  UpdateSettingsSchema,
  UpdateSiteSchema,
  UpdateUserSchema,
  VoidCashCountSchema,
} from '../../../shared/schemas';
import { hashPin } from '../../lib/crypto';
import { insertAuditOnce, recordAudit } from '../../lib/audit';
import { csvCell } from '../../lib/csv';
import { isForeignKeyViolation, isUniqueViolation } from '../../lib/pgErrors';
import { getNewUiUserIds, setNewUiForUser } from '../../lib/newUi';
import { findSimilarWrittenOwnerMoney, listOwnerMoneyToCheck, writtenBySupervisor } from '../../lib/ownerMoney';
import {
  createOnce,
  findPriorUse,
  IDEMPOTENCY_CONFLICT_BODY,
  INVALID_IDEMPOTENCY_KEY_BODY,
  readIdempotencyKey,
} from '../../lib/idempotency';
import {
  cancelPendingOrDisputedHandover,
  cancelTransactionAndHandoverAtomically,
} from '../ledger/cancellations';
import { canViewAll, canViewSalary, requireOwner, requireOwnerOrReviewer } from '../../middleware/auth';
import {
  buildLedgerFilter,
  fetchReviewerNotesMap,
  fetchReviewHistoryMap,
  queryFilteredTransactions,
} from '../ledger/filters';

const REVIEWER_ALLOWED_ADMIN_GET_PATHS = new Set([
  '/api/admin/daily-summary',
  '/api/admin/reviews',
  '/api/admin/cash-counts',
  '/api/admin/org-chart',
  // Viewers download the same entries they can already see in "All Entries"
  '/api/admin/export.csv',
]);

const OWN_COUNT_PENDING_EXPORT_MESSAGE =
  'Finish your own cash count first, then download Excel. / पहले अपनी कैश गिनती पूरी करें, फिर Excel डाउनलोड करें।';

/** Cash counts only run for people whose own Cash access is on. */
function effectiveCountStart(
  row: { cashCountStartAt: number | null; hasCashAccess: boolean } | undefined
): number | null {
  if (!row || row.hasCashAccess === false) return null;
  return row.cashCountStartAt ?? null;
}

async function allSitesExist(db: DbOrTx, siteIds: readonly string[]): Promise<boolean> {
  if (siteIds.length === 0) return true;
  const found = await db.select({ id: sites.id }).from(sites).where(inArray(sites.id, [...siteIds]));
  return found.length === new Set(siteIds).size;
}

const HISTORY_PROTECTED_USER_MESSAGE =
  'Cannot permanently delete this person because other records refer to them (for example cash handovers, salary, or site work). Disable instead. / इस व्यक्ति से जुड़ा रिकॉर्ड मौजूद है, इसलिए स्थायी रूप से नहीं हटाया जा सकता। कृपया खाता बंद (Disable) करें।';
const HISTORY_PROTECTED_SITE_MESSAGE =
  'Cannot permanently delete this site because other records refer to it (for example handovers, salary, or site work). Disable instead. / इस साइट से जुड़ा रिकॉर्ड मौजूद है, इसलिए स्थायी रूप से नहीं हटाया जा सकता। कृपया साइट बंद (Disable) करें।';

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', async (c, next) => {
  if (c.req.method === 'GET' && REVIEWER_ALLOWED_ADMIN_GET_PATHS.has(c.req.path)) {
    return requireOwnerOrReviewer(c, next);
  }
  return requireOwner(c, next);
});

adminRoutes.get('/overview', async (c) => {
  const db = c.get('db');

  const [userRows, assignmentRows, siteRows, catRows, headRows, logs, largeExpenseLimitPaise, workRoleRows, newUiIds] =
    await Promise.all([
      db
        .select({
          id: users.id,
          name: users.name,
          phone: users.phone,
          role: users.role,
          canReviewOthers: users.canReviewOthers,
          canReviewSalary: users.canReviewSalary,
          workRole: users.workRole,
          hasOpsAccess: users.hasOpsAccess,
          hasCashAccess: users.hasCashAccess,
          reportsTo: users.reportsTo,
          cashCountStartAt: users.cashCountStartAt,
          lastSeenAt: users.lastSeenAt,
          failedAttempts: users.failedAttempts,
          lockedUntil: users.lockedUntil,
          isActive: users.isActive,
          createdAt: users.createdAt,
        })
        .from(users)
        .orderBy(asc(users.role), asc(users.name)),
      db.select().from(supervisorSites),
      db.select().from(sites).orderBy(asc(sites.name)),
      db.select().from(categories).orderBy(asc(categories.sortOrder)),
      db.select().from(heads).orderBy(asc(heads.sortOrder)),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100),
      getLargeExpenseLimitPaise(db),
      db.select().from(workRoles).orderBy(asc(workRoles.name)),
      getNewUiUserIds(db),
    ]);

  const userNameMap = new Map(userRows.map((u) => [u.id, u.name]));
  const siteMap = new Map<string, string[]>();
  for (const row of assignmentRows) {
    const arr = siteMap.get(row.supervisorId) ?? [];
    arr.push(row.siteId);
    siteMap.set(row.supervisorId, arr);
  }

  return c.json({
    users: userRows.map((u) => ({
      ...u,
      siteIds: siteMap.get(u.id) ?? [],
      newUi: u.role === 'supervisor' && newUiIds.has(u.id),
    })),
    sites: siteRows,
    categories: catRows,
    heads: headRows,
    workRoles: workRoleRows,
    largeExpenseLimitPaise,
    auditLogs: logs.map((l) => ({
      ...l,
      actorName: userNameMap.get(l.actorId) ?? l.actorId,
    })),
  });
});

adminRoutes.patch('/settings', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings' }, 400);
  }

  const prev = await getLargeExpenseLimitPaise(db);
  const next = parsed.data.largeExpenseLimitPaise;
  const now = Date.now();

  await db
    .insert(appSettings)
    .values({
      key: LARGE_EXPENSE_LIMIT_KEY,
      value: String(next),
      updatedAt: now,
      updatedBy: actor.id,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        value: String(next),
        updatedAt: now,
        updatedBy: actor.id,
      },
    });

  await recordAudit(db, {
    entityType: 'app_setting',
    entityId: LARGE_EXPENSE_LIMIT_KEY,
    actorId: actor.id,
    action: 'update',
    before: { largeExpenseLimitPaise: prev },
    after: { largeExpenseLimitPaise: next },
  });

  return c.json({ ok: true, largeExpenseLimitPaise: next });
});

adminRoutes.post('/work-roles', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const parsed = CreateWorkRoleSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid role name' }, 400);
  }
  const dup = await db
    .select({ id: workRoles.id })
    .from(workRoles)
    .where(sql`LOWER(${workRoles.name}) = LOWER(${parsed.data.name})`)
    .limit(1);
  if (dup[0]) {
    return c.json({ error: 'This role category already exists' }, 409);
  }
  const id = `wrl_${crypto.randomUUID()}`;
  const row = { id, name: parsed.data.name, isActive: true, createdAt: Date.now() };
  await db.insert(workRoles).values(row);
  await recordAudit(db, {
    entityType: 'work_role',
    entityId: id,
    actorId: actor.id,
    action: 'create',
    after: row,
  });
  return c.json({ workRole: row }, 201);
});

adminRoutes.post('/users', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateUserSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid user input' }, 400);
  }

  const input = parsed.data;
  const dup = await db.select({ id: users.id }).from(users).where(eq(users.phone, input.phone)).limit(1);
  if (dup[0]) {
    return c.json({ error: 'A user with this mobile number already exists' }, 409);
  }

  const siteIds = [...new Set(input.siteIds)];
  if (!(await allSitesExist(db, siteIds))) {
    return c.json({ error: 'One or more selected sites were not found. Refresh and try again.' }, 400);
  }

  const { hash, salt } = await hashPin(input.pin);
  const id = `usr_${crypto.randomUUID()}`;
  const now = Date.now();

  try {
    // User, site assignments, and audit row commit together (no half-created users).
    await db.transaction(async (trx) => {
      await trx.insert(users).values({
        id,
        name: input.name,
        phone: input.phone,
        pinHash: hash,
        pinSalt: salt,
        role: input.role,
        workRole: input.workRole?.trim() || (input.role === 'supervisor' ? 'Supervisor' : null),
        hasOpsAccess: input.role === 'owner' ? true : input.hasOpsAccess,
        hasCashAccess: input.role === 'owner' ? true : input.hasCashAccess,
        failedAttempts: 0,
        isActive: true,
        createdAt: now,
      });

      if (siteIds.length > 0) {
        await trx.insert(supervisorSites).values(siteIds.map((siteId) => ({ supervisorId: id, siteId })));
      }

      await recordAudit(trx, {
        entityType: 'user',
        entityId: id,
        actorId: actor.id,
        action: 'create',
        after: {
          id,
          name: input.name,
          phone: input.phone,
          role: input.role,
          workRole: input.workRole ?? null,
          hasOpsAccess: input.hasOpsAccess,
          hasCashAccess: input.hasCashAccess,
          siteIds,
        },
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return c.json({ error: 'A user with this mobile number already exists' }, 409);
    }
    throw err;
  }

  return c.json({ id }, 201);
});

adminRoutes.patch('/users/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateUserSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);
  }

  const existing = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!existing[0]) return c.json({ error: 'User not found' }, 404);

  const input = parsed.data;
  if (input.reportsTo !== undefined) {
    if (input.reportsTo !== null) {
      if (existing[0].role === 'owner') {
        return c.json({ error: 'Vikram sir sits at the top of the team chart' }, 400);
      }
      if (input.reportsTo === id) {
        return c.json({ error: 'A person cannot report to themselves' }, 400);
      }
      const allUsersForChain = await db
        .select({ id: users.id, isActive: users.isActive, reportsTo: users.reportsTo })
        .from(users);
      const userMap = new Map(allUsersForChain.map((u) => [u.id, u]));
      const targetManager = userMap.get(input.reportsTo);
      if (!targetManager) {
        return c.json({ error: 'Selected manager not found' }, 400);
      }
      if (!targetManager.isActive) {
        return c.json({ error: 'Cannot assign an inactive manager' }, 400);
      }
      // Walk up the chain to prevent cycles (A -> B -> ... -> A)
      const visited = new Set<string>([id]);
      let cursor: string | null = targetManager.id;
      while (cursor) {
        if (visited.has(cursor)) {
          return c.json({ error: 'This reporting change would create a loop' }, 400);
        }
        visited.add(cursor);
        cursor = userMap.get(cursor)?.reportsTo ?? null;
      }
    }
  }
  if (input.canReviewOthers !== undefined && existing[0].role !== 'supervisor') {
    return c.json({ error: 'Review Others access can only be toggled for supervisors' }, 400);
  }
  if (input.canReviewSalary !== undefined && existing[0].role !== 'supervisor') {
    return c.json({ error: 'Salary review access can only be toggled for supervisors' }, 400);
  }
  if (input.cashCountsEnabled !== undefined && existing[0].role !== 'supervisor') {
    return c.json({ error: 'Cash counts can only be toggled for supervisors' }, 400);
  }
  if (input.newUi !== undefined && existing[0].role !== 'supervisor') {
    return c.json({ error: 'The new design can only be turned on for supervisors' }, 400);
  }
  const newUiBefore = input.newUi !== undefined ? (await getNewUiUserIds(db)).has(id) : undefined;
  if (input.isActive === false && (existing[0].role === 'owner' || id === actor.id)) {
    return c.json({ error: 'Vikram sir account cannot be disabled' }, 400);
  }

  // Viewer access, Salary View, and cash counts all depend on the person's own Cash access.
  const isSupervisor = existing[0].role === 'supervisor';
  const nextHasCashAccess = (input.hasCashAccess ?? existing[0].hasCashAccess) !== false;
  if (isSupervisor && !nextHasCashAccess) {
    if (input.canReviewOthers === true || input.canReviewSalary === true) {
      return c.json({ error: 'Turn on Cash access before giving Viewer access' }, 400);
    }
    if (input.cashCountsEnabled === true) {
      return c.json({ error: 'Turn on Cash access before turning on cash counts' }, 400);
    }
  }
  const cashOff = isSupervisor && !nextHasCashAccess;
  const clearsViewer = cashOff && (Boolean(existing[0].canReviewOthers) || Boolean(existing[0].canReviewSalary));
  const clearsCounts = cashOff && existing[0].cashCountStartAt !== null && existing[0].cashCountStartAt !== undefined;

  const siteIds = input.siteIds === undefined ? undefined : [...new Set(input.siteIds)];
  if (siteIds && !(await allSitesExist(db, siteIds))) {
    return c.json({ error: 'One or more selected sites were not found. Refresh and try again.' }, 400);
  }

  const nextCashCountStartAt = clearsCounts
    ? null
    : input.cashCountsEnabled === undefined
      ? undefined
      : input.cashCountsEnabled
        ? (existing[0].cashCountStartAt ?? Date.now())
        : null;
  const nextCanReviewOthers =
    input.canReviewOthers !== undefined ? input.canReviewOthers : Boolean(existing[0].canReviewOthers);
  const salaryUpdate =
    input.canReviewOthers === false
      ? { canReviewSalary: false }
      : input.canReviewSalary !== undefined
        ? { canReviewSalary: nextCanReviewOthers ? input.canReviewSalary : false }
        : {};
  const userUpdates = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    ...(input.isActive === false ? { sessionVersion: sql`${users.sessionVersion} + 1` } : {}),
    ...(input.canReviewOthers !== undefined ? { canReviewOthers: input.canReviewOthers } : {}),
    ...salaryUpdate,
    ...(input.workRole !== undefined ? { workRole: input.workRole?.trim() || null } : {}),
    ...(input.hasOpsAccess !== undefined && existing[0].role !== 'owner' ? { hasOpsAccess: input.hasOpsAccess } : {}),
    ...(input.hasCashAccess !== undefined && existing[0].role !== 'owner' ? { hasCashAccess: input.hasCashAccess } : {}),
    ...(nextCashCountStartAt !== undefined ? { cashCountStartAt: nextCashCountStartAt } : {}),
    ...(clearsViewer ? { canReviewOthers: false, canReviewSalary: false } : {}),
    ...(input.reportsTo !== undefined ? { reportsTo: input.reportsTo } : {}),
    ...(input.unlock ? { failedAttempts: 0, lockedUntil: null, lockoutCount: 0 } : {}),
  };

  // Profile changes, site assignments, and the audit row commit together, so a failed
  // site insert can never leave the person with their old assignments deleted.
  await db.transaction(async (trx) => {
    if (Object.keys(userUpdates).length > 0) {
      await trx.update(users).set(userUpdates).where(eq(users.id, id));
    }

    if (siteIds !== undefined) {
      await trx.delete(supervisorSites).where(eq(supervisorSites.supervisorId, id));
      if (siteIds.length > 0) {
        await trx.insert(supervisorSites).values(siteIds.map((siteId) => ({ supervisorId: id, siteId })));
      }
    }

    if (input.newUi !== undefined) {
      await setNewUiForUser(trx, id, input.newUi, actor.id);
    }

    await recordAudit(trx, {
      entityType: 'user',
      entityId: id,
      actorId: actor.id,
      action: input.unlock ? 'unlock' : 'update',
      before: {
        ...(newUiBefore !== undefined ? { newUi: newUiBefore } : {}),
        name: existing[0]!.name,
        isActive: existing[0]!.isActive,
        canReviewOthers: Boolean(existing[0]!.canReviewOthers),
        canReviewSalary: Boolean(existing[0]!.canReviewSalary),
        workRole: existing[0]!.workRole ?? null,
        hasOpsAccess: Boolean(existing[0]!.hasOpsAccess),
        hasCashAccess: Boolean(existing[0]!.hasCashAccess),
        cashCountStartAt: existing[0]!.cashCountStartAt ?? null,
        reportsTo: existing[0]!.reportsTo ?? null,
      },
      after: {
        ...input,
        ...(siteIds !== undefined ? { siteIds } : {}),
        ...(nextCashCountStartAt !== undefined ? { cashCountStartAt: nextCashCountStartAt } : {}),
        ...(clearsViewer ? { canReviewOthers: false, canReviewSalary: false } : {}),
      },
    });
  });

  return c.json({ ok: true });
});

// Read-only organization tree for Owner and reviewer supervisors only (no phone, PIN, salary, balance, or audit fields)
adminRoutes.get('/org-chart', async (c) => {
  const db = c.get('db');
  const [userRows, assignmentRows, siteRows] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        workRole: users.workRole,
        canReviewOthers: users.canReviewOthers,
        isActive: users.isActive,
        reportsTo: users.reportsTo,
      })
      .from(users)
      .orderBy(asc(users.role), asc(users.name)),
    db.select({ supervisorId: supervisorSites.supervisorId, siteId: supervisorSites.siteId }).from(supervisorSites),
    db.select({ id: sites.id, name: sites.name }).from(sites),
  ]);

  const siteNameById = new Map(siteRows.map((s) => [s.id, s.name]));
  const sitesByUser = new Map<string, string[]>();
  for (const a of assignmentRows) {
    const sName = siteNameById.get(a.siteId);
    if (!sName) continue;
    const list = sitesByUser.get(a.supervisorId) ?? [];
    list.push(sName);
    sitesByUser.set(a.supervisorId, list);
  }
  for (const list of sitesByUser.values()) {
    list.sort((a, b) => a.localeCompare(b));
  }

  return c.json({
    members: userRows.map((u) => ({
      id: u.id,
      name: u.name,
      role: u.role,
      workRole: u.workRole ?? null,
      isReviewer: u.role === 'supervisor' && Boolean(u.canReviewOthers),
      isActive: Boolean(u.isActive),
      reportsTo: u.role === 'owner' ? null : (u.reportsTo ?? null),
      siteNames: u.role === 'owner' ? [] : (sitesByUser.get(u.id) ?? []),
    })),
  });
});

adminRoutes.post('/users/:id/reset-pin', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = ResetPinSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid PIN' }, 400);
  }

  const existing = await db.select({ id: users.id }).from(users).where(eq(users.id, id)).limit(1);
  if (!existing[0]) return c.json({ error: 'User not found' }, 404);

  const { hash, salt } = await hashPin(parsed.data.pin);
  await db
    .update(users)
    .set({
      pinHash: hash,
      pinSalt: salt,
      failedAttempts: 0,
      lockedUntil: null,
      lockoutCount: 0,
      sessionVersion: sql`${users.sessionVersion} + 1`,
    })
    .where(eq(users.id, id));

  await recordAudit(db, {
    entityType: 'user',
    entityId: id,
    actorId: actor.id,
    action: 'pin_reset',
  });

  return c.json({ ok: true });
});

adminRoutes.delete('/users/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  if (id === actor.id) {
    return c.json({ error: 'Cannot delete your own account' }, 400);
  }

  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'User not found' }, 404);
  if (existing.role === 'owner') {
    return c.json({ error: 'Cannot delete Vikram sir account' }, 403);
  }

  const [txnCountRow, auditCountRow] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(transactions)
      .where(eq(transactions.supervisorId, id)),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(auditLogs)
      .where(eq(auditLogs.actorId, id)),
  ]);

  const supTxnCount = Number(txnCountRow[0]?.count ?? 0);
  const supAuditCount = Number(auditCountRow[0]?.count ?? 0);

  if (supTxnCount > 0 || supAuditCount > 0) {
    const error =
      supTxnCount > 0
        ? `Cannot permanently delete supervisor with ${supTxnCount} transaction(s). Disable instead. / इस सुपरवाइज़र के ${supTxnCount} लेन-देन दर्ज हैं, इसलिए स्थायी रूप से नहीं हटाया जा सकता। कृपया खाता बंद (Disable) करें।`
        : 'Cannot permanently delete user with audit history. Disable instead. / इस उपयोगकर्ता का ऑडिट इतिहास मौजूद है, इसलिए स्थायी रूप से नहीं हटाया जा सकता। कृपया खाता बंद (Disable) करें।';
    return c.json(
      {
        error,
        code: 'HISTORY_PROTECTED',
        canDisable: true,
        transactionCount: supTxnCount,
        auditCount: supAuditCount,
      },
      409
    );
  }

  const reporteeRow = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(users)
    .where(eq(users.reportsTo, id));
  const reporteeCount = Number(reporteeRow[0]?.count ?? 0);
  if (reporteeCount > 0) {
    return c.json(
      {
        error: `${reporteeCount} team member(s) report to this person. Change their manager first, or disable instead. / ${reporteeCount} सदस्य इनको रिपोर्ट करते हैं। पहले उनका मैनेजर बदलें, या खाता बंद (Disable) करें।`,
        code: 'HAS_REPORTEES',
        canDisable: true,
        reporteeCount,
      },
      409
    );
  }

  try {
    // All-or-nothing: if any other record still points at this person, nothing is removed.
    await db.transaction(async (trx) => {
      await trx.delete(supervisorSites).where(eq(supervisorSites.supervisorId, id));
      await trx.delete(users).where(eq(users.id, id));
      await recordAudit(trx, {
        entityType: 'user',
        entityId: id,
        actorId: actor.id,
        action: 'delete',
        before: {
          id: existing.id,
          name: existing.name,
          phone: existing.phone,
          role: existing.role,
        },
      });
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) {
      return c.json({ error: HISTORY_PROTECTED_USER_MESSAGE, code: 'HISTORY_PROTECTED', canDisable: true }, 409);
    }
    throw err;
  }

  return c.json({ ok: true });
});

adminRoutes.post('/sites', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateSiteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid site' }, 400);
  }

  const dup = await db.select({ id: sites.id }).from(sites).where(eq(sites.code, parsed.data.code)).limit(1);
  if (dup[0]) return c.json({ error: 'Site code already exists' }, 409);

  const id = `site_${crypto.randomUUID()}`;
  await db.insert(sites).values({
    id,
    name: parsed.data.name,
    code: parsed.data.code,
    isActive: true,
    createdAt: Date.now(),
  });

  await recordAudit(db, {
    entityType: 'site',
    entityId: id,
    actorId: actor.id,
    action: 'create',
    after: parsed.data,
  });

  return c.json({ id }, 201);
});

adminRoutes.patch('/sites/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const parsed = UpdateSiteSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid site update' }, 400);
  }
  const body = parsed.data;

  const existing = await db.select().from(sites).where(eq(sites.id, id)).limit(1);
  if (!existing[0]) return c.json({ error: 'Site not found' }, 404);

  const nextCode = body.code;
  if (nextCode && nextCode !== existing[0].code) {
    const dup = await db.select({ id: sites.id }).from(sites).where(eq(sites.code, nextCode)).limit(1);
    if (dup[0]) return c.json({ error: 'Site code already exists' }, 409);
  }

  const siteUpdates = {
    ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(nextCode ? { code: nextCode } : {}),
  };
  if (Object.keys(siteUpdates).length === 0) {
    return c.json({ error: 'No fields to update' }, 400);
  }
  try {
    await db.update(sites).set(siteUpdates).where(eq(sites.id, id));
  } catch (err) {
    if (isUniqueViolation(err)) return c.json({ error: 'Site code already exists' }, 409);
    throw err;
  }

  await recordAudit(db, {
    entityType: 'site',
    entityId: id,
    actorId: actor.id,
    action: 'update',
    before: existing[0],
    after: siteUpdates,
  });

  return c.json({ ok: true });
});

adminRoutes.delete('/sites/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  const rows = await db.select().from(sites).where(eq(sites.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Site not found' }, 404);

  const txnCountRow = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(transactions)
    .where(eq(transactions.siteId, id));

  const siteTxnCount = Number(txnCountRow[0]?.count ?? 0);
  if (siteTxnCount > 0) {
    return c.json(
      {
        error: `Cannot permanently delete site with ${siteTxnCount} transaction(s). Disable instead. / इस साइट पर ${siteTxnCount} लेन-देन दर्ज हैं, इसलिए स्थायी रूप से नहीं हटाया जा सकता। कृपया साइट बंद (Disable) करें।`,
        code: 'HISTORY_PROTECTED',
        canDisable: true,
        transactionCount: siteTxnCount,
      },
      409
    );
  }

  try {
    // All-or-nothing: assignments are only removed if the site itself can be removed.
    await db.transaction(async (trx) => {
      await trx.delete(supervisorSites).where(eq(supervisorSites.siteId, id));
      await trx.delete(sites).where(eq(sites.id, id));
      await recordAudit(trx, {
        entityType: 'site',
        entityId: id,
        actorId: actor.id,
        action: 'delete',
        before: { id: existing.id, name: existing.name, code: existing.code },
      });
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) {
      return c.json({ error: HISTORY_PROTECTED_SITE_MESSAGE, code: 'HISTORY_PROTECTED', canDisable: true }, 409);
    }
    throw err;
  }

  return c.json({ ok: true });
});

adminRoutes.post('/categories', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateCategorySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid category' }, 400);

  const id = `cat_${crypto.randomUUID()}`;
  await db.insert(categories).values({ id, ...parsed.data, isActive: true });
  await recordAudit(db, { entityType: 'category', entityId: id, actorId: actor.id, action: 'create', after: parsed.data });
  return c.json({ id }, 201);
});

adminRoutes.post('/heads', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateHeadSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid head' }, 400);

  const id = `hd_${crypto.randomUUID()}`;
  await db.insert(heads).values({ id, ...parsed.data, isActive: true });
  await recordAudit(db, { entityType: 'head', entityId: id, actorId: actor.id, action: 'create', after: parsed.data });
  return c.json({ id }, 201);
});

adminRoutes.delete('/heads/:id', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  const existing = await db.select().from(heads).where(eq(heads.id, id)).limit(1);
  if (!existing[0]) return c.json({ error: 'Head not found' }, 404);

  const used = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.headId, id))
    .limit(1);

  if (used[0]) {
    // Heads used by entries are kept for history and only hidden from new entries
    await db.update(heads).set({ isActive: false }).where(eq(heads.id, id));
    await recordAudit(db, { entityType: 'head', entityId: id, actorId: actor.id, action: 'disable', before: existing[0] });
    return c.json({ ok: true, disabled: true });
  }
  await db.delete(heads).where(eq(heads.id, id));
  await recordAudit(db, { entityType: 'head', entityId: id, actorId: actor.id, action: 'delete', before: existing[0] });
  return c.json({ ok: true, disabled: false });
});

adminRoutes.get('/export.csv', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');

  if (actor.role !== 'owner') {
    // Same rule as the cash ledger screens: no Cash access, no ledger data
    if (actor.hasCashAccess === false) {
      return c.json({ error: 'Cash ledger access is not enabled for this account' }, 403);
    }
    // Blind count: while the viewer's own count is due, her entries would show the total she has to count
    const ownRow = (
      await db.select({ cashCountStartAt: users.cashCountStartAt }).from(users).where(eq(users.id, actor.id)).limit(1)
    )[0];
    const ownCount = await getSupervisorCashCountMeta(db, actor.id, ownRow?.cashCountStartAt ?? null);
    if (ownCount.balanceHidden) {
      return c.json({ error: OWN_COUNT_PENDING_EXPORT_MESSAGE, code: 'OWN_COUNT_PENDING' }, 409);
    }
  }

  // Viewers get everyone's entries (like "All Entries"); the filters from the screen still apply
  const { whereClause } = buildLedgerFilter(c.req.query(), {
    id: actor.id,
    role: actor.role,
    canViewAll: canViewAll(actor),
  });
  const rows = await queryFilteredTransactions(db, whereClause);

  const headers = [
    'Date',
    'Supervisor',
    'Site',
    'Type',
    'Received (INR)',
    'Paid Out (INR)',
    'Mode',
    'Category',
    'Head',
    'Details',
    'Has Receipt',
    'Transaction ID',
    'Status',
    'Cancel Reason',
    'Payer',
    'Verification',
  ];

  const lines = [headers.map(csvCell).join(',')];
  for (const tx of rows) {
    const isCancelled = Boolean(tx.cancelledAt);
    const rupees = (tx.amountPaise / 100).toFixed(2);
    const siteLabel = tx.siteName
      ? tx.siteCode
        ? `${tx.siteName} (${tx.siteCode})`
        : tx.siteName
      : tx.siteId;
    lines.push(
      [
        tx.txnDate,
        tx.supervisorName ?? tx.supervisorId,
        siteLabel,
        tx.type.toUpperCase(),
        !isCancelled && tx.type === 'received' ? rupees : '0.00',
        !isCancelled && tx.type === 'paid' ? rupees : '0.00',
        tx.mode.toUpperCase(),
        tx.categoryNameEn || tx.categoryId,
        tx.headNameEn || tx.headId,
        tx.details,
        tx.receiptKey ? 'Yes' : 'No',
        tx.id,
        isCancelled ? `CANCELLED (${rupees})` : 'ACTIVE',
        tx.cancelReason ?? '',
        tx.payerName ?? '',
        tx.verificationStatus ? tx.verificationStatus.toUpperCase() : '',
      ]
        .map(csvCell)
        .join(',')
    );
  }

  // UTF-8 BOM so Excel renders Hindi & symbols cleanly
  const csv = `\uFEFF${lines.join('\r\n')}`;
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="vkinfratec-ledger.csv"',
      'Cache-Control': 'no-store',
    },
  });
});

adminRoutes.post('/correction-requests/:id/approve', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const reqId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const parsed = ReviewCorrectionRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);
  }

  const now = Date.now();
  const crRows = await db
    .select()
    .from(correctionRequests)
    .where(eq(correctionRequests.id, reqId))
    .limit(1);
  const existingCr = crRows[0];
  if (!existingCr) {
    return c.json({ error: 'Correction request not found' }, 404);
  }
  if (existingCr.status !== 'pending') {
    return c.json({ error: 'Correction request already processed' }, 409);
  }

  const txRows = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, existingCr.transactionId))
    .limit(1);
  const existingTx = txRows[0];
  if (!existingTx || existingTx.cancelledAt) {
    return c.json({ error: 'Target transaction missing or cancelled' }, 409);
  }

  const updatedTx = {
    ...existingTx,
    amountPaise: existingCr.newAmountPaise ?? existingTx.amountPaise,
    type: existingCr.newType ?? existingTx.type,
    siteId: existingCr.newSiteId ?? existingTx.siteId,
    mode: existingCr.newMode ?? existingTx.mode,
    updatedAt: now,
  };

  const cr = await db.transaction(async (trx) => {
    const claimed = await trx
      .update(correctionRequests)
      .set({
        status: 'approved',
        reviewedBy: actor.id,
        reviewedAt: now,
        reviewNote: parsed.data.reviewNote?.trim() || null,
      })
      .where(and(eq(correctionRequests.id, reqId), eq(correctionRequests.status, 'pending')))
      .returning();
    if (!claimed[0]) return null;
    await trx
      .update(transactions)
      .set({
        amountPaise: updatedTx.amountPaise,
        type: updatedTx.type,
        siteId: updatedTx.siteId,
        mode: updatedTx.mode,
        reviewStatus: 'unreviewed',
        reviewedBy: null,
        reviewedAt: null,
        updatedAt: updatedTx.updatedAt,
      })
      .where(eq(transactions.id, existingTx.id));
    await trx.insert(transactionReviews).values({
      id: `rev_${crypto.randomUUID()}`,
      transactionId: existingTx.id,
      actorId: actor.id,
      actorRole: 'owner',
      action: 'reopened',
      note: `Correction approved: ${existingCr.reason}`,
      photoKey: null,
      createdAt: now,
    });
    return claimed[0];
  });
  if (!cr) {
    return c.json({ error: 'Correction request already processed' }, 409);
  }

  await refreshDailyHeadFlags(db, existingTx.supervisorId, existingTx.headId, existingTx.txnDate);

  await Promise.all([
    recordAudit(db, {
      entityType: 'correction_request',
      entityId: cr.id,
      actorId: actor.id,
      action: 'approve',
      after: cr,
    }),
    recordAudit(db, {
      entityType: 'transaction',
      entityId: existingTx.id,
      actorId: actor.id,
      action: 'correction_approved',
      before: existingTx,
      after: updatedTx,
    }),
  ]);

  return c.json({ ok: true, request: cr, transaction: updatedTx });
});

adminRoutes.post('/correction-requests/:id/reject', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const reqId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const parsed = ReviewCorrectionRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, 400);
  }

  const now = Date.now();
  const claimed = await db
    .update(correctionRequests)
    .set({
      status: 'rejected',
      reviewedBy: actor.id,
      reviewedAt: now,
      reviewNote: parsed.data.reviewNote?.trim() || null,
    })
    .where(and(eq(correctionRequests.id, reqId), eq(correctionRequests.status, 'pending')))
    .returning();

  const cr = claimed[0];
  if (!cr) {
    const exists = await db
      .select({ id: correctionRequests.id })
      .from(correctionRequests)
      .where(eq(correctionRequests.id, reqId))
      .limit(1);
    return exists[0]
      ? c.json({ error: 'Correction request already processed' }, 409)
      : c.json({ error: 'Correction request not found' }, 404);
  }

  await recordAudit(db, {
    entityType: 'correction_request',
    entityId: cr.id,
    actorId: actor.id,
    action: 'reject',
    after: cr,
  });

  return c.json({ ok: true, request: cr });
});

adminRoutes.post('/handovers', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const keyRes = readIdempotencyKey(c);
  if (!keyRes.ok) return c.json(INVALID_IDEMPOTENCY_KEY_BODY, 400);
  const replayHandover = async (handoverId: string) => {
    const saved = (await db.select().from(cashHandovers).where(eq(cashHandovers.id, handoverId)).limit(1))[0];
    return saved
      ? c.json({ handover: saved, idempotent: true }, 200)
      : c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  };
  const prior = await findPriorUse(db, keyRes.key, actor.id, 'cash_handover.create');
  if (prior.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (prior.kind === 'replay') return replayHandover(prior.entityId);

  const body = await c.req.json().catch(() => null);
  const parsed = CreateHandoverSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid handover input' }, 400);
  }

  const input = parsed.data;
  const [supRow, siteRow] = await Promise.all([
    db
      .select({ id: users.id, role: users.role, isActive: users.isActive, hasCashAccess: users.hasCashAccess })
      .from(users)
      .where(eq(users.id, input.supervisorId))
      .limit(1),
    db
      .select({ id: sites.id, isActive: sites.isActive })
      .from(sites)
      .where(eq(sites.id, input.siteId))
      .limit(1),
  ]);

  if (!supRow[0] || !supRow[0].isActive || supRow[0].role !== 'supervisor') {
    return c.json({ error: 'Selected active supervisor not found' }, 400);
  }
  if (supRow[0].hasCashAccess === false) {
    return c.json(
      { error: 'Cash access is off for this person, so they cannot confirm money. Turn on Cash access first.' },
      400
    );
  }
  if (!siteRow[0] || !siteRow[0].isActive) {
    return c.json({ error: 'Selected site is inactive or missing' }, 400);
  }

  // The supervisor may already have written this money themselves (Money In → From Vikram sir).
  // Ask before counting the same money twice.
  if (!input.allowPossibleDuplicate) {
    const matches = await findSimilarWrittenOwnerMoney(db, input);
    if (matches.length > 0) {
      return c.json(
        {
          error: 'The supervisor already wrote money from you with this amount within 7 days of this date.',
          code: 'POSSIBLE_DUPLICATE',
          matches: matches.map((m) => ({ ...m, amountPaise: Number(m.amountPaise) })),
        },
        409
      );
    }
  }

  const now = Date.now();
  const id = `hnd_${crypto.randomUUID()}`;
  const handover = {
    id,
    ownerId: actor.id,
    supervisorId: input.supervisorId,
    siteId: input.siteId,
    amountPaise: input.amountPaise,
    mode: input.mode,
    handoverDate: input.handoverDate,
    note: input.note,
    status: 'pending' as const,
    disputeReason: null,
    respondedAt: null,
    transactionId: null,
    createdAt: now,
  };

  const outcome = await createOnce(
    db,
    { key: keyRes.key, actorId: actor.id, scope: 'cash_handover.create', entityId: id, now },
    async (trx) => {
      await trx.insert(cashHandovers).values(handover);
      await recordAudit(trx, {
        entityType: 'cash_handover',
        entityId: id,
        actorId: actor.id,
        action: 'create',
        after: handover,
      });
    }
  );
  if (outcome.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (outcome.kind === 'replay') return replayHandover(outcome.entityId);

  return c.json({ handover }, 201);
});

adminRoutes.post('/handovers/:id/cancel', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = CancelHandoverSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Cancellation reason required' }, 400);
  }

  const rows = await db.select().from(cashHandovers).where(eq(cashHandovers.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Cash handover not found' }, 404);
  if (existing.status === 'cancelled') {
    return c.json({ ok: true, idempotent: true, handover: existing });
  }

  const now = Date.now();
  const reason = parsed.data.reason;

  if (existing.status === 'pending' || existing.status === 'disputed') {
    const cancelled = await cancelPendingOrDisputedHandover(db, {
      actorId: actor.id,
      handover: existing,
      reason,
      now,
    });
    return c.json({ ok: true, idempotent: false, handover: cancelled });
  }

  // Confirmed handover: cancel both handover and linked money entry atomically
  const mutationId = `handover:${id}`;
  const linkedTxRows = await db
    .select()
    .from(transactions)
    .where(
      existing.transactionId
        ? or(eq(transactions.id, existing.transactionId), eq(transactions.clientMutationId, mutationId))
        : eq(transactions.clientMutationId, mutationId)
    )
    .limit(1);
  const linkedTx = linkedTxRows[0] ?? null;

  const result = await cancelTransactionAndHandoverAtomically(db, {
    actorId: actor.id,
    tx: linkedTx,
    handover: existing,
    txReason: `Handover cancelled: ${reason}`,
    handoverReason: reason,
    now,
  });

  if (linkedTx && linkedTx.type === 'paid') {
    await refreshDailyHeadFlags(db, linkedTx.supervisorId, linkedTx.headId, linkedTx.txnDate);
  }

  return c.json({
    ok: true,
    idempotent: false,
    handover: result.handover,
    transaction: result.transaction,
  });
});

adminRoutes.post('/transactions/:id/verify', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);
  if (existing.cancelledAt) {
    return c.json({ error: 'Cancelled entry cannot be verified' }, 409);
  }
  if (existing.type !== 'received') {
    return c.json({ error: 'Only received entries can be verified' }, 400);
  }
  if (existing.verificationStatus === 'verified') {
    return c.json({ ok: true, idempotent: true });
  }

  const now = Date.now();
  await db
    .update(transactions)
    .set({
      verificationStatus: 'verified',
      verifiedBy: actor.id,
      verifiedAt: now,
      updatedAt: now,
    })
    .where(eq(transactions.id, id));

  await recordAudit(db, {
    entityType: 'transaction',
    entityId: id,
    actorId: actor.id,
    action: 'verify',
    before: { verificationStatus: existing.verificationStatus },
    after: { verificationStatus: 'verified', verifiedBy: actor.id, verifiedAt: now },
  });

  return c.json({ ok: true });
});

adminRoutes.get('/cash-counts', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const now = Date.now();
  const isOwnerActor = actor.role === 'owner';
  const salaryVisible = canViewSalary(actor);

  const [supRows, allCounts, surpriseReqRows] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        phone: users.phone,
        isActive: users.isActive,
        cashCountStartAt: users.cashCountStartAt,
        hasCashAccess: users.hasCashAccess,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.role, 'supervisor'))
      .orderBy(asc(users.name)),
    db.select().from(cashCounts).orderBy(desc(cashCounts.createdAt)).limit(150),
    db.select().from(cashCountRequests).orderBy(desc(cashCountRequests.requestedAt)).limit(100),
  ]);

  const supNameMap = new Map(supRows.map((s) => [s.id, s.name]));
  const countById = new Map(allCounts.map((cnt) => [cnt.id, cnt]));

  const actorCashCountStartAt = effectiveCountStart(supRows.find((s) => s.id === actor.id));
  const reviewerMeta =
    actor.role === 'supervisor'
      ? await getSupervisorCashCountMeta(db, actor.id, actorCashCountStartAt, now)
      : null;
  const hideSelf = Boolean(reviewerMeta?.balanceHidden);

  const supervisors = await Promise.all(
    supRows.map(async (s) => {
      const [exp, meta] = await Promise.all([
        computeExpectedCashBalance(db, s.id),
        getSupervisorCashCountMeta(db, s.id, effectiveCountStart(s), now),
      ]);
      const redactSelf = hideSelf && s.id === actor.id;
      return {
        supervisorId: s.id,
        supervisorName: s.name,
        phone: isOwnerActor ? s.phone : '',
        isActive: s.isActive,
        cashCountsEnabled: meta.enabled,
        cashCountStartAt: s.cashCountStartAt ?? null,
        ...(redactSelf ? { balanceHidden: true } : {}),
        expectedCashPaise: redactSelf
          ? null
          : salaryVisible
            ? exp.expectedPaise
            : exp.siteExpectedPaise,
        siteExpectedCashPaise: redactSelf ? null : exp.siteExpectedPaise,
        ...(salaryVisible && !redactSelf ? { heldSalaryCashPaise: exp.heldSalaryCashPaise } : {}),
        lastCount:
          redactSelf && meta.lastCount
            ? { ...meta.lastCount, expectedPaise: null, differencePaise: null }
            : meta.lastCount,
        firstCountId: meta.firstCount?.id ?? null,
        hasAcceptedBaseline: meta.hasAcceptedBaseline,
        pendingSurpriseRequest: meta.pendingSurpriseRequest,
        isOverdue: s.isActive ? meta.isOverdue : false,
        daysSinceLast: meta.daysSinceLast,
      };
    })
  );

  const supMetaMap = new Map(supervisors.map((s) => [s.supervisorId, s]));

  return c.json({
    salaryVisible,
    supervisors,
    counts: allCounts.map((cnt) => {
      const sm = supMetaMap.get(cnt.supervisorId);
      const redactSelf = hideSelf && cnt.supervisorId === actor.id;
      return {
        ...cnt,
        ...(redactSelf ? { balanceHidden: true, expectedPaise: null, differencePaise: null } : {}),
        supervisorName: supNameMap.get(cnt.supervisorId) ?? cnt.supervisorId,
        canAcceptBaseline: Boolean(
          !cnt.voidedAt && sm && sm.firstCountId === cnt.id && !sm.hasAcceptedBaseline
        ),
      };
    }),
    surpriseRequests: surpriseReqRows.map((r) => {
      const linked = r.cashCountId ? countById.get(r.cashCountId) : undefined;
      const redactSelf = hideSelf && r.supervisorId === actor.id;
      return {
        ...r,
        ...(redactSelf ? { balanceHidden: true } : {}),
        supervisorName: supNameMap.get(r.supervisorId) ?? r.supervisorId,
        countedPaise: linked?.countedPaise ?? null,
        expectedPaise: redactSelf ? null : (linked?.expectedPaise ?? null),
        differencePaise: redactSelf ? null : (linked?.differencePaise ?? null),
      };
    }),
  });
});

adminRoutes.post('/cash-counts/request', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = RequestSurpriseCountSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400);
  }

  const supRow = (
    await db
      .select({
        id: users.id,
        role: users.role,
        isActive: users.isActive,
        cashCountStartAt: users.cashCountStartAt,
        hasCashAccess: users.hasCashAccess,
      })
      .from(users)
      .where(eq(users.id, parsed.data.supervisorId))
      .limit(1)
  )[0];
  if (!supRow || supRow.role !== 'supervisor' || !supRow.isActive) {
    return c.json({ error: 'Selected active supervisor not found' }, 400);
  }
  if (effectiveCountStart(supRow) === null) {
    return c.json({ error: 'Cash counts are turned off for this supervisor. Enable them in Manage first.' }, 400);
  }

  const existing = (
    await db
      .select({ id: cashCountRequests.id })
      .from(cashCountRequests)
      .where(
        and(
          eq(cashCountRequests.supervisorId, parsed.data.supervisorId),
          eq(cashCountRequests.status, 'pending')
        )
      )
      .limit(1)
  )[0];
  if (existing) {
    return c.json({ error: 'A surprise cash count request is already pending for this supervisor' }, 409);
  }

  const now = Date.now();
  const id = `creq_${crypto.randomUUID()}`;
  const reqRecord = {
    id,
    supervisorId: parsed.data.supervisorId,
    requestedBy: actor.id,
    note: parsed.data.note,
    status: 'pending' as const,
    cashCountId: null,
    requestedAt: now,
    submittedAt: null,
  };

  try {
    await db.transaction(async (trx) => {
      await trx.insert(cashCountRequests).values(reqRecord);
      await recordAudit(trx, {
        entityType: 'cash_count_request',
        entityId: id,
        actorId: actor.id,
        action: 'create',
        after: reqRecord,
      });
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return c.json({ error: 'A surprise cash count request is already pending for this supervisor' }, 409);
    }
    throw err;
  }

  return c.json({ request: reqRecord }, 201);
});

adminRoutes.post('/cash-counts/:id/accept', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  const rows = await db.select().from(cashCounts).where(eq(cashCounts.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Cash count not found' }, 404);
  if (existing.voidedAt) {
    return c.json({ error: 'Voided cash count cannot be accepted as baseline' }, 409);
  }
  if (existing.isBaselineAccepted) {
    return c.json({ ok: true, idempotent: true });
  }

  const earliest = await db
    .select({ id: cashCounts.id })
    .from(cashCounts)
    .where(and(eq(cashCounts.supervisorId, existing.supervisorId), isNull(cashCounts.voidedAt)))
    .orderBy(asc(cashCounts.createdAt))
    .limit(1);
  if (!earliest[0] || earliest[0].id !== existing.id) {
    return c.json({ error: 'Only the first cash count can be accepted as opening baseline' }, 400);
  }

  const alreadyAccepted = await db
    .select({ id: cashCounts.id })
    .from(cashCounts)
    .where(
      and(
        eq(cashCounts.supervisorId, existing.supervisorId),
        eq(cashCounts.isBaselineAccepted, true),
        isNull(cashCounts.voidedAt)
      )
    )
    .limit(1);
  if (alreadyAccepted[0]) {
    return c.json({ error: 'Opening baseline has already been accepted for this supervisor' }, 409);
  }

  const now = Date.now();
  await db
    .update(cashCounts)
    .set({
      isBaselineAccepted: true,
      acceptedBy: actor.id,
      acceptedAt: now,
    })
    .where(eq(cashCounts.id, id));

  await recordAudit(db, {
    entityType: 'cash_count',
    entityId: id,
    actorId: actor.id,
    action: 'accept_baseline',
    after: { supervisorId: existing.supervisorId, baselinePaise: existing.countedPaise },
  });

  return c.json({ ok: true });
});

adminRoutes.post('/cash-counts/:id/void', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = VoidCashCountSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Void reason required' }, 400);
  }

  const rows = await db.select().from(cashCounts).where(eq(cashCounts.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Cash count not found' }, 404);
  if (existing.voidedAt) {
    return c.json({ ok: true, idempotent: true, count: existing });
  }

  const now = Date.now();
  const reason = parsed.data.reason;
  const updatedCount = {
    ...existing,
    voidedAt: now,
    voidedBy: actor.id,
    voidReason: reason,
  };

  let linkedReq: typeof cashCountRequests.$inferSelect | null = null;
  if (existing.countKind === 'surprise' && existing.requestId) {
    const [reqRows, otherPendingRows] = await Promise.all([
      db
        .select()
        .from(cashCountRequests)
        .where(eq(cashCountRequests.id, existing.requestId))
        .limit(1),
      db
        .select({ id: cashCountRequests.id })
        .from(cashCountRequests)
        .where(
          and(
            eq(cashCountRequests.supervisorId, existing.supervisorId),
            eq(cashCountRequests.status, 'pending'),
            ne(cashCountRequests.id, existing.requestId)
          )
        )
        .limit(1),
    ]);
    if (reqRows[0] && reqRows[0].status === 'submitted' && !otherPendingRows[0]) {
      linkedReq = reqRows[0];
    }
  }

  await db.transaction(async (trx) => {
    await trx
      .update(cashCounts)
      .set({
        voidedAt: now,
        voidedBy: actor.id,
        voidReason: reason,
      })
      .where(and(eq(cashCounts.id, id), isNull(cashCounts.voidedAt)));

    await insertAuditOnce(trx, {
      entityType: 'cash_count',
      entityId: id,
      actorId: actor.id,
      action: 'void',
      before: existing,
      after: updatedCount,
      now,
    });

    if (linkedReq) {
      const reopenedReq = {
        ...linkedReq,
        status: 'pending' as const,
        cashCountId: null,
        submittedAt: null,
      };
      await trx
        .update(cashCountRequests)
        .set({ status: 'pending', cashCountId: null, submittedAt: null })
        .where(and(eq(cashCountRequests.id, linkedReq.id), eq(cashCountRequests.status, 'submitted')));

      await trx.execute(sql`
        INSERT INTO audit_logs (id, entity_type, entity_id, actor_id, action, before_json, after_json, created_at)
        SELECT ${`aud_${crypto.randomUUID()}`}, 'cash_count_request', ${linkedReq.id}, ${actor.id}, 'reopen_on_void',
               ${JSON.stringify(linkedReq)}, ${JSON.stringify({ ...reopenedReq, voidedCountId: id })}, ${now}
        WHERE NOT EXISTS (
          SELECT 1 FROM audit_logs
          WHERE entity_type = 'cash_count_request' AND entity_id = ${linkedReq.id} AND action = 'reopen_on_void'
            AND (after_json::jsonb ->> 'voidedCountId') = ${id}
        )
      `);
    }
  });
  const freshCount = (await db.select().from(cashCounts).where(eq(cashCounts.id, id)).limit(1))[0] ?? updatedCount;

  return c.json({
    ok: true,
    idempotent: false,
    count: freshCount,
    reopenedRequestId: linkedReq?.id ?? null,
  });
});

adminRoutes.get('/reviews', async (c) => {
  const db = c.get('db');
  const includeChecked = c.req.query('includeChecked') === '1';

  const base = db
    .select({
      id: transactions.id,
      clientMutationId: transactions.clientMutationId,
      supervisorId: transactions.supervisorId,
      siteId: transactions.siteId,
      type: transactions.type,
      amountPaise: transactions.amountPaise,
      mode: transactions.mode,
      txnDate: transactions.txnDate,
      categoryId: transactions.categoryId,
      headId: transactions.headId,
      details: transactions.details,
      receiptKey: transactions.receiptKey,
      receivedSource: transactions.receivedSource,
      payerName: transactions.payerName,
      verificationStatus: transactions.verificationStatus,
      limitAtSavePaise: transactions.limitAtSavePaise,
      isLargeFlagged: transactions.isLargeFlagged,
      flagReason: transactions.flagReason,
      reviewStatus: transactions.reviewStatus,
      reviewedAt: transactions.reviewedAt,
      cancelledAt: transactions.cancelledAt,
      cancelReason: transactions.cancelReason,
      createdAt: transactions.createdAt,
      updatedAt: transactions.updatedAt,
      supervisorName: users.name,
      siteName: sites.name,
      siteCode: sites.code,
      categoryNameEn: categories.nameEn,
      categoryNameHi: categories.nameHi,
      headNameEn: heads.nameEn,
      headNameHi: heads.nameHi,
    })
    .from(transactions)
    .leftJoin(users, eq(transactions.supervisorId, users.id))
    .leftJoin(sites, eq(transactions.siteId, sites.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(heads, eq(transactions.headId, heads.id));

  // An entry stays in the queue while it is unreviewed/queried, or while a reviewer note is
  // newer than the Owner's last review of it. Marking it Checked acknowledges the note.
  const hasUnseenReviewerNote = sql`EXISTS (
    SELECT 1 FROM reviewer_notes rn
    WHERE rn.transaction_id = ${transactions.id}
      AND rn.created_at > COALESCE(${transactions.reviewedAt}, 0)
  )`;

  const rows = await (includeChecked
    ? base
    : base.where(or(inArray(transactions.reviewStatus, ['unreviewed', 'queried']), hasUnseenReviewerNote))
  )
    .orderBy(desc(transactions.isLargeFlagged), desc(transactions.createdAt))
    .limit(200);

  const txIds = rows.map((r) => r.id);
  const [reviewMap, notesMap] = await Promise.all([
    fetchReviewHistoryMap(db, txIds),
    fetchReviewerNotesMap(db, txIds),
  ]);

  return c.json({
    entries: rows.map((tx) => ({
      ...tx,
      isLargeFlagged: Boolean(tx.isLargeFlagged),
      supervisorName: tx.supervisorName ?? 'Unknown',
      siteName: tx.siteName ?? 'Unknown',
      siteCode: tx.siteCode ?? '',
      categoryNameEn: tx.categoryNameEn ?? '',
      categoryNameHi: tx.categoryNameHi ?? '',
      headNameEn: tx.headNameEn ?? '',
      headNameHi: tx.headNameHi ?? '',
      reviews: reviewMap.get(tx.id) ?? [],
      reviewerNotes: notesMap.get(tx.id) ?? [],
    })),
  });
});

adminRoutes.post('/transactions/:id/review', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = OwnerReviewActionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid review action' }, 400);
  }

  const existing = (
    await db.select().from(transactions).where(eq(transactions.id, id)).limit(1)
  )[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);

  const now = Date.now();
  const nextStatus = parsed.data.action === 'checked' ? 'checked' : 'queried';
  const reviewRow = {
    id: `rev_${crypto.randomUUID()}`,
    transactionId: id,
    actorId: actor.id,
    actorRole: 'owner' as const,
    action: parsed.data.action,
    note: parsed.data.note ?? '',
    photoKey: null,
    createdAt: now,
  };

  await db
    .update(transactions)
    .set({
      reviewStatus: nextStatus,
      reviewedBy: actor.id,
      reviewedAt: now,
    })
    .where(eq(transactions.id, id));
  await db.insert(transactionReviews).values(reviewRow);

  await recordAudit(db, {
    entityType: 'transaction_review',
    entityId: reviewRow.id,
    actorId: actor.id,
    action: parsed.data.action,
    after: reviewRow,
  });

  return c.json({ ok: true, reviewStatus: nextStatus, review: reviewRow });
});

adminRoutes.get('/daily-summary', async (c) => {
  const actor = c.get('user')!;
  const db = c.get('db');
  const now = Date.now();
  const today = todayIST(new Date(now));
  const isOwnerActor = actor.role === 'owner';
  const salaryVisible = canViewSalary(actor);

  const [
    supRows,
    supTxnTotalsRows,
    unrevRows,
    flaggedRows,
    corrRows,
    pendingHandoverRows,
    disputedHandoverRows,
    unverifiedClientRows,
  ] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        phone: users.phone,
        isActive: users.isActive,
        cashCountStartAt: users.cashCountStartAt,
        hasCashAccess: users.hasCashAccess,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.role, 'supervisor'))
      .orderBy(asc(users.name)),
    db
      .select({
        supervisorId: transactions.supervisorId,
        cashReceived: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.txnDate} = ${today} AND ${transactions.mode} = 'cash' AND ${transactions.type} = 'received' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
        cashSpent: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.txnDate} = ${today} AND ${transactions.mode} = 'cash' AND ${transactions.type} = 'paid' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
        totalReceived: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.txnDate} = ${today} AND ${transactions.type} = 'received' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
        totalSpent: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.txnDate} = ${today} AND ${transactions.type} = 'paid' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
        netBalance: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'received' THEN ${transactions.amountPaise} ELSE -${transactions.amountPaise} END), 0)`,
      })
      .from(transactions)
      .where(isNull(transactions.cancelledAt))
      .groupBy(transactions.supervisorId),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(transactions)
      .where(inArray(transactions.reviewStatus, ['unreviewed', 'queried'])),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(transactions)
      .where(
        and(
          inArray(transactions.reviewStatus, ['unreviewed', 'queried']),
          eq(transactions.isLargeFlagged, true)
        )
      ),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(correctionRequests)
      .where(eq(correctionRequests.status, 'pending')),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(cashHandovers)
      .where(eq(cashHandovers.status, 'pending')),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(cashHandovers)
      .where(eq(cashHandovers.status, 'disputed')),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(transactions)
      .where(
        and(
          eq(transactions.type, 'received'),
          eq(transactions.verificationStatus, 'unverified'),
          isNull(transactions.cancelledAt),
          // Money from Vikram sir has its own list below
          sql`${transactions.receivedSource} IS DISTINCT FROM 'owner_handover'`
        )
      ),
  ]);

  const [ownerMoneyCountRows, ownerMoneyToCheck] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(transactions)
      .where(
        and(
          eq(transactions.type, 'received'),
          eq(transactions.verificationStatus, 'unverified'),
          isNull(transactions.cancelledAt),
          writtenBySupervisor
        )
      ),
    listOwnerMoneyToCheck(db),
  ]);

  const totalsMap = new Map(
    supTxnTotalsRows.map((r) => [
      r.supervisorId,
      {
        cashReceived: Number(r.cashReceived ?? 0),
        cashSpent: Number(r.cashSpent ?? 0),
        totalReceived: Number(r.totalReceived ?? 0),
        totalSpent: Number(r.totalSpent ?? 0),
        netBalance: Number(r.netBalance ?? 0),
      },
    ])
  );

  let cashCountDifferencesCount = 0;
  let overdueCountsCount = 0;
  let pendingSurpriseCountsCount = 0;

  const actorCashCountStartAt = effectiveCountStart(supRows.find((s) => s.id === actor.id));
  const reviewerMeta =
    actor.role === 'supervisor'
      ? await getSupervisorCashCountMeta(db, actor.id, actorCashCountStartAt, now)
      : null;
  const hideSelf = Boolean(reviewerMeta?.balanceHidden);

  const [salaryPending, supervisors] = await Promise.all([
    salaryVisible ? getSalaryDailySummaryCounts(db, now) : Promise.resolve(null),
    Promise.all(
      supRows.map(async (s) => {
        const [exp, meta] = await Promise.all([
          computeExpectedCashBalance(db, s.id),
          getSupervisorCashCountMeta(db, s.id, effectiveCountStart(s), now),
        ]);
        const redactSelf = hideSelf && s.id === actor.id;
        const td = totalsMap.get(s.id) ?? {
          cashReceived: 0,
          cashSpent: 0,
          totalReceived: 0,
          totalSpent: 0,
          netBalance: 0,
        };
        const isOverdue = s.isActive && meta.enabled ? meta.isOverdue : false;
        if (s.isActive && meta.enabled) {
          if (isOverdue) overdueCountsCount += 1;
          if (meta.pendingSurpriseRequest) pendingSurpriseCountsCount += 1;
          if (!redactSelf && meta.lastCount && meta.lastCount.differencePaise !== 0) {
            cashCountDifferencesCount += 1;
          }
        }
        return {
          supervisorId: s.id,
          supervisorName: s.name,
          phone: isOwnerActor ? s.phone : '',
          isActive: s.isActive,
          cashCountsEnabled: meta.enabled,
          ...(redactSelf ? { balanceHidden: true } : {}),
          todayCashReceivedPaise: redactSelf ? null : td.cashReceived,
          todayCashSpentPaise: redactSelf ? null : td.cashSpent,
          todayTotalReceivedPaise: redactSelf ? null : td.totalReceived,
          todayTotalSpentPaise: redactSelf ? null : td.totalSpent,
          expectedCashInHandPaise: redactSelf
            ? null
            : salaryVisible
              ? exp.expectedPaise
              : exp.siteExpectedPaise,
          netBalancePaise: redactSelf ? null : td.netBalance,
          siteExpectedCashInHandPaise: redactSelf ? null : exp.siteExpectedPaise,
          ...(salaryVisible && !redactSelf ? { heldSalaryCashPaise: exp.heldSalaryCashPaise } : {}),
          lastCountDifferencePaise:
            redactSelf || !meta.enabled ? null : (meta.lastCount?.differencePaise ?? null),
          isOverdue,
          hasPendingSurprise: meta.enabled && Boolean(meta.pendingSurpriseRequest),
        };
      })
    ),
  ]);

  // Entries whose reviewer notes the Owner has not yet seen (a later review acknowledges them)
  const reviewerNotesCountRow = await db
    .select({ count: sql<number>`COUNT(DISTINCT ${reviewerNotes.transactionId})` })
    .from(reviewerNotes)
    .innerJoin(transactions, eq(reviewerNotes.transactionId, transactions.id))
    .where(sql`${reviewerNotes.createdAt} > COALESCE(${transactions.reviewedAt}, 0)`);
  const reviewerNotesCount = Number(reviewerNotesCountRow[0]?.count ?? 0);

  const fuelMismatchRow = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(fuelLedgerEntries)
    .where(and(isNull(fuelLedgerEntries.cancelledAt), eq(fuelLedgerEntries.isAmountFlagged, true)));
  const fuelAmountMismatchCount = Number(fuelMismatchRow[0]?.count ?? 0);

  return c.json({
    today,
    salaryVisible,
    supervisors,
    ownerMoneyToCheck,
    pending: {
      ownerMoneyToCheckCount: Number(ownerMoneyCountRows[0]?.count ?? 0),
      unreviewedCount: Number(unrevRows[0]?.count ?? 0),
      flaggedCount: Number(flaggedRows[0]?.count ?? 0),
      correctionRequestsCount: Number(corrRows[0]?.count ?? 0),
      unconfirmedHandoversCount: Number(pendingHandoverRows[0]?.count ?? 0),
      disputedHandoversCount: Number(disputedHandoverRows[0]?.count ?? 0),
      unverifiedClientMoneyCount: Number(unverifiedClientRows[0]?.count ?? 0),
      cashCountDifferencesCount,
      overdueCountsCount,
      pendingSurpriseCountsCount,
      reviewerNotesCount,
      fuelAmountMismatchCount,
      ...(salaryPending ?? {}),
    },
  });
});
