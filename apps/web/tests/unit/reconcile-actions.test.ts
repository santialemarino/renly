import { beforeEach, describe, expect, it, vi } from 'vitest';

import { reconcileAccount } from '@/app/(protected)/accounts/account-actions';
import { createOrReplaceReconciliation } from '@/app/(protected)/credit-cards/credit-card-actions';

/*
 * What a reconcile dialog may show after saving is what the API recorded. A save whose answer cannot be
 * read is still a save: it says so, with no figures.
 */

const authenticatedFetch = vi.hoisted(() => vi.fn());

vi.mock('server-only', () => ({}));
vi.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch }));
vi.mock('@/lib/i18n/api-errors-server', () => ({
  isRefusal: () => true,
  localizedApiError: async () => 'refused',
}));
vi.mock('@/lib/i18n/formatters-server', () => ({ getFormatters: async () => ({}) }));

const SAVED = {
  as_of_date: '2026-12-20',
  period_end: '2026-12-20',
  currency: 'ARS',
  computed_balance: '100.10',
  statement_balance: '100.40',
  difference: '0.30',
};
const FIGURES = { computedBalance: '100.10', statementBalance: '100.40', difference: '0.30' };

const actions = {
  account: () => reconcileAccount(1, { asOfDate: '2026-12-20', statementBalance: '100.4' }),
  card: () =>
    createOrReplaceReconciliation(1, {
      currency: 'ARS',
      periodStart: '2026-11-21',
      periodEnd: '2026-12-20',
      statementBalance: '100.4',
    }),
};

beforeEach(() => authenticatedFetch.mockReset());

describe.each(Object.entries(actions))('reconciling (%s)', (_name, save) => {
  it('answers with the figures the API recorded', async () => {
    authenticatedFetch.mockResolvedValue(Response.json(SAVED, { status: 201 }));
    expect(await save()).toMatchObject({ ok: true, saved: FIGURES });
  });

  it('is still saved, with no figures, when the answer cannot be read', async () => {
    authenticatedFetch.mockResolvedValue(new Response('<html>', { status: 201 }));
    expect(await save()).toEqual({ ok: true, saved: null });
  });

  it('passes a refusal on', async () => {
    authenticatedFetch.mockResolvedValue(new Response(null, { status: 409 }));
    expect(await save()).toMatchObject({ ok: false });
  });
});
