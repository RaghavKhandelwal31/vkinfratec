import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../types';
import { insertAuditOnce } from '../../lib/audit';
import { cashHandovers, correctionRequests, transactionReviews, transactions } from '../../db/schema';

export type HandoverRow = typeof cashHandovers.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;

/** Find any handover linked to a given transaction (by transaction_id or handover:<id> mutation id). */
export async function findHandoverForTransaction(
  db: AppDatabase,
  tx: Pick<TransactionRow, 'id' | 'clientMutationId'>
): Promise<HandoverRow | null> {
  const handoverIdFromMutation = tx.clientMutationId.startsWith('handover:')
    ? tx.clientMutationId.slice('handover:'.length)
    : null;
  const rows = await db
    .select()
    .from(cashHandovers)
    .where(
      handoverIdFromMutation
        ? or(eq(cashHandovers.transactionId, tx.id), eq(cashHandovers.id, handoverIdFromMutation))
        : eq(cashHandovers.transactionId, tx.id)
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Atomically cancel a pending or disputed handover (no money entry exists) and record audit. */
export async function cancelPendingOrDisputedHandover(
  db: AppDatabase,
  input: { actorId: string; handover: HandoverRow; reason: string; now: number }
): Promise<HandoverRow | null> {
  const updatedHandover: HandoverRow = {
    ...input.handover,
    status: 'cancelled',
    cancelledAt: input.now,
    cancelledBy: input.actorId,
    cancelReason: input.reason,
  };

  await db.transaction(async (trx) => {
    await trx
      .update(cashHandovers)
      .set({
        status: 'cancelled',
        cancelledAt: input.now,
        cancelledBy: input.actorId,
        cancelReason: input.reason,
      })
      .where(
        and(
          eq(cashHandovers.id, input.handover.id),
          inArray(cashHandovers.status, ['pending', 'disputed'])
        )
      );

    await insertAuditOnce(trx, {
      entityType: 'cash_handover',
      entityId: input.handover.id,
      actorId: input.actorId,
      action: 'cancel',
      before: input.handover,
      after: updatedHandover,
      now: input.now,
    });
  });

  const fresh = (
    await db.select().from(cashHandovers).where(eq(cashHandovers.id, input.handover.id)).limit(1)
  )[0];
  return fresh ?? updatedHandover;
}

/**
 * Atomically cancel a transaction and any linked handover (and vice versa),
 * close open correction requests, reopen review history, and record audit logs.
 */
export async function cancelTransactionAndHandoverAtomically(
  db: AppDatabase,
  input: {
    actorId: string;
    tx: TransactionRow | null;
    handover: HandoverRow | null;
    txReason: string;
    handoverReason: string;
    now: number;
  }
): Promise<{
  transaction: TransactionRow | null;
  handover: HandoverRow | null;
  closedCorrectionsCount: number;
}> {
  let updatedHandover: HandoverRow | null = input.handover;
  let updatedTx: TransactionRow | null = input.tx;
  let closedCorrectionsCount = 0;

  await db.transaction(async (trx) => {
    if (input.handover && input.handover.status !== 'cancelled') {
      updatedHandover = {
        ...input.handover,
        status: 'cancelled',
        cancelledAt: input.now,
        cancelledBy: input.actorId,
        cancelReason: input.handoverReason,
      };
      await trx
        .update(cashHandovers)
        .set({
          status: 'cancelled',
          cancelledAt: input.now,
          cancelledBy: input.actorId,
          cancelReason: input.handoverReason,
        })
        .where(and(eq(cashHandovers.id, input.handover.id), ne(cashHandovers.status, 'cancelled')));

      await insertAuditOnce(trx, {
        entityType: 'cash_handover',
        entityId: input.handover.id,
        actorId: input.actorId,
        action: 'cancel',
        before: input.handover,
        after: updatedHandover,
        now: input.now,
      });
    }

    if (input.tx && !input.tx.cancelledAt) {
      const pendingCorrections = await trx
        .select()
        .from(correctionRequests)
        .where(
          and(
            eq(correctionRequests.transactionId, input.tx.id),
            eq(correctionRequests.status, 'pending')
          )
        );
      closedCorrectionsCount = pendingCorrections.length;

      updatedTx = {
        ...input.tx,
        cancelledAt: input.now,
        cancelledBy: input.actorId,
        cancelReason: input.txReason,
        reviewStatus: 'unreviewed',
        reviewedBy: null,
        reviewedAt: null,
        updatedAt: input.now,
      };

      const reviewNote = `Cancelled: ${input.txReason}`;
      await trx
        .update(transactions)
        .set({
          cancelledAt: input.now,
          cancelledBy: input.actorId,
          cancelReason: input.txReason,
          reviewStatus: 'unreviewed',
          reviewedBy: null,
          reviewedAt: null,
          updatedAt: input.now,
        })
        .where(and(eq(transactions.id, input.tx.id), isNull(transactions.cancelledAt)));

      await trx.execute(sql`
        INSERT INTO transaction_reviews (id, transaction_id, actor_id, actor_role, action, note, photo_key, created_at)
        SELECT ${`rev_${crypto.randomUUID()}`}, ${input.tx.id}, ${input.actorId}, 'owner', 'reopened', ${reviewNote}, NULL, ${input.now}
        WHERE NOT EXISTS (
          SELECT 1 FROM transaction_reviews
          WHERE transaction_id = ${input.tx.id} AND action = 'reopened' AND note = ${reviewNote}
        )
      `);

      await trx
        .update(correctionRequests)
        .set({
          status: 'rejected',
          reviewedBy: input.actorId,
          reviewedAt: input.now,
          reviewNote: `Closed: entry cancelled (${input.txReason})`,
        })
        .where(
          and(
            eq(correctionRequests.transactionId, input.tx.id),
            eq(correctionRequests.status, 'pending')
          )
        );

      await insertAuditOnce(trx, {
        entityType: 'transaction',
        entityId: input.tx.id,
        actorId: input.actorId,
        action: 'cancel',
        before: input.tx,
        after: updatedTx,
        now: input.now,
      });

      for (const cr of pendingCorrections) {
        await insertAuditOnce(trx, {
          entityType: 'correction_request',
          entityId: cr.id,
          actorId: input.actorId,
          action: 'close_on_cancel',
          before: cr,
          after: {
            ...cr,
            status: 'rejected',
            reviewedBy: input.actorId,
            reviewedAt: input.now,
            reviewNote: `Closed: entry cancelled (${input.txReason})`,
          },
          now: input.now,
        });
      }
    }
  });

  // Unused import guard check
  void transactionReviews;

  return {
    transaction: updatedTx,
    handover: updatedHandover,
    closedCorrectionsCount,
  };
}
