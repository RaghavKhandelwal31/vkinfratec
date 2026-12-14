import { describe, expect, it } from 'vitest';
import { formatINR, paiseToRupeesInput, rupeesToPaise, todayIST } from '../src/shared/money';
import { CreateTransactionSchema, LoginSchema, PhoneSchema } from '../src/shared/schemas';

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
