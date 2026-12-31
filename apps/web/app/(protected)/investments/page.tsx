import { getTranslations } from 'next-intl/server';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { InvestmentsDataTable } from '@/app/(protected)/investments/_components/investments-data-table';
import { InvestmentsToolbar } from '@/app/(protected)/investments/_components/investments-toolbar';
import { SampleInvestmentsTable } from '@/app/(protected)/investments/_components/sample-investments-table';
import { getCollections } from '@/lib/api/collections';
import { getSupportedCurrencies } from '@/lib/api/exchange-rates';
import { getGroups } from '@/lib/api/groups';
import { getInvestments } from '@/lib/api/investments';
import { getOnboardingStatus } from '@/lib/api/onboarding';
import { getSettings } from '@/lib/api/settings';
import { hasActiveListFilters, isListBlank, resolveListEmptyKind } from '@/lib/list-empty';
import { resolveListScope, resolvePageParam } from '@/lib/list-scope';
import { generatePageMetadata } from '@/lib/utils/page-metadata';

export async function generateMetadata() {
  return await generatePageMetadata('investments');
}

interface InvestmentsPageProps {
  searchParams: Promise<{
    search?: string;
    collection_ids?: string | string[];
    category?: string;
    page?: string;
    sort_by?: string;
    sort_order?: string;
    show_archived?: string;
    scope?: string;
  }>;
}

export default async function InvestmentsPage({ searchParams }: InvestmentsPageProps) {
  const t = await getTranslations('investments');
  const params = await searchParams;

  const collectionIdsRaw = params.collection_ids;
  const collectionIds = collectionIdsRaw
    ? (Array.isArray(collectionIdsRaw) ? collectionIdsRaw : [collectionIdsRaw])
        .map(Number)
        .filter(Boolean)
    : undefined;

  /*
   * The page always asks for `all` — grouped is the default view (X2) — while the endpoint's own
   * default stays `private`, which is what keeps the four other pages that read this list as a picker
   * showing only the caller's own holdings.
   */
  const scope = resolveListScope(params.scope);
  const hasActiveFilters = hasActiveListFilters({
    ...params,
    collection_ids: collectionIds?.map(String),
  });
  const showArchived = params.show_archived === 'true';

  const investmentsRead = getInvestments({
    scope,
    search: params.search,
    collectionIds,
    category: params.category,
    activeOnly: !showArchived,
    page: resolvePageParam(params.page),
    sortBy: params.sort_by as 'name' | 'category' | 'base_currency' | 'broker' | undefined,
    sortOrder: params.sort_order as 'asc' | 'desc' | undefined,
  });
  const [data, collections, settings, supportedCurrencies, groups, showSample] = await Promise.all([
    investmentsRead,
    // The collection filter's options and the form's picker: empty on error, the list still renders.
    getCollections().catch(() => []),
    getSettings().catch(() => null),
    getSupportedCurrencies().catch(() => undefined),
    /*
     * The groups the user belongs to, which is the ONE thing that turns the scope pill on — the same
     * signal the entry forms' scope control already uses (X3). Read separately from `sections` on
     * purpose: `sections` follows the current filter, so a page narrowed to "Yours" would otherwise
     * lose the control that narrowed it. Empty for every solo user, and then nothing renders.
     */
    getGroups().catch(() => []),
    // The first-run sample stands in for "nothing yet" only: under a filter, or on a page past the end,
    // sample rows would pass for results. The flag is fetched as soon as the list says so, and only
    // then, so a populated section never pays for the extra read.
    investmentsRead.then(async (investments) =>
      resolveListEmptyKind({ total: investments.total, hasActiveFilters, showArchived }) === 'none'
        ? ((await getOnboardingStatus().catch(() => null))?.sampleInvestments ?? false)
        : false,
    ),
  ]);

  const preferredCurrencies = settings?.preferredCurrencies ?? undefined;

  const emptyKind = resolveListEmptyKind({ total: data.total, hasActiveFilters, showArchived });

  return (
    <div className="flex flex-col flex-1 p-8 gap-y-4">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <InvestmentsToolbar
        blank={isListBlank(emptyKind)}
        collections={collections}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        showScope={groups.length > 0}
      />
      {showSample ? (
        <SampleInvestmentsTable />
      ) : (
        <InvestmentsDataTable
          data={data}
          collections={collections}
          preferredCurrencies={preferredCurrencies}
          supportedCurrencies={supportedCurrencies}
          emptyKind={emptyKind}
        />
      )}
    </div>
  );
}
