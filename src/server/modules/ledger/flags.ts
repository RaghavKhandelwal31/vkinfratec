import { and, eq, isNull } from 'drizzle-orm';
import type { AppDatabase, DbOrTx } from '../../types';
import { appSettings, transactions } from '../../db/schema';

export const DEFAULT_LARGE_EXPENSE_LIMIT_PAISE = 500_000; // ₹5,000
export const LARGE_EXPENSE_LIMIT_KEY = 'large_expense_limit_paise';

export async function getLargeExpenseLimitPaise(db: AppDatabase): Promise<number> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, LARGE_EXPENSE_LIMIT_KEY))
    .limit(1);
  const parsed = Number.parseInt(rows[0]?.value ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_LARGE_EXPENSE_LIMIT_PAISE;
}

/**
 * Re-evaluates single-entry and same-day same-supervisor same-head expense flags
 * using each transaction's stored limit_at_save_paise so historical limit changes stay intact.
 */
export async function refreshDailyHeadFlags(
  db: DbOrTx,
  supervisorId: string,
  headId: string,
  txnDate: string
): Promise<void> {
  const rows = await db
    .select({
      id: transactions.id,
      amountPaise: transactions.amountPaise,
      limitAtSavePaise: transactions.limitAtSavePaise,
      isLargeFlagged: transactions.isLargeFlagged,
      flagReason: transactions.flagReason,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.supervisorId, supervisorId),
        eq(transactions.headId, headId),
        eq(transactions.txnDate, txnDate),
        eq(transactions.type, 'paid'),
        isNull(transactions.cancelledAt)
      )
    );

  const dailyTotal = rows.reduce((sum, r) => sum + r.amountPaise, 0);

  for (const r of rows) {
    const limit = r.limitAtSavePaise > 0 ? r.limitAtSavePaise : DEFAULT_LARGE_EXPENSE_LIMIT_PAISE;
    const singleOver = r.amountPaise > limit;
    const dailyOver = dailyTotal > limit;
    const nextFlagged = singleOver || dailyOver;
    const nextReason =
      singleOver && dailyOver
        ? 'both'
        : singleOver
          ? 'single_over_limit'
          : dailyOver
            ? 'daily_head_over_limit'
            : null;

    if (Boolean(r.isLargeFlagged) !== nextFlagged || (r.flagReason ?? null) !== nextReason) {
      await db
        .update(transactions)
        .set({ isLargeFlagged: nextFlagged, flagReason: nextReason })
        .where(eq(transactions.id, r.id));
    }
  }
}
