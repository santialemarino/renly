'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ChartFigure, EmptyFigure } from '@/designs/trazo/charts/chart-figure';
import { Hatch } from '@/designs/trazo/charts/patterns';
import { Plot } from '@/designs/trazo/charts/plot';
import {
  labelIndexes,
  monthEnd,
  runsOf,
  shareOf,
  ticksOf,
  timeOf,
} from '@/designs/trazo/charts/scale';
import { useDrawing } from '@/designs/trazo/charts/use-drawing';
import { useSeries } from '@/designs/trazo/charts/use-series';
import type { NetWorthChartSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

const HEIGHT = 300;
const TOP = 34;
const BOTTOM = 30;
const LEFT = 54;
const RIGHT = 10;
const LABEL_ROOM = 64;
/*
 * Net worth (or the portfolio) over time: straight lines from point to point, because the days between are
 * not known. Solid up to the last check of any balance and dashed from there on, where every figure is
 * what Renly worked out; with nothing on record about checks the line is plain and claims nothing.
 */
export function NetWorthChart(props: NetWorthChartSlotProps) {
  if (props.points.length === 0)
    return <EmptyFigure title={props.title} label={props.emptyLabel} />;
  return <DrawnNetWorth {...props} />;
}

function DrawnNetWorth({
  kind,
  title,
  valueLabel,
  ownLabel,
  points,
  currency,
  provenance,
}: NetWorthChartSlotProps) {
  const t = useTranslations('designPreview.trazo.chart');
  const fmt = useFormatters();
  const id = useId();
  const { ref, width, isFirst } = useDrawing(kind);
  const { shown, generation } = useSeries(points, currency);

  const line = shown.points;
  const x = (date: string) => LEFT + shareOf(shown.x, timeOf(date)) * (width - LEFT - RIGHT);
  const y = (value: number) => HEIGHT - BOTTOM - shareOf(shown.y, value) * (HEIGHT - TOP - BOTTOM);
  const xs = line.map(({ date }) => x(date));

  // Each point is its month at the close. The last one that closed before a check is the last drawn firm.
  const isEstimated = provenance !== null && provenance.estimated > 0;
  const latestCheck = provenance?.latestCheck ?? null;
  const firmUntil = !isEstimated
    ? line.length - 1
    : latestCheck === null
      ? 0
      : Math.max(0, line.filter(({ date }) => monthEnd(date) <= latestCheck).length - 1);
  const hasDashes = firmUntil < line.length - 1;

  const runs = runsOf(line.map(({ date }) => date));
  const pathOf = (from: number, to: number, valueOf: (index: number) => number) =>
    runs
      .flatMap(([start, end]) => {
        const first = Math.max(start, from);
        const last = Math.min(end, to);
        if (first >= last) return [];
        const steps = line.slice(first, last + 1).map((_, offset) => {
          const index = first + offset;
          return `${xs[index]!.toFixed(1)} ${y(valueOf(index)).toFixed(1)}`;
        });
        return [`M${steps.join('L')}`];
      })
      .join('');
  const total = (index: number) => line[index]!.value;
  const own = (index: number) => line[index]!.ownValue ?? 0;
  const zero = y(Math.max(shown.y.min, Math.min(shown.y.max, 0)));
  const area = runs
    .filter(([start, end]) => end > start)
    .map(
      ([start, end]) =>
        `${pathOf(start, end, total)}L${xs[end]!.toFixed(1)} ${zero}L${xs[start]!.toFixed(1)} ${zero}Z`,
    )
    .join('');
  // A point on its own between two gaps has no line to sit on.
  const lone = runs.filter(([start, end]) => start === end).map(([start]) => start);

  const first = points[0]!;
  const last = points.at(-1)!;
  const figure = (value: number) =>
    currency ? `${fmt.value(value)} ${currency}` : fmt.value(value);
  const money = (value: number) => <MoneyFigure>{figure(value)}</MoneyFigure>;
  const isFlat = points.every(({ value }) => value === first.value);
  const bold = (chunks: React.ReactNode) => <strong>{chunks}</strong>;
  const summary =
    points.length === 1
      ? t.rich('single', { date: fmt.monthYear(first.date), figure: () => money(first.value) })
      : isFlat
        ? t.rich('flat', {
            from: fmt.monthYear(first.date),
            to: fmt.monthYear(last.date),
            figure: () => money(first.value),
          })
        : t.rich('fromTo', {
            from: fmt.monthYear(first.date),
            to: fmt.monthYear(last.date),
            b: bold,
            start: () => money(first.value),
            end: () => money(last.value),
          });

  const spoken = (index: number) => {
    const { date, value, ownValue } = line[index]!;
    const parts = [fmt.monthYear(date), `${valueLabel} ${figure(value)}`];
    if (ownLabel !== null && ownValue !== null) parts.push(`${ownLabel} ${figure(ownValue)}`);
    if (hasDashes && index > firmUntil) parts.push(t('estimatedPoint'));
    return parts.join(', ');
  };

  return (
    <ChartFigure
      testId={`trazo-chart-${kind}`}
      title={title}
      summary={summary}
      table={{
        head: [t('monthHead'), valueLabel, ...(ownLabel === null ? [] : [ownLabel])],
        rows: points.map((point) => [
          fmt.monthYear(point.date),
          money(point.value),
          ...(ownLabel === null ? [] : [money(point.ownValue ?? 0)]),
        ]),
      }}
      legend={
        <>
          {ownLabel !== null && (
            <>
              <span className="tz-key">
                <i className="tz-key-line" />
                {valueLabel}
              </span>
              <span className="tz-key">
                <i className="tz-key-line" data-line="own" />
                {ownLabel}
              </span>
            </>
          )}
          {hasDashes && (
            <span className="tz-key">
              <i className="tz-key-line" data-line="dashed" />
              {latestCheck === null
                ? t('dashedNever')
                : t('dashedSince', { date: fmt.date(latestCheck) })}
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
            texts={line.map((_, index) => spoken(index))}
            readout={(index) => (
              <>
                <span>{fmt.monthYear(line[index]!.date)}</span>
                <b>
                  {hasDashes && index > firmUntil ? '≈ ' : ''}
                  {figure(total(index))}
                </b>
                {ownLabel !== null && (
                  <span>
                    {ownLabel} {figure(own(index))}
                  </span>
                )}
              </>
            )}
          >
            {(active) => (
              <>
                <defs>
                  <Hatch id={`${id}-hatch`} tone="line" />
                  <clipPath id={`${id}-sheet`}>
                    <rect x={LEFT} y={0} width={Math.max(0, width - LEFT)} height={HEIGHT} />
                  </clipPath>
                </defs>
                {ticksOf(shown.y).map((tick) => (
                  <g key={tick} className="tz-axis" data-zero={tick === 0 || undefined}>
                    <path d={`M${LEFT} ${y(tick).toFixed(1)}H${width}`} />
                    <text x={LEFT - 8} y={y(tick)} dy="0.35em" textAnchor="end">
                      {fmt.axisValue(tick)}
                    </text>
                  </g>
                ))}
                {labelIndexes(xs, LABEL_ROOM).map((index) => (
                  <text
                    key={line[index]!.date}
                    className="tz-axis-date"
                    x={xs[index]}
                    y={HEIGHT - 6}
                    textAnchor={
                      line.length === 1
                        ? 'middle'
                        : index === 0
                          ? 'start'
                          : index === line.length - 1
                            ? 'end'
                            : 'middle'
                    }
                  >
                    {fmt.month(line[index]!.date)}
                  </text>
                ))}
                <g clipPath={`url(#${id}-sheet)`}>
                  <g
                    key={generation}
                    className="tz-drawn"
                    data-draw={isFirst || generation > 0 || undefined}
                    data-again={generation > 0 || undefined}
                  >
                    <path d={area} fill={`url(#${id}-hatch)`} className="tz-area" />
                    {ownLabel !== null && (
                      <path
                        d={pathOf(0, line.length - 1, own)}
                        className="tz-line"
                        data-line="own"
                      />
                    )}
                    <path d={pathOf(0, firmUntil, total)} className="tz-line" />
                    {hasDashes && (
                      <path
                        d={pathOf(firmUntil, line.length - 1, total)}
                        className="tz-line"
                        data-line="dashed"
                      />
                    )}
                    {[...new Set([...lone, line.length - 1])].map((index) => (
                      <circle
                        key={index}
                        cx={xs[index]}
                        cy={y(total(index))}
                        r={4}
                        className="tz-point"
                        data-line={hasDashes && index > firmUntil ? 'dashed' : undefined}
                      />
                    ))}
                  </g>
                </g>
                {active !== null && (
                  <g className="tz-crosshair">
                    <path d={`M${xs[active]!.toFixed(1)} 0V${HEIGHT - BOTTOM}`} />
                    <path d={`M${LEFT} ${y(total(active)).toFixed(1)}H${width}`} />
                    <circle cx={xs[active]} cy={y(total(active))} r={5} />
                  </g>
                )}
              </>
            )}
          </Plot>
        )}
      </div>
    </ChartFigure>
  );
}
