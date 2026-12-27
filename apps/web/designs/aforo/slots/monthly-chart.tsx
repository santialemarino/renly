'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { EmptyFigure, Figure } from '@/designs/aforo/charts/figure';
import { Hatch } from '@/designs/aforo/charts/hatch';
import { Plot } from '@/designs/aforo/charts/plot';
import { barDomain, labelIndexes, shareOf, ticksOf } from '@/designs/chart-scale';
import type { MonthlyChartSlotProps } from '@/designs/types';
import { useDrawing } from '@/designs/use-drawing';
import { useFormatters } from '@/lib/i18n/formatters';

const HEIGHT = 340;
const TOP = 14;
const BOTTOM = 34;
const LEFT = 58;
const LABEL_ROOM = 58;
const MAX_BAR = 54;
// How much of a month's place its column fills.
const FILL = 0.62;

// The month against its zero: what came in stands on it, what went out hangs from it, to one scale.
export function MonthlyChart(props: MonthlyChartSlotProps) {
  if (props.points.length === 0)
    return <EmptyFigure title={props.title} label={props.emptyLabel} />;
  return <DrawnMonths {...props} />;
}

function DrawnMonths({
  title,
  incomeLabel,
  expensesLabel,
  points,
  currency,
}: MonthlyChartSlotProps) {
  const t = useTranslations('designPreview.aforo.chart');
  const fmt = useFormatters();
  const id = useId();
  const { ref, width, isFirst } = useDrawing('monthly');

  const domain = barDomain(points.flatMap(({ income, expenses }) => [income, -expenses]));
  const y = (value: number) => HEIGHT - BOTTOM - shareOf(domain, value) * (HEIGHT - TOP - BOTTOM);
  const slot = (width - LEFT) / points.length;
  const bar = Math.min(MAX_BAR, slot * FILL);
  const xs = points.map((_, index) => LEFT + slot * (index + 0.5));
  const zero = y(0);

  const figure = (value: number) =>
    currency ? `${fmt.value(value)} ${currency}` : fmt.value(value);
  const money = (value: number) => <MoneyFigure>{figure(value)}</MoneyFigure>;

  // The last month that is over is the one worth a sentence; a period with none has the open one.
  const told = points.filter(({ isOpen }) => !isOpen).at(-1) ?? points.at(-1)!;
  const hasOpen = points.some(({ isOpen }) => isOpen);

  return (
    <Figure
      testId="aforo-chart-monthly"
      title={title}
      summary={t.rich(told.isOpen ? 'monthOpen' : 'month', {
        month: fmt.monthYear(told.date),
        income: () => money(told.income),
        expenses: () => money(told.expenses),
      })}
      table={{
        head: [t('monthHead'), incomeLabel, expensesLabel],
        rows: points.map((point) => [
          <>
            {fmt.monthYear(point.date)}
            {point.isOpen && <span className="af-soft"> {t('running')}</span>}
          </>,
          money(point.income),
          money(point.expenses),
        ]),
      }}
      legend={
        <>
          <span className="af-key">
            <i className="af-key-block" data-tone="in" />
            {t('over', { name: incomeLabel })}
          </span>
          <span className="af-key">
            <i className="af-key-block" data-tone="out" />
            {t('under', { name: expensesLabel })}
          </span>
          {hasOpen && (
            <span className="af-key">
              <i className="af-key-block" data-tone="open" />
              {t('openMonth')}
            </span>
          )}
        </>
      }
    >
      <div ref={ref} className="af-stage" style={{ height: HEIGHT }}>
        {width > 0 && (
          <Plot
            label={title}
            width={width}
            height={HEIGHT}
            xs={xs}
            ys={points.map(({ income }) => y(income))}
            texts={points.map((point) =>
              [
                fmt.monthYear(point.date),
                ...(point.isOpen ? [t('running')] : []),
                `${incomeLabel} ${figure(point.income)}`,
                `${expensesLabel} ${figure(point.expenses)}`,
              ].join(', '),
            )}
            readout={(index) => (
              <>
                <span>
                  {fmt.monthYear(points[index]!.date)}
                  {points[index]!.isOpen && ` · ${t('running')}`}
                </span>
                <b>
                  {incomeLabel} {figure(points[index]!.income)}
                </b>
                <b>
                  {expensesLabel} {figure(points[index]!.expenses)}
                </b>
              </>
            )}
          >
            {(active) => (
              <>
                <defs>
                  <Hatch id={`${id}-out`} tone="ink" />
                </defs>
                {ticksOf(domain, 6).map((tick) => (
                  <g key={tick} className="af-axis">
                    {tick !== 0 && <path d={`M${LEFT} ${y(tick).toFixed(1)}H${width}`} />}
                    <text x={LEFT - 10} y={y(tick)} dy="0.35em" textAnchor="end">
                      {fmt.axisValue(Math.abs(tick))}
                    </text>
                  </g>
                ))}
                {active !== null && (
                  <rect
                    className="af-pick"
                    x={xs[active]! - slot / 2}
                    y={0}
                    width={slot}
                    height={HEIGHT - BOTTOM + 6}
                  />
                )}
                {points.map((point, index) => (
                  <g
                    key={point.date}
                    className="af-tide"
                    data-draw={isFirst || undefined}
                    data-open={point.isOpen || undefined}
                    style={
                      {
                        '--af-step': index,
                        transformOrigin: `0 ${zero}px`,
                      } as React.CSSProperties
                    }
                  >
                    <rect
                      className="af-bar"
                      data-tone="in"
                      x={xs[index]! - bar / 2}
                      y={y(point.income)}
                      width={bar}
                      height={Math.max(0, zero - y(point.income))}
                    />
                    <rect
                      className="af-bar"
                      data-tone="out"
                      x={xs[index]! - bar / 2}
                      y={zero}
                      width={bar}
                      height={Math.max(0, y(-point.expenses) - zero)}
                      fill={`url(#${id}-out)`}
                    />
                  </g>
                ))}
                <path className="af-ground" d={`M${LEFT} ${zero.toFixed(1)}H${width}`} />
                {labelIndexes(xs, LABEL_ROOM).map((index) => (
                  <text
                    key={points[index]!.date}
                    className="af-axis-date"
                    x={xs[index]}
                    y={HEIGHT - 8}
                    textAnchor="middle"
                  >
                    {fmt.month(points[index]!.date)}
                  </text>
                ))}
              </>
            )}
          </Plot>
        )}
      </div>
    </Figure>
  );
}
