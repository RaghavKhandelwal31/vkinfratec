import { Hono } from 'hono';
import { and, asc, desc, eq, inArray, ne, or } from 'drizzle-orm';
import type { AppEnv, AppDatabase } from '../../types';
import {
  cashCountRequests,
  cashCounts,
  cashHandovers,
  categories,
  correctionRequests,
  heads,
  reviewerNotes,
  sites,
  supervisorSites,
  transactionReviews,
  transactions,
  users,
} from '../../db/schema';
import {
  CancelTransactionSchema,
  CreateCashCountSchema,
  CreateCorrectionRequestSchema,
  CreateTransactionSchema,
  DisputeHandoverSchema,
  ReviewerNoteSchema,
  SupervisorReplySchema,
  UpdateTransactionSchema,
} from '../../../shared/schemas';
import { hasPendingCourierSalaryConfirmation } from '../salary/helpers';
import {
  computeExpectedCashBalance,
  getSupervisorCashCountMeta,
  hasPendingCashHandover,
} from './cashCount';
import {
  cancelTransactionAndHandoverAtomically,
  findHandoverForTransaction,
} from './cancellations';
import { getLargeExpenseLimitPaise, refreshDailyHeadFlags } from './flags';
import { resolveSupervisorTxnDate, todayIST } from '../../../shared/money';
import { canViewAll, requireAuth, requireOwnerOrReviewer } from '../../middleware/auth';
import { recordAudit, recordReviewerAccessOnce } from '../../lib/audit';
import { isUniqueViolation } from '../../lib/pgErrors';
import { getNewUiUserIds } from '../../lib/newUi';
import { contentAddressedKey, putObjectOnce, readImageFromRequest } from '../../lib/uploads';
import {
  createOnce,
  findPriorUse,
  IDEMPOTENCY_CONFLICT_BODY,
  INVALID_IDEMPOTENCY_KEY_BODY,
  readIdempotencyKey,
} from '../../lib/idempotency';
import {
  buildLedgerFilter,
  fetchReviewerNotesMap,
  fetchReviewHistoryMap,
  queryFilteredTransactions,
  queryLedgerBySite,
  queryLedgerBySupervisor,
  queryLedgerRowCount,
  queryLedgerSummary,
} from './filters';

export const SUPERVISOR_EDIT_WINDOW_MS = 30 * 60 * 1000;

export const ledgerRoutes = new Hono<AppEnv>();
ledgerRoutes.use('*', requireAuth);
ledgerRoutes.use('*', async (c, next) => {
  const user = c.get('user');
  if (
    user &&
    user.role !== 'owner' &&
    user.hasCashAccess === false &&
    c.req.path !== '/api/ledger/bootstrap'
  ) {
    return c.json({ error: 'Cash ledger access is not enabled for this account' }, 403);
  }
  await next();
});

async function getAllowedSiteIds(db: AppDatabase, userId: string, role: 'owner' | 'supervisor') {
  if (role === 'owner') return null; // null means all active sites
  const assigned = await db
    .select({ siteId: supervisorSites.siteId })
    .from(supervisorSites)
    .where(eq(supervisorSites.supervisorId, userId));
  return assigned.map((r) => r.siteId);
}

ledgerRoutes.get('/bootstrap', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');

  const [allowedIds, allSites, allCategories, allHeads, newUiIds] = await Promise.all([
    getAllowedSiteIds(db, user.id, user.role),
    db.select().from(sites).where(eq(sites.isActive, true)).orderBy(asc(sites.name)),
    db.select().from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.sortOrder)),
    db.select().from(heads).where(eq(heads.isActive, true)).orderBy(asc(heads.sortOrder)),
    user.role === 'supervisor' ? getNewUiUserIds(db) : Promise.resolve(new Set<string>()),
  ]);

  const visibleSites =
    allowedIds === null ? allSites : allSites.filter((s) => allowedIds.includes(s.id));

  return c.json({
    // newUi: the owner turned on the new simple screens for this supervisor
    user: { ...user, newUi: user.role === 'supervisor' && newUiIds.has(user.id) },
    sites: visibleSites,
    categories: allCategories,
    heads: allHeads,
  });
});

ledgerRoutes.get('/review-directory', requireOwnerOrReviewer, async (c) => {
  const db = c.get('db');
  const [allSites, allSupervisors] = await Promise.all([
    db
      .select({ id: sites.id, name: sites.name, code: sites.code, isActive: sites.isActive })
      .from(sites)
      .orderBy(asc(sites.name)),
    db
      .select({ id: users.id, name: users.name, isActive: users.isActive })
      .from(users)
      .where(or(eq(users.role, 'supervisor'), eq(users.role, 'owner')))
      .orderBy(asc(users.name)),
  ]);
  return c.json({ sites: allSites, supervisors: allSupervisors });
});

ledgerRoutes.get('/transactions', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const query = c.req.query();
  const useAllScope = query.scope === 'all' && canViewAll(user);

  const { whereClause } = buildLedgerFilter(query, {
    id: user.id,
    role: user.role,
    canViewAll: useAllScope,
  });
  const limit = Math.min(Math.max(Number(query.limit ?? 200) || 200, 1), 500);

  let selfBalanceHidden = false;
  if (user.role === 'supervisor') {
    const uRow = (
      await db
        .select({ cashCountStartAt: users.cashCountStartAt })
        .from(users)
        .where(eq(users.id, user.id))
        .limit(1)
    )[0];
    const countMeta = await getSupervisorCashCountMeta(db, user.id, uRow?.cashCountStartAt ?? null);
    selfBalanceHidden = countMeta.balanceHidden;
  }

  const balanceHidden =
    selfBalanceHidden && (!useAllScope || query.supervisorId === user.id);

  // While a reviewer's own count is pending, exclude their own rows from aggregate totals
  // so they cannot deduce their own balance by subtracting other supervisors.
  const totalsWhere =
    useAllScope && selfBalanceHidden
      ? whereClause
        ? and(whereClause, ne(transactions.supervisorId, user.id))
        : ne(transactions.supervisorId, user.id)
      : whereClause;

  const [rows, summary, totalRows, bySupervisor, bySite] = await Promise.all([
    queryFilteredTransactions(db, whereClause, limit),
    queryLedgerSummary(db, totalsWhere),
    queryLedgerRowCount(db, whereClause),
    queryLedgerBySupervisor(db, totalsWhere),
    queryLedgerBySite(db, totalsWhere),
  ]);

  const txIds = rows.map((r) => r.id);
  const [reviewMap, notesMap] = await Promise.all([
    fetchReviewHistoryMap(db, txIds),
    canViewAll(user) ? fetchReviewerNotesMap(db, txIds) : Promise.resolve(null),
  ]);

  const now = Date.now();
  const enriched = rows.map((tx) => ({
    id: tx.id,
    clientMutationId: tx.clientMutationId,
    supervisorId: tx.supervisorId,
    siteId: tx.siteId,
    type: tx.type,
    amountPaise: tx.amountPaise,
    mode: tx.mode,
    txnDate: tx.txnDate,
    categoryId: tx.categoryId,
    headId: tx.headId,
    details: tx.details,
    receiptKey: tx.receiptKey,
    receivedSource: tx.receivedSource ?? null,
    payerName: tx.payerName ?? null,
    verificationStatus: tx.verificationStatus ?? null,
    verifiedBy: tx.verifiedBy ?? null,
    verifiedAt: tx.verifiedAt ?? null,
    limitAtSavePaise: tx.limitAtSavePaise ?? 500_000,
    isLargeFlagged: Boolean(tx.isLargeFlagged),
    flagReason: tx.flagReason ?? null,
    reviewStatus: tx.reviewStatus ?? 'unreviewed',
    reviewedAt: tx.reviewedAt ?? null,
    reviews: reviewMap.get(tx.id) ?? [],
    ...(notesMap ? { reviewerNotes: notesMap.get(tx.id) ?? [] } : {}),
    cancelledAt: tx.cancelledAt ?? null,
    cancelledBy: tx.cancelledBy ?? null,
    cancelReason: tx.cancelReason ?? null,
    createdAt: tx.createdAt,
    updatedAt: tx.updatedAt,
    supervisorName: tx.supervisorName ?? 'Unknown',
    siteName: tx.siteName ?? 'Unknown',
    siteCode: tx.siteCode ?? '',
    categoryNameEn: tx.categoryNameEn ?? '',
    categoryNameHi: tx.categoryNameHi ?? '',
    headNameEn: tx.headNameEn ?? '',
    headNameHi: tx.headNameHi ?? '',
    canEdit:
      !tx.cancelledAt &&
      (user.role === 'owner' ||
        (tx.supervisorId === user.id && now - tx.createdAt <= SUPERVISOR_EDIT_WINDOW_MS)),
  }));

  const safeSummary = balanceHidden
    ? { receivedPaise: 0, paidPaise: 0, balancePaise: 0, count: summary.count }
    : summary;

  return c.json({
    transactions: enriched,
    balanceHidden,
    ...(selfBalanceHidden ? { selfBalanceHidden: true } : {}),
    summary: safeSummary,
    totalCount: summary.count,
    limit,
    isTruncated: totalRows > enriched.length,
    bySupervisor: balanceHidden ? [] : bySupervisor,
    bySite: balanceHidden ? [] : bySite,
  });
});

ledgerRoutes.post('/transactions', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateTransactionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid transaction input' }, 400);
  }

  const input = parsed.data;
  const claimedUserId = input.entryUserId ?? c.req.header('x-entry-user-id');
  if (claimedUserId !== undefined && claimedUserId !== user.id) {
    return c.json(
      { error: 'Signed-in user does not match entry owner', code: 'USER_MISMATCH' },
      409
    );
  }

  // Idempotency guard for patchy-network retries
  const existing = await db
    .select()
    .from(transactions)
    .where(eq(transactions.clientMutationId, input.clientMutationId))
    .limit(1);
  if (existing[0]) {
    if (existing[0].supervisorId !== user.id) {
      return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
    }
    return c.json({ transaction: existing[0], idempotent: true }, 200);
  }

  const allowedIds = await getAllowedSiteIds(db, user.id, user.role);
  if (allowedIds !== null && !allowedIds.includes(input.siteId)) {
    return c.json({ error: 'You are not assigned to this site' }, 403);
  }

  const [siteRow, headRow] = await Promise.all([
    db.select({ id: sites.id }).from(sites).where(and(eq(sites.id, input.siteId), eq(sites.isActive, true))).limit(1),
    db
      .select({ id: heads.id, categoryId: heads.categoryId })
      .from(heads)
      .where(and(eq(heads.id, input.headId), eq(heads.isActive, true)))
      .limit(1),
  ]);

  if (!siteRow[0]) return c.json({ error: 'Selected site is inactive or missing' }, 400);
  if (!headRow[0] || headRow[0].categoryId !== input.categoryId) {
    return c.json({ error: 'Selected head does not match category' }, 400);
  }

  let receivedSource: 'owner_handover' | 'party_client' | 'owner_direct' | null = null;
  let payerName: string | null = null;
  let verificationStatus: 'verified' | 'unverified' | null = null;
  let verifiedBy: string | null = null;
  let verifiedAt: number | null = null;
  const now = Date.now();

  if (input.type === 'received') {
    if (user.role === 'supervisor' && (input.receivedSource === 'owner' || input.receivedSource === 'owner_handover')) {
      // Money from Vikram sir, written by the supervisor because he is too busy to enter a handover.
      // It counts in the balance at once and waits for his tick (verify) in the Daily Summary.
      const waiting = await db
        .select({ id: cashHandovers.id, handoverDate: cashHandovers.handoverDate })
        .from(cashHandovers)
        .where(
          and(
            eq(cashHandovers.supervisorId, user.id),
            eq(cashHandovers.status, 'pending'),
            eq(cashHandovers.amountPaise, input.amountPaise)
          )
        )
        .limit(1);
      if (waiting[0]) {
        return c.json(
          {
            error:
              'Vikram sir already recorded this money. Confirm it on Home ("Yes, got it") instead of writing it again.',
            code: 'HANDOVER_WAITING',
          },
          409
        );
      }
      const ownerRow = (
        await db
          .select({ name: users.name })
          .from(users)
          .where(and(eq(users.role, 'owner'), eq(users.isActive, true)))
          .orderBy(asc(users.createdAt))
          .limit(1)
      )[0];
      receivedSource = 'owner_handover';
      payerName = ownerRow?.name ?? 'Vikram sir';
      verificationStatus = 'unverified';
    } else if (user.role === 'supervisor') {
      const trimmedPayer = (input.payerName ?? '').trim();
      if (trimmedPayer.length < 2) {
        return c.json(
          { error: 'Payer / client name is required for money received (min 2 characters)' },
          400
        );
      }
      receivedSource = 'party_client';
      payerName = trimmedPayer;
      verificationStatus = 'unverified';
    } else {
      receivedSource = 'owner_direct';
      payerName = input.payerName?.trim() || null;
      verificationStatus = 'verified';
      verifiedBy = user.id;
      verifiedAt = now;
    }
  }

  const dateResolution =
    user.role === 'owner'
      ? { txnDate: input.txnDate, adjusted: false as const }
      : resolveSupervisorTxnDate(input.txnDate, todayIST(new Date(now)));

  const limitAtSavePaise = await getLargeExpenseLimitPaise(db);
  const id = `txn_${crypto.randomUUID()}`;
  const initialFlagged = input.type === 'paid' && input.amountPaise > limitAtSavePaise;
  const record = {
    id,
    clientMutationId: input.clientMutationId,
    supervisorId: user.id,
    siteId: input.siteId,
    type: input.type,
    amountPaise: input.amountPaise,
    mode: input.mode,
    txnDate: dateResolution.txnDate,
    categoryId: input.categoryId,
    headId: input.headId,
    details: input.details,
    receiptKey: null,
    receivedSource,
    payerName,
    verificationStatus,
    verifiedBy,
    verifiedAt,
    limitAtSavePaise,
    isLargeFlagged: initialFlagged,
    flagReason: initialFlagged ? 'single_over_limit' : null,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    createdAt: now,
    updatedAt: now,
  };

  // Entry, flag refresh, and audit row commit together so a dropped connection never leaves
  // a money entry without its audit record.
  let fresh: typeof transactions.$inferSelect | undefined;
  try {
    fresh = await db.transaction(async (trx) => {
      await trx.insert(transactions).values(record);
      if (record.type === 'paid') {
        await refreshDailyHeadFlags(trx, record.supervisorId, record.headId, record.txnDate);
      }
      const saved = (await trx.select().from(transactions).where(eq(transactions.id, id)).limit(1))[0];
      await recordAudit(trx, {
        entityType: 'transaction',
        entityId: id,
        actorId: user.id,
        action: 'create',
        after: dateResolution.adjusted
          ? { ...saved, claimedTxnDate: dateResolution.claimedTxnDate, dateAdjusted: true }
          : saved,
      });
      return saved;
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // A concurrent retry with the same clientMutationId saved the entry first.
    const winner = (
      await db
        .select()
        .from(transactions)
        .where(eq(transactions.clientMutationId, input.clientMutationId))
        .limit(1)
    )[0];
    if (!winner || winner.supervisorId !== user.id) {
      return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
    }
    return c.json({ transaction: winner, idempotent: true }, 200);
  }

  return c.json(
    { transaction: fresh ?? record, idempotent: false, dateAdjusted: dateResolution.adjusted },
    201
  );
});

ledgerRoutes.patch('/transactions/:id', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateTransactionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid update input' }, 400);
  }

  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);
  if (existing.cancelledAt) {
    return c.json({ error: 'Cancelled entries cannot be edited' }, 409);
  }

  const input = parsed.data;
  const now = Date.now();
  if (user.role === 'supervisor') {
    if (existing.supervisorId !== user.id) {
      return c.json({ error: 'Cannot edit another supervisor entry' }, 403);
    }
    if (now - existing.createdAt > SUPERVISOR_EDIT_WINDOW_MS) {
      return c.json({ error: '30-minute edit window expired; ask Vikram sir to edit' }, 403);
    }
    if (
      (input.supervisorId !== undefined && input.supervisorId !== existing.supervisorId) ||
      input.amountPaise !== existing.amountPaise ||
      input.txnDate !== existing.txnDate ||
      input.type !== existing.type ||
      input.siteId !== existing.siteId ||
      input.mode !== existing.mode
    ) {
      return c.json(
        {
          error:
            'Supervisors cannot directly change amount, date, type, site, mode, or entry owner. Use a correction request.',
        },
        403
      );
    }
  }
  const allowedIds = await getAllowedSiteIds(db, user.id, user.role);
  if (allowedIds !== null && !allowedIds.includes(input.siteId)) {
    return c.json({ error: 'You are not assigned to this site' }, 403);
  }
  if (input.siteId !== existing.siteId) {
    const siteRow = await db.select({ id: sites.id }).from(sites).where(eq(sites.id, input.siteId)).limit(1);
    if (!siteRow[0]) {
      return c.json({ error: 'Selected site not found' }, 400);
    }
  }

  const headRow = await db
    .select({ id: heads.id, categoryId: heads.categoryId })
    .from(heads)
    .where(and(eq(heads.id, input.headId), eq(heads.isActive, true)))
    .limit(1);
  if (!headRow[0] || headRow[0].categoryId !== input.categoryId) {
    return c.json({ error: 'Selected head does not match category' }, 400);
  }

  const isSupervisorEdit = user.role === 'supervisor';
  const updated = {
    ...existing,
    siteId: input.siteId,
    type: input.type,
    amountPaise: input.amountPaise,
    mode: input.mode,
    txnDate: input.txnDate,
    categoryId: input.categoryId,
    headId: input.headId,
    details: input.details,
    reviewStatus: isSupervisorEdit ? ('unreviewed' as const) : existing.reviewStatus,
    reviewedBy: isSupervisorEdit ? null : existing.reviewedBy,
    reviewedAt: isSupervisorEdit ? null : existing.reviewedAt,
    updatedAt: now,
  };

  await db
    .update(transactions)
    .set({
      siteId: updated.siteId,
      type: updated.type,
      amountPaise: updated.amountPaise,
      mode: updated.mode,
      txnDate: updated.txnDate,
      categoryId: updated.categoryId,
      headId: updated.headId,
      details: updated.details,
      reviewStatus: updated.reviewStatus,
      reviewedBy: updated.reviewedBy,
      reviewedAt: updated.reviewedAt,
      updatedAt: updated.updatedAt,
    })
    .where(eq(transactions.id, id));

  if (isSupervisorEdit) {
    await db.insert(transactionReviews).values({
      id: crypto.randomUUID(),
      transactionId: id,
      actorId: user.id,
      actorRole: user.role,
      action: 'reopened',
      note: 'Edited by supervisor',
      photoKey: null,
      createdAt: now,
    });
  }

  await refreshDailyHeadFlags(db, existing.supervisorId, existing.headId, existing.txnDate);
  if (updated.headId !== existing.headId || updated.txnDate !== existing.txnDate) {
    await refreshDailyHeadFlags(db, updated.supervisorId, updated.headId, updated.txnDate);
  }

  if (isSupervisorEdit && existing.isLargeFlagged) {
    const afterFlag = (await db.select().from(transactions).where(eq(transactions.id, id)).limit(1))[0];
    if (afterFlag && !afterFlag.isLargeFlagged) {
      await db
        .update(transactions)
        .set({
          isLargeFlagged: true,
          flagReason: existing.flagReason ?? 'split_or_large_preserved',
        })
        .where(eq(transactions.id, id));
    }
  }

  const fresh = (await db.select().from(transactions).where(eq(transactions.id, id)).limit(1))[0] ?? updated;

  await recordAudit(db, {
    entityType: 'transaction',
    entityId: id,
    actorId: user.id,
    action: 'update',
    before: existing,
    after: fresh,
  });

  return c.json({ transaction: fresh });
});

ledgerRoutes.delete('/transactions/:id', (c) => {
  return c.json(
    { error: 'Entries cannot be deleted. Vikram sir must cancel the entry with a reason.' },
    403
  );
});

ledgerRoutes.post('/transactions/:id/cancel', async (c) => {
  const user = c.get('user')!;
  if (user.role !== 'owner') {
    return c.json({ error: 'Vikram sir access required' }, 403);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = CancelTransactionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Cancellation reason required' }, 400);
  }

  const db = c.get('db');
  const id = c.req.param('id');
  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);
  if (existing.cancelledAt) {
    return c.json({ ok: true, idempotent: true, transaction: existing });
  }

  const now = Date.now();
  const linkedHandover = await findHandoverForTransaction(db, existing);
  const result = await cancelTransactionAndHandoverAtomically(db, {
    actorId: user.id,
    tx: existing,
    handover: linkedHandover,
    txReason: parsed.data.reason,
    handoverReason: parsed.data.reason,
    now,
  });

  if (existing.type === 'paid') {
    await refreshDailyHeadFlags(db, existing.supervisorId, existing.headId, existing.txnDate);
  }

  return c.json({
    ok: true,
    idempotent: false,
    transaction: result.transaction,
    handover: result.handover,
    closedCorrectionsCount: result.closedCorrectionsCount,
  });
});

ledgerRoutes.put('/transactions/:id/receipt', async (c) => {
  const user = c.get('user')!;
  const claimedUserId = c.req.header('x-entry-user-id');
  if (claimedUserId !== undefined && claimedUserId !== user.id) {
    return c.json(
      { error: 'Signed-in user does not match entry owner', code: 'USER_MISMATCH' },
      409
    );
  }

  const db = c.get('db');
  const id = c.req.param('id');

  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);
  if (existing.cancelledAt) {
    return c.json({ error: 'Cancelled entries cannot be modified' }, 409);
  }
  if (user.role === 'supervisor' && existing.supervisorId !== user.id) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const image = await readImageFromRequest(c, 'Receipt');
  if (!image.ok) {
    return c.json({ error: image.error }, 400);
  }

  const receiptKey = await contentAddressedKey(
    `receipts/${existing.txnDate}/${existing.id}`,
    image.bytes,
    image.ext
  );
  if (existing.receiptKey === receiptKey) {
    // Same photo already attached (e.g. a retry after the first response was lost)
    return c.json({ receiptKey, idempotent: true });
  }
  if (user.role === 'supervisor' && existing.receiptKey) {
    return c.json(
      { error: 'Receipt photo already exists; supervisors cannot replace or remove it' },
      403
    );
  }

  await putObjectOnce(c.get('storage'), receiptKey, image.bytes, image.contentType);

  const now = Date.now();
  const isSupervisorUpload = user.role === 'supervisor';
  await db
    .update(transactions)
    .set(
      isSupervisorUpload
        ? {
            receiptKey,
            reviewStatus: 'unreviewed',
            reviewedBy: null,
            reviewedAt: null,
            updatedAt: now,
          }
        : { receiptKey, updatedAt: now }
    )
    .where(eq(transactions.id, id));

  if (isSupervisorUpload) {
    await db.insert(transactionReviews).values({
      id: crypto.randomUUID(),
      transactionId: id,
      actorId: user.id,
      actorRole: user.role,
      action: 'reopened',
      note: 'Photo added by supervisor',
      photoKey: receiptKey,
      createdAt: now,
    });
  }

  await recordAudit(db, {
    entityType: 'transaction',
    entityId: id,
    actorId: user.id,
    action: 'receipt_upload',
    before: { receiptKey: existing.receiptKey },
    after: { receiptKey },
  });

  return c.json({ receiptKey });
});

ledgerRoutes.delete('/transactions/:id/receipt', (c) => {
  return c.json({ error: 'Receipt photos cannot be removed' }, 403);
});

ledgerRoutes.post('/transactions/:id/correction-requests', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = CreateCorrectionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid correction request' }, 400);
  }

  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);
  if (existing.cancelledAt) {
    return c.json({ error: 'Cancelled entries cannot be modified' }, 409);
  }
  if (user.role === 'supervisor' && existing.supervisorId !== user.id) {
    return c.json({ error: 'Cannot request changes on another supervisor entry' }, 403);
  }

  const input = parsed.data;
  const newAmount =
    input.amountPaise !== undefined && input.amountPaise !== existing.amountPaise
      ? input.amountPaise
      : null;
  const newType = input.type !== undefined && input.type !== existing.type ? input.type : null;
  const newSiteId =
    input.siteId !== undefined && input.siteId !== existing.siteId ? input.siteId : null;
  const newMode = input.mode !== undefined && input.mode !== existing.mode ? input.mode : null;

  if (newAmount === null && newType === null && newSiteId === null && newMode === null) {
    return c.json(
      { error: 'Specify at least one change to amount, type, site, or payment mode' },
      400
    );
  }

  if (newSiteId) {
    const allowedIds = await getAllowedSiteIds(db, user.id, user.role);
    if (allowedIds !== null && !allowedIds.includes(newSiteId)) {
      return c.json({ error: 'You are not assigned to the requested site' }, 403);
    }
    const siteCheck = await db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.id, newSiteId), eq(sites.isActive, true)))
      .limit(1);
    if (!siteCheck[0]) {
      return c.json({ error: 'Requested site is inactive or missing' }, 400);
    }
  }

  const existingPending = await db
    .select({ id: correctionRequests.id })
    .from(correctionRequests)
    .where(and(eq(correctionRequests.transactionId, id), eq(correctionRequests.status, 'pending')))
    .limit(1);
  if (existingPending[0]) {
    return c.json({ error: 'An open correction request already exists for this entry' }, 409);
  }

  const reqId = `cr_${crypto.randomUUID()}`;
  const now = Date.now();
  const record = {
    id: reqId,
    transactionId: id,
    requestedBy: user.id,
    reason: input.reason,
    status: 'pending' as const,
    origAmountPaise: existing.amountPaise,
    newAmountPaise: newAmount,
    origType: existing.type,
    newType,
    origSiteId: existing.siteId,
    newSiteId,
    origMode: existing.mode,
    newMode,
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: now,
  };

  try {
    await db.insert(correctionRequests).values(record);
  } catch (err) {
    if (isUniqueViolation(err)) {
      return c.json({ error: 'An open correction request already exists for this entry' }, 409);
    }
    throw err;
  }

  await recordAudit(db, {
    entityType: 'correction_request',
    entityId: reqId,
    actorId: user.id,
    action: 'create',
    after: record,
  });

  return c.json({ request: record }, 201);
});

ledgerRoutes.get('/correction-requests', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const txnIdFilter = c.req.query('transactionId')?.trim() || '';
  const statusFilter = c.req.query('status')?.trim() || '';

  const useAllScope = c.req.query('scope') === 'all' && canViewAll(user);

  const conds = [];
  if (user.role === 'supervisor' && !useAllScope) {
    conds.push(eq(correctionRequests.requestedBy, user.id));
  }
  if (txnIdFilter) {
    conds.push(eq(correctionRequests.transactionId, txnIdFilter));
  }
  if (statusFilter === 'pending' || statusFilter === 'approved' || statusFilter === 'rejected') {
    conds.push(eq(correctionRequests.status, statusFilter));
  }

  const rows = await db
    .select()
    .from(correctionRequests)
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(desc(correctionRequests.createdAt))
    .limit(200);

  if (rows.length === 0) {
    return c.json({ requests: [] });
  }

  const [allUsers, allSites, allHeads] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: sites.id, name: sites.name }).from(sites),
    db.select({ id: heads.id, nameEn: heads.nameEn, nameHi: heads.nameHi }).from(heads),
  ]);
  const userNames = new Map(allUsers.map((u) => [u.id, u.name]));
  const siteNames = new Map(allSites.map((s) => [s.id, s.name]));
  const headMap = new Map(allHeads.map((h) => [h.id, h]));

  // Only the entries these requests refer to (never the whole transactions table)
  const txnIds = [...new Set(rows.map((r) => r.transactionId))];
  const txnRows = await db
    .select({ id: transactions.id, txnDate: transactions.txnDate, headId: transactions.headId })
    .from(transactions)
    .where(inArray(transactions.id, txnIds));
  const txnMap = new Map(txnRows.map((tx) => [tx.id, tx]));

  const enriched = rows.map((r) => {
    const tx = txnMap.get(r.transactionId);
    const head = tx ? headMap.get(tx.headId) : undefined;
    return {
      ...r,
      requesterName: userNames.get(r.requestedBy) ?? r.requestedBy,
      reviewerName: r.reviewedBy ? (userNames.get(r.reviewedBy) ?? r.reviewedBy) : null,
      origSiteName: siteNames.get(r.origSiteId) ?? r.origSiteId,
      newSiteName: r.newSiteId ? (siteNames.get(r.newSiteId) ?? r.newSiteId) : null,
      txnDate: tx?.txnDate ?? '',
      headNameEn: head?.nameEn ?? '',
      headNameHi: head?.nameHi ?? '',
    };
  });

  return c.json({ requests: enriched });
});

ledgerRoutes.get('/handovers', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const statusFilter = c.req.query('status')?.trim() || '';
  const supFilter = c.req.query('supervisorId')?.trim() || '';

  const useAllScope = c.req.query('scope') === 'all' && canViewAll(user);

  const conds = [];
  if (user.role === 'supervisor' && !useAllScope) {
    conds.push(eq(cashHandovers.supervisorId, user.id));
  } else if (supFilter) {
    conds.push(eq(cashHandovers.supervisorId, supFilter));
  }
  if (
    statusFilter === 'pending' ||
    statusFilter === 'confirmed' ||
    statusFilter === 'disputed' ||
    statusFilter === 'cancelled'
  ) {
    conds.push(eq(cashHandovers.status, statusFilter));
  }

  const rows = await db
    .select()
    .from(cashHandovers)
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(desc(cashHandovers.createdAt))
    .limit(200);

  if (rows.length === 0) {
    return c.json({ handovers: [] });
  }

  const [allUsers, allSites] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: sites.id, name: sites.name, code: sites.code }).from(sites),
  ]);
  const userNames = new Map(allUsers.map((u) => [u.id, u.name]));
  const siteMap = new Map(allSites.map((s) => [s.id, s]));

  return c.json({
    handovers: rows.map((h) => {
      const s = siteMap.get(h.siteId);
      return {
        ...h,
        ownerName: userNames.get(h.ownerId) ?? h.ownerId,
        supervisorName: userNames.get(h.supervisorId) ?? h.supervisorId,
        siteName: s?.name ?? h.siteId,
        siteCode: s?.code ?? '',
      };
    }),
  });
});

ledgerRoutes.patch('/handovers/:id', (c) => {
  return c.json({ error: 'Cash handovers cannot be edited by supervisors' }, 403);
});

ledgerRoutes.post('/handovers/:id/confirm', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const now = Date.now();
  const mutationId = `handover:${id}`;

  const existingRows = await db
    .select()
    .from(cashHandovers)
    .where(eq(cashHandovers.id, id))
    .limit(1);
  const existing = existingRows[0];
  if (!existing) return c.json({ error: 'Cash handover not found' }, 404);
  if (existing.supervisorId !== user.id) {
    return c.json({ error: 'Only the receiving supervisor can confirm this handover' }, 403);
  }
  if (existing.status === 'disputed') {
    return c.json({ error: 'Disputed handover cannot be confirmed' }, 409);
  }
  if (existing.status === 'cancelled') {
    return c.json({ error: 'Cancelled handover cannot be confirmed' }, 409);
  }

  const findExistingTx = async (txId: string | null) => {
    const cond = txId
      ? or(eq(transactions.id, txId), eq(transactions.clientMutationId, mutationId))
      : eq(transactions.clientMutationId, mutationId);
    const rows = await db.select().from(transactions).where(cond).limit(1);
    return rows[0] ?? null;
  };

  if (existing.status === 'confirmed') {
    const existingTx = await findExistingTx(existing.transactionId);
    if (existingTx) {
      if (existing.transactionId !== existingTx.id) {
        await db
          .update(cashHandovers)
          .set({ transactionId: existingTx.id })
          .where(eq(cashHandovers.id, id));
      }
      return c.json({
        handover: { ...existing, transactionId: existingTx.id },
        transaction: existingTx,
        idempotent: true,
      });
    }
  }

  const ownerRow = (
    await db.select({ name: users.name }).from(users).where(eq(users.id, existing.ownerId)).limit(1)
  )[0];
  const txnId = `txn_hnd_${id}`;
  const txnCreatedAt = existing.respondedAt ?? now;
  const txnRecord = {
    id: txnId,
    clientMutationId: mutationId,
    supervisorId: existing.supervisorId,
    siteId: existing.siteId,
    type: 'received' as const,
    amountPaise: existing.amountPaise,
    mode: existing.mode,
    txnDate: existing.handoverDate,
    categoryId: 'cat_party',
    headId: 'hd_transfer',
    details: existing.note ? `From Vikram sir: ${existing.note}` : 'Cash handover from Vikram sir',
    receiptKey: null,
    receivedSource: 'owner_handover' as const,
    payerName: ownerRow?.name ?? 'Vikram sir',
    verificationStatus: 'verified' as const,
    verifiedBy: existing.ownerId,
    verifiedAt: txnCreatedAt,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    createdAt: txnCreatedAt,
    updatedAt: now,
  };

  if (existing.status === 'pending') {
    const won = await db.transaction(async (trx) => {
      await trx
        .insert(transactions)
        .values(txnRecord)
        .onConflictDoNothing({ target: transactions.clientMutationId });
      const rows = await trx
        .update(cashHandovers)
        .set({ status: 'confirmed', respondedAt: now, transactionId: txnId })
        .where(
          and(
            eq(cashHandovers.id, id),
            eq(cashHandovers.supervisorId, user.id),
            eq(cashHandovers.status, 'pending')
          )
        )
        .returning();
      return rows[0];
    });
    if (!won) {
      const latestHandover = (
        await db.select().from(cashHandovers).where(eq(cashHandovers.id, id)).limit(1)
      )[0];
      const latestTx = await findExistingTx(latestHandover?.transactionId ?? null);
      return c.json({
        handover: latestHandover ?? existing,
        transaction: latestTx,
        idempotent: true,
      });
    }

    const savedTx = (await findExistingTx(txnId)) ?? txnRecord;
    await Promise.all([
      recordAudit(db, {
        entityType: 'cash_handover',
        entityId: id,
        actorId: user.id,
        action: 'confirm',
        after: won,
      }),
      recordAudit(db, {
        entityType: 'transaction',
        entityId: savedTx.id,
        actorId: user.id,
        action: 'create',
        after: savedTx,
      }),
    ]);

    return c.json({
      handover: won,
      transaction: savedTx,
      idempotent: false,
    });
  }

  // Confirmed handover missing its transaction entry: repair atomically on retry
  const repairedRow = await db.transaction(async (trx) => {
    await trx
      .insert(transactions)
      .values(txnRecord)
      .onConflictDoNothing({ target: transactions.clientMutationId });
    const rows = await trx
      .update(cashHandovers)
      .set({ transactionId: txnId, respondedAt: txnCreatedAt })
      .where(and(eq(cashHandovers.id, id), eq(cashHandovers.status, 'confirmed')))
      .returning();
    return rows[0];
  });
  const repairedHandover = repairedRow ?? { ...existing, transactionId: txnId, respondedAt: txnCreatedAt };
  const repairedTx = (await findExistingTx(txnId)) ?? txnRecord;

  await recordAudit(db, {
    entityType: 'cash_handover',
    entityId: id,
    actorId: user.id,
    action: 'confirm_repair',
    after: { handover: repairedHandover, transactionId: repairedTx.id },
  });

  return c.json({
    handover: repairedHandover,
    transaction: repairedTx,
    idempotent: false,
    repaired: true,
  });
});

ledgerRoutes.post('/handovers/:id/dispute', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = DisputeHandoverSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Dispute reason required' }, 400);
  }

  const existingRows = await db.select().from(cashHandovers).where(eq(cashHandovers.id, id)).limit(1);
  const existing = existingRows[0];
  if (!existing) return c.json({ error: 'Cash handover not found' }, 404);
  if (existing.supervisorId !== user.id) {
    return c.json({ error: 'Only the receiving supervisor can dispute this handover' }, 403);
  }
  if (existing.status !== 'pending') {
    return c.json({ error: `Cannot dispute a ${existing.status} handover` }, 409);
  }

  const now = Date.now();
  const updated = await db
    .update(cashHandovers)
    .set({ status: 'disputed', disputeReason: parsed.data.reason, respondedAt: now })
    .where(
      and(
        eq(cashHandovers.id, id),
        eq(cashHandovers.supervisorId, user.id),
        eq(cashHandovers.status, 'pending')
      )
    )
    .returning();
  if (!updated[0]) {
    return c.json({ error: 'Handover was already updated' }, 409);
  }

  await recordAudit(db, {
    entityType: 'cash_handover',
    entityId: id,
    actorId: user.id,
    action: 'dispute',
    after: updated[0],
  });

  return c.json({ handover: updated[0] });
});

ledgerRoutes.get('/cash-counts/status', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const userRow = (
    await db
      .select({ cashCountStartAt: users.cashCountStartAt })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1)
  )[0];
  const cashCountStartAt = userRow?.cashCountStartAt ?? null;
  const [meta, exp] = await Promise.all([
    getSupervisorCashCountMeta(db, user.id, cashCountStartAt),
    computeExpectedCashBalance(db, user.id),
  ]);

  const safeLastCount =
    meta.balanceHidden && meta.lastCount
      ? { ...meta.lastCount, expectedPaise: null, differencePaise: null }
      : meta.lastCount;
  const safeRecentCounts = meta.balanceHidden
    ? meta.recentCounts.map((cnt) => ({ ...cnt, expectedPaise: null, differencePaise: null }))
    : meta.recentCounts;

  return c.json({
    enabled: meta.enabled,
    cashCountStartAt,
    lastCount: safeLastCount,
    firstCountId: meta.firstCount?.id ?? null,
    hasAcceptedBaseline: meta.hasAcceptedBaseline,
    pendingSurpriseRequest: meta.pendingSurpriseRequest,
    hasPendingHandover: meta.hasPendingHandover,
    hasPendingSalaryConfirmation: meta.hasPendingSalaryConfirmation,
    heldSalaryCashPaise: meta.balanceHidden ? undefined : exp.heldSalaryCashPaise,
    siteExpectedCashPaise: meta.balanceHidden ? undefined : exp.siteExpectedPaise,
    isOverdue: meta.isOverdue,
    voidedWeeklyRecount: meta.voidedWeeklyRecount,
    balanceHidden: meta.balanceHidden,
    daysSinceLast: meta.daysSinceLast,
    recentCounts: safeRecentCounts,
  });
});

ledgerRoutes.post('/cash-counts', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const keyRes = readIdempotencyKey(c);
  if (!keyRes.ok) return c.json(INVALID_IDEMPOTENCY_KEY_BODY, 400);
  const replayCount = async (countId: string) => {
    const saved = (await db.select().from(cashCounts).where(eq(cashCounts.id, countId)).limit(1))[0];
    return saved
      ? c.json({ count: saved, idempotent: true }, 200)
      : c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  };
  const prior = await findPriorUse(db, keyRes.key, user.id, 'cash_count.create');
  if (prior.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (prior.kind === 'replay') return replayCount(prior.entityId);

  const userRow = (
    await db
      .select({ cashCountStartAt: users.cashCountStartAt })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1)
  )[0];
  if (userRow?.cashCountStartAt === null || userRow?.cashCountStartAt === undefined) {
    return c.json(
      { error: 'Cash counts are turned off for your account. Ask Vikram sir to enable them if needed.' },
      403
    );
  }
  const body = await c.req.json().catch(() => null);
  const parsed = CreateCashCountSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid cash count' }, 400);
  }
  if (parsed.data.hasUnsynced) {
    return c.json(
      { error: 'Sync or clear all pending offline entries before submitting a cash count' },
      409
    );
  }
  if (await hasPendingCashHandover(db, user.id)) {
    return c.json(
      { error: 'Confirm or dispute pending cash handovers before submitting a cash count' },
      409
    );
  }
  if (await hasPendingCourierSalaryConfirmation(db, user.id)) {
    return c.json(
      { error: 'Confirm pending salary cash receipt before submitting a cash count' },
      409
    );
  }

  const pendingReq = (
    await db
      .select()
      .from(cashCountRequests)
      .where(and(eq(cashCountRequests.supervisorId, user.id), eq(cashCountRequests.status, 'pending')))
      .limit(1)
  )[0];

  const { expectedPaise } = await computeExpectedCashBalance(db, user.id);
  const countedPaise = parsed.data.countedPaise;
  const differencePaise = countedPaise - expectedPaise;
  const now = Date.now();
  const id = `cnt_${crypto.randomUUID()}`;

  const record = {
    id,
    supervisorId: user.id,
    countedPaise,
    expectedPaise,
    differencePaise,
    note: parsed.data.note,
    countKind: pendingReq ? ('surprise' as const) : ('weekly' as const),
    requestId: pendingReq?.id ?? null,
    isBaselineAccepted: false,
    acceptedBy: null,
    acceptedAt: null,
    createdAt: now,
  };

  const outcome = await createOnce(
    db,
    { key: keyRes.key, actorId: user.id, scope: 'cash_count.create', entityId: id, now },
    async (trx) => {
      await trx.insert(cashCounts).values(record);
      if (pendingReq) {
        await trx
          .update(cashCountRequests)
          .set({ status: 'submitted', cashCountId: id, submittedAt: now })
          .where(and(eq(cashCountRequests.id, pendingReq.id), eq(cashCountRequests.status, 'pending')));
      }
      await recordAudit(trx, {
        entityType: 'cash_count',
        entityId: id,
        actorId: user.id,
        action: pendingReq ? 'create_surprise' : 'create',
        after: record,
      });
    }
  );
  if (outcome.kind === 'conflict') return c.json(IDEMPOTENCY_CONFLICT_BODY, 409);
  if (outcome.kind === 'replay') return replayCount(outcome.entityId);

  return c.json({ count: record }, 201);
});

ledgerRoutes.patch('/cash-counts/:id', (c) => {
  return c.json({ error: 'Cash counts cannot be edited or deleted' }, 403);
});

ledgerRoutes.delete('/cash-counts/:id', (c) => {
  return c.json({ error: 'Cash counts cannot be edited or deleted' }, 403);
});

ledgerRoutes.post('/cash-counts/:id/void', (c) => {
  return c.json({ error: 'Only Vikram sir can void a cash count' }, 403);
});

ledgerRoutes.post('/transactions/:id/review-reply', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = SupervisorReplySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Explanation required' }, 400);
  }

  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);
  if (user.role === 'supervisor' && existing.supervisorId !== user.id) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const now = Date.now();
  const review = {
    id: `rev_${crypto.randomUUID()}`,
    transactionId: id,
    actorId: user.id,
    actorRole: user.role,
    action: 'reply' as const,
    note: parsed.data.note,
    photoKey: null,
    createdAt: now,
  };

  await db.insert(transactionReviews).values(review);
  // Return entry to unreviewed queue so Owner sees reply without touching original fields
  await db
    .update(transactions)
    .set({ reviewStatus: 'unreviewed' })
    .where(eq(transactions.id, id));

  await recordAudit(db, {
    entityType: 'transaction_review',
    entityId: review.id,
    actorId: user.id,
    action: 'reply',
    after: review,
  });

  return c.json({ review }, 201);
});

ledgerRoutes.post('/transactions/:id/reviewer-notes', async (c) => {
  const user = c.get('user')!;
  if (user.role !== 'supervisor' || !user.canReviewOthers) {
    return c.json({ error: 'Reviewer access required to add a reviewer note' }, 403);
  }

  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = ReviewerNoteSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid reviewer note' }, 400);
  }

  const txRow = (
    await db.select({ id: transactions.id }).from(transactions).where(eq(transactions.id, id)).limit(1)
  )[0];
  if (!txRow) return c.json({ error: 'Transaction not found' }, 404);

  const now = Date.now();
  const noteRecord = {
    id: `rnote_${crypto.randomUUID()}`,
    transactionId: id,
    authorId: user.id,
    note: parsed.data.note,
    createdAt: now,
  };
  await db.insert(reviewerNotes).values(noteRecord);
  await recordAudit(db, {
    entityType: 'reviewer_note',
    entityId: noteRecord.id,
    actorId: user.id,
    action: 'create',
    after: noteRecord,
  });

  return c.json(
    {
      note: {
        ...noteRecord,
        authorName: user.name,
      },
    },
    201
  );
});

ledgerRoutes.patch('/reviewer-notes/:id', (c) => {
  return c.json({ error: 'Reviewer notes cannot be edited or deleted' }, 403);
});

ledgerRoutes.delete('/reviewer-notes/:id', (c) => {
  return c.json({ error: 'Reviewer notes cannot be edited or deleted' }, 403);
});

ledgerRoutes.put('/reviews/:reviewId/photo', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const reviewId = c.req.param('reviewId');

  const rows = await db
    .select()
    .from(transactionReviews)
    .where(eq(transactionReviews.id, reviewId))
    .limit(1);
  const review = rows[0];
  if (!review) return c.json({ error: 'Review entry not found' }, 404);
  if (review.actorId !== user.id && user.role !== 'owner') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const image = await readImageFromRequest(c, 'Reply');
  if (!image.ok) {
    return c.json({ error: image.error }, 400);
  }

  const photoKey = await contentAddressedKey(
    `review-replies/${review.transactionId}/${reviewId}`,
    image.bytes,
    image.ext
  );
  if (review.photoKey === photoKey) {
    return c.json({ photoKey, idempotent: true });
  }
  await putObjectOnce(c.get('storage'), photoKey, image.bytes, image.contentType);
  await db
    .update(transactionReviews)
    .set({ photoKey })
    .where(eq(transactionReviews.id, reviewId));

  return c.json({ photoKey });
});

ledgerRoutes.get('/reviews/:reviewId/photo', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const reviewId = c.req.param('reviewId');

  const rows = await db
    .select()
    .from(transactionReviews)
    .where(eq(transactionReviews.id, reviewId))
    .limit(1);
  const review = rows[0];
  if (!review || !review.photoKey) return c.json({ error: 'Photo not found' }, 404);

  let ownerSupId: string | null = null;
  if (!canViewAll(user) || (user.role === 'supervisor' && user.canReviewOthers)) {
    const tx = (
      await db
        .select({ supervisorId: transactions.supervisorId })
        .from(transactions)
        .where(eq(transactions.id, review.transactionId))
        .limit(1)
    )[0];
    ownerSupId = tx?.supervisorId ?? null;
    if (!canViewAll(user) && (!tx || tx.supervisorId !== user.id)) {
      return c.json({ error: 'Forbidden' }, 403);
    }
  }

  const obj = await c.get('storage').get(review.photoKey);
  if (!obj) return c.json({ error: 'Photo missing in storage' }, 404);
  if (user.role === 'supervisor' && user.canReviewOthers && ownerSupId !== user.id) {
    await recordReviewerAccessOnce(db, {
      actorId: user.id,
      entityType: 'transaction_review',
      entityId: reviewId,
      action: 'reviewer_view_photo',
      item: { reviewId, transactionId: review.transactionId },
    });
  }
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.contentType || 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

ledgerRoutes.get('/transactions/:id/receipt', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing || !existing.receiptKey) return c.json({ error: 'Receipt not found' }, 404);
  if (!canViewAll(user) && existing.supervisorId !== user.id) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const obj = await c.get('storage').get(existing.receiptKey);
  if (!obj) return c.json({ error: 'Receipt missing in storage' }, 404);
  if (user.role === 'supervisor' && user.canReviewOthers && existing.supervisorId !== user.id) {
    await recordReviewerAccessOnce(db, {
      actorId: user.id,
      entityType: 'transaction',
      entityId: id,
      action: 'reviewer_view_receipt',
      item: { transactionId: id, txnDate: existing.txnDate },
    });
  }

  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.contentType || 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
