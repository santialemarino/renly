import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { InstallmentsTable } from '@/app/(protected)/installments/_components/installments-table';
import { InstallmentsToolbar } from '@/app/(protected)/installments/_components/installments-toolbar';
import { getAccounts } from '@/lib/api/accounts';
import { getSupportedCurrencies } from '@/lib/api/exchange-rates';
import { getInstallments, type InstallmentSortField } from '@/lib/api/installments';
import { getPageSettings, getSettings } from '@/lib/api/settings';
import type { SortOrder } from '@/lib/api/types';
import { hasActiveListFilters, isListBlank, resolveListEmptyKind } from '@/lib/list-empty';
import { resolveActiveCurrency } from '@/lib/stores/currency-store';
import { generatePageMetadata } from '@/lib/utils/page-metadata';

export async function generateMetadata() {
  return await generatePageMetadata('installments');
}

interface InstallmentsPageProps {
  searchParams: Promise<{
    search?: string;
    sort_by?: string;
    sort_order?: string;
    show_archived?: string;
  }>;
}

export default async function InstallmentsPage({ searchParams }: InstallmentsPageProps) {
  const t = await getTranslations('installments');
  const params = await searchParams;
  const cookieStore = await cookies();

  const settingsRead = getSettings().catch(() => null);
  // All at once, bar one: the list waits only for the settings it is priced in (request-memoized,
  // shared with the layout on a full load); the pickers' reads start at once.
  const [{ settings, creditCards }, supportedCurrencies, accounts, installments] =
    await Promise.all([
      getPageSettings(),
      // Entry forms restrict their currency picker to the convertible set; on a fetch error the
      // picker degrades to the full list and the API's 422 still guards.
      getSupportedCurrencies().catch(() => undefined),
      /*
       * Accounts for the plan's optional default funding account (empty on error → the field hides
       * itself). Archived ones are included so a stored default that has since been archived still
       * renders by name instead of a blank picker; the picker only ever OFFERS active accounts.
       */
      getAccounts({ showArchived: true }).catch(() => []),
      settingsRead.then((pageSettings) =>
        getInstallments({
          search: params.search,
          sortBy: params.sort_by as InstallmentSortField | undefined,
          sortOrder: params.sort_order as SortOrder | undefined,
          showArchived: params.show_archived === 'true',
          currency: resolveActiveCurrency(cookieStore, pageSettings),
        }),
      ),
    ]);
  const preferredCurrencies = settings?.preferredCurrencies ?? undefined;
  const currency = resolveActiveCurrency(cookieStore, settings);

  const emptyKind = resolveListEmptyKind({
    total: installments.length,
    hasActiveFilters: hasActiveListFilters(params),
    showArchived: params.show_archived === 'true',
  });

  return (
    <div className="flex flex-col flex-1 p-8 gap-y-4">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <InstallmentsToolbar
        blank={isListBlank(emptyKind)}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        creditCards={creditCards}
        accounts={accounts}
      />
      <InstallmentsTable
        installments={installments}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        creditCards={creditCards}
        accounts={accounts}
        activeCurrency={currency}
        emptyKind={emptyKind}
      />
    </div>
  );
}
