'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ChartFigure, EmptyFigure } from '@/designs/trazo/charts/chart-figure';
import { Hatch } from '@/designs/trazo/charts/patterns';
import { Plot } from '@/designs/trazo/charts/plot';
import { barDomain, labelIndexes, shareOf, ticksOf } from '@/designs/trazo/charts/scale';
import { useDrawing } from '@/designs/trazo/charts/use-drawing';
import type { MonthlyChartSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

const HEIGHT = 300;
const TOP = 16;
const BOTTOM = 32;
const LEFT = 54;
const LABEL_ROOM = 58;
// The widest one column gets, so two months do not turn into two walls.
const MAX_BAR = 46;
// How much of a month's place its two columns fill.
const FILL = 0.72;

// Money in, solid; money out, hatched in red. The month still running keeps an open top, in pencil.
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
  const t = useTranslations('designPreview.trazo.chart');
  const fmt = useFormatters();
  const id = useId();
  const { ref, width, isFirst } = useDrawing('monthly');

  const domain = barDomain(points.flatMap(({ income, expenses }) => [income, expenses]));
  const y = (value: number) => HEIGHT - BOTTOM - shareOf(domain, value) * (HEIGHT - TOP - BOTTOM);
  const slot = (width - LEFT) / points.length;
  const bar = Math.min(MAX_BAR, (slot * FILL) / 2);
  const xs = points.map((_, index) => LEFT + slot * (index + 0.5));
  const ground = y(0);

  const figure = (value: number) =>
    currency ? `${fmt.value(value)} ${currency}` : fmt.value(value);
  const money = (value: number) => <MoneyFigure>{figure(value)}</MoneyFigure>;

  // The last month that is over is the one worth a sentence; a period with none has the open one.
  const told = points.filter(({ isOpen }) => !isOpen).at(-1) ?? points.at(-1)!;
  const hasOpen = points.some(({ isOpen }) => isOpen);

  const column = (value: number, from: number) => {
    const top = Math.min(y(value), ground);
    return { x: from, y: top, width: bar, height: Math.max(0, Math.abs(ground - y(value))) };
  };

  return (
    <ChartFigure
      testId="trazo-chart-monthly"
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
            {point.isOpen && <span className="tz-soft"> {t('running')}</span>}
          </>,
          money(point.income),
          money(point.expenses),
        ]),
      }}
      legend={
        <>
          <span className="tz-key">
            <i className="tz-key-block" data-tone="in" />
            {incomeLabel}
          </span>
          <span className="tz-key">
            <i className="tz-key-block" data-tone="out" />
            {expensesLabel}
          </span>
          {hasOpen && (
            <span className="tz-key">
              <i className="tz-key-block" data-tone="open" />
              {t('openMonth')}
            </span>
          )}
        </>
      }
    >
      <div ref={ref} className="tz-stage" style={{ height: HEIGHT }}>
        {width > 0 && (
          <Plot
            label={title}
            width={width}
            height={HEIGHT}
            xs={xs}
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
                <b data-tone="out">
                  {expensesLabel} {figure(points[index]!.expenses)}
                </b>
              </>
            )}
          >
            {(active) => (
              <>
                <defs>
                  <Hatch id={`${id}-out`} tone="red" />
                  <Hatch id={`${id}-open`} tone="pencil" />
                </defs>
                {ticksOf(domain).map((tick) => (
                  <g key={tick} className="tz-axis">
                    <path d={`M${LEFT} ${y(tick).toFixed(1)}H${width}`} />
                    <text x={LEFT - 8} y={y(tick)} dy="0.35em" textAnchor="end">
                      {fmt.axisValue(tick)}
                    </text>
                  </g>
                ))}
                {active !== null && (
                  <rect
                    className="tz-pick"
                    x={xs[active]! - slot / 2}
                    y={0}
                    width={slot}
                    height={HEIGHT - BOTTOM}
                  />
                )}
                {points.map((point, index) => {
                  const center = xs[index]!;
                  const isEmpty = point.income === 0 && point.expenses === 0;
                  return (
                    <g
                      key={point.date}
                      className="tz-bars"
                      data-draw={isFirst || undefined}
                      data-open={point.isOpen || undefined}
                      style={
                        {
                          '--tz-step': index,
                          transformOrigin: `0 ${ground}px`,
                        } as React.CSSProperties
                      }
                    >
                      <rect
                        {...column(point.income, center - bar - 1)}
                        className="tz-bar"
                        data-tone="in"
                        fill={point.isOpen ? `url(#${id}-open)` : undefined}
                      />
                      <rect
                        {...column(point.expenses, center + 1)}
                        className="tz-bar"
                        data-tone="out"
                        fill={`url(#${id}-out)`}
                      />
                      {isEmpty && (
                        <path className="tz-none" d={`M${center - 6} ${ground - 7}h12`} />
                      )}
                    </g>
                  );
                })}
                <path className="tz-ground" d={`M${LEFT} ${ground}H${width}`} />
                {labelIndexes(xs, LABEL_ROOM).map((index) => (
                  <text
                    key={points[index]!.date}
                    className="tz-axis-date"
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
    </ChartFigure>
  );
}
