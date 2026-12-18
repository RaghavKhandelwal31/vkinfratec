import { and, eq, or } from 'drizzle-orm';
import type { AppDatabase } from '../../types';
import { cashHandovers, correctionRequests, transactions } from '../../db/schema';

export type HandoverRow = typeof cashHandovers.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;

function prepareAuditOnce(
  d1: D1Database,
  params: {
    entityType: 'transaction' | 'cash_handover' | 'correction_request' | 'cash_count' | 'cash_count_request';
    entityId: string;
    actorId: string;
    action: string;
    before?: unknown;
    after?: unknown;
    now: number;
  }
): D1PreparedStatement {
  return d1
    .prepare(
      `INSERT INTO audit_logs (id, entity_type, entity_id, actor_id, action, before_json, after_json, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM audit_logs WHERE entity_type = ? AND entity_id = ? AND action = ?
       )`
    )
    .bind(
      `aud_${crypto.randomUUID()}`,
      params.entityType,
      params.entityId,
      params.actorId,
      params.action,
      params.before !== undefined ? JSON.stringify(params.before) : null,
      params.after !== undefined ? JSON.stringify(params.after) : null,
      params.now,
      params.entityType,
      params.entityId,
      params.action
    );
}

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
  d1: D1Database,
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

  const stmts: D1PreparedStatement[] = [
    d1
      .prepare(
        `UPDATE cash_handovers
         SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?
         WHERE id = ? AND status IN ('pending', 'disputed')`
      )
      .bind(input.now, input.actorId, input.reason, input.handover.id),
    prepareAuditOnce(d1, {
      entityType: 'cash_handover',
      entityId: input.handover.id,
      actorId: input.actorId,
      action: 'cancel',
      before: input.handover,
      after: updatedHandover,
      now: input.now,
    }),
  ];

  await d1.batch(stmts);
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
  d1: D1Database,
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
  const stmts: D1PreparedStatement[] = [];
  let updatedHandover: HandoverRow | null = input.handover;
  let updatedTx: TransactionRow | null = input.tx;
  let pendingCorrections: Array<typeof correctionRequests.$inferSelect> = [];

  if (input.handover && input.handover.status !== 'cancelled') {
    updatedHandover = {
      ...input.handover,
      status: 'cancelled',
      cancelledAt: input.now,
      cancelledBy: input.actorId,
      cancelReason: input.handoverReason,
    };
    stmts.push(
      d1
        .prepare(
          `UPDATE cash_handovers
           SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?
           WHERE id = ? AND status != 'cancelled'`
        )
        .bind(input.now, input.actorId, input.handoverReason, input.handover.id),
      prepareAuditOnce(d1, {
        entityType: 'cash_handover',
        entityId: input.handover.id,
        actorId: input.actorId,
        action: 'cancel',
        before: input.handover,
        after: updatedHandover,
        now: input.now,
      })
    );
  }

  if (input.tx && !input.tx.cancelledAt) {
    pendingCorrections = await db
      .select()
      .from(correctionRequests)
      .where(and(eq(correctionRequests.transactionId, input.tx.id), eq(correctionRequests.status, 'pending')));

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
    stmts.push(
      d1
        .prepare(
          `UPDATE transactions
           SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ?,
               review_status = 'unreviewed', reviewed_by = NULL, reviewed_at = NULL, updated_at = ?
           WHERE id = ? AND cancelled_at IS NULL`
        )
        .bind(input.now, input.actorId, input.txReason, input.now, input.tx.id),
      d1
        .prepare(
          `INSERT INTO transaction_reviews (id, transaction_id, actor_id, actor_role, action, note, photo_key, created_at)
           SELECT ?, ?, ?, 'owner', 'reopened', ?, NULL, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM transaction_reviews WHERE transaction_id = ? AND action = 'reopened' AND note = ?
           )`
        )
        .bind(
          `rev_${crypto.randomUUID()}`,
          input.tx.id,
          input.actorId,
          reviewNote,
          input.now,
          input.tx.id,
          reviewNote
        ),
      d1
        .prepare(
          `UPDATE correction_requests
           SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_note = ?
           WHERE transaction_id = ? AND status = 'pending'`
        )
        .bind(input.actorId, input.now, `Closed: entry cancelled (${input.txReason})`, input.tx.id),
      prepareAuditOnce(d1, {
        entityType: 'transaction',
        entityId: input.tx.id,
        actorId: input.actorId,
        action: 'cancel',
        before: input.tx,
        after: updatedTx,
        now: input.now,
      })
    );

    for (const cr of pendingCorrections) {
      stmts.push(
        prepareAuditOnce(d1, {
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
        })
      );
    }
  }

  if (stmts.length > 0) {
    await d1.batch(stmts);
  }

  return {
    transaction: updatedTx,
    handover: updatedHandover,
    closedCorrectionsCount: pendingCorrections.length,
  };
}
