import { describe, expect, it } from 'vitest';
import {
  buildMonthOptions,
  daysInMonth,
  fmtLitres,
  fmtTenths,
  formatAttCode,
  formatMonthLabel,
  isRequestCurrent,
  parseScaled,
  resolveBootViewState,
} from '../src/client/lib/opsHelpers';

describe('opsHelpers', () => {
  it('distinguishes loading, error, no-sites, and ready states (#1)', () => {
    expect(resolveBootViewState({ loading: true, hasBoot: false, bootError: '', sitesCount: 0 })).toBe('loading');
    expect(resolveBootViewState({ loading: false, hasBoot: false, bootError: 'Network error', sitesCount: 0 })).toBe('error');
    expect(resolveBootViewState({ loading: false, hasBoot: true, bootError: '', sitesCount: 0 })).toBe('no-sites');
    expect(resolveBootViewState({ loading: false, hasBoot: true, bootError: '', sitesCount: 2 })).toBe('ready');
  });

  it('guards async responses against stale/aborted requests (#7)', () => {
    expect(isRequestCurrent(3, 3, false)).toBe(true);
    expect(isRequestCurrent(2, 3, false)).toBe(false);
    expect(isRequestCurrent(3, 3, true)).toBe(false);
  });

  it('formats litres, tenths, scaled decimals, and month helpers', () => {
    expect(fmtLitres(144004)).toBe('144 L');
    expect(fmtLitres(42460)).toBe('42.46 L');
    expect(fmtTenths(10073)).toBe('1007.3');
    expect(fmtTenths(null)).toBe('-');
    expect(parseScaled('12.5', 10)).toBe(125);
    expect(parseScaled('1,000', 1)).toBe(1000);
    expect(parseScaled('-5', 10)).toBeNull();
    expect(daysInMonth('2026-12')).toBe(31);
    expect(daysInMonth('2024-02')).toBe(29);
    expect(buildMonthOptions('2026-12-23')).toEqual([
      '2026-12',
      '2026-11',
      '2026-10',
      '2026-09',
      '2026-08',
      '2026-07',
    ]);
    expect(formatAttCode('present', false)).toBe('P');
    expect(formatAttCode('present', true)).toBe('आ');
    expect(formatAttCode('half', false)).toBe('½');
    expect(formatAttCode('absent', true)).toBe('न');
    expect(formatMonthLabel('2026-12', false)).toBe('Dec 2026');
    expect(formatMonthLabel('2026-12', true)).toBe('दिसंबर 2026');
  });
});
