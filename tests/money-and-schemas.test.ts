import { describe, expect, it } from 'vitest';
import { amountToWords, formatINR, paiseToRupeesInput, rupeesToPaise, todayIST } from '../src/shared/money';
import { CreateTransactionSchema, LoginSchema, PhoneSchema } from '../src/shared/schemas';
import {
  formatPayMonth,
  formatSalaryMethodLabel,
  getWaitingCourierJobs,
  isSalaryJobOverdueDeposit,
} from '../src/client/lib/salaryView';
import { STRINGS } from '../src/shared/i18n';

describe('money helpers', () => {
  it('parses integer and decimal rupees to integer paise', () => {
    expect(rupeesToPaise('1000')).toBe(100_000);
    expect(rupeesToPaise('1,250.50')).toBe(125_050);
    expect(rupeesToPaise('0')).toBeNull();
    expect(rupeesToPaise('-100')).toBeNull();
    expect(rupeesToPaise('12.345')).toBeNull();
    expect(rupeesToPaise('abc')).toBeNull();
  });

  it('converts paise back to clean rupee input string', () => {
    expect(paiseToRupeesInput(100_000)).toBe('1000');
    expect(paiseToRupeesInput(125_050)).toBe('1250.50');
  });

  it('formats INR with Indian grouping', () => {
    expect(formatINR(100_000)).toBe('₹1,000');
    expect(formatINR(12_345_600)).toBe('₹1,23,456');
    expect(formatINR(-50_000)).toBe('-₹500');
  });

  it('returns YYYY-MM-DD in IST', () => {
    expect(todayIST(new Date('2026-12-30T18:45:00.000Z'))).toBe('2026-12-31');
  });

  it('converts amounts to Indian numbering words in English and Hindi (Item 3)', () => {
    expect(amountToWords(0, 'en')).toBe('Zero Rupees');
    expect(amountToWords(0, 'hi')).toBe('शून्य रुपये');
    expect(amountToWords(500_000, 'en')).toBe('Five Thousand Rupees');
    expect(amountToWords(500_000, 'hi')).toBe('पाँच हज़ार रुपये');
    expect(amountToWords(12_500_000, 'en')).toBe('One Lakh Twenty-Five Thousand Rupees');
    expect(amountToWords(12_500_000, 'hi')).toBe('एक लाख पच्चीस हज़ार रुपये');
    expect(amountToWords(1_000_000_000, 'en')).toBe('One Crore Rupees');
    expect(amountToWords(1_000_000_000, 'hi')).toBe('एक करोड़ रुपये');
    expect(amountToWords(50_050, 'en')).toBe('Five Hundred Rupees and Fifty Paise');
    expect(amountToWords(50_050, 'hi')).toBe('पाँच सौ रुपये और पचास पैसे');
    expect(amountToWords(9_900, 'en')).toBe('Ninety-Nine Rupees');
    expect(amountToWords(9_900, 'hi')).toBe('निन्यानवे रुपये');
  });
});

describe('zod schemas', () => {
  it('normalizes +91 and spaces in Indian phone numbers', () => {
    expect(PhoneSchema.parse('+91 98765-43210')).toBe('9876543210');
    expect(() => PhoneSchema.parse('12345')).toThrow();
  });

  it('validates login credentials', () => {
    expect(LoginSchema.safeParse({ phone: '9876543210', pin: '1234' }).success).toBe(true);
    expect(LoginSchema.safeParse({ phone: '9876543210', pin: '123' }).success).toBe(false);
  });

  it('validates petrol example transaction', () => {
    const parsed = CreateTransactionSchema.safeParse({
      clientMutationId: crypto.randomUUID(),
      siteId: 'site_1',
      type: 'paid',
      amountPaise: 100_000,
      mode: 'cash',
      txnDate: '2026-12-30',
      categoryId: 'cat_fuel',
      headId: 'hd_petrol',
      details: 'CG07AB1234',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('salary view helpers', () => {
  it('filters waiting courier jobs strictly to unconfirmed or undeposited active jobs and flags 2-day overdue deposits', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const twoDaysAgo = now - 2 * 24 * 60 * 60 * 1000 - 1_000;
    const jobs = [
      { id: '1', courierConfirmedAt: null, courierDepositedAt: null, cancelledAt: null },
      { id: '2', courierConfirmedAt: twoDaysAgo, courierDepositedAt: null, cancelledAt: null },
      { id: '3', courierConfirmedAt: twoDaysAgo, courierDepositedAt: now - 1000, cancelledAt: null },
      { id: '4', courierConfirmedAt: null, courierDepositedAt: null, cancelledAt: now - 500 },
    ];
    expect(getWaitingCourierJobs(jobs).map((j) => j.id)).toEqual(['1', '2']);
    expect(isSalaryJobOverdueDeposit(jobs[0]!, now)).toBe(false);
    expect(isSalaryJobOverdueDeposit(jobs[1]!, now)).toBe(true);
    expect(isSalaryJobOverdueDeposit(jobs[2]!, now)).toBe(false);
    expect(formatPayMonth('2026-12', 'en')).toBe('Dec 2026');
    expect(formatPayMonth('2026-12', 'hi')).toBe('दिसंबर 2026');
    expect(formatSalaryMethodLabel('recovery', null, STRINGS.en)).toBe(STRINGS.en.salaryKindRecovery);
    expect(formatSalaryMethodLabel('direct_bank', null, STRINGS.en)).toBe(STRINGS.en.salaryMethodDirectBank);
    expect(formatSalaryMethodLabel('cash_courier', 'Ramesh', STRINGS.en)).toBe(
      `${STRINGS.en.salaryMethodCourier} (Ramesh)`
    );
  });
});
