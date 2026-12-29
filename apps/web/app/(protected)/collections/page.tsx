import { getTranslations } from 'next-intl/server';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { CollectionsDataTable } from '@/app/(protected)/collections/_components/collections-data-table';
import { CollectionsToolbar } from '@/app/(protected)/collections/_components/collections-toolbar';
import { getCollections } from '@/lib/api/collections';
import { getInvestments } from '@/lib/api/investments';
import { getSettings } from '@/lib/api/settings';
import { sumCollectionTargets } from '@/lib/collection-targets';
import { API_MAX_PAGE_SIZE } from '@/lib/constants/api-constants';
import { ENV_COLLECTION_WARNING_PCT, ENV_MAX_COLLECTIONS } from '@/lib/constants/collections';
import { hasActiveListFilters, isListBlank, resolveListEmptyKind } from '@/lib/list-empty';
import { generatePageMetadata } from '@/lib/utils/page-metadata';

export async function generateMetadata() {
  return await generatePageMetadata('collections');
}

interface CollectionsPageProps {
  searchParams: Promise<{
    search?: string;
    sort_by?: string;
    sort_order?: string;
  }>;
}

export default async function CollectionsPage({ searchParams }: CollectionsPageProps) {
  const t = await getTranslations('collections');
  const params = await searchParams;

  const [collections, allCollections, investmentsList, settings] = await Promise.all([
    getCollections({
      search: params.search,
      sortBy: params.sort_by as 'name' | undefined,
      sortOrder: params.sort_order as 'asc' | 'desc' | undefined,
    }),
    /*
     * The unfiltered list only COUNTS (the limit warning) and the investments only feed the form's
     * picker, so either failing costs that control rather than the page: the count falls back to the
     * rows on screen (the API still enforces the cap), and the picker is empty.
     */
    getCollections().catch(() => null),
    getInvestments({ activeOnly: true, pageSize: API_MAX_PAGE_SIZE }).catch(() => null),
    getSettings().catch(() => null),
  ]);

  const investments = (investmentsList?.items ?? []).map((inv) => ({ id: inv.id, name: inv.name }));
  const maxCollections = settings?.maxCollections ?? ENV_MAX_COLLECTIONS;
  const collectionWarningPct = settings?.collectionWarningPct ?? ENV_COLLECTION_WARNING_PCT;

  // Every collection's target, not only the ones a search left on screen: the warning is about the goals
  // as a whole.
  const targetCollections = allCollections ?? collections;

  const emptyKind = resolveListEmptyKind({
    total: collections.length,
    hasActiveFilters: hasActiveListFilters(params),
  });

  return (
    <div className="flex flex-col flex-1 p-8 gap-y-4">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <CollectionsToolbar
        blank={isListBlank(emptyKind)}
        investments={investments}
        collectionCount={(allCollections ?? collections).length}
        maxCollections={maxCollections}
        collectionWarningPct={collectionWarningPct}
        targetsTotal={sumCollectionTargets(targetCollections)}
      />
      <CollectionsDataTable
        collections={collections}
        investments={investments}
        sortBy={params.sort_by}
        sortOrder={params.sort_order as 'asc' | 'desc' | undefined}
        emptyKind={emptyKind}
        targetCollections={targetCollections}
      />
    </div>
  );
}
