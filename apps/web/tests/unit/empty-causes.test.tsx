import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { InvestorDashboardEvolution } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-evolution';
import { InvestorDashboardSummaryTable } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-summary-table';
import en from '../../translations/en.json';

// The investor dashboard with nothing to draw says which of three things is missing.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/investor-dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

const CHART = en.investorDashboard.chart;
const ARCHIVED = en.common.allInvestmentsArchived;

const show = (ui: React.ReactElement) =>
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {ui}
    </NextIntlClientProvider>,
  );
const chart = (hasInvestments: boolean, allArchived: boolean) =>
  show(
    <InvestorDashboardEvolution
      evolution={{ points: [], currency: 'USD', skippedInvestments: [] }}
      emptyKind="none"
      hasInvestments={hasInvestments}
      allArchived={allArchived}
    />,
  );

describe('the evolution card', () => {
  it('asks for an investment when there is none', () => {
    chart(false, false);
    expect(screen.getByText(CHART.emptyDescription)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/investments');
  });

  it('asks for a snapshot when there are investments', () => {
    chart(true, false);
    expect(screen.getByText(CHART.noSnapshotsDescription)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/snapshots');
  });

  it('says so when every investment is archived, and shows them', () => {
    chart(false, true);
    expect(screen.getByText(ARCHIVED.title)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/investments?show_archived=true');
  });
});

it('the summary table does not say there are none when they are archived', () => {
  show(
    <InvestorDashboardSummaryTable
      summary={{ items: [], skippedInvestments: [] }}
      emptyKind="none"
      allArchived
    />,
  );
  expect(screen.getByText(ARCHIVED.title)).toBeInTheDocument();
  expect(screen.queryByText(en.investorDashboard.investmentsTable.emptyTitle)).toBeNull();
});
