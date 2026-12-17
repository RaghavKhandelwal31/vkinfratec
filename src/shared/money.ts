/**
 * Parse a user-entered rupee string/number into integer paise.
 * Returns null if invalid, <= 0, or more than 2 decimal places.
 */
export function rupeesToPaise(raw: string | number): number | null {
  const normalized = String(raw).replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;

  const [wholePart = '0', fracPart = ''] = normalized.split('.');
  const whole = Number.parseInt(wholePart, 10);
  const paise = Number.parseInt(fracPart.padEnd(2, '0'), 10);
  const total = whole * 100 + paise;

  if (!Number.isSafeInteger(total) || total <= 0) return null;
  return total;
}

export function paiseToRupeesInput(paise: number): string {
  const whole = Math.floor(paise / 100);
  const rem = paise % 100;
  return rem === 0 ? String(whole) : `${whole}.${String(rem).padStart(2, '0')}`;
}

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const inrExactFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(paise: number, signed = false): string {
  const abs = Math.abs(paise);
  const formatted =
    abs % 100 === 0 ? inrWholeFormatter.format(abs / 100) : inrExactFormatter.format(abs / 100);
  if (paise < 0) return `-${formatted}`;
  if (signed && paise > 0) return `+${formatted}`;
  return formatted;
}

/** Return current calendar date in IST (Asia/Kolkata) as YYYY-MM-DD. */
export function todayIST(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function parseYmdUtcMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

/**
 * Offline supervisor entries keep their saved India date if within the last 3 days
 * and not in the future; otherwise fall back to today's IST date and audit claimed date.
 */
export function resolveSupervisorTxnDate(
  claimedYmd: string,
  todayYmd: string = todayIST()
): { txnDate: string; adjusted: boolean; claimedTxnDate?: string } {
  const diffDays = Math.round((parseYmdUtcMs(todayYmd) - parseYmdUtcMs(claimedYmd)) / 86_400_000);
  if (Number.isFinite(diffDays) && diffDays >= 0 && diffDays <= 3) {
    return { txnDate: claimedYmd, adjusted: false };
  }
  return { txnDate: todayYmd, adjusted: true, claimedTxnDate: claimedYmd };
}
