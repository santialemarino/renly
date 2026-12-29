import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { SnapshotsGrid } from '@/app/(protected)/snapshots/_components/snapshots-grid';
import type { SnapshotGridResponse } from '@/lib/api/snapshots';
import type { ListEmptyKind } from '@/lib/list-empty';
import en from '../../translations/en.json';

/*
 * Why the snapshots grid is empty. An investment left out for lack of an exchange rate exists, so a grid
 * emptied that way must never say there is nothing yet, nor that nothing matches.
 */

// Its form module reaches server-only code, and no test here opens it.
vi.mock('@/app/(protected)/snapshots/_components/snapshot-form-dialog', () => ({
  SnapshotFormDialog: () => null,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/snapshots',
  useSearchParams: () => new URLSearchParams(),
}));

const LEFT_OUT = { investmentId: 1, name: 'Bond', baseCurrency: 'XYZ' };

function renderGrid(
  skippedInvestments: SnapshotGridResponse['skippedInvestments'],
  kind: ListEmptyKind,
) {
  const grid: SnapshotGridResponse = {
    rows: [],
    columns: [],
    interval: 'monthly',
    sections: [],
    skippedInvestments,
  };
  return render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <SnapshotsGrid grid={grid} currency="USD" emptyKind={kind} />
    </NextIntlClientProvider>,
  );
}

describe('the empty snapshots grid', () => {
  it('sends a user with no investments to add one', () => {
    renderGrid([], 'none');
    expect(screen.getByText(en.snapshots.grid.emptyTitle)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.snapshots.grid.emptyAction })).toHaveAttribute(
      'href',
      '/investments',
    );
  });

  it.each(['pastEnd', 'filtered'] as const)(
    'says the investments cannot be converted when all were left out (%s)',
    (kind) => {
      renderGrid([LEFT_OUT], kind);
      expect(screen.getByText(en.snapshots.grid.unconvertedTitle)).toBeInTheDocument();
      expect(screen.queryByText(en.snapshots.grid.emptyTitle)).not.toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    },
  );
});
