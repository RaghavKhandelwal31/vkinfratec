import { Hono } from 'hono';
import { and, asc, eq } from 'drizzle-orm';
import type { AppEnv, AppDatabase } from '../../types';
import {
  categories,
  heads,
  sites,
  supervisorSites,
  transactions,
} from '../../db/schema';
import {
  CancelTransactionSchema,
  CreateTransactionSchema,
  UpdateTransactionSchema,
} from '../../../shared/schemas';
import { resolveSupervisorTxnDate, todayIST } from '../../../shared/money';
import { requireAuth } from '../../middleware/auth';
import { recordAudit } from '../../lib/audit';
import {
  buildLedgerFilter,
  queryFilteredTransactions,
  queryLedgerBySite,
  queryLedgerBySupervisor,
  queryLedgerRowCount,
  queryLedgerSummary,
} from './filters';

export const SUPERVISOR_EDIT_WINDOW_MS = 30 * 60 * 1000;
const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

export const ledgerRoutes = new Hono<AppEnv>();
ledgerRoutes.use('*', requireAuth);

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

  const [allowedIds, allSites, allCategories, allHeads] = await Promise.all([
    getAllowedSiteIds(db, user.id, user.role),
    db.select().from(sites).where(eq(sites.isActive, true)).orderBy(asc(sites.name)),
    db.select().from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.sortOrder)),
    db.select().from(heads).where(eq(heads.isActive, true)).orderBy(asc(heads.sortOrder)),
  ]);

  const visibleSites =
    allowedIds === null ? allSites : allSites.filter((s) => allowedIds.includes(s.id));

  return c.json({
    user,
    sites: visibleSites,
    categories: allCategories,
    heads: allHeads,
  });
});

ledgerRoutes.get('/transactions', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const query = c.req.query();

  const { whereClause } = buildLedgerFilter(query, user);
  const limit = Math.min(Math.max(Number(query.limit ?? 200) || 200, 1), 500);

  const [rows, summary, totalRows, bySupervisor, bySite] = await Promise.all([
    queryFilteredTransactions(db, whereClause, limit),
    queryLedgerSummary(db, whereClause),
    queryLedgerRowCount(db, whereClause),
    queryLedgerBySupervisor(db, whereClause),
    queryLedgerBySite(db, whereClause),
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

  return c.json({
    transactions: enriched,
    summary,
    totalCount: summary.count,
    limit,
    isTruncated: totalRows > enriched.length,
    bySupervisor,
    bySite,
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

  const now = Date.now();
  const dateResolution =
    user.role === 'owner'
      ? { txnDate: input.txnDate, adjusted: false as const }
      : resolveSupervisorTxnDate(input.txnDate, todayIST(new Date(now)));

  const id = `txn_${crypto.randomUUID()}`;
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
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(transactions).values(record);
  await recordAudit(db, {
    entityType: 'transaction',
    entityId: id,
    actorId: user.id,
    action: 'create',
    after: dateResolution.adjusted
      ? { ...record, claimedTxnDate: dateResolution.claimedTxnDate, dateAdjusted: true }
      : record,
  });

  return c.json({ transaction: record, idempotent: false, dateAdjusted: dateResolution.adjusted }, 201);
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
      return c.json({ error: '30-minute edit window expired; ask Owner to edit' }, 403);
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

  const headRow = await db
    .select({ id: heads.id, categoryId: heads.categoryId })
    .from(heads)
    .where(and(eq(heads.id, input.headId), eq(heads.isActive, true)))
    .limit(1);
  if (!headRow[0] || headRow[0].categoryId !== input.categoryId) {
    return c.json({ error: 'Selected head does not match category' }, 400);
  }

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
      updatedAt: updated.updatedAt,
    })
    .where(eq(transactions.id, id));

  await recordAudit(db, {
    entityType: 'transaction',
    entityId: id,
    actorId: user.id,
    action: 'update',
    before: existing,
    after: updated,
  });

  return c.json({ transaction: updated });
});

ledgerRoutes.delete('/transactions/:id', (c) => {
  return c.json(
    { error: 'Entries cannot be deleted. Owner must cancel the entry with a reason.' },
    403
  );
});

ledgerRoutes.post('/transactions/:id/cancel', async (c) => {
  const user = c.get('user')!;
  if (user.role !== 'owner') {
    return c.json({ error: 'Owner access required' }, 403);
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
    return c.json({ error: 'Transaction is already cancelled' }, 409);
  }

  const now = Date.now();
  const updated = {
    ...existing,
    cancelledAt: now,
    cancelledBy: user.id,
    cancelReason: parsed.data.reason,
    updatedAt: now,
  };

  await db
    .update(transactions)
    .set({
      cancelledAt: updated.cancelledAt,
      cancelledBy: updated.cancelledBy,
      cancelReason: updated.cancelReason,
      updatedAt: updated.updatedAt,
    })
    .where(eq(transactions.id, id));

  await recordAudit(db, {
    entityType: 'transaction',
    entityId: id,
    actorId: user.id,
    action: 'cancel',
    before: existing,
    after: updated,
  });

  return c.json({ ok: true, transaction: updated });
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
  if (user.role === 'supervisor') {
    if (existing.supervisorId !== user.id) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    if (existing.receiptKey) {
      return c.json(
        { error: 'Receipt photo already exists; supervisors cannot replace or remove it' },
        403
      );
    }
  }

  const contentType = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const ext = ALLOWED_IMAGE_TYPES.get(contentType);
  if (!ext) {
    return c.json({ error: 'Only JPEG, PNG, or WebP receipt images are allowed' }, 400);
  }

  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_RECEIPT_BYTES) {
    return c.json({ error: 'Receipt image must be under 2 MB' }, 400);
  }

  const receiptKey = `receipts/${existing.txnDate}/${existing.id}.${ext}`;
  await c.env.RECEIPTS.put(receiptKey, bytes, {
    httpMetadata: { contentType },
  });

  const now = Date.now();
  await db
    .update(transactions)
    .set({ receiptKey, updatedAt: now })
    .where(eq(transactions.id, id));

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

ledgerRoutes.get('/transactions/:id/receipt', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing || !existing.receiptKey) return c.json({ error: 'Receipt not found' }, 404);
  if (user.role === 'supervisor' && existing.supervisorId !== user.id) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const obj = await c.env.RECEIPTS.get(existing.receiptKey);
  if (!obj) return c.json({ error: 'Receipt missing in storage' }, 404);

  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
    },
  });
});
