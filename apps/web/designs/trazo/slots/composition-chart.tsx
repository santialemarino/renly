'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { compositionLead, isDebt } from '@/designs/composition';
import { ChartFigure, EmptyFigure } from '@/designs/trazo/charts/chart-figure';
import { Pit, Volume, type VolumeVoice } from '@/designs/trazo/charts/volume';
import { EstimateMark } from '@/designs/trazo/marks/estimate-mark';
import type { CompositionChartSlotProps, CompositionSegment } from '@/designs/types';
import { useDrawing } from '@/designs/use-drawing';
import { useFormatters } from '@/lib/i18n/formatters';

// The tallest volume and the deepest pit, in pixels, on a phone and above.
const TALLEST = { narrow: 156, wide: 224 };
const DEEPEST = { narrow: 72, wide: 96 };
const NARROW = 520;
// The least a volume with its whole figure under it needs, and with its name and a short one.
const MIN_COLUMN = 156;
const MIN_SHORT_COLUMN = 84;
// The least that can still be seen and named. What is drawn taller than its value is said to be.
const LEAST = 10;

const SENTENCES = {
  allHeld: 'allIn',
  allOwed: 'allOwed',
  mostHeld: 'standsMost',
  mostOwed: 'standsMostOwed',
} as const;

/*
 * What the money is in, as an elevation: volumes from the smallest to the largest on one ground line,
 * to one scale, and before them what is owed, dug under it. Where the whole figures do not fit under the
 * volumes these carry short ones, and a list under the drawing has them whole.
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

  const [top, ...others] = segments;
  if (!top) return <EmptyFigure title={title} label={emptyLabel} />;

  const byValue = [...segments].sort((a, b) => Math.abs(a.value) - Math.abs(b.value));
  const owned = byValue.filter((segment) => !isDebt(segment));
  const owed = byValue.filter(isDebt);
  const drawn = [...owed, ...owned];
  const lead = compositionLead([top, ...others]);

  const size = width < NARROW ? 'narrow' : 'wide';
  const isShort = width / drawn.length < MIN_COLUMN;
  const columns = isShort
    ? Math.max(1, Math.min(drawn.length, Math.floor(width / MIN_SHORT_COLUMN)))
    : drawn.length;
  const column = width / columns;
  const front = Math.round(Math.min(120, column * 0.56));
  const depth = Math.round(Math.min(34, front * 0.4));
  const scale = Math.min(
    TALLEST[size] / Math.max(1e-9, ...owned.map(({ value }) => value)),
    DEEPEST[size] / Math.max(1e-9, ...owed.map(({ value }) => Math.abs(value))),
  );

  const heightOf = ({ value }: CompositionSegment) => Math.abs(value) * scale;
  const enlarged = drawn.filter((segment) => heightOf(segment) < LEAST);

  const cashVoice: VolumeVoice =
    cashProvenance === null
      ? 'plain'
      : cashProvenance.estimated > 0
        ? 'pencil'
        : cashProvenance.checked > 0 && cashProvenance.unknown === 0
          ? 'ink'
          : 'plain';
  const voiceOf = ({ kind }: CompositionSegment) => (kind === 'cash' ? cashVoice : 'plain');

  const figureOf = (segment: CompositionSegment) => (
    <span className="tz-volume-figure" data-voice={isDebt(segment) ? 'debt' : voiceOf(segment)}>
      {voiceOf(segment) === 'pencil' && <EstimateMark />}
      <MoneyFigure>
        {isDebt(segment) && segment.value > 0 && '−'}
        {fmt.value(segment.value)}
      </MoneyFigure>
    </span>
  );
  const shareLabel = ({ percentage }: CompositionSegment) => (
    <span className="tz-volume-share">{fmt.sharePct(percentage)}%</span>
  );

  return (
    <ChartFigure
      testId="trazo-chart-composition"
      title={title}
      summary={t.rich(SENTENCES[lead.sentence], {
        name: lead.segment.label,
        b: (chunks) => <strong>{chunks}</strong>,
        share: `${fmt.sharePct(lead.segment.percentage)}%`,
        figure: () => (
          <span className="tz-about">
            {voiceOf(lead.segment) === 'pencil' && <EstimateMark />}
            <MoneyFigure>
              {lead.isOwed && '−'}
              {fmt.value(Math.abs(lead.segment.value))}
            </MoneyFigure>
          </span>
        ),
      })}
      table={null}
    >
      <div ref={ref} className="tz-elevation-stage">
        <ul
          aria-hidden={isShort || undefined}
          className="tz-volumes"
          data-short={isShort || undefined}
          data-draw={isFirst || undefined}
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {drawn.map((segment, index) => {
            const height = Math.max(LEAST, heightOf(segment));
            const debt = isDebt(segment);
            return (
              <li key={segment.key} style={{ '--tz-step': index } as React.CSSProperties}>
                <div className="tz-volume-up" data-dug={debt || undefined}>
                  {width > 0 && !debt && (
                    <Volume
                      id={`${id}-${segment.key}`}
                      voice={voiceOf(segment)}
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
                <div className="tz-volume-label">
                  <span className="tz-volume-name">{segment.label}</span>
                  {isShort ? (
                    <span className="tz-volume-short">
                      {debt && segment.value > 0 && '−'}
                      {fmt.axisValue(segment.value)}
                    </span>
                  ) : (
                    <>
                      {figureOf(segment)}
                      {shareLabel(segment)}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {width > 0 && enlarged.length > 0 && (
          <p className="tz-volume-note">
            {t('notToScale', {
              count: enlarged.length,
              names: fmt.list(enlarged.map(({ label }) => label)),
            })}
          </p>
        )}
        {isShort && (
          <ul className="tz-volume-list">
            {drawn.map((segment) => (
              <li key={segment.key}>
                <span className="tz-volume-name">{segment.label}</span>
                {figureOf(segment)}
                {shareLabel(segment)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </ChartFigure>
  );
}
