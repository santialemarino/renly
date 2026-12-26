'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ChartFigure, EmptyFigure } from '@/designs/trazo/charts/chart-figure';
import { useDrawing } from '@/designs/trazo/charts/use-drawing';
import { Pit, Volume, VOLUME_ROOM, type VolumeVoice } from '@/designs/trazo/charts/volume';
import { EstimateMark } from '@/designs/trazo/marks/estimate-mark';
import type { CompositionChartSlotProps, CompositionSegment } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

// The tallest volume and the deepest pit, in pixels, on a phone and above.
const TALLEST = { narrow: 124, wide: 196 };
const DEEPEST = { narrow: 90, wide: 120 };
const NARROW = 520;
// The least a volume with its figure under it needs.
const MIN_COLUMN = 168;
// An amount too small for the scale still leaves a line.
const LEAST = 2;

/*
 * What the money is in, as an elevation: volumes on one ground line, all to one scale, and what is owed
 * dug under it. A scale that never bends would hide the small ones, so each volume shows its top and
 * prints its own figure and share. Where they do not fit side by side they stand on more ground lines.
 */
export function CompositionChart({
  title,
  emptyLabel,
  segments,
  cashProvenance,
}: CompositionChartSlotProps) {
  const t = useTranslations('designPreview.trazo.chart');
  const fmt = useFormatters();
  const id = useId();
  const { ref, width, isFirst } = useDrawing('composition');

  const top = segments[0];
  if (!top) return <EmptyFigure title={title} label={emptyLabel} />;

  const isDebt = ({ kind, value }: CompositionSegment) => kind === 'liabilities' || value < 0;
  const byValue = [...segments].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const owned = byValue.filter((segment) => !isDebt(segment));
  const owed = byValue.filter(isDebt);
  const drawn = [...owned, ...owed];
  const largest = owned[0] ?? top;

  const size = width < NARROW ? 'narrow' : 'wide';
  const columns = Math.max(1, Math.min(drawn.length, Math.max(2, Math.floor(width / MIN_COLUMN))));
  const column = width / columns;
  const front = Math.round(Math.min(150, Math.max(56, column * 0.5)));
  const depth = Math.round(front * 0.3);
  const scale = Math.min(
    TALLEST[size] / Math.max(1e-9, ...owned.map(({ value }) => value)),
    DEEPEST[size] / Math.max(1e-9, ...owed.map(({ value }) => Math.abs(value))),
  );

  const cashVoice: VolumeVoice =
    cashProvenance === null
      ? 'plain'
      : cashProvenance.estimated > 0
        ? 'pencil'
        : cashProvenance.checked > 0 && cashProvenance.unknown === 0
          ? 'ink'
          : 'plain';
  const voiceOf = ({ kind }: CompositionSegment) => (kind === 'cash' ? cashVoice : 'plain');

  return (
    <ChartFigure
      testId="trazo-chart-composition"
      title={title}
      summary={t.rich(drawn.length === 1 ? 'allIn' : 'standsMost', {
        name: largest.label,
        b: (chunks) => <strong>{chunks}</strong>,
        share: `${fmt.sharePct(largest.percentage)}%`,
        figure: () => (
          <span className="tz-about">
            {voiceOf(largest) === 'pencil' && <EstimateMark />}
            <MoneyFigure>{fmt.value(largest.value)}</MoneyFigure>
          </span>
        ),
      })}
      table={null}
    >
      <div ref={ref} className="tz-elevation-stage">
        <ul
          className="tz-volumes"
          data-draw={isFirst || undefined}
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {drawn.map((segment, index) => {
            const height = Math.max(LEAST, Math.abs(segment.value) * scale);
            const debt = isDebt(segment);
            const voice = voiceOf(segment);
            return (
              <li key={segment.key} style={{ '--tz-step': index } as React.CSSProperties}>
                <div className="tz-volume-up">
                  {width > 0 && !debt && (
                    <Volume
                      id={`${id}-${segment.key}`}
                      voice={voice}
                      front={front}
                      height={height}
                      depth={depth}
                    />
                  )}
                </div>
                <div className="tz-volume-down">
                  {width > 0 && debt && (
                    <Pit id={`${id}-${segment.key}`} front={front} height={height} />
                  )}
                </div>
                <div className="tz-volume-label" style={{ paddingLeft: VOLUME_ROOM }}>
                  <span className="tz-volume-name">{segment.label}</span>
                  <span className="tz-volume-figure" data-voice={debt ? 'debt' : voice}>
                    {voice === 'pencil' && <EstimateMark />}
                    <MoneyFigure>
                      {debt && segment.value > 0 && '−'}
                      {fmt.value(segment.value)}
                    </MoneyFigure>
                  </span>
                  <span className="tz-volume-share">{fmt.sharePct(segment.percentage)}%</span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </ChartFigure>
  );
}
