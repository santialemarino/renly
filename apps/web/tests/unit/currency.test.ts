import { describe, expect, it } from 'vitest';

import { formatAmount, formatUnitPrice } from '@/lib/i18n/currency';

describe('formatAmount', () => {
  it('defaults to 2 fraction digits without a currency', () => {
    expect(formatAmount('1234.5', 'en')).toBe('1,234.5');
    expect(formatAmount('1234.567', 'en')).toBe('1,234.57');
  });

  it('uses ISO 4217 sub-unit precision when a currency is given', () => {
    expect(formatAmount('1234.567', 'en', 'USD')).toBe('1,234.57'); // 2 digits
    expect(formatAmount('1234.567', 'en', 'JPY')).toBe('1,235'); // 0 digits
    expect(formatAmount('1234.567', 'en', 'BHD')).toBe('1,234.567'); // 3 digits
  });

  it('strips .00 for whole numbers regardless of currency', () => {
    expect(formatAmount('1000', 'en', 'USD')).toBe('1,000');
  });

  it('applies the locale separators', () => {
    expect(formatAmount('1234.5', 'es', 'USD')).toBe('1.234,5');
  });

  it('returns the raw input for a non-numeric string', () => {
    expect(formatAmount('abc', 'en')).toBe('abc');
  });

  it('passes an empty or blank string through instead of rendering "0"', () => {
    // Number('') is 0 (not NaN), so without the guard an empty amount would render "0".
    expect(formatAmount('', 'en')).toBe('');
    expect(formatAmount('   ', 'en')).toBe('   ');
  });
});

// The figures are the unit prices data912 gave on 2026-12-25, per unit of face value.
describe('formatUnitPrice', () => {
  it('keeps the digits of a price under a cent', () => {
    expect(formatUnitPrice(0.008774, 'en', 'USD')).toBe('0.008774');
    expect(formatUnitPrice(0.000959, 'en', 'USD')).toBe('0.000959');
  });

  it('shows five significant digits of a small price', () => {
    expect(formatUnitPrice(0.533594, 'en', 'USD')).toBe('0.53359');
    expect(formatUnitPrice(1.5918, 'es', 'ARS')).toBe('1,5918');
  });

  it('shows a larger price with the decimals of its currency', () => {
    expect(formatUnitPrice(187.339996, 'en', 'USD')).toBe('187.34');
    expect(formatUnitPrice(26600.456, 'en', 'ARS')).toBe('26,600.46');
    expect(formatUnitPrice(26600.456, 'en', 'JPY')).toBe('26,600');
  });

  it('shows zero as zero', () => {
    expect(formatUnitPrice(0, 'en', 'USD')).toBe('0');
  });
});
