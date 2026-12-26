import { render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { DashboardMetricCards } from '@/app/(protected)/dashboard/_components/dashboard-metric-cards';
import { DesignSlotsContext } from '@/designs/design-context';
import { accountProvenance, summarizeProvenance, type Provenance } from '@/designs/provenance';
import { NetWorthHero } from '@/designs/trazo/slots/net-worth-hero';
import type { DashboardOverview } from '@/lib/api/dashboard';
import en from '../../translations/en.json';

/*
 * The figures at the top of the dashboard, as today's cards and as the design that draws them its own
 * way. The page hands both its hints and warnings: what a total left out is said next to the total, in
 * either look.
 */
vi.mock('@repo/ui/components', async () => {
  const pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return { Card: pass, CardContent: pass, CardHeader: pass, CardTitle: pass };
});

const OVERVIEW: DashboardOverview = {
  netWorth: 1500,
  netWorthChange: null,
  netWorthChangePct: null,
  privateNetWorth: 1500,
  sharedNetWorth: 0,
  hasShared: false,
  hasHoldings: true,
  undividedPots: [],
  investmentTotal: 1000,
  investmentGain: 0,
  investmentGainPct: null,
  cashTotal: 700,
  creditCardBalance: 200,
  sharedReceivable: 0,
  sharedPayable: 0,
  totalIncome: 0,
  totalExpenses: 0,
  currency: 'ARS',
  skippedCurrencies: [],
} as unknown as DashboardOverview;

const TODAY = '2026-12-26';
const checked = accountProvenance({ lastReconciledDate: '2026-12-20' }, TODAY);
const never = accountProvenance({ lastReconciledDate: null }, TODAY);

function renderCards(
  design: 'current' | 'trazo',
  overview: Partial<DashboardOverview> = {},
  balances: Provenance[] = [checked],
  shared: Provenance[] = [],
) {
  return render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <DesignSlotsContext value={design === 'trazo' ? { netWorthHero: NetWorthHero } : null}>
        <DashboardMetricCards
          overview={{ ...OVERVIEW, ...overview }}
          provenance={summarizeProvenance([...balances, ...shared])}
          provenanceByScope={{
            yours: summarizeProvenance(balances),
            shared: summarizeProvenance(shared),
          }}
          currencyNote={<p>currency note</p>}
          fallbackWarning={<p>fallback warning</p>}
          accuracyNote={<p>accuracy note</p>}
          skippedWarning={<p>skipped warning</p>}
        />
      </DesignSlotsContext>
    </NextIntlClientProvider>,
  );
}

describe('DashboardMetricCards', () => {
  for (const design of ['current', 'trazo'] as const) {
    it(`shows every hint and warning the page hands it (${design})`, () => {
      renderCards(design);
      for (const text of [
        'currency note',
        'fallback warning',
        'accuracy note',
        'skipped warning',
      ]) {
        expect(screen.getByText(text)).toBeTruthy();
      }
    });
  }

  const row = (name: string) =>
    screen
      .getAllByText(name)
      .map((element) => element.closest('dl > div'))
      .find((element): element is HTMLElement => element !== null)!;

  it('takes the card balance away, and adds it when the cards are in credit', () => {
    const name = en.dashboard.cards.creditCardBalance;
    const { unmount } = renderCards('trazo');
    expect(row(name).querySelector('[data-money]')!.textContent).toBe('−200');
    expect(row(name).hasAttribute('data-owed')).toBe(true);
    unmount();

    renderCards('trazo', { creditCardBalance: -200, netWorth: 1900 });
    expect(row(name).querySelector('[data-money]')!.textContent).toBe('+200');
    expect(row(name).hasAttribute('data-owed')).toBe(false);
  });

  it('marks the same total the same way at both ends of the sheet', () => {
    const total = () => row(en.dashboard.cards.netWorth);
    const about = en.designPreview.trazo.hero.about;
    const { unmount } = renderCards('trazo', {}, [checked, never]);
    expect(within(screen.getByTestId('trazo-hero-figure')).getByText(about)).toBeTruthy();
    expect(within(total()).getByText(about)).toBeTruthy();
    unmount();

    renderCards('trazo', {}, [checked]);
    expect(within(screen.getByTestId('trazo-hero-figure')).queryByText(about)).toBeNull();
    expect(within(total()).queryByText(about)).toBeNull();
  });

  it('marks only the half of the split whose balances were not checked', () => {
    const { container } = renderCards('trazo', { hasShared: true }, [checked], [never]);
    const marks = [...container.querySelectorAll('.tz-hero-split dd')].map((half) =>
      Boolean(half.querySelector('.tz-mark-pen')),
    );
    expect(marks).toEqual([false, true]);
  });
});
