import { Hono } from 'hono';
import { and, asc, desc, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';
import type { AppEnv, AppDatabase } from '../../types';
import {
  categories,
  heads,
  sites,
  supervisorSites,
  transactions,
  users,
} from '../../db/schema';
import { CreateTransactionSchema, UpdateTransactionSchema } from '../../../shared/schemas';
import { requireAuth } from '../../middleware/auth';
import { recordAudit } from '../../lib/audit';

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

  const conditions: SQL[] = [];
  if (user.role === 'supervisor') {
    conditions.push(eq(transactions.supervisorId, user.id));
  } else if (query.supervisorId) {
    conditions.push(eq(transactions.supervisorId, query.supervisorId));
  }

  if (query.siteId) conditions.push(eq(transactions.siteId, query.siteId));
  if (query.type === 'received' || query.type === 'paid') {
    conditions.push(eq(transactions.type, query.type));
  }
  if (query.mode === 'cash' || query.mode === 'upi' || query.mode === 'bank') {
    conditions.push(eq(transactions.mode, query.mode));
  }
  if (query.from) conditions.push(gte(transactions.txnDate, query.from));
  if (query.to) conditions.push(lte(transactions.txnDate, query.to));

  const limit = Math.min(Math.max(Number(query.limit ?? 200) || 200, 1), 500);
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, userRows, siteRows, categoryRows, headRows] = await Promise.all([
    db
      .select()
      .from(transactions)
      .where(whereClause)
      .orderBy(desc(transactions.txnDate), desc(transactions.createdAt))
      .limit(limit),
    db.select({ id: users.id, name: users.name, phone: users.phone }).from(users),
    db.select({ id: sites.id, name: sites.name, code: sites.code }).from(sites),
    db.select().from(categories),
    db.select().from(heads),
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const siteMap = new Map(siteRows.map((s) => [s.id, s]));
  const catMap = new Map(categoryRows.map((cat) => [cat.id, cat]));
  const headMap = new Map(headRows.map((h) => [h.id, h]));

  const searchNeedle = query.q?.trim().toLowerCase() ?? '';
  const now = Date.now();

  const enriched = rows
    .map((tx) => {
      const sup = userMap.get(tx.supervisorId);
      const site = siteMap.get(tx.siteId);
      const cat = catMap.get(tx.categoryId);
      const head = headMap.get(tx.headId);
      const canEdit =
        user.role === 'owner' ||
        (tx.supervisorId === user.id && now - tx.createdAt <= SUPERVISOR_EDIT_WINDOW_MS);

      return {
        ...tx,
        supervisorName: sup?.name ?? 'Unknown',
        siteName: site?.name ?? 'Unknown',
        siteCode: site?.code ?? '',
        categoryNameEn: cat?.nameEn ?? '',
        categoryNameHi: cat?.nameHi ?? '',
        headNameEn: head?.nameEn ?? '',
        headNameHi: head?.nameHi ?? '',
        canEdit,
      };
    })
    .filter((tx) => {
      if (!searchNeedle) return true;
      return (
        tx.details.toLowerCase().includes(searchNeedle) ||
        tx.headNameEn.toLowerCase().includes(searchNeedle) ||
        tx.headNameHi.toLowerCase().includes(searchNeedle) ||
        tx.siteName.toLowerCase().includes(searchNeedle) ||
        tx.supervisorName.toLowerCase().includes(searchNeedle)
      );
    });

  let receivedPaise = 0;
  let paidPaise = 0;
  const bySupervisorMap = new Map<
    string,
    { supervisorId: string; supervisorName: string; receivedPaise: number; paidPaise: number; count: number }
  >();
  const bySiteMap = new Map<
    string,
    { siteId: string; siteName: string; receivedPaise: number; paidPaise: number; count: number }
  >();

  for (const tx of enriched) {
    if (tx.type === 'received') receivedPaise += tx.amountPaise;
    else paidPaise += tx.amountPaise;

    const supAcc = bySupervisorMap.get(tx.supervisorId) ?? {
      supervisorId: tx.supervisorId,
      supervisorName: tx.supervisorName,
      receivedPaise: 0,
      paidPaise: 0,
      count: 0,
    };
    if (tx.type === 'received') supAcc.receivedPaise += tx.amountPaise;
    else supAcc.paidPaise += tx.amountPaise;
    supAcc.count += 1;
    bySupervisorMap.set(tx.supervisorId, supAcc);

    const siteAcc = bySiteMap.get(tx.siteId) ?? {
      siteId: tx.siteId,
      siteName: tx.siteName,
      receivedPaise: 0,
      paidPaise: 0,
      count: 0,
    };
    if (tx.type === 'received') siteAcc.receivedPaise += tx.amountPaise;
    else siteAcc.paidPaise += tx.amountPaise;
    siteAcc.count += 1;
    bySiteMap.set(tx.siteId, siteAcc);
  }

  return c.json({
    transactions: enriched,
    summary: {
      receivedPaise,
      paidPaise,
      balancePaise: receivedPaise - paidPaise,
      count: enriched.length,
    },
    bySupervisor: Array.from(bySupervisorMap.values()),
    bySite: Array.from(bySiteMap.values()),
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
  const id = `txn_${crypto.randomUUID()}`;
  const record = {
    id,
    clientMutationId: input.clientMutationId,
    supervisorId: user.id,
    siteId: input.siteId,
    type: input.type,
    amountPaise: input.amountPaise,
    mode: input.mode,
    txnDate: input.txnDate,
    categoryId: input.categoryId,
    headId: input.headId,
    details: input.details,
    receiptKey: null,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(transactions).values(record);
  await recordAudit(db, {
    entityType: 'transaction',
    entityId: id,
    actorId: user.id,
    action: 'create',
    after: record,
  });

  return c.json({ transaction: record, idempotent: false }, 201);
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

  const now = Date.now();
  if (user.role === 'supervisor') {
    if (existing.supervisorId !== user.id) {
      return c.json({ error: 'Cannot edit another supervisor entry' }, 403);
    }
    if (now - existing.createdAt > SUPERVISOR_EDIT_WINDOW_MS) {
      return c.json({ error: '30-minute edit window expired; ask Owner to edit' }, 403);
    }
  }

  const input = parsed.data;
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

ledgerRoutes.delete('/transactions/:id', async (c) => {
  const user = c.get('user')!;
  if (user.role !== 'owner') {
    return c.json({ error: 'Owner access required' }, 403);
  }

  const db = c.get('db');
  const id = c.req.param('id');
  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);

  if (existing.receiptKey) {
    await c.env.RECEIPTS.delete(existing.receiptKey).catch(() => undefined);
  }

  await db.delete(transactions).where(eq(transactions.id, id));
  await recordAudit(db, {
    entityType: 'transaction',
    entityId: id,
    actorId: user.id,
    action: 'delete',
    before: existing,
  });

  return c.json({ ok: true });
});

ledgerRoutes.put('/transactions/:id/receipt', async (c) => {
  const user = c.get('user')!;
  const db = c.get('db');
  const id = c.req.param('id');

  const rows = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  const existing = rows[0];
  if (!existing) return c.json({ error: 'Transaction not found' }, 404);
  if (user.role === 'supervisor' && existing.supervisorId !== user.id) {
    return c.json({ error: 'Forbidden' }, 403);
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

// Unused import guard for inArray if needed later
void inArray;
