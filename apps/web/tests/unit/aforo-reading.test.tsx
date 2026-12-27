import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { NetWorthHero } from '@/designs/aforo/slots/net-worth-hero';
import { ReconcileMoment } from '@/designs/aforo/slots/reconcile-moment';
import {
  accountProvenance,
  summarizeProvenance,
  type ProvenanceByScope,
} from '@/designs/provenance';
import type { DashboardOverview } from '@/lib/api/dashboard';
import en from '../../translations/en.json';
import es from '../../translations/es.json';

// What Aforo's two staffs say in print: the numbers on them, the unit they count in, and the names beside.
vi.mock('@repo/ui/components', () => {
  const pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return { Button: pass, Dialog: pass, DialogContent: pass, DialogHeader: pass, DialogTitle: pass };
});

class Observer {
  observe() {}
  disconnect() {}
}
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
});
afterAll(() => vi.unstubAllGlobals());

const overviewOf = (figures: Partial<DashboardOverview>) =>
  ({
    netWorth: 0,
    netWorthChange: null,
    netWorthChangePct: null,
    privateNetWorth: 0,
    sharedNetWorth: 0,
    hasShared: false,
    undividedPots: [],
    investmentTotal: 0,
    investmentGain: 0,
    investmentGainPct: null,
    cashTotal: 0,
    creditCardBalance: 0,
    sharedReceivable: 0,
    sharedPayable: 0,
    currency: 'ARS',
    ...figures,
  }) as unknown as DashboardOverview;

const inLocale = (locale: 'en' | 'es', children: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale={locale} messages={{ en, es }[locale]} timeZone="UTC">
      {children}
    </NextIntlClientProvider>,
  );

const renderHero = (
  figures: Partial<DashboardOverview>,
  locale: 'en' | 'es' = 'en',
  provenanceByScope: ProvenanceByScope | null = null,
) =>
  inLocale(
    locale,
    <NetWorthHero
      overview={overviewOf(figures)}
      netCashFlow={0}
      provenance={null}
      provenanceByScope={provenanceByScope}
      warnings={null}
      notes={null}
    />,
  );

const staffTexts = () =>
  [...document.querySelectorAll('.af-staff > span')].map(({ textContent }) => textContent);
const unit = () => screen.queryByTestId('aforo-staff-unit');

describe('aforo: the staff of the net worth', () => {
  it.each([
    [900, null],
    [12_000, 'Scale in thousands of ARS'],
    [999_000, 'Scale in thousands of ARS'],
    [1_200_000, 'Scale in thousands of ARS'],
    [206_801_887.72, 'Scale in millions of ARS'],
    [1_500_000_000, 'Scale in millions of ARS'],
  ])('writes %d in whole numbers and names their unit', (total, name) => {
    renderHero({ netWorth: total, cashTotal: total });
    expect(staffTexts().length).toBeGreaterThan(2);
    for (const text of staffTexts()) expect(text).toMatch(/^[\d,.]+$/);
    expect(unit()?.textContent ?? null).toBe(name);
    // Read aloud too: the staff itself is hidden from a screen reader.
    expect(unit()?.closest('[aria-hidden]') ?? null).toBeNull();
  });

  it('names nothing with nothing to measure, and keeps the unit of a level under zero', () => {
    const { unmount } = renderHero({});
    expect(staffTexts()).toEqual([]);
    expect(unit()).toBeNull();
    unmount();

    renderHero({ netWorth: -750_000, cashTotal: 1_200_000, creditCardBalance: 1_950_000 });
    expect(staffTexts().length).toBeGreaterThan(0);
    for (const text of staffTexts()) expect(text).toMatch(/^[\d,.]+$/);
    expect(unit()!.textContent).toBe('Scale in millions of ARS');
  });

  it('says it in Spanish, and without a currency when nothing is converted', () => {
    const { unmount } = renderHero({ netWorth: 5e6, cashTotal: 5e6 }, 'es');
    expect(unit()!.textContent).toBe('Escala en millones de ARS');
    unmount();
    renderHero({ netWorth: 5e4, cashTotal: 5e4, currency: null }, 'es');
    expect(unit()!.textContent).toBe('Escala en miles');
  });
});

describe('aforo: the debt under the zero', () => {
  const note = () => document.querySelector('.af-parts [data-owed] small')?.textContent ?? null;
  const height = () =>
    parseFloat(document.querySelector<HTMLElement>('.af-column [data-part="owed"]')!.style.height);

  it.each([
    // Even a hundred times larger it could not be seen: no factor is true of what is drawn.
    [206_000_000, 20_000, 'not to scale'],
    [206_000_000, 883_583, '×20, not to scale'],
    [2_000_000, 3_000_000, null],
  ])('of %d less %d says how it is drawn', (cashTotal, creditCardBalance, name) => {
    renderHero({ netWorth: cashTotal - creditCardBalance, cashTotal, creditCardBalance });
    expect(note()).toBe(name);
    expect(height()).toBeGreaterThanOrEqual(4);
  });
});

describe('aforo: the two halves of the net worth', () => {
  const summary = (...dates: (string | null)[]) =>
    summarizeProvenance(
      dates.map((lastReconciledDate) => accountProvenance({ lastReconciledDate }, '2026-12-26')),
    );
  const read = summary('2026-12-20');
  const calculated = summary('2026-12-20', '2026-10-01');
  const marked = () =>
    ['Yours', 'Shared'].filter((name) => {
      const row = screen.getByText(name).closest('div')!;
      const hasDot = row.querySelector('.af-dot[data-reading="calculated"]') !== null;
      expect(row.textContent!.includes('calculated')).toBe(hasDot);
      return hasDot;
    });

  it.each([
    [{ yours: calculated, shared: read }, ['Yours']],
    [{ yours: read, shared: calculated }, ['Shared']],
    [{ yours: read, shared: read }, []],
    [null, []],
  ])('marks the one that is calculated (%#)', (scopes, names) => {
    renderHero({ netWorth: 9e6, cashTotal: 9e6, hasShared: true }, 'en', scopes);
    expect(marked()).toEqual(names);
  });
});

describe('aforo: the staff of a reconciliation', () => {
  it.each([
    ['900.00', '850.00', null],
    ['1200000.00', '1100000.00', 'Escala en miles de ARS'],
    ['1500000000.00', '1430000000.00', 'Escala en millones de ARS'],
  ])('reads %s against %s and names the unit', (before, after, name) => {
    inLocale(
      'es',
      <ReconcileMoment
        kind="account"
        accountName="Caja"
        currencyCode="ARS"
        asOf="2026-12-20"
        before={before}
        after={after}
        difference={String(Number(after) - Number(before))}
        onDone={() => {}}
      />,
    );
    expect(staffTexts().length).toBeGreaterThan(1);
    for (const text of staffTexts()) expect(text).toMatch(/^[\d,.]+$/);
    expect(unit()?.textContent ?? null).toBe(name);
  });
});
