import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  loadLatestInstallment,
  updateInstallment,
} from '@/app/(protected)/installments/installment-actions';
import {
  loadLatestPaymentObligation,
  updatePaymentObligation,
} from '@/app/(protected)/payment-obligations/payment-obligation-actions';
import {
  archiveSubscription,
  loadLatestSubscription,
  updateSubscription,
} from '@/app/(protected)/subscriptions/subscription-actions';
import en from '../../translations/en.json';

/*
 * What an edit of a recurring plan sends and what it answers. The version goes out as the text the API
 * wrote: a trip through `Date` would drop the microseconds and every save would be refused.
 */

const authenticatedFetch = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => {
    const copy = en.apiErrors as Record<string, unknown>;
    return Object.assign((code: string) => copy[code], { has: (code: string) => code in copy });
  },
}));

const VERSION = '2026-03-01T10:00:00.123456Z';
const COMMON = { name: 'Netflix', amount: '10', currency: 'USD', paymentMethod: undefined };

const PLANS = [
  {
    path: '/subscriptions/7',
    update: () =>
      updateSubscription(
        7,
        { ...COMMON, billingCycle: 'monthly', nextBillingDate: '2026-03-10' } as never,
        VERSION,
      ),
    load: () => loadLatestSubscription(7),
  },
  {
    path: '/installments/7',
    update: () =>
      updateInstallment(
        7,
        {
          ...COMMON,
          hasInterest: false,
          installmentAmount: '10',
          installmentsCount: '12',
          currentInstallment: '3',
          startDate: '2026-03-10',
        } as never,
        VERSION,
      ),
    load: () => loadLatestInstallment(7),
  },
  {
    path: '/payment-obligations/7',
    update: () =>
      updatePaymentObligation(7, { ...COMMON, nextDueDate: '2026-03-10' } as never, VERSION),
    load: () => loadLatestPaymentObligation(7),
  },
];

const answer = (status: number, body: unknown) =>
  authenticatedFetch.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => authenticatedFetch.mockReset());

describe.each(PLANS)('editing $path', ({ path, update, load }) => {
  it('sends the version the form was filled from, to the microsecond', async () => {
    answer(200, {});
    expect(await update()).toEqual({ ok: true });
    const [url, init] = authenticatedFetch.mock.calls[0]!;
    expect(url).toBe(path);
    expect(init.body).toMatchObject({ name: 'Netflix', expected_updated_at: VERSION });
  });

  it('marks a version conflict, with the reason', async () => {
    answer(409, { detail: 'x', code: 'edit_conflict' });
    expect(await update()).toEqual({
      ok: false,
      conflictDetail: en.apiErrors.edit_conflict,
      editConflict: true,
    });
  });

  it('leaves any other refusal unmarked', async () => {
    answer(409, { detail: 'x', code: 'integrity_conflict' });
    expect(await update()).toEqual({
      ok: false,
      conflictDetail: en.apiErrors.integrity_conflict,
      editConflict: false,
    });
  });

  it('throws on a failure with no reason', async () => {
    answer(500, { detail: 'Internal server error.' });
    await expect(update()).rejects.toThrow();
  });

  it('loads the stored version with its own timestamp untouched, and null once it is gone', async () => {
    answer(200, { id: 7, name: 'Newer', updated_at: VERSION });
    expect(await load()).toMatchObject({ id: 7, name: 'Newer', updatedAt: VERSION });
    answer(404, { detail: 'x', code: 'not_found' });
    expect(await load()).toBeNull();
  });
});

// A quick action writes one field and decides nothing from the others, so it names no version.
it('archives without a version', async () => {
  answer(200, {});
  await archiveSubscription(7);
  expect(authenticatedFetch.mock.calls[0]![1].body).toEqual({ is_active: false });
});
