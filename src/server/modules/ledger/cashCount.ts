import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../types';
import { cashCountRequests, cashCounts, cashHandovers, transactions } from '../../db/schema';

export async function hasPendingCashHandover(
  db: AppDatabase,
  supervisorId: string
): Promise<boolean> {
  const rows = await db
    .select({ id: cashHandovers.id })
    .from(cashHandovers)
    .where(and(eq(cashHandovers.supervisorId, supervisorId), eq(cashHandovers.status, 'pending')))
    .limit(1);
  return Boolean(rows[0]);
}

export const WEEKLY_COUNT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export async function computeExpectedCashBalance(
  db: AppDatabase,
  supervisorId: string
): Promise<{
  expectedPaise: number;
  baselineCount: { id: string; countedPaise: number; createdAt: number } | null;
}> {
  const baselineRows = await db
    .select({
      id: cashCounts.id,
      countedPaise: cashCounts.countedPaise,
      createdAt: cashCounts.createdAt,
    })
    .from(cashCounts)
    .where(and(eq(cashCounts.supervisorId, supervisorId), eq(cashCounts.isBaselineAccepted, true)))
    .orderBy(asc(cashCounts.createdAt))
    .limit(1);

  const baseline = baselineRows[0] ?? null;

  const conds = [
    eq(transactions.supervisorId, supervisorId),
    eq(transactions.mode, 'cash'),
    isNull(transactions.cancelledAt),
  ];
  if (baseline) {
    conds.push(gt(transactions.createdAt, baseline.createdAt));
  }

  const rows = await db
    .select({
      receivedCash: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'received' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
      paidCash: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'paid' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
    })
    .from(transactions)
    .where(and(...conds));

  const delta = Number(rows[0]?.receivedCash ?? 0) - Number(rows[0]?.paidCash ?? 0);
  return {
    expectedPaise: (baseline?.countedPaise ?? 0) + delta,
    baselineCount: baseline,
  };
}

export async function getSupervisorCashCountMeta(
  db: AppDatabase,
  supervisorId: string,
  userCreatedAt: number,
  now: number = Date.now()
) {
  const [recentCounts, earliestRows, pendingSurpriseRows, hasPendingHandover] = await Promise.all([
    db
      .select()
      .from(cashCounts)
      .where(eq(cashCounts.supervisorId, supervisorId))
      .orderBy(desc(cashCounts.createdAt))
      .limit(20),
    db
      .select()
      .from(cashCounts)
      .where(eq(cashCounts.supervisorId, supervisorId))
      .orderBy(asc(cashCounts.createdAt))
      .limit(1),
    db
      .select()
      .from(cashCountRequests)
      .where(
        and(eq(cashCountRequests.supervisorId, supervisorId), eq(cashCountRequests.status, 'pending'))
      )
      .orderBy(desc(cashCountRequests.requestedAt))
      .limit(1),
    hasPendingCashHandover(db, supervisorId),
  ]);

  const lastCount = recentCounts[0] ?? null;
  const firstCount = earliestRows[0] ?? null;
  const pendingSurpriseRequest = pendingSurpriseRows[0] ?? null;
  const hasAcceptedBaseline = Boolean(firstCount?.isBaselineAccepted);
  const anchorTime = lastCount?.createdAt ?? userCreatedAt;
  const elapsedMs = Math.max(0, now - anchorTime);
  const isOverdue = elapsedMs >= WEEKLY_COUNT_INTERVAL_MS;
  const balanceHidden = Boolean(pendingSurpriseRequest) || isOverdue;

  return {
    lastCount,
    firstCount,
    recentCounts,
    pendingSurpriseRequest,
    hasPendingHandover,
    hasAcceptedBaseline,
    isOverdue,
    balanceHidden,
    daysSinceLast: Math.floor(elapsedMs / (24 * 60 * 60 * 1000)),
  };
}
