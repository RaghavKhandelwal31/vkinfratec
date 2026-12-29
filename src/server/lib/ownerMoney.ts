import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { cashHandovers, sites, transactionReviews, transactions, users } from '../db/schema';
import type { DbOrTx } from '../types';

/**
 * Money from Vikram sir that a supervisor wrote down themselves (Money In → From Vikram sir).
 * Handover entries Vikram sir created have a linked cash_handovers row; these do not.
 */
export const writtenBySupervisor = sql`${transactions.receivedSource} = 'owner_handover'
  AND NOT EXISTS (SELECT 1 FROM ${cashHandovers} h WHERE h.transaction_id = ${transactions.id})`;

export interface OwnerMoneyToCheck {
  id: string;
  supervisorId: string;
  supervisorName: string;
  siteName: string;
  amountPaise: number;
  mode: 'cash' | 'upi' | 'bank';
  txnDate: string;
  details: string;
  hasPhoto: boolean;
  reviewStatus: string | null;
  lastQuestion: string | null;
  createdAt: number;
  /** A handover Vikram sir entered for the same person and amount within 7 days: maybe the same money twice */
  similarHandoverDate: string | null;
}

/** Entries still waiting for Vikram sir's tick, oldest first */
export async function listOwnerMoneyToCheck(db: DbOrTx, limit = 100): Promise<OwnerMoneyToCheck[]> {
  const rows = await db
    .select({
      id: transactions.id,
      supervisorId: transactions.supervisorId,
      supervisorName: sql<string>`COALESCE(${users.name}, '')`,
      siteName: sql<string>`COALESCE(${sites.name}, '')`,
      amountPaise: transactions.amountPaise,
      mode: transactions.mode,
      txnDate: transactions.txnDate,
      details: transactions.details,
      receiptKey: transactions.receiptKey,
      reviewStatus: transactions.reviewStatus,
      createdAt: transactions.createdAt,
      lastQuestion: sql<string | null>`(
        SELECT r.note FROM ${transactionReviews} r
        WHERE r.transaction_id = ${transactions.id} AND r.action = 'query'
        ORDER BY r.created_at DESC LIMIT 1)`,
      similarHandoverDate: sql<string | null>`(
        SELECT h.handover_date FROM ${cashHandovers} h
        WHERE h.supervisor_id = ${transactions.supervisorId}
          AND h.amount_paise = ${transactions.amountPaise}
          AND h.status IN ('pending', 'confirmed')
          AND abs(h.handover_date::date - ${transactions.txnDate}::date) <= 7
        ORDER BY h.handover_date DESC LIMIT 1)`,
    })
    .from(transactions)
    .leftJoin(users, eq(transactions.supervisorId, users.id))
    .leftJoin(sites, eq(transactions.siteId, sites.id))
    .where(
      and(
        eq(transactions.type, 'received'),
        eq(transactions.verificationStatus, 'unverified'),
        isNull(transactions.cancelledAt),
        writtenBySupervisor
      )
    )
    .orderBy(asc(transactions.txnDate), asc(transactions.createdAt))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    supervisorId: r.supervisorId,
    supervisorName: r.supervisorName,
    siteName: r.siteName,
    amountPaise: Number(r.amountPaise),
    mode: r.mode,
    txnDate: r.txnDate,
    details: r.details,
    hasPhoto: Boolean(r.receiptKey),
    reviewStatus: r.reviewStatus ?? null,
    lastQuestion: r.lastQuestion ?? null,
    createdAt: Number(r.createdAt),
    similarHandoverDate: r.similarHandoverDate ?? null,
  }));
}

/** Supervisor-written owner money that looks like the handover Vikram sir is about to enter */
export async function findSimilarWrittenOwnerMoney(
  db: DbOrTx,
  input: { supervisorId: string; amountPaise: number; handoverDate: string }
) {
  return db
    .select({
      id: transactions.id,
      txnDate: transactions.txnDate,
      amountPaise: transactions.amountPaise,
      mode: transactions.mode,
      verificationStatus: transactions.verificationStatus,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.supervisorId, input.supervisorId),
        eq(transactions.type, 'received'),
        eq(transactions.amountPaise, input.amountPaise),
        isNull(transactions.cancelledAt),
        writtenBySupervisor,
        sql`abs(${transactions.txnDate}::date - ${input.handoverDate}::date) <= 7`
      )
    )
    .orderBy(asc(transactions.txnDate))
    .limit(5);
}
