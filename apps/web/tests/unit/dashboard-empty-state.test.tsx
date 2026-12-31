import { fireEvent, render, screen } from '@testing-library/react';
import { Wallet } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DashboardEmptyState } from '@/app/(protected)/_components/dashboard-empty-state';
import { InvestorDashboardSummaryTable } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-summary-table';
import type { InvestmentsSummaryResponse } from '@/lib/api/metrics';
import { resolveDashboardEmptyKind, type DashboardEmptyKind } from '@/lib/dashboard-empty';
import en from '../../translations/en.json';

/*
 * An empty dashboard panel names its cause: "add something" is only for a reader who has nothing, and a
 * period or a filter gets the button that undoes it.
 */

const push = vi.fn();
let query = '';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/investor-dashboard',
  useSearchParams: () => new URLSearchParams(query),
}));

const COPY = en.common.dashboardEmpty;
const SHOW_ALL = 'dashboard-empty-show-all';

beforeEach(() => {
  push.mockClear();
  query = '';
});

function renderKind(kind: DashboardEmptyKind) {
  return render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <DashboardEmptyState kind={kind} minHeight={200} icon={Wallet} title="No things yet" />
    </NextIntlClientProvider>,
  );
}

describe('resolveDashboardEmptyKind', () => {
  it.each([
    [{}, 'none'],
    [{ hasPeriod: true }, 'period'],
    [{ hasPeriod: true, isFiltered: true }, 'filtered'],
    [{ hasPeriod: true, isFiltered: true, isUnconverted: true }, 'unconverted'],
  ] as const)('%j is %s', (facts, kind) => {
    expect(resolveDashboardEmptyKind(facts)).toBe(kind);
  });
});

describe('DashboardEmptyState', () => {
  it('shows the panel’s own card when there is nothing yet', () => {
    renderKind('none');
    expect(screen.getByText('No things yet')).toBeInTheDocument();
    expect(screen.queryByTestId(SHOW_ALL)).toBeNull();
  });

  it('drops only the period, and stays where it is on the page', () => {
    query = 'category=stocks&period=3m&start_date=2026-01-01&end_date=2026-02-01';
    renderKind('period');
    expect(screen.getByText(COPY.period.title)).toBeInTheDocument();
    expect(screen.queryByText('No things yet')).toBeNull();
    fireEvent.click(screen.getByTestId(SHOW_ALL));
    expect(push).toHaveBeenCalledExactlyOnceWith('/investor-dashboard?category=stocks', {
      scroll: false,
    });
  });

  it('drops only the filter', () => {
    query = 'category=stocks&period=3m';
    renderKind('filtered');
    expect(screen.getByText(COPY.filtered.title)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(SHOW_ALL));
    expect(push).toHaveBeenCalledExactlyOnceWith('/investor-dashboard?period=3m', {
      scroll: false,
    });
  });

  it('blames the missing rate, with nothing to undo', () => {
    renderKind('unconverted');
    expect(screen.getByText(COPY.unconverted.title)).toBeInTheDocument();
    expect(screen.queryByTestId(SHOW_ALL)).toBeNull();
  });
});

describe('the investments table with "Hide inactive" on', () => {
  const summary: InvestmentsSummaryResponse = {
    items: [
      {
        investmentId: 1,
        name: 'Quiet fund',
        category: 'stocks',
        currentValue: 10,
        investedCapital: 10,
        absoluteGain: 0,
        monthChangePct: 0,
        hasSnapshotsInPeriod: false,
      },
    ],
    skippedInvestments: [],
  } as unknown as InvestmentsSummaryResponse;

  it('blames the period when it hides every row, and brings them back', () => {
    render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <InvestorDashboardSummaryTable summary={summary} emptyKind="none" />
      </NextIntlClientProvider>,
    );
    fireEvent.click(
      screen.getByRole('button', { name: en.investorDashboard.investmentsTable.hideInactive }),
    );
    expect(screen.queryByText('Quiet fund')).toBeNull();
    expect(screen.queryByText(en.investorDashboard.investmentsTable.emptyTitle)).toBeNull();
    expect(screen.getByText(COPY.period.title)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId(SHOW_ALL));
    expect(screen.getByText('Quiet fund')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('clears the filter on the first click when a filter left no rows at all', () => {
    const table = (props: React.ComponentProps<typeof InvestorDashboardSummaryTable>) => (
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <InvestorDashboardSummaryTable {...props} />
      </NextIntlClientProvider>
    );
    const { rerender } = render(table({ summary, emptyKind: 'none' }));
    fireEvent.click(
      screen.getByRole('button', { name: en.investorDashboard.investmentsTable.hideInactive }),
    );
    query = 'collection_id=1';
    rerender(table({ summary: { ...summary, items: [] }, emptyKind: 'filtered' }));

    fireEvent.click(screen.getByTestId(SHOW_ALL));
    expect(push).toHaveBeenCalledWith('/investor-dashboard', { scroll: false });
  });
});
