'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ROUTES } from '@/config/routes';
import type { DashboardFooterSlotProps, HealthLevel } from '@/designs/types';
import { INCOME_EXPENSE_RATIO_BREAKEVEN } from '@/lib/constants/health-thresholds';
import { useFormatters } from '@/lib/i18n/formatters';

// How far each ruler goes when the reading does not ask for more, and where it stops asking.
const RATE_RULER = { end: 50, limit: 100 };
const RATIO_RULER = { end: 2, limit: 5 };

/*
 * How the money is doing, read off three rulers: the figure, where it falls between the marks the reader
 * set, and a word that says the same as the colour.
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
  const tTrazo = useTranslations('designPreview.trazo');
  const fmt = useFormatters();

  const { savingsRate, savingsRateOffScale, incomeExpenseRatio } = overview;
  const hasShortWindow =
    liquidity.actualWindowDays > 0 && liquidity.actualWindowDays < liquidity.incomeWindowDays;
  const skipped = liquidity.skippedEntities.length;
  const pct = (value: number) => `${fmt.pct(value)}%`;

  return (
    <div className="tz-footer">
      <div className="tz-readings">
        <Reading
          name={t('health.savingsRate')}
          figure={savingsRate === null ? '—' : fmt.ratePct(savingsRate)}
          level={levels.savingsRate}
          note={t(savingsRateOffScale ? 'health.savingsRateOffScale' : 'health.savingsRateHint')}
          ruler={
            <Ruler
              value={savingsRate === null ? null : savingsRate * 100}
              start={savingsRate !== null && savingsRate < 0 ? -RATE_RULER.end : 0}
              end={RATE_RULER.end}
              limit={RATE_RULER.limit}
              marks={[savingsRateModeratePct, savingsRateHealthyPct]}
              format={pct}
            />
          }
        />
        <Reading
          name={t('health.incomeExpenseRatio')}
          figure={incomeExpenseRatio === null ? '—' : `${fmt.ratio(incomeExpenseRatio)}x`}
          level={levels.incomeExpenseRatio}
          note={t('health.incomeExpenseRatioHint')}
          ruler={
            <Ruler
              value={incomeExpenseRatio}
              start={0}
              end={RATIO_RULER.end}
              limit={RATIO_RULER.limit}
              marks={[INCOME_EXPENSE_RATIO_BREAKEVEN, incomeExpenseRatioHealthy]}
              format={(value) => `${fmt.ratio(value)}x`}
            />
          }
        />
        <Reading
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
                {tTrazo.rich('footer.liquidity', {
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
          ruler={
            <Ruler
              value={liquidity.ratio === null ? null : liquidity.ratio * 100}
              start={0}
              end={RATE_RULER.limit}
              limit={RATE_RULER.limit}
              marks={[liquidity.threshold]}
              format={pct}
            />
          }
        />
      </div>

      <div className="tz-onward">
        <Onward
          href={ROUTES.financeDashboard}
          name={tTrazo('tabs.month')}
          hint={t('links.financesHint')}
        />
        <Onward
          href={ROUTES.investorDashboard}
          name={tTrazo('performance')}
          hint={t('links.investmentsHint')}
        />
      </div>
    </div>
  );
}

interface ReadingProps {
  name: string;
  figure: string;
  level: HealthLevel | null;
  note: ReactNode;
  ruler: ReactNode;
}

function Reading({ name, figure, level, note, ruler }: ReadingProps) {
  const t = useTranslations('designPreview.trazo.footer');
  return (
    <section className="tz-reading" data-level={level ?? undefined}>
      <h3>{name}</h3>
      <p className="tz-reading-figure">
        {figure}
        {level && <span className="tz-reading-word">{t(`level.${level}`)}</span>}
      </p>
      {ruler}
      <p className="tz-reading-note">{note}</p>
    </section>
  );
}

interface RulerProps {
  // Null when there is nothing to read: the ruler stays, with no needle.
  value: number | null;
  start: number;
  end: number;
  // The reading stretches the ruler up to here; past it the needle stops at the edge.
  limit: number;
  marks: number[];
  format: (value: number) => string;
}

const DIVISIONS = 20;

// Decoration: the figure, the word and the note say all of it.
function Ruler({ value, start, end, limit, marks, format }: RulerProps) {
  const last = Math.max(end, ...marks.map((mark) => mark * 1.25), Math.min(limit, value ?? 0));
  const at = (reading: number) =>
    Math.max(0, Math.min(100, ((reading - start) / (last - start)) * 100));

  return (
    <div aria-hidden className="tz-ruler">
      <svg viewBox="0 0 100 10" preserveAspectRatio="none">
        <path
          d={Array.from(
            { length: DIVISIONS + 1 },
            (_, index) => `M${(index * 100) / DIVISIONS} 10V${index % 5 === 0 ? 3 : 6.5}`,
          ).join('')}
        />
      </svg>
      {marks.map((mark, index) => (
        <span key={index} className="tz-ruler-mark" style={{ left: `${at(mark)}%` }}>
          {format(mark)}
        </span>
      ))}
      {value !== null && <i className="tz-ruler-needle" style={{ left: `${at(value)}%` }} />}
    </div>
  );
}

interface OnwardProps {
  href: string;
  name: string;
  hint: string;
}

function Onward({ href, name, hint }: OnwardProps) {
  return (
    <Link href={href} className="tz-onward-link">
      <span>
        <b>{name}</b>
        <span>{hint}</span>
      </span>
      <ArrowRight aria-hidden />
    </Link>
  );
}
