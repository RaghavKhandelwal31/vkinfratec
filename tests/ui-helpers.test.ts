import { describe, expect, it } from 'vitest';
import { isValidFourDigitPin, sanitizeFourDigitPinInput } from '../src/client/lib/uiHelpers';

describe('PIN dialog input helpers', () => {
  it('strips non-digits, truncates to 4 digits, and validates exact 4-digit PINs', () => {
    expect(sanitizeFourDigitPinInput('12a34b56')).toBe('1234');
    expect(sanitizeFourDigitPinInput('0 9-8*7')).toBe('0987');
    expect(isValidFourDigitPin('123')).toBe(false);
    expect(isValidFourDigitPin('12345')).toBe(false);
    expect(isValidFourDigitPin('1234')).toBe(true);
  });
});
