import { and, asc, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../types';
import { cashCountRequests, cashCounts, cashHandovers, transactions } from '../../db/schema';
import {
  getCourierHeldSalaryCashAtTimePaise,
  getCourierHeldSalaryCashPaise,
  hasPendingCourierSalaryConfirmation,
} from '../salary/helpers';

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
  siteExpectedPaise: number;
  heldSalaryCashPaise: number;
  baselineCount: { id: string; countedPaise: number; createdAt: number } | null;
}> {
  const baselineRows = await db
    .select({
      id: cashCounts.id,
      countedPaise: cashCounts.countedPaise,
      createdAt: cashCounts.createdAt,
    })
    .from(cashCounts)
    .where(
      and(
        eq(cashCounts.supervisorId, supervisorId),
        eq(cashCounts.isBaselineAccepted, true),
        isNull(cashCounts.voidedAt)
      )
    )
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

  const [rows, heldSalaryCashPaise, heldAtBaseline] = await Promise.all([
    db
      .select({
        receivedCash: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'received' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
        paidCash: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'paid' THEN ${transactions.amountPaise} ELSE 0 END), 0)`,
      })
      .from(transactions)
      .where(and(...conds)),
    getCourierHeldSalaryCashPaise(db, supervisorId),
    baseline ? getCourierHeldSalaryCashAtTimePaise(db, supervisorId, baseline.createdAt) : Promise.resolve(0),
  ]);

  const delta = Number(rows[0]?.receivedCash ?? 0) - Number(rows[0]?.paidCash ?? 0);
  const siteBaselinePortion = baseline ? baseline.countedPaise - heldAtBaseline : 0;
  const siteExpectedPaise = siteBaselinePortion + delta;

  return {
    expectedPaise: siteExpectedPaise + heldSalaryCashPaise,
    siteExpectedPaise,
    heldSalaryCashPaise,
    baselineCount: baseline,
  };
}

export async function getSupervisorCashCountMeta(
  db: AppDatabase,
  supervisorId: string,
  cashCountStartAt: number | null,
  now: number = Date.now()
) {
  const enabled = cashCountStartAt !== null && cashCountStartAt !== undefined;
  const [
    recentCounts,
    validLatestRows,
    validEarliestRows,
    validAcceptedRows,
    latestVoidedWeeklyRows,
    pendingSurpriseRows,
    hasPendingHandover,
    hasPendingSalaryConfirmation,
  ] = await Promise.all([
    db
      .select()
      .from(cashCounts)
      .where(eq(cashCounts.supervisorId, supervisorId))
      .orderBy(desc(cashCounts.createdAt))
      .limit(20),
    db
      .select()
      .from(cashCounts)
      .where(and(eq(cashCounts.supervisorId, supervisorId), isNull(cashCounts.voidedAt)))
      .orderBy(desc(cashCounts.createdAt))
      .limit(1),
    db
      .select()
      .from(cashCounts)
      .where(and(eq(cashCounts.supervisorId, supervisorId), isNull(cashCounts.voidedAt)))
      .orderBy(asc(cashCounts.createdAt))
      .limit(1),
    db
      .select()
      .from(cashCounts)
      .where(
        and(
          eq(cashCounts.supervisorId, supervisorId),
          eq(cashCounts.isBaselineAccepted, true),
          isNull(cashCounts.voidedAt)
        )
      )
      .orderBy(asc(cashCounts.createdAt))
      .limit(1),
    enabled
      ? db
          .select()
          .from(cashCounts)
          .where(
            and(
              eq(cashCounts.supervisorId, supervisorId),
              eq(cashCounts.countKind, 'weekly'),
              isNotNull(cashCounts.voidedAt)
            )
          )
          .orderBy(desc(cashCounts.createdAt))
          .limit(1)
      : Promise.resolve([]),
    enabled
      ? db
          .select()
          .from(cashCountRequests)
          .where(
            and(eq(cashCountRequests.supervisorId, supervisorId), eq(cashCountRequests.status, 'pending'))
          )
          .orderBy(desc(cashCountRequests.requestedAt))
          .limit(1)
      : Promise.resolve([]),
    enabled ? hasPendingCashHandover(db, supervisorId) : Promise.resolve(false),
    enabled ? hasPendingCourierSalaryConfirmation(db, supervisorId) : Promise.resolve(false),
  ]);

  const lastCount = validLatestRows[0] ?? null;
  const firstCount = validEarliestRows[0] ?? null;
  const acceptedBaseline = validAcceptedRows[0] ?? null;
  const pendingSurpriseRequest = enabled ? (pendingSurpriseRows[0] ?? null) : null;
  const hasAcceptedBaseline = Boolean(acceptedBaseline);

  if (!enabled) {
    return {
      enabled: false,
      lastCount,
      firstCount,
      acceptedBaseline,
      recentCounts,
      pendingSurpriseRequest: null,
      hasPendingHandover: false,
      hasPendingSalaryConfirmation: false,
      hasAcceptedBaseline,
      isOverdue: false,
      voidedWeeklyRecount: false,
      balanceHidden: false,
      daysSinceLast: 0,
    };
  }

  const voidedWeeklyRecount = Boolean(
    latestVoidedWeeklyRows[0] &&
      latestVoidedWeeklyRows[0].createdAt >= cashCountStartAt &&
      latestVoidedWeeklyRows[0].createdAt > (lastCount?.createdAt ?? 0)
  );
  const anchorTime =
    lastCount && lastCount.createdAt >= cashCountStartAt ? lastCount.createdAt : cashCountStartAt;
  const elapsedMs = Math.max(0, now - anchorTime);
  const isOverdue = elapsedMs >= WEEKLY_COUNT_INTERVAL_MS || voidedWeeklyRecount;
  const balanceHidden = Boolean(pendingSurpriseRequest) || isOverdue;

  return {
    enabled: true,
    lastCount,
    firstCount,
    acceptedBaseline,
    recentCounts,
    pendingSurpriseRequest,
    hasPendingHandover,
    hasPendingSalaryConfirmation,
    hasAcceptedBaseline,
    isOverdue,
    voidedWeeklyRecount,
    balanceHidden,
    daysSinceLast: Math.floor(elapsedMs / (24 * 60 * 60 * 1000)),
  };
}
