import type { Dict, Lang } from '@shared/i18n';
import type { SalaryMethod } from '@shared/schemas';

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_HI = [
  'जनवरी',
  'फ़रवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
];

export const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Return courier salary jobs that still need supervisor action (confirmation or deposit).
 * Cancelled or already-deposited jobs are excluded so the home alert hides when nothing waits.
 */
export function getWaitingCourierJobs<
  T extends {
    courierConfirmedAt: number | null;
    courierDepositedAt: number | null;
    cancelledAt: number | null;
  },
>(jobs: T[]): T[] {
  return jobs.filter((j) => !j.cancelledAt && !j.courierDepositedAt);
}

/** True when a courier confirmed cash >2 days ago without marking deposit. */
export function isSalaryJobOverdueDeposit(
  job: {
    courierConfirmedAt: number | null;
    courierDepositedAt: number | null;
    cancelledAt: number | null;
  },
  now: number = Date.now()
): boolean {
  if (job.cancelledAt || !job.courierConfirmedAt || job.courierDepositedAt) {
    return false;
  }
  return now - job.courierConfirmedAt >= TWO_DAYS_MS;
}

/** Format YYYY-MM pay month for concise English or Hindi display. */
export function formatPayMonth(ym: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  const names = lang === 'hi' ? MONTHS_HI : MONTHS_EN;
  const label = names[idx];
  return label ? `${label} ${m[1]}` : ym;
}

/** Localized display label for salary payment method (handling non-cash recoveries cleanly). */
export function formatSalaryMethodLabel(
  method: SalaryMethod,
  courierName: string | null,
  t: Pick<Dict, 'salaryMethodDirectBank' | 'salaryMethodCourier' | 'salaryKindRecovery'>
): string {
  if (method === 'direct_bank') return t.salaryMethodDirectBank;
  if (method === 'recovery') return t.salaryKindRecovery;
  return courierName ? `${t.salaryMethodCourier} (${courierName})` : t.salaryMethodCourier;
}
