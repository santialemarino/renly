import { beforeEach, describe, expect, it, vi } from 'vitest';

import { readAccountsProvenance, readAccountsProvenanceByScope } from '@/designs/provenance-reads';

/*
 * The one read the preview adds. Off, it must not be made; on, it must cover every account the cash
 * total counts, because the summary speaks for that total.
 */

const state = vi.hoisted(() => ({ active: false }));
const getAccounts = vi.hoisted(() => vi.fn());

vi.mock('server-only', () => ({}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  cache: (read: unknown) => read,
}));
vi.mock('@/lib/design-preview', () => ({ isDesignActive: async () => state.active }));
vi.mock('@/lib/api/accounts', () => ({ getAccounts }));
vi.mock('@/lib/utils/dates', async (original) => ({
  ...(await original<typeof import('@/lib/utils/dates')>()),
  todayInTimezone: () => '2026-12-26',
}));

const CHECKED = { lastReconciledDate: '2026-12-20' };

beforeEach(() => {
  state.active = true;
  getAccounts.mockReset().mockResolvedValue([CHECKED, { lastReconciledDate: null }]);
});

describe('readAccountsProvenance', () => {
  it('reads nothing while no design is on screen', async () => {
    state.active = false;
    expect(await readAccountsProvenance()).toBeNull();
    expect(getAccounts).not.toHaveBeenCalled();
  });

  it('covers the archived accounts and the pots’ too, as the cash total does', async () => {
    expect(await readAccountsProvenance()).toMatchObject({ checked: 1, estimated: 1, unknown: 0 });
    expect(getAccounts).toHaveBeenCalledExactlyOnceWith({ scope: 'all', showArchived: true });
  });

  it('never looks fully checked when the list may have been cut off', async () => {
    getAccounts.mockResolvedValue(Array.from({ length: 500 }, () => CHECKED));
    expect(await readAccountsProvenance()).toMatchObject({ checked: 500, unknown: 1 });
    getAccounts.mockResolvedValue(Array.from({ length: 499 }, () => CHECKED));
    expect(await readAccountsProvenance()).toMatchObject({ checked: 499, unknown: 0 });
  });

  it('is null when the read fails', async () => {
    getAccounts.mockRejectedValue(new Error('down'));
    expect(await readAccountsProvenance()).toBeNull();
  });
});

describe('readAccountsProvenanceByScope', () => {
  it('keeps the pots’ accounts apart from the reader’s own', async () => {
    getAccounts.mockResolvedValue([
      { ...CHECKED, scope: 'private' },
      { lastReconciledDate: null, scope: 'shared' },
    ]);
    expect(await readAccountsProvenanceByScope()).toMatchObject({
      yours: { checked: 1, estimated: 0 },
      shared: { checked: 0, estimated: 1 },
    });
  });

  it('speaks fully for neither half of a list that was cut off', async () => {
    getAccounts.mockResolvedValue(
      Array.from({ length: 500 }, () => ({ ...CHECKED, scope: 'private' })),
    );
    expect(await readAccountsProvenanceByScope()).toMatchObject({
      yours: { unknown: 1 },
      shared: { unknown: 1 },
    });
  });
});
