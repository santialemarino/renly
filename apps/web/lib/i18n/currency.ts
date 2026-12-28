import cc from 'currency-codes';

import { formatValue } from '@/lib/i18n/format';

// Formats a numeric string for display (thousand separators, strips .00 for integers). When `currency` is provided, uses ISO 4217 sub-unit precision (JPY/KRW → 0 decimals; BHD/IQD/KWD/OMR/JOD → 3; everything else → 2). Without a currency, falls back to 2 decimals.
export function formatAmount(value: string, locale?: string, currency?: string): string {
  // Pass an empty/blank input straight through — Number('') is 0 (not NaN), which would otherwise render a spurious "0".
  if (!value.trim()) return value;
  const num = Number(value);
  if (isNaN(num)) return value;
  const digits = currency ? (cc.code(currency)?.digits ?? 2) : 2;
  return formatValue(num, { locale, maxDecimals: digits });
}

// The API keeps six decimals of a unit price, and five significant digits tell two prices apart.
const UNIT_PRICE_MAX_DECIMALS = 6;
const UNIT_PRICE_SIGNIFICANT_DIGITS = 5;

// Formats the price of ONE unit. A bond is priced per unit of face value, often under a cent, where the currency's own decimals would show 0.01 or 0. Small prices get more decimals; a price in the hundreds or more reads like any amount.
export function formatUnitPrice(value: number, locale?: string, currency?: string): string {
  const digits = currency ? (cc.code(currency)?.digits ?? 2) : 2;
  const magnitude = value === 0 ? 0 : Math.floor(Math.log10(Math.abs(value)));
  const significant = UNIT_PRICE_SIGNIFICANT_DIGITS - 1 - magnitude;
  return formatValue(value, {
    locale,
    maxDecimals: Math.max(digits, Math.min(significant, UNIT_PRICE_MAX_DECIMALS)),
  });
}
