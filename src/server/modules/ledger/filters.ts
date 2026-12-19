import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../../types';
import { categories, heads, reviewerNotes, sites, transactionReviews, transactions, users } from '../../db/schema';

export interface LedgerFilterInput {
  siteId?: string;
  supervisorId?: string;
  type?: string;
  mode?: string;
  from?: string;
  to?: string;
  q?: string;
}

export interface LedgerFilterActor {
  id: string;
  role: 'owner' | 'supervisor';
  canViewAll?: boolean;
}

export function buildLedgerFilter(
  query: LedgerFilterInput,
  actor: LedgerFilterActor
): { whereClause: SQL | undefined; searchNeedle: string } {
  const conditions: SQL[] = [];

  if (actor.role === 'supervisor' && !actor.canViewAll) {
    conditions.push(eq(transactions.supervisorId, actor.id));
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

  const searchNeedle = query.q?.trim() ?? '';
  if (searchNeedle) {
    const searchCond = or(
      sql`instr(lower(${transactions.details}), lower(${searchNeedle})) > 0`,
      sql`instr(lower(COALESCE(${heads.nameEn}, '')), lower(${searchNeedle})) > 0`,
      sql`instr(lower(COALESCE(${heads.nameHi}, '')), lower(${searchNeedle})) > 0`,
      sql`instr(lower(COALESCE(${sites.name}, '')), lower(${searchNeedle})) > 0`,
      sql`instr(lower(COALESCE(${users.name}, '')), lower(${searchNeedle})) > 0`
    );
    if (searchCond) conditions.push(searchCond);
  }

  return {
    whereClause: conditions.length > 0 ? and(...conditions) : undefined,
    searchNeedle,
  };
}

function withActiveOnly(whereClause: SQL | undefined): SQL {
  const active = isNull(transactions.cancelledAt);
  return whereClause ? (and(whereClause, active) ?? active) : active;
}

export async function queryLedgerSummary(db: AppDatabase, whereClause: SQL | undefined) {
  const activeWhere = withActiveOnly(whereClause);
  const rows = await db
    .select({
      receivedPaise: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'received' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
      paidPaise: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'paid' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
      count: sql<number>`COUNT(*)`,
    })
    .from(transactions)
    .leftJoin(users, eq(transactions.supervisorId, users.id))
    .leftJoin(sites, eq(transactions.siteId, sites.id))
    .leftJoin(heads, eq(transactions.headId, heads.id))
    .where(activeWhere);

  const row = rows[0];
  const receivedPaise = Number(row?.receivedPaise ?? 0);
  const paidPaise = Number(row?.paidPaise ?? 0);
  const count = Number(row?.count ?? 0);
  return {
    receivedPaise,
    paidPaise,
    balancePaise: receivedPaise - paidPaise,
    count,
  };
}

export async function queryLedgerRowCount(db: AppDatabase, whereClause: SQL | undefined): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(transactions)
    .leftJoin(users, eq(transactions.supervisorId, users.id))
    .leftJoin(sites, eq(transactions.siteId, sites.id))
    .leftJoin(heads, eq(transactions.headId, heads.id))
    .where(whereClause);
  return Number(rows[0]?.count ?? 0);
}

export async function queryLedgerBySupervisor(db: AppDatabase, whereClause: SQL | undefined) {
  const activeWhere = withActiveOnly(whereClause);
  const rows = await db
    .select({
      supervisorId: transactions.supervisorId,
      supervisorName: sql<string>`COALESCE(${users.name}, 'Unknown')`,
      receivedPaise: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'received' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
      paidPaise: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'paid' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
      count: sql<number>`COUNT(*)`,
    })
    .from(transactions)
    .leftJoin(users, eq(transactions.supervisorId, users.id))
    .leftJoin(sites, eq(transactions.siteId, sites.id))
    .leftJoin(heads, eq(transactions.headId, heads.id))
    .where(activeWhere)
    .groupBy(transactions.supervisorId, users.name)
    .orderBy(asc(users.name));

  return rows.map((r) => ({
    supervisorId: r.supervisorId,
    supervisorName: r.supervisorName,
    receivedPaise: Number(r.receivedPaise ?? 0),
    paidPaise: Number(r.paidPaise ?? 0),
    count: Number(r.count ?? 0),
  }));
}

export async function queryLedgerBySite(db: AppDatabase, whereClause: SQL | undefined) {
  const activeWhere = withActiveOnly(whereClause);
  const rows = await db
    .select({
      siteId: transactions.siteId,
      siteName: sql<string>`COALESCE(${sites.name}, 'Unknown')`,
      isActive: sites.isActive,
      receivedPaise: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'received' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
      paidPaise: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'paid' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
      count: sql<number>`COUNT(*)`,
    })
    .from(transactions)
    .leftJoin(users, eq(transactions.supervisorId, users.id))
    .leftJoin(sites, eq(transactions.siteId, sites.id))
    .leftJoin(heads, eq(transactions.headId, heads.id))
    .where(activeWhere)
    .groupBy(transactions.siteId, sites.name, sites.isActive)
    .orderBy(asc(sites.name));

  return rows.map((r) => ({
    siteId: r.siteId,
    siteName: r.siteName,
    isActive: r.isActive === null || r.isActive === undefined ? true : Boolean(r.isActive),
    receivedPaise: Number(r.receivedPaise ?? 0),
    paidPaise: Number(r.paidPaise ?? 0),
    count: Number(r.count ?? 0),
  }));
}

export async function queryFilteredTransactions(
  db: AppDatabase,
  whereClause: SQL | undefined,
  limit?: number
) {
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
      verifiedBy: transactions.verifiedBy,
      verifiedAt: transactions.verifiedAt,
      limitAtSavePaise: transactions.limitAtSavePaise,
      isLargeFlagged: transactions.isLargeFlagged,
      flagReason: transactions.flagReason,
      reviewStatus: transactions.reviewStatus,
      reviewedBy: transactions.reviewedBy,
      reviewedAt: transactions.reviewedAt,
      cancelledAt: transactions.cancelledAt,
      cancelledBy: transactions.cancelledBy,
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
    .leftJoin(heads, eq(transactions.headId, heads.id))
    .where(whereClause)
    .orderBy(desc(transactions.txnDate), desc(transactions.createdAt));

  return limit !== undefined ? await base.limit(limit) : await base;
}

export async function fetchReviewHistoryMap(db: AppDatabase, transactionIds: string[]) {
  const map = new Map<
    string,
    Array<{
      id: string;
      transactionId: string;
      actorId: string;
      actorName: string;
      actorRole: 'owner' | 'supervisor';
      action: 'checked' | 'query' | 'reply' | 'reopened';
      note: string;
      photoKey: string | null;
      createdAt: number;
    }>
  >();
  if (transactionIds.length === 0) return map;

  const rows = await db
    .select({
      id: transactionReviews.id,
      transactionId: transactionReviews.transactionId,
      actorId: transactionReviews.actorId,
      actorName: users.name,
      actorRole: transactionReviews.actorRole,
      action: transactionReviews.action,
      note: transactionReviews.note,
      photoKey: transactionReviews.photoKey,
      createdAt: transactionReviews.createdAt,
    })
    .from(transactionReviews)
    .leftJoin(users, eq(transactionReviews.actorId, users.id))
    .where(inArray(transactionReviews.transactionId, transactionIds))
    .orderBy(asc(transactionReviews.createdAt));

  for (const r of rows) {
    const arr = map.get(r.transactionId) ?? [];
    arr.push({
      id: r.id,
      transactionId: r.transactionId,
      actorId: r.actorId,
      actorName: r.actorName ?? r.actorId,
      actorRole: r.actorRole,
      action: r.action,
      note: r.note,
      photoKey: r.photoKey ?? null,
      createdAt: r.createdAt,
    });
    map.set(r.transactionId, arr);
  }
  return map;
}

export async function fetchReviewerNotesMap(db: AppDatabase, transactionIds: string[]) {
  const map = new Map<
    string,
    Array<{
      id: string;
      transactionId: string;
      authorId: string;
      authorName: string;
      note: string;
      createdAt: number;
    }>
  >();
  if (transactionIds.length === 0) return map;

  try {
    const rows = await db
      .select({
        id: reviewerNotes.id,
        transactionId: reviewerNotes.transactionId,
        authorId: reviewerNotes.authorId,
        authorName: users.name,
        note: reviewerNotes.note,
        createdAt: reviewerNotes.createdAt,
      })
      .from(reviewerNotes)
      .leftJoin(users, eq(reviewerNotes.authorId, users.id))
      .where(inArray(reviewerNotes.transactionId, transactionIds))
      .orderBy(asc(reviewerNotes.createdAt));

    for (const r of rows) {
      const arr = map.get(r.transactionId) ?? [];
      arr.push({
        id: r.id,
        transactionId: r.transactionId,
        authorId: r.authorId,
        authorName: r.authorName ?? r.authorId,
        note: r.note,
        createdAt: r.createdAt,
      });
      map.set(r.transactionId, arr);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('no such table: reviewer_notes')) throw err;
  }
  return map;
}
