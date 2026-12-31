import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { SnapshotsGrid } from '@/app/(protected)/snapshots/_components/snapshots-grid';
import { SnapshotsToolbar } from '@/app/(protected)/snapshots/_components/snapshots-toolbar';
import { ConceptHint } from '@/components/concept-hint';
import { DismissableCurrencyHint } from '@/components/dismissable-currency-hint';
import { WarningHint } from '@/components/styled-hint';
import { HELP_ANCHORS } from '@/config/routes';
import { getCollections } from '@/lib/api/collections';
import { getGroups } from '@/lib/api/groups';
import { hasArchivedInvestments } from '@/lib/api/investments';
import { getSettings, type SettingsData } from '@/lib/api/settings';
import { getSnapshotGrid } from '@/lib/api/snapshots';
import { getFormatters } from '@/lib/i18n/formatters-server';
import { hasActiveListFilters, isListBlank, resolveListEmptyKind } from '@/lib/list-empty';
import { resolveGridInterval, resolveListScope } from '@/lib/list-scope';
import {
  ACTIVE_CURRENCY_COOKIE,
  displayCurrenciesFor,
  ORIGINAL_CURRENCY,
  resolveCurrencySelection,
} from '@/lib/stores/currency-store';
import { generatePageMetadata } from '@/lib/utils/page-metadata';

export async function generateMetadata() {
  return await generatePageMetadata('snapshots');
}

interface SnapshotsPageProps {
  searchParams: Promise<{
    search?: string;
    collection_ids?: string | string[];
    category?: string;
    sort_by?: string;
    sort_order?: string;
    scope?: string;
    interval?: string;
  }>;
}

// The grid's display currency: the saved choice when it is still one of the user's (a stale or missing
// cookie falls back to the primary); none for "original".
function gridCurrency(
  settings: SettingsData | null,
  saved: string | undefined,
): string | undefined {
  const displayCurrencies = displayCurrenciesFor(settings);
  const activeCurrency = resolveCurrencySelection(saved, displayCurrencies, displayCurrencies[0]!);
  return activeCurrency !== ORIGINAL_CURRENCY ? activeCurrency : undefined;
}

export default async function SnapshotsPage({ searchParams }: SnapshotsPageProps) {
  const fmt = await getFormatters();
  const t = await getTranslations('snapshots');
  const params = await searchParams;
  const cookieStore = await cookies();

  const collectionIdsRaw = params.collection_ids;
  const collectionIds = collectionIdsRaw
    ? (Array.isArray(collectionIdsRaw) ? collectionIdsRaw : [collectionIdsRaw])
        .map(Number)
        .filter(Boolean)
    : undefined;

  const scope = resolveListScope(params.scope);
  // Weekly is a TOGGLE, not derived: this grid mixes private holdings (no cadence at all) with the
  // holdings of several pots that may each declare a different one, so nothing can derive it honestly.
  const interval = resolveGridInterval(params.interval);

  /*
   * All at once, bar one: the grid waits only for the settings its display currency is resolved
   * from (request-memoized, shared with the layout on a full load); the filters' options start at
   * once.
   */
  const settingsRead = getSettings().catch(() => null);
  const [settings, grid, collections, groups] = await Promise.all([
    settingsRead,
    settingsRead.then((pageSettings) =>
      getSnapshotGrid({
        scope,
        interval,
        search: params.search,
        collectionIds,
        category: params.category,
        currency: gridCurrency(pageSettings, cookieStore.get(ACTIVE_CURRENCY_COOKIE)?.value),
        sortBy: params.sort_by,
        sortOrder: params.sort_order as 'asc' | 'desc' | undefined,
      }),
    ),
    // The collection filter's options only: empty on error, the grid still renders.
    getCollections().catch(() => []),
    /*
     * The groups the user belongs to, which is the ONE signal that turns the scope filter on — the
     * same one the entry forms' scope control uses (X3). Read separately from `sections` on purpose:
     * `sections` follows the current filter, so a grid narrowed to "Yours" would otherwise lose the
     * control that narrowed it. Empty for every solo user, and then nothing renders.
     */
    getGroups().catch(() => []),
  ]);
  const currency = gridCurrency(settings, cookieStore.get(ACTIVE_CURRENCY_COOKIE)?.value);

  const emptyKind = resolveListEmptyKind({
    // An investment left out for its currency exists all the same.
    total: grid.rows.length + grid.skippedInvestments.length,
    hasActiveFilters: hasActiveListFilters({
      ...params,
      collection_ids: collectionIds?.map(String),
    }),
  });
  const allArchived = emptyKind === 'none' && (await hasArchivedInvestments(scope));
  // Nothing in this toolbar acts on an empty grid, prices included, so the whole row goes.
  const blank = isListBlank(emptyKind);

  return (
    <div className="flex flex-col flex-1 p-8 gap-y-4">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <DismissableCurrencyHint show={!!currency && !blank} />
      {!blank && <SnapshotsToolbar collections={collections} showScope={groups.length > 0} />}
      {/*
       * An investment whose currency has no stored rate is EXCLUDED from the grid entirely, and the
       * API has reported which ones since Phase 3 — this page had never rendered it, so such a
       * holding simply vanished from a grid claiming to show everything.
       */}
      <WarningHint show={grid.skippedInvestments.length > 0} parentGap={16}>
        {t('grid.skippedInvestments', {
          names: fmt.list(grid.skippedInvestments.map((s) => `${s.name} (${s.baseCurrency})`)),
        })}
      </WarningHint>
      {/* Concept nudge (shown once there are investments to snapshot; the empty state teaches the rest). */}
      <ConceptHint
        storageKey="snapshots-intro-dismissed"
        anchor={HELP_ANCHORS.snapshots}
        show={grid.rows.length > 0}
      >
        {t('intro')}
      </ConceptHint>
      <SnapshotsGrid
        grid={grid}
        currency={currency ?? null}
        emptyKind={emptyKind}
        allArchived={allArchived}
      />
    </div>
  );
}
