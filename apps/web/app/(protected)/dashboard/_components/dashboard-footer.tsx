'use client';

import { TrendingUp, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Card, Tooltip, TooltipContent, TooltipTrigger } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { LinkCard } from '@/app/(protected)/dashboard/_components/link-card';
import { ROUTES } from '@/config/routes';
import { DesignSlot } from '@/designs/design-slot';
import type { HealthLevel } from '@/designs/types';
import type { DashboardLiquidity, DashboardOverview, LiquidityState } from '@/lib/api/dashboard';
import { INCOME_EXPENSE_RATIO_BREAKEVEN } from '@/lib/constants/health-thresholds';
import { useFormatters } from '@/lib/i18n/formatters';

// Where the savings rate stands, comparing the raw ratio (e.g. 0.20) against the user's healthy /
// moderate thresholds (stored as integer percents like 20 / 10).
function savingsRateLevel(
  rate: number | null,
  healthyPct: number,
  moderatePct: number,
): HealthLevel | null {
  if (rate === null) return null;
  const ratePct = rate * 100;
  if (ratePct >= healthyPct) return 'good';
  if (ratePct >= moderatePct) return 'fair';
  return 'low';
}

// Where the income/expense ratio stands against the user's healthy threshold + the hardcoded
// break-even point (mathematical constant — ratio of 1 means break-even).
function ratioLevel(ratio: number | null, healthy: number): HealthLevel | null {
  if (ratio === null) return null;
  if (ratio >= healthy) return 'good';
  if (ratio >= INCOME_EXPENSE_RATIO_BREAKEVEN) return 'fair';
  return 'low';
}

// The backend classifies liquidity; these are its states as levels.
const LIQUIDITY_LEVEL: Record<LiquidityState, HealthLevel | null> = {
  healthy: 'good',
  caution: 'fair',
  at_risk: 'low',
  unknown: null,
};

const LEVEL_COLOR: Record<HealthLevel, string> = {
  good: 'text-success',
  fair: 'text-warning',
  low: 'text-danger',
};

const levelColor = (level: HealthLevel | null) =>
  level === null ? 'text-muted-foreground' : LEVEL_COLOR[level];

interface DashboardFooterProps {
  overview: DashboardOverview;
  liquidity: DashboardLiquidity;
  savingsRateHealthyPct: number;
  savingsRateModeratePct: number;
  incomeExpenseRatioHealthy: number;
}

export function DashboardFooter({
  overview,
  liquidity,
  savingsRateHealthyPct,
  savingsRateModeratePct,
  incomeExpenseRatioHealthy,
}: DashboardFooterProps) {
  const fmt = useFormatters();
  const t = useTranslations('dashboard');

  const showWindowHint =
    liquidity.actualWindowDays > 0 && liquidity.actualWindowDays < liquidity.incomeWindowDays;
  const skippedCount = liquidity.skippedEntities.length;
  const levels = {
    savingsRate: savingsRateLevel(
      overview.savingsRate,
      savingsRateHealthyPct,
      savingsRateModeratePct,
    ),
    incomeExpenseRatio: ratioLevel(overview.incomeExpenseRatio, incomeExpenseRatioHealthy),
    liquidity: LIQUIDITY_LEVEL[liquidity.state],
  };

  const footer = (
    <div className="flex flex-col gap-y-4">
      {/* Health indicators row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card compact>
          <span className="text-paragraph-sm text-muted-foreground">{t('health.savingsRate')}</span>
          <p className={cn('text-heading-3', levelColor(levels.savingsRate))}>
            {overview.savingsRateOffScale ? (
              /* Withheld rather than printed: past ten times the income the rate is a number like
                 -3,923,637% that says nothing. Focusable so the reason reaches a keyboard too. */
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    role="note"
                    tabIndex={0}
                    aria-label={t('health.savingsRateOffScale')}
                    data-testid="savings-rate-off-scale"
                    className="rounded-sm cursor-help outline-none focus-visible:ring-3 focus-visible:ring-ring"
                  >
                    —
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  {t('health.savingsRateOffScale')}
                </TooltipContent>
              </Tooltip>
            ) : overview.savingsRate !== null ? (
              fmt.ratePct(overview.savingsRate)
            ) : (
              '—'
            )}
          </p>
          <span className="text-paragraph-xs text-muted-foreground">
            {t('health.savingsRateHint')}
          </span>
        </Card>

        <Card compact>
          <span className="text-paragraph-sm text-muted-foreground">
            {t('health.incomeExpenseRatio')}
          </span>
          <p className={cn('text-heading-3', levelColor(levels.incomeExpenseRatio))}>
            {overview.incomeExpenseRatio !== null
              ? `${fmt.ratio(overview.incomeExpenseRatio)}x`
              : '—'}
          </p>
          <span className="text-paragraph-xs text-muted-foreground">
            {t('health.incomeExpenseRatioHint')}
          </span>
        </Card>

        <Card compact>
          <span className="text-paragraph-sm text-muted-foreground">{t('health.liquidity')}</span>
          <p className={cn('text-heading-3', levelColor(levels.liquidity))}>
            {liquidity.ratio !== null ? fmt.ratePct(liquidity.ratio) : '—'}
          </p>
          {liquidity.ratio !== null ? (
            <>
              <span className="text-paragraph-xs text-muted-foreground">
                {t('health.liquidityBreakdown', {
                  commitments: fmt.value(liquidity.fixedMonthlyCommitments),
                  income: fmt.value(liquidity.monthlyIncome),
                })}
              </span>
              <span className="text-paragraph-mini text-muted-foreground">
                {t('health.liquidityThresholdHint', { pct: String(liquidity.threshold) })}
                {showWindowHint && (
                  <>
                    {' · '}
                    {t('health.liquidityActualDaysHint', {
                      days: String(liquidity.actualWindowDays),
                    })}
                  </>
                )}
                {skippedCount > 0 && (
                  <>
                    {' · '}
                    {t('health.liquiditySkippedHint', { count: skippedCount })}
                  </>
                )}
              </span>
            </>
          ) : (
            <span className="text-paragraph-xs text-muted-foreground">
              {liquidity.monthlyIncome === 0 && liquidity.actualWindowDays === 0
                ? t('health.liquidityZeroIncomeHint')
                : t('health.liquidityHint')}
            </span>
          )}
        </Card>
      </div>

      {/* Detail dashboard links */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <LinkCard
          href={ROUTES.financeDashboard}
          icon={Wallet}
          label={t('links.finances')}
          hint={t('links.financesHint')}
        />

        <LinkCard
          href={ROUTES.investorDashboard}
          icon={TrendingUp}
          label={t('links.investments')}
          hint={t('links.investmentsHint')}
        />
      </div>
    </div>
  );

  return (
    <DesignSlot
      name="dashboardFooter"
      overview={overview}
      liquidity={liquidity}
      savingsRateHealthyPct={savingsRateHealthyPct}
      savingsRateModeratePct={savingsRateModeratePct}
      incomeExpenseRatioHealthy={incomeExpenseRatioHealthy}
      levels={levels}
    >
      {footer}
    </DesignSlot>
  );
}
