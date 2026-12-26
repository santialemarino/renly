import { describe, expect, it } from 'vitest';

import type { PaymentsCalendarItem } from '@/lib/api/payments-calendar';
import { summarizeCalendar } from '@/lib/utils/payments-calendar-summary';

const item = (over: Partial<PaymentsCalendarItem>): PaymentsCalendarItem => ({
  type: 'subscription',
  date: '2026-12-05',
  name: 'Plan',
  amount: '10.10',
  currency: 'USD',
  convertedAmount: null,
  paymentMethod: null,
  creditCardId: null,
  sourceId: 1,
  cuotaIndex: null,
  installmentsCount: null,
  recurrence: null,
  isPaid: false,
  linkedExpenseId: null,
  ...over,
});

describe('summarizeCalendar', () => {
  it('never adds two currencies', () => {
    const { totals } = summarizeCalendar(
      [
        item({ amount: '10.10' }),
        item({ amount: '20.20' }),
        item({ amount: '5', convertedAmount: '7000.5' }),
      ],
      'ARS',
    );
    expect(totals.commitments).toEqual([
      { currency: 'USD', amount: '30.30' },
      { currency: 'ARS', amount: '7000.50' },
    ]);
  });

  it('keeps card dues and what is paid out of the commitments', () => {
    const { totals, hasCardCharges, marks } = summarizeCalendar([
      item({ creditCardId: 3 }),
      item({ type: 'card_due', amount: '100', date: '2026-12-30' }),
      item({ type: 'obligation', amount: '8', isPaid: true }),
    ]);
    expect(totals.commitments).toEqual([{ currency: 'USD', amount: '10.10' }]);
    expect(totals.cardDues).toEqual([{ currency: 'USD', amount: '100.00' }]);
    expect(totals.paid).toEqual([{ currency: 'USD', amount: '8.00' }]);
    expect(hasCardCharges).toBe(true);
    expect(marks.map(({ day, kind }) => [day, kind])).toEqual([
      [5, 'plan'],
      [30, 'card'],
      [5, 'paid'],
    ]);
  });

  it('is empty for an empty month', () => {
    expect(summarizeCalendar([]).totals).toEqual({ commitments: [], cardDues: [], paid: [] });
  });
});
