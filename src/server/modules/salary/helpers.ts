import { and, asc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../types';
import { salaryPayments } from '../../db/schema';

export type SalaryPaymentRow = typeof salaryPayments.$inferSelect;

export const OVERDUE_SALARY_DEPOSIT_MS = 2 * 24 * 60 * 60 * 1000;

export interface PayeeMonthlySummaryRow {
  payeeId: string;
  payeeName: string;
  month: string;
  salaryPaidPaise: number;
  advancesPaise: number;
  recoveriesPaise: number;
  runningAdvanceBalancePaise: number;
}

export interface PayeeAdvanceSummaryRow {
  payeeId: string;
  payeeName: string;
  isActive: boolean;
  totalSalaryPaidPaise: number;
  totalAdvancesPaise: number;
  totalRecoveriesPaise: number;
  currentAdvanceBalancePaise: number;
}

/**
 * Compute per-payee per-month totals and running advance balances from non-cancelled payments.
 */
export function computeSalarySummaries(
  payeesList: Array<{ id: string; name: string; isActive: boolean }>,
  allPayments: Array<Pick<SalaryPaymentRow, 'payeeId' | 'month' | 'kind' | 'amountPaise' | 'cancelledAt'>>
): {
  monthlySummary: PayeeMonthlySummaryRow[];
  advanceBalances: PayeeAdvanceSummaryRow[];
} {
  const payeeMap = new Map(payeesList.map((p) => [p.id, p]));
  const byPayeeMonth = new Map<
    string,
    Map<string, { salaryPaidPaise: number; advancesPaise: number; recoveriesPaise: number }>
  >();

  for (const row of allPayments) {
    if (row.cancelledAt) continue;
    let monthMap = byPayeeMonth.get(row.payeeId);
    if (!monthMap) {
      monthMap = new Map();
      byPayeeMonth.set(row.payeeId, monthMap);
    }
    let bucket = monthMap.get(row.month);
    if (!bucket) {
      bucket = { salaryPaidPaise: 0, advancesPaise: 0, recoveriesPaise: 0 };
      monthMap.set(row.month, bucket);
    }
    if (row.kind === 'salary') bucket.salaryPaidPaise += row.amountPaise;
    else if (row.kind === 'advance') bucket.advancesPaise += row.amountPaise;
    else if (row.kind === 'recovery') bucket.recoveriesPaise += row.amountPaise;
  }

  const monthlySummary: PayeeMonthlySummaryRow[] = [];
  const advanceBalances: PayeeAdvanceSummaryRow[] = [];

  for (const p of payeesList) {
    const monthMap = byPayeeMonth.get(p.id);
    let runningAdvance = 0;
    let totalSalary = 0;
    let totalAdvances = 0;
    let totalRecoveries = 0;

    if (monthMap) {
      const sortedMonths = [...monthMap.keys()].sort();
      for (const month of sortedMonths) {
        const b = monthMap.get(month)!;
        totalSalary += b.salaryPaidPaise;
        totalAdvances += b.advancesPaise;
        totalRecoveries += b.recoveriesPaise;
        runningAdvance += b.advancesPaise - b.recoveriesPaise;
        monthlySummary.push({
          payeeId: p.id,
          payeeName: p.name,
          month,
          salaryPaidPaise: b.salaryPaidPaise,
          advancesPaise: b.advancesPaise,
          recoveriesPaise: b.recoveriesPaise,
          runningAdvanceBalancePaise: runningAdvance,
        });
      }
    }

    advanceBalances.push({
      payeeId: p.id,
      payeeName: payeeMap.get(p.id)?.name ?? p.name,
      isActive: p.isActive,
      totalSalaryPaidPaise: totalSalary,
      totalAdvancesPaise: totalAdvances,
      totalRecoveriesPaise: totalRecoveries,
      currentAdvanceBalancePaise: runningAdvance,
    });
  }

  // Latest months first in register tables, keeping chronological runningAdvanceBalancePaise
  monthlySummary.sort((a, b) => {
    if (a.month !== b.month) return b.month.localeCompare(a.month);
    return a.payeeName.localeCompare(b.payeeName);
  });

  return { monthlySummary, advanceBalances };
}

/**
 * Total undeposited salary cash currently held by a courier supervisor
 * (confirmed as received by the courier, not yet deposited, and not cancelled).
 */
async function withMissingSalaryTableFallback<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('no such table: salary_payments')) {
      return fallback;
    }
    throw err;
  }
}

export async function getCourierHeldSalaryCashPaise(
  db: AppDatabase,
  supervisorId: string
): Promise<number> {
  return withMissingSalaryTableFallback(async () => {
    const rows = await db
      .select({
        total: sql<number>`COALESCE(SUM(${salaryPayments.amountPaise}), 0)`,
      })
      .from(salaryPayments)
      .where(
        and(
          eq(salaryPayments.method, 'cash_courier'),
          eq(salaryPayments.courierSupervisorId, supervisorId),
          isNull(salaryPayments.cancelledAt),
          sql`${salaryPayments.courierConfirmedAt} IS NOT NULL`,
          isNull(salaryPayments.courierDepositedAt)
        )
      );
    return Number(rows[0]?.total ?? 0);
  }, 0);
}

/**
 * Held salary cash at a specific historical baseline count timestamp, so subsequent
 * counts do not double-count salary cash already included inside an accepted baseline.
 */
export async function getCourierHeldSalaryCashAtTimePaise(
  db: AppDatabase,
  supervisorId: string,
  atMs: number
): Promise<number> {
  return withMissingSalaryTableFallback(async () => {
    const rows = await db
      .select({
        total: sql<number>`COALESCE(SUM(${salaryPayments.amountPaise}), 0)`,
      })
      .from(salaryPayments)
      .where(
        and(
          eq(salaryPayments.method, 'cash_courier'),
          eq(salaryPayments.courierSupervisorId, supervisorId),
          sql`${salaryPayments.courierConfirmedAt} IS NOT NULL`,
          lte(salaryPayments.courierConfirmedAt, atMs),
          or(isNull(salaryPayments.courierDepositedAt), gt(salaryPayments.courierDepositedAt, atMs)),
          or(isNull(salaryPayments.cancelledAt), gt(salaryPayments.cancelledAt, atMs))
        )
      );
    return Number(rows[0]?.total ?? 0);
  }, 0);
}

export async function hasPendingCourierSalaryConfirmation(
  db: AppDatabase,
  supervisorId: string
): Promise<boolean> {
  return withMissingSalaryTableFallback(async () => {
    const rows = await db
      .select({ id: salaryPayments.id })
      .from(salaryPayments)
      .where(
        and(
          eq(salaryPayments.method, 'cash_courier'),
          eq(salaryPayments.courierSupervisorId, supervisorId),
          isNull(salaryPayments.cancelledAt),
          isNull(salaryPayments.courierConfirmedAt)
        )
      )
      .limit(1);
    return Boolean(rows[0]);
  }, false);
}

export async function getSalaryDailySummaryCounts(
  db: AppDatabase,
  now: number = Date.now()
): Promise<{
  salaryAwaitingCourierCount: number;
  salaryOverdueDepositCount: number;
  salaryMismatchCount: number;
  salaryAwaitingPayeeCount: number;
}> {
  return withMissingSalaryTableFallback(
    async () => {
      const overdueCutoff = now - OVERDUE_SALARY_DEPOSIT_MS;
      const [courierWait, overdueDeposit, mismatch, payeeWait] = await Promise.all([
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(salaryPayments)
          .where(
            and(
              eq(salaryPayments.method, 'cash_courier'),
              isNull(salaryPayments.cancelledAt),
              isNull(salaryPayments.courierConfirmedAt)
            )
          ),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(salaryPayments)
          .where(
            and(
              eq(salaryPayments.method, 'cash_courier'),
              isNull(salaryPayments.cancelledAt),
              sql`${salaryPayments.courierConfirmedAt} IS NOT NULL`,
              isNull(salaryPayments.courierDepositedAt),
              lte(salaryPayments.courierConfirmedAt, overdueCutoff)
            )
          ),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(salaryPayments)
          .where(
            and(
              eq(salaryPayments.method, 'cash_courier'),
              isNull(salaryPayments.cancelledAt),
              eq(salaryPayments.depositMismatchFlag, true),
              isNull(salaryPayments.mismatchResolvedAt)
            )
          ),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(salaryPayments)
          .where(
            and(
              eq(salaryPayments.method, 'cash_courier'),
              isNull(salaryPayments.cancelledAt),
              sql`${salaryPayments.courierDepositedAt} IS NOT NULL`,
              isNull(salaryPayments.payeeConfirmedAt)
            )
          ),
      ]);

      return {
        salaryAwaitingCourierCount: Number(courierWait[0]?.count ?? 0),
        salaryOverdueDepositCount: Number(overdueDeposit[0]?.count ?? 0),
        salaryMismatchCount: Number(mismatch[0]?.count ?? 0),
        salaryAwaitingPayeeCount: Number(payeeWait[0]?.count ?? 0),
      };
    },
    {
      salaryAwaitingCourierCount: 0,
      salaryOverdueDepositCount: 0,
      salaryMismatchCount: 0,
      salaryAwaitingPayeeCount: 0,
    }
  );
}
