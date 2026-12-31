import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';

import { DashboardPeriodPicker } from '@/app/(protected)/_components/dashboard-period-picker';
import { PageHeader } from '@/app/(protected)/_components/page-header';
import {
  InvestorDashboardAnimatedHeader,
  InvestorDashboardAnimatedToolbar,
} from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-animated-header';
import { InvestorDashboardDetailCard } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-detail-card';
import { InvestorDashboardDistribution } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-distribution';
import { InvestorDashboardEvolution } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-evolution';
import { InvestorDashboardMetricCards } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-metric-cards';
import { InvestorDashboardSearch } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-search';
import { InvestorDashboardSummaryTable } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-summary-table';
import { InvestorDashboardToolbar } from '@/app/(protected)/investor-dashboard/_components/investor-dashboard-toolbar';
import { ConceptHint } from '@/components/concept-hint';
import { DismissableCurrencyHint } from '@/components/dismissable-currency-hint';
import { WarningHint } from '@/components/styled-hint';
import { HELP_ANCHORS, ROUTES } from '@/config/routes';
import { getCollections } from '@/lib/api/collections';
import { getInvestments, hasArchivedInvestments } from '@/lib/api/investments';
import {
  getAllocation,
  getAllocationByCollection,
  getInvestmentMetrics,
  getInvestmentsSummary,
  getPortfolioEvolution,
  getPortfolioMetrics,
  type MetricsFilterParams,
} from '@/lib/api/metrics';
import { getSettings } from '@/lib/api/settings';
import { API_MAX_PAGE_SIZE } from '@/lib/constants/api-constants';
import { FALLBACK_PRIMARY_CURRENCY } from '@/lib/constants/currency';
import { resolveDashboardEmptyKind } from '@/lib/dashboard-empty';
import { getFormatters } from '@/lib/i18n/formatters-server';
import {
  ACTIVE_CURRENCY_COOKIE,
  ORIGINAL_CURRENCY,
  resolveCurrencySelection,
} from '@/lib/stores/currency-store';
import { todayInTimezone } from '@/lib/utils/dates';
import { generatePageMetadata } from '@/lib/utils/page-metadata';
import { buildPresets, presetToStartDate } from '@/lib/utils/period-presets';

export async function generateMetadata() {
  return await generatePageMetadata('investorDashboard');
}

interface InvestorDashboardPageProps {
  searchParams: Promise<{
    investment_id?: string;
    collection_id?: string;
    category?: string;
    period?: string;
    start_date?: string;
    end_date?: string;
  }>;
}

export default async function InvestorDashboardPage({ searchParams }: InvestorDashboardPageProps) {
  const cookieStore = await cookies();
  const fmt = await getFormatters();
  const t = await getTranslations('investorDashboard');
  const tCommon = await getTranslations('common');
  const params = await searchParams;

  const savedCurrency = cookieStore.get(ACTIVE_CURRENCY_COOKIE)?.value;

  /*
   * The two option lists — the smart search's investments and collections, which also name a
   * single-collection filter in the subtitle — sit OUTSIDE the figures' try: a failure there costs the
   * search its suggestions (and the subtitle its name, which then falls back to the unfiltered one),
   * not the whole dashboard. They need nothing from settings, so they start first and run alongside
   * every other read.
   */
  const optionsPromise = Promise.all([
    getCollections().catch(() => []),
    getInvestments({ activeOnly: true, pageSize: API_MAX_PAGE_SIZE }).catch(() => null),
  ]);

  // Always fetch settings — needed for currency fallback and period presets.
  const settings = await getSettings().catch(() => null);
  const primary = settings?.primaryCurrency ?? FALLBACK_PRIMARY_CURRENCY;
  const secondary = settings?.secondaryCurrency ?? null;
  const displayCurrencies = secondary
    ? [primary, secondary, ORIGINAL_CURRENCY]
    : [primary, ORIGINAL_CURRENCY];

  // Validate saved cookie against current settings — fall back to primary if stale.
  const activeCurrency = resolveCurrencySelection(savedCurrency, displayCurrencies, primary);
  const isOriginalSelected = activeCurrency === ORIGINAL_CURRENCY;
  const currency = isOriginalSelected ? primary : activeCurrency;
  const userPresets = buildPresets(settings?.periodPresets);
  // User-tz "today": period boundaries resolve in the user's settings timezone.
  const timeZone = settings?.timezone ?? undefined;

  // Parse filter params (singular from URL, wrapped in arrays for the API).
  const investmentIds = params.investment_id
    ? [Number(params.investment_id)].filter(Boolean)
    : undefined;
  const collectionIds = params.collection_id
    ? [Number(params.collection_id)].filter(Boolean)
    : undefined;

  const category = params.category || undefined;

  // Parse date range from period presets or explicit dates.
  const period = params.period;
  let startDate: string | undefined;
  let endDate: string | undefined;

  if (params.start_date) {
    startDate = params.start_date;
    endDate = params.end_date;
  } else if (period && period !== 'all') {
    startDate = presetToStartDate(period, timeZone);
    endDate = todayInTimezone(timeZone);
  }

  const isSingleInvestment = investmentIds?.length === 1;
  const isFiltered = !!(investmentIds || collectionIds || category);
  const isCategoryFilter = !!category && !investmentIds && !collectionIds;
  const isCollectionFilter = !!collectionIds && !investmentIds && !category;

  // Build filter params.
  const filterParams: MetricsFilterParams = {
    currency,
    investmentIds,
    collectionIds,
    category,
    startDate,
    endDate,
  };

  // One investment's own metrics, for the subtitle, read alongside the portfolio's.
  const singleInvestmentId = isSingleInvestment ? investmentIds[0] : undefined;
  const detailPromise = singleInvestmentId
    ? getInvestmentMetrics(singleInvestmentId, currency).catch(() => null)
    : Promise.resolve(null);

  // Fetch all data in parallel.
  let metrics, evolution, categoryAllocation, collectionAllocation, investmentsSummary;
  try {
    [metrics, evolution, categoryAllocation, collectionAllocation, investmentsSummary] =
      await Promise.all([
        getPortfolioMetrics(filterParams),
        getPortfolioEvolution(filterParams),
        getAllocation(filterParams),
        getAllocationByCollection(filterParams),
        getInvestmentsSummary(filterParams),
      ]);
  } catch {
    return (
      <div className="flex flex-col flex-1 p-8 gap-y-2">
        <PageHeader title={t('title')} subtitle={t('subtitle')} />
        <WarningHint show>{t('loadError')}</WarningHint>
      </div>
    );
  }

  const [collections, investmentsList] = await optionsPromise;

  // For single investment drill-down, fetch detailed metrics.
  const investmentDetail = await detailPromise;

  // Build subtitle based on filter context.
  let filterName: string | null = null;
  let subtitleKey = 'subtitle';
  if (isSingleInvestment && investmentDetail) {
    filterName = investmentDetail.name;
    subtitleKey = 'filtered.investment';
  } else if (collectionIds?.length === 1) {
    const collection = collections.find((c) => c.id === collectionIds[0]);
    if (collection) {
      filterName = collection.name;
      subtitleKey = 'filtered.collection';
    }
  } else if (category) {
    filterName = tCommon(`categories.${category}`);
    subtitleKey = 'filtered.category';
  } else if (isFiltered) {
    subtitleKey = 'filtered.subtitle';
  }

  // Build searchable investments list for the smart search.
  const searchableInvestments = (investmentsList?.items ?? []).map(
    (inv: { id: number; name: string }) => ({
      id: inv.id,
      name: inv.name,
    }),
  );

  // Collect skipped investments (same list from any endpoint — use metrics as source).
  const skippedInvestments = metrics.skippedInvestments;

  /*
   * The summary lists every investment the page covers whatever the period, so an empty one means the
   * period is not the cause. With rows in it, only the evolution can be empty because of the period.
   */
  const hasPeriod = Boolean(startDate || endDate);
  const hasInvestments = investmentsSummary.items.length > 0;
  const emptyKind = resolveDashboardEmptyKind({
    isFiltered: isFiltered && !hasInvestments,
    isUnconverted: skippedInvestments.length > 0 && !hasInvestments,
  });
  // Both reads happen only on a page with nothing to draw, to say why.
  const allArchived =
    !hasInvestments && emptyKind === 'none' && (await hasArchivedInvestments('private'));
  // An empty line is the period's doing only when a longer period would draw one.
  const isPeriodEmpty =
    hasInvestments &&
    hasPeriod &&
    evolution.points.length === 0 &&
    (await getPortfolioEvolution({
      ...filterParams,
      startDate: undefined,
      endDate: undefined,
    }).then(
      ({ points }) => points.length > 0,
      () => true,
    ));

  return (
    <div className="flex flex-col flex-1 p-8 gap-y-4">
      <InvestorDashboardAnimatedHeader
        subtitleKey={subtitleKey}
        subtitle={
          <PageHeader
            title={t('title')}
            subtitle={
              filterName
                ? t.rich(subtitleKey, {
                    name: filterName,
                    bold: (chunks) => <strong>{chunks}</strong>,
                  })
                : t(subtitleKey)
            }
          />
        }
        warnings={
          <>
            <WarningHint show={isOriginalSelected}>
              {t.rich('currencyFallback', {
                currency,
                bold: (chunks) => <strong>{chunks}</strong>,
              })}
            </WarningHint>
            <WarningHint show={skippedInvestments.length > 0}>
              {t('skippedInvestments', {
                names: fmt.list(skippedInvestments.map((s) => `${s.name} (${s.baseCurrency})`)),
              })}
            </WarningHint>
          </>
        }
      />
      <DismissableCurrencyHint show={!isOriginalSelected} />
      <InvestorDashboardAnimatedToolbar
        backButton={<InvestorDashboardToolbar isFiltered={isFiltered} />}
        search={
          <InvestorDashboardSearch investments={searchableInvestments} collections={collections} />
        }
        periodPicker={
          <DashboardPeriodPicker
            routePath={ROUTES.investorDashboard}
            translationNamespace="investorDashboard"
            presets={userPresets}
          />
        }
      />

      {/* Concept nudge explaining the return metrics; shown once the user has investments to measure. */}
      <ConceptHint
        storageKey="metrics-intro-dismissed"
        anchor={HELP_ANCHORS.returns}
        show={searchableInvestments.length > 0}
      >
        {t('metricsIntro')}
      </ConceptHint>
      <InvestorDashboardMetricCards metrics={metrics} hasPeriod={hasPeriod} />
      <InvestorDashboardEvolution
        evolution={evolution}
        emptyKind={
          hasInvestments ? resolveDashboardEmptyKind({ hasPeriod: isPeriodEmpty }) : emptyKind
        }
        hasInvestments={hasInvestments}
        allArchived={allArchived}
      />

      {isSingleInvestment && investmentDetail ? (
        <InvestorDashboardDetailCard metrics={investmentDetail} />
      ) : (
        <div className="flex flex-col gap-6 lg:flex-row">
          <InvestorDashboardDistribution
            categoryAllocation={categoryAllocation}
            collectionAllocation={collectionAllocation}
            forcedMode={
              isCategoryFilter ? 'collection' : isCollectionFilter ? 'category' : undefined
            }
            emptyKind={emptyKind}
          />
          <InvestorDashboardSummaryTable
            summary={investmentsSummary}
            emptyKind={emptyKind}
            allArchived={allArchived}
          />
        </div>
      )}
    </div>
  );
}
