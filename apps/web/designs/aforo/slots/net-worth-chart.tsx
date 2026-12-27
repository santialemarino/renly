'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { EmptyFigure, Figure } from '@/designs/aforo/charts/figure';
import { Plot } from '@/designs/aforo/charts/plot';
import { stepBounds, stepPath } from '@/designs/aforo/charts/steps';
import { Dot } from '@/designs/aforo/marks/dot';
import { firmPoints, labelIndexes, runsOf, shareOf, ticksOf, timeOf } from '@/designs/chart-scale';
import type { NetWorthChartSlotProps } from '@/designs/types';
import { useDrawing } from '@/designs/use-drawing';
import { useSeries } from '@/designs/use-series';
import { useFormatters } from '@/lib/i18n/formatters';

const HEIGHT = 340;
const TOP = 26;
const BOTTOM = 34;
const LEFT = 58;
const LABEL_ROOM = 58;
// With less room than this between two readings, their dots would run into each other.
const DOT_ROOM = 13;

/*
 * The level, month by month, as a gauge records it: a step holds until the next reading. Solid where every
 * balance had been read by the end of that month, dashed where it is calculated.
 */
export function NetWorthChart(props: NetWorthChartSlotProps) {
  if (props.points.length === 0)
    return <EmptyFigure title={props.title} label={props.emptyLabel} />;
  return <DrawnLevels {...props} />;
}

function DrawnLevels({
  kind,
  title,
  valueLabel,
  ownLabel,
  points,
  currency,
  provenance,
}: NetWorthChartSlotProps) {
  const t = useTranslations('designPreview.aforo.chart');
  const fmt = useFormatters();
  const { ref, width, isFirst } = useDrawing(kind);
  const { shown, generation } = useSeries(points, currency);

  const line = shown.points;
  const dates = line.map(({ date }) => date);
  const room = width - LEFT;
  const half = room / Math.max(1, line.length) / 2;
  const xs = dates.map((date) => LEFT + half + shareOf(shown.x, timeOf(date)) * (room - half * 2));
  const y = (value: number) => HEIGHT - BOTTOM - shareOf(shown.y, value) * (HEIGHT - TOP - BOTTOM);
  const ys = line.map(({ value }) => y(value));
  const floor = HEIGHT - BOTTOM;
  const zero = y(0);
  const hasZero = shown.y.min <= 0 && shown.y.max >= 0;

  const firmOf = (all: string[]) => firmPoints(all, provenance) ?? all.length;
  const firm = firmOf(dates);
  const runs = runsOf(dates);
  const bounds = stepBounds(xs, runs, half);
  const isCalculated = (index: number) => index >= firm;
  const spacing = xs.length > 1 ? (xs.at(-1)! - xs[0]!) / (xs.length - 1) : room;
  const hasDots = spacing >= DOT_ROOM;
  const last = line.length - 1;
  // The latest date keeps inside the drawing, and the others keep clear of where it ends up.
  const labelXs = xs.map((x, index) =>
    index === last && last > 0 ? Math.min(x, width - LABEL_ROOM / 2) : x,
  );

  const figure = (value: number) =>
    currency ? `${fmt.value(value)} ${currency}` : fmt.value(value);
  const money = (value: number) => <MoneyFigure>{figure(value)}</MoneyFigure>;

  const values = points.map(({ value }) => value);
  const low = values.indexOf(Math.min(...values));
  const high = values.lastIndexOf(Math.max(...values));
  const firmAsked = firmOf(points.map(({ date }) => date));
  const summary =
    points.length === 1
      ? t.rich('single', {
          date: fmt.monthYear(points[0]!.date),
          figure: () => money(values[0]!),
        })
      : values[low] === values[high]
        ? t.rich('flat', {
            from: fmt.monthYear(points[0]!.date),
            to: fmt.monthYear(points.at(-1)!.date),
            figure: () => money(values[0]!),
          })
        : t.rich('range', {
            low: fmt.monthYear(points[low]!.date),
            high: fmt.monthYear(points[high]!.date),
            lowFigure: () => money(values[low]!),
            highFigure: () => money(values[high]!),
          });

  const spoken = (index: number) => {
    const { date, value, ownValue } = line[index]!;
    return [
      fmt.monthYear(date),
      `${valueLabel} ${figure(value)}`,
      ...(ownLabel !== null && ownValue !== null ? [`${ownLabel} ${figure(ownValue)}`] : []),
      ...(isCalculated(index) ? [t('calculatedPoint')] : []),
    ].join(', ');
  };

  return (
    <Figure
      testId={`aforo-chart-${kind}`}
      title={title}
      summary={summary}
      table={{
        head: [t('monthHead'), valueLabel, ...(ownLabel === null ? [] : [ownLabel])],
        rows: points.map((point, index) => [
          <>
            {index >= firmAsked && <Dot reading="calculated" />} {fmt.monthYear(point.date)}
            {index >= firmAsked && <span className="sr-only"> {t('calculatedPoint')}</span>}
          </>,
          money(point.value),
          ...(ownLabel === null ? [] : [money(point.ownValue ?? 0)]),
        ]),
      }}
      legend={
        <>
          {firm > 0 && provenance !== null && firm < line.length && (
            <Key line="read">{t('read')}</Key>
          )}
          {firm < line.length && (
            <Key line="calculated">
              <Doubt provenance={provenance} />
            </Key>
          )}
          {ownLabel !== null && <Key line="own">{ownLabel}</Key>}
          {!hasZero && <span>{t('cut')}</span>}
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
            ys={ys}
            texts={line.map((_, index) => spoken(index))}
            readout={(index) => (
              <>
                <span>
                  {fmt.monthYear(line[index]!.date)}
                  {isCalculated(index) && ` · ${t('calculatedPoint')}`}
                </span>
                <b>{figure(line[index]!.value)}</b>
                {ownLabel !== null && (
                  <span>
                    {ownLabel} {figure(line[index]!.ownValue ?? 0)}
                  </span>
                )}
              </>
            )}
          >
            {(active) => (
              <>
                {ticksOf(shown.y, 5).map((tick) => (
                  <g key={tick} className="af-axis">
                    {tick !== 0 && <path d={`M${LEFT} ${y(tick).toFixed(1)}H${width}`} />}
                    <text x={LEFT - 10} y={y(tick)} dy="0.35em" textAnchor="end">
                      {fmt.axisValue(tick)}
                    </text>
                  </g>
                ))}
                {labelIndexes(labelXs, LABEL_ROOM).map((index) => (
                  <text
                    key={dates[index]}
                    className="af-axis-date"
                    x={labelXs[index]}
                    y={HEIGHT - 8}
                    textAnchor="middle"
                  >
                    {fmt.month(dates[index]!)}
                  </text>
                ))}
                {hasZero ? (
                  <path className="af-ground" d={`M${LEFT} ${zero.toFixed(1)}H${width}`} />
                ) : (
                  <Cut from={LEFT} to={width} y={floor} />
                )}
                <g
                  key={generation}
                  className="af-record"
                  data-draw={isFirst || generation > 0 || undefined}
                  data-again={generation > 0 || undefined}
                  style={{ '--af-steps': line.length } as React.CSSProperties}
                >
                  {hasDots && (
                    <path
                      className="af-drops"
                      d={xs
                        .map(
                          (x, index) =>
                            `M${x.toFixed(1)} ${(ys[index]! + 6).toFixed(1)}V${(hasZero ? zero : floor).toFixed(1)}`,
                        )
                        .join('')}
                    />
                  )}
                  {ownLabel !== null && (
                    <path
                      className="af-step"
                      data-line="own"
                      d={stepPath(
                        bounds,
                        line.map(({ ownValue }) => y(ownValue ?? 0)),
                        runs,
                        () => true,
                        true,
                      )}
                    />
                  )}
                  <path className="af-riser" d={stepPath(bounds, ys, runs, () => false, true)} />
                  <path
                    className="af-step"
                    d={stepPath(bounds, ys, runs, (index) => !isCalculated(index), false)}
                  />
                  <path
                    className="af-step"
                    data-line="calculated"
                    d={stepPath(bounds, ys, runs, isCalculated, false)}
                  />
                  {line.map(({ date }, index) =>
                    hasDots || index === last ? (
                      <circle
                        key={date}
                        cx={xs[index]}
                        cy={ys[index]}
                        r={4.5}
                        className="af-point"
                        data-line={isCalculated(index) ? 'calculated' : undefined}
                      />
                    ) : null,
                  )}
                </g>
                {active !== null && (
                  <g className="af-reading-line">
                    <path
                      style={{ transform: `translateY(${ys[active]!.toFixed(1)}px)` }}
                      d={`M${LEFT} 0H${width}`}
                    />
                    <circle cx={xs[active]} cy={ys[active]} r={6.5} />
                  </g>
                )}
              </>
            )}
          </Plot>
        )}
      </div>
    </Figure>
  );
}

interface CutProps {
  from: number;
  to: number;
  y: number;
}

const TOOTH = 8;

// The scale does not start at its zero, so its foot is torn and the legend says so.
function Cut({ from, to, y }: CutProps) {
  const teeth = Math.ceil((to - from) / TOOTH);
  return (
    <path
      className="af-cut"
      d={`M${from} ${y}${Array.from(
        { length: teeth },
        (_, index) =>
          `L${Math.min(to, from + (index + 1) * TOOTH).toFixed(1)} ${y + (index % 2 ? 0 : 5)}`,
      ).join('')}`}
    />
  );
}

interface KeyProps {
  line: 'read' | 'calculated' | 'own';
  children: ReactNode;
}

function Key({ line, children }: KeyProps) {
  return (
    <span className="af-key">
      <svg aria-hidden width="30" height="12">
        <path className="af-step" data-line={line === 'read' ? undefined : line} d="M0 6H30" />
        {line !== 'own' && (
          <circle
            className="af-point"
            data-line={line === 'read' ? undefined : line}
            cx="15"
            cy="6"
            r="4.5"
          />
        )}
      </svg>
      {children}
    </span>
  );
}

// Why part of the line is dashed: the day the last of the balances fell behind, or what is missing.
function Doubt({ provenance }: Pick<NetWorthChartSlotProps, 'provenance'>) {
  const t = useTranslations('designPreview.aforo.chart');
  const fmt = useFormatters();
  if (provenance === null) return null;
  const { allCheckedUntil, checked, estimated, neverChecked } = provenance;
  if (allCheckedUntil !== null) return t('calculatedSince', { date: fmt.date(allCheckedUntil) });
  if (neverChecked === 0) return t('calculatedUnknown');
  if (neverChecked === checked + estimated) return t('calculatedNever');
  return t('calculatedSomeNever', { count: neverChecked });
}
