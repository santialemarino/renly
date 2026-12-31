import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { AccountLedgerTable } from '@/app/(protected)/accounts/[id]/_components/account-ledger-table';
import { ExpensesDataTable } from '@/app/(protected)/expenses/_components/expenses-data-table';
import { IncomeDataTable } from '@/app/(protected)/income/_components/income-data-table';
import { InvestmentsDataTable } from '@/app/(protected)/investments/_components/investments-data-table';
import en from '../../translations/en.json';

/*
 * The row count under a paged list with no rows on screen. A list with none at all says so in its card,
 * and "0 expenses" under it would say it twice. Past the last page the count and the page links stay,
 * because they are the way back.
 */

// Their form modules reach server-only code, and no test here opens them.
vi.mock('@/app/(protected)/_components/expense-form-dialog', () => ({
  ExpenseFormDialog: () => null,
}));
vi.mock('@/app/(protected)/_components/linked-plan-amount-mismatch-dialog', () => ({
  LinkedPlanAmountMismatchDialog: () => null,
}));
vi.mock('@/app/(protected)/_components/income-form-dialog', () => ({
  IncomeFormDialog: () => null,
}));
vi.mock('@/app/(protected)/expenses/_components/expense-delete-dialog', () => ({
  ExpenseDeleteDialog: () => null,
}));
vi.mock('@/app/(protected)/income/_components/income-delete-dialog', () => ({
  IncomeDeleteDialog: () => null,
}));
vi.mock('@/app/(protected)/investments/_components/investment-archive-form-dialog', () => ({
  InvestmentArchiveFormDialog: () => null,
}));
vi.mock('@/app/(protected)/investments/_components/investment-delete-dialog', () => ({
  InvestmentDeleteDialog: () => null,
}));
vi.mock('@/app/(protected)/investments/_components/investment-form-dialog', () => ({
  InvestmentFormDialog: () => null,
}));
vi.mock('@/app/(protected)/investments/investments-actions', () => ({
  unarchiveInvestment: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/things',
  useSearchParams: () => new URLSearchParams(),
}));

type EmptyPage = (total: number) => ReactNode;

const page = (total: number) => ({
  items: [],
  total,
  page: 9,
  pageSize: 25,
  sections: [],
  displayCurrency: null,
  skippedCurrencies: [],
});
const kind = (total: number) => (total > 0 ? 'pastEnd' : 'none');

const TABLES: [string, { total: string }, EmptyPage][] = [
  [
    'expenses',
    en.expenses.table,
    (total) => <ExpensesDataTable data={page(total)} emptyKind={kind(total)} />,
  ],
  [
    'income',
    en.income.table,
    (total) => <IncomeDataTable data={page(total)} emptyKind={kind(total)} />,
  ],
  [
    'investments',
    en.investments.table,
    (total) => <InvestmentsDataTable data={page(total)} collections={[]} emptyKind={kind(total)} />,
  ],
  [
    'account ledger',
    en.accounts.ledger.table,
    (total) => (
      <AccountLedgerTable
        accountId={7}
        data={{ ...page(total), currency: 'ARS' }}
        filtered={false}
        emptyKind={kind(total)}
      />
    ),
  ],
];

// The words of a count message, whatever its plural form: "{total, plural, … other {# expenses}}".
const noun = (message: string) => message.match(/([a-z]+)\s*\}*$/i)?.[1] ?? '';

describe.each(TABLES)('the %s count', (_, messages, table) => {
  const renderAt = (total: number) =>
    render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        {table(total)}
      </NextIntlClientProvider>,
    );
  const count = (total: number) =>
    screen.queryByText(new RegExp(`^${total} ${noun(messages.total)}$`));

  it('is left out when the list holds nothing', () => {
    renderAt(0);
    expect(count(0)).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('stays past the last page, with the links back', () => {
    renderAt(60);
    expect(count(60)).toBeInTheDocument();
    expect(screen.getByRole('navigation')).toBeInTheDocument();
  });
});
