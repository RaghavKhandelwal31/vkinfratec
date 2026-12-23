export const fmtLitres = (ml: number): string => {
  const l = ml / 1000;
  return `${Number.isInteger(l) ? l : l.toFixed(2).replace(/\.?0+$/, '')} L`;
};

export const fmtTenths = (tenths: number | null): string => {
  if (tenths === null) return '-';
  const v = tenths / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};

export const parseScaled = (raw: string, scale: number): number | null => {
  const clean = raw.replace(/,/g, '').trim();
  if (!clean) return null;
  const n = Number(clean);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * scale);
};

export type BootEmptyState = 'loading' | 'error' | 'no-sites' | 'ready';

export function resolveBootViewState(params: {
  loading: boolean;
  hasBoot: boolean;
  bootError: string;
  sitesCount: number;
}): BootEmptyState {
  if (params.loading && !params.hasBoot) return 'loading';
  if (!params.hasBoot && params.bootError) return 'error';
  if (!params.hasBoot || params.sitesCount === 0) return 'no-sites';
  return 'ready';
}

export function buildMonthOptions(anchorYmd: string, extraMonths: string[] = []): string[] {
  const baseYm = /^\d{4}-\d{2}/.test(anchorYmd) ? anchorYmd.slice(0, 7) : '2026-12';
  const [yStr, mStr] = baseYm.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const set = new Set<string>(extraMonths.filter((x) => /^\d{4}-\d{2}$/.test(x)));
  for (let i = 0; i < 6; i++) {
    const dt = new Date(Date.UTC(y, m - 1 - i, 1));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    set.add(`${yy}-${mm}`);
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function daysInMonth(ym: string): number {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return 31;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function formatAttCode(status: 'present' | 'half' | 'absent' | undefined, hi: boolean): string {
  if (status === 'present') return hi ? 'आ' : 'P';
  if (status === 'half') return '½';
  if (status === 'absent') return hi ? 'न' : 'A';
  return '';
}

export function isRequestCurrent(reqId: number, currentId: number, aborted: boolean): boolean {
  return !aborted && reqId === currentId;
}
