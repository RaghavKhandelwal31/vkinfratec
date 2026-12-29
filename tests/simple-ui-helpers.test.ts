import { afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { ApiError, type BootstrapPayload } from '../src/client/lib/api';
import { errorText, newRequestKey, shiftYmd, tabsFor } from '../src/client/simple/context';
import { scaled, typeNumber } from '../src/client/simple/kit';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function user(cash: boolean | undefined, ops: boolean | undefined): BootstrapPayload['user'] {
  return { id: 'usr_x', name: 'X', phone: '9000000000', role: 'supervisor', hasCashAccess: cash, hasOpsAccess: ops } as BootstrapPayload['user'];
}

describe('new design keypad', () => {
  it('types meter readings and litres with the allowed decimals only', () => {
    let v = '';
    for (const k of ['4', '5', '3', '0', '.', '5', '5']) v = typeNumber(v, k, { decimals: 1, maxLength: 7 });
    expect(v).toBe('4530.5');
    expect(typeNumber('', '.', { decimals: 2, maxLength: 4 })).toBe('0.');
    expect(typeNumber('12.5', '.', { decimals: 2, maxLength: 4 })).toBe('12.5');
    expect(typeNumber('7', '.', { decimals: 0, maxLength: 6 })).toBe('7');
  });

  it('drops leading zeros, ignores 00 on an empty amount, and stops at the length limit', () => {
    expect(typeNumber('0', '5', { decimals: 0, maxLength: 8 })).toBe('5');
    expect(typeNumber('', '00', { decimals: 0, maxLength: 8 })).toBe('');
    expect(typeNumber('35', '00', { decimals: 0, maxLength: 8 })).toBe('3500');
    expect(typeNumber('12345678', '9', { decimals: 0, maxLength: 8 })).toBe('12345678');
  });

  it('turns typed text into whole units for the server', () => {
    expect(scaled('4530.5', 10)).toBe(45305);
    expect(scaled('12.25', 1000)).toBe(12250);
    expect(scaled('0.', 1000)).toBe(0);
    expect(scaled('.', 10)).toBeNull();
    expect(scaled('', 10)).toBeNull();
  });
});

describe('new design session helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('makes v4 UUIDs, also on plain-http pages where crypto.randomUUID is missing', () => {
    expect(newRequestKey()).toMatch(UUID_V4);
    vi.stubGlobal('crypto', { getRandomValues: <T extends ArrayBufferView>(a: T) => webcrypto.getRandomValues(a as never) as T });
    const keys = new Set(Array.from({ length: 50 }, () => newRequestKey()));
    expect(keys.size).toBe(50);
    for (const k of keys) expect(k).toMatch(UUID_V4);
  });

  it('shows only the tabs a person can use', () => {
    expect(tabsFor(user(true, true))).toEqual(['home', 'entries', 'site', 'me']);
    expect(tabsFor(user(undefined, undefined))).toEqual(['home', 'entries', 'site', 'me']);
    expect(tabsFor(user(false, true))).toEqual(['site', 'me']);
    expect(tabsFor(user(true, false))).toEqual(['home', 'entries', 'me']);
  });

  it('explains server and network errors in plain Hindi', () => {
    expect(errorText(new ApiError('This date is older than yesterday', 400), 'hi')).toBe('सिर्फ़ आज और कल का ही बदल सकते हैं।');
    expect(errorText(new ApiError('Closing reading cannot be less than opening reading (enable Meter Reset if replaced)', 400), 'hi')).toContain('मीटर दोबारा देखें');
    expect(errorText(new TypeError('Failed to fetch'), 'hi')).toContain('नेटवर्क नहीं मिला');
    expect(errorText(new ApiError('boom', 503), 'en')).toBe('Server problem. Please try again in a while.');
  });

  it('moves dates across month ends', () => {
    expect(shiftYmd('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftYmd('2026-12-31', 1)).toBe('2027-01-01');
  });
});
