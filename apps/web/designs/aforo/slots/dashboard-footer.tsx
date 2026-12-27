'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ROUTES } from '@/config/routes';
import { LyingStaff } from '@/designs/aforo/staff/lying-staff';
import type { DashboardFooterSlotProps, HealthLevel } from '@/designs/types';
import { INCOME_EXPENSE_RATIO_BREAKEVEN } from '@/lib/constants/health-thresholds';
import { useFormatters } from '@/lib/i18n/formatters';

// How far each scale goes when the reading does not ask for more, and where it stops asking.
const RATE_SCALE = { end: 50, limit: 100 };
const RATIO_SCALE = { end: 2, limit: 5 };

/*
 * How the money is doing, as three rows of one instrument: the name, the figure with a word that says the
 * same as its colour, and where it falls between the marks the reader set.
 */
export function DashboardFooter({
  overview,
  liquidity,
  savingsRateHealthyPct,
  savingsRateModeratePct,
  incomeExpenseRatioHealthy,
  levels,
}: DashboardFooterSlotProps) {
  const t = useTranslations('dashboard');
  const tAforo = useTranslations('designPreview.aforo');
  const fmt = useFormatters();

  const { savingsRate, savingsRateOffScale, incomeExpenseRatio } = overview;
  const hasShortWindow =
    liquidity.actualWindowDays > 0 && liquidity.actualWindowDays < liquidity.incomeWindowDays;
  const skipped = liquidity.skippedEntities.length;
  const pct = (value: number) => `${fmt.pct(value)}%`;

  return (
    <div className="af-footer">
      <div className="af-gauges">
        <Gauge
          name={t('health.savingsRate')}
          figure={savingsRate === null ? '—' : fmt.ratePct(savingsRate)}
          level={levels.savingsRate}
          note={t(savingsRateOffScale ? 'health.savingsRateOffScale' : 'health.savingsRateHint')}
          value={savingsRate === null ? null : savingsRate * 100}
          start={savingsRate !== null && savingsRate < 0 ? -RATE_SCALE.end : 0}
          scale={RATE_SCALE}
          marks={[savingsRateModeratePct, savingsRateHealthyPct]}
          format={pct}
        />
        <Gauge
          name={t('health.incomeExpenseRatio')}
          figure={incomeExpenseRatio === null ? '—' : `${fmt.ratio(incomeExpenseRatio)}x`}
          level={levels.incomeExpenseRatio}
          note={t('health.incomeExpenseRatioHint')}
          value={incomeExpenseRatio}
          start={0}
          scale={RATIO_SCALE}
          marks={[INCOME_EXPENSE_RATIO_BREAKEVEN, incomeExpenseRatioHealthy]}
          format={(value) => `${fmt.ratio(value)}x`}
        />
        <Gauge
          name={t('health.liquidity')}
          figure={liquidity.ratio === null ? '—' : fmt.ratePct(liquidity.ratio)}
          level={levels.liquidity}
          note={
            liquidity.ratio === null ? (
              t(
                liquidity.monthlyIncome === 0 && liquidity.actualWindowDays === 0
                  ? 'health.liquidityZeroIncomeHint'
                  : 'health.liquidityHint',
              )
            ) : (
              <>
                {tAforo.rich('footer.liquidity', {
                  commitments: () => (
                    <MoneyFigure>{fmt.value(liquidity.fixedMonthlyCommitments)}</MoneyFigure>
                  ),
                  income: () => <MoneyFigure>{fmt.value(liquidity.monthlyIncome)}</MoneyFigure>,
                })}{' '}
                {[
                  t('health.liquidityThresholdHint', { pct: String(liquidity.threshold) }),
                  ...(hasShortWindow
                    ? [
                        t('health.liquidityActualDaysHint', {
                          days: String(liquidity.actualWindowDays),
                        }),
                      ]
                    : []),
                  ...(skipped > 0 ? [t('health.liquiditySkippedHint', { count: skipped })] : []),
                ].join(' · ')}
              </>
            )
          }
          value={liquidity.ratio === null ? null : liquidity.ratio * 100}
          start={0}
          scale={{ end: RATE_SCALE.limit, limit: RATE_SCALE.limit }}
          marks={[liquidity.threshold]}
          format={pct}
        />
      </div>

      <nav className="af-onward" aria-label={tAforo('footer.more')}>
        <Link href={ROUTES.financeDashboard}>
          <span>
            <b>{tAforo('pages.month')}</b>
            {t('links.financesHint')}
          </span>
          <ArrowRight aria-hidden />
        </Link>
        <Link href={ROUTES.investorDashboard}>
          <span>
            <b>{tAforo('pages.performance')}</b>
            {t('links.investmentsHint')}
          </span>
          <ArrowRight aria-hidden />
        </Link>
      </nav>
    </div>
  );
}

interface GaugeProps {
  name: string;
  figure: string;
  level: HealthLevel | null;
  note: ReactNode;
  // Null when there is nothing to read: the scale stays, with no level on it.
  value: number | null;
  start: number;
  // The reading stretches the scale up to `limit`; past it the level stops at the edge.
  scale: { end: number; limit: number };
  marks: number[];
  format: (value: number) => string;
}

// The scale is decoration: the figure, the word and the note say all of it.
function Gauge({ name, figure, level, note, value, start, scale, marks, format }: GaugeProps) {
  const t = useTranslations('designPreview.aforo.footer');
  const end = Math.max(
    scale.end,
    ...marks.map((mark) => mark * 1.25),
    Math.min(scale.limit, value ?? 0),
  );
  const at = (reading: number) =>
    Math.max(0, Math.min(100, ((reading - start) / (end - start)) * 100));

  return (
    <section className="af-gauge" data-level={level ?? undefined}>
      <h3>{name}</h3>
      <p className="af-gauge-figure">
        {figure}
        {level && <span>{t(`level.${level}`)}</span>}
      </p>
      <div aria-hidden className="af-gauge-scale">
        <LyingStaff start={start} end={end} format={format} count={25} taken={marks.map(at)} />
        <span className="af-gauge-track">
          {value !== null && (
            <i
              style={{
                left: `${Math.min(at(0), at(value))}%`,
                width: `${Math.abs(at(value) - at(0))}%`,
              }}
            />
          )}
          {marks.map((mark, index) => (
            <b key={index} style={{ left: `${at(mark)}%` }}>
              <span>{format(mark)}</span>
            </b>
          ))}
        </span>
      </div>
      <p className="af-gauge-note">{note}</p>
    </section>
  );
}
