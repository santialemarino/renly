import type { PaymentsCalendarItem } from '@/lib/api/payments-calendar';
import { moneyProduct } from '@/lib/money';

// Whole cents, so a sum is exact. An amount the API sent is always a decimal.
const toCents = (amount: string) => BigInt((moneyProduct(amount, 1) ?? '0').replace('.', ''));
const fromCents = (cents: bigint) => moneyProduct(String(cents), '0.01') ?? '0.00';

export interface CurrencyTotal {
  currency: string;
  // A decimal string, like the amounts it adds up.
  amount: string;
}

// One currency each, never across: a row whose rate is missing keeps its own, and so does its total.
function totalsByCurrency(items: PaymentsCalendarItem[], displayCurrency?: string) {
  const cents = new Map<string, bigint>();
  for (const item of items) {
    const isConverted = item.convertedAmount !== null && displayCurrency !== undefined;
    const currency = isConverted ? displayCurrency : item.currency;
    const amount = (isConverted && item.convertedAmount) || item.amount;
    cents.set(currency, (cents.get(currency) ?? 0n) + toCents(amount));
  }
  return [...cents].map(
    ([currency, total]): CurrencyTotal => ({ currency, amount: fromCents(total) }),
  );
}

/*
 * What a month of payments adds up to, from the rows already on the page. A card's due and the plans
 * charged to that card are kept apart, because the statement already holds them: adding both would count
 * the same money twice.
 */
export function summarizeCalendar(items: PaymentsCalendarItem[], displayCurrency?: string) {
  const pending = items.filter(({ isPaid }) => !isPaid);
  const commitments = pending.filter(({ type }) => type !== 'card_due');
  return {
    totals: {
      commitments: totalsByCurrency(commitments, displayCurrency),
      cardDues: totalsByCurrency(
        pending.filter(({ type }) => type === 'card_due'),
        displayCurrency,
      ),
      paid: totalsByCurrency(
        items.filter(({ isPaid }) => isPaid),
        displayCurrency,
      ),
    },
    hasCardCharges: commitments.some(({ creditCardId }) => creditCardId !== null),
    marks: items.map(({ date, type, isPaid }) => ({
      day: Number(date.slice(8, 10)),
      kind: isPaid
        ? ('paid' as const)
        : type === 'card_due'
          ? ('card' as const)
          : ('plan' as const),
    })),
  };
}
