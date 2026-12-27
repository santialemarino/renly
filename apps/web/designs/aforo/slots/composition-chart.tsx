'use client';

import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { barOf } from '@/designs/aforo/charts/bar';
import { EmptyFigure, Figure } from '@/designs/aforo/charts/figure';
import { Dot } from '@/designs/aforo/marks/dot';
import { readingOf } from '@/designs/aforo/reading';
import { LyingStaff } from '@/designs/aforo/staff/lying-staff';
import { compositionLead, isDebt } from '@/designs/composition';
import type { CompositionChartSlotProps } from '@/designs/types';
import { useDrawing } from '@/designs/use-drawing';
import { useFormatters } from '@/lib/i18n/formatters';

const SENTENCES = {
  allHeld: 'allIn',
  allOwed: 'allOwed',
  mostHeld: 'climbsMost',
  mostOwed: 'climbsMostOwed',
} as const;

/*
 * From the zero to the level, one step per thing: each part starts where the one before it ended, and what
 * is owed walks back. All on one ruler, with the amount and the share of every step written beside it.
 */
export function CompositionChart({
  title,
  emptyLabel,
  segments,
  cashProvenance,
}: CompositionChartSlotProps) {
  const t = useTranslations('designPreview.aforo.chart');
  const tHero = useTranslations('designPreview.aforo.hero');
  const fmt = useFormatters();
  const { ref, isFirst } = useDrawing('composition');

  const [top, ...others] = segments;
  if (!top) return <EmptyFigure title={title} label={emptyLabel} />;

  const byValue = [...segments].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const drawn = [
    ...byValue.filter((segment) => !isDebt(segment)),
    ...byValue.filter((segment) => isDebt(segment)),
  ];
  const lead = compositionLead([top, ...others]);
  const reading = readingOf(cashProvenance);

  let at = 0;
  const steps = drawn.map((segment) => {
    const from = at;
    at += isDebt(segment) ? -Math.abs(segment.value) : segment.value;
    return { segment, from: Math.min(from, at), to: Math.max(from, at), start: from };
  });
  const start = Math.min(0, ...steps.map(({ from }) => from));
  const end = Math.max(start + 1e-9, ...steps.map(({ to }) => to));
  const pct = (value: number) => ((value - start) / (end - start)) * 100;

  return (
    <Figure
      testId="aforo-chart-composition"
      title={title}
      summary={t.rich(SENTENCES[lead.sentence], {
        name: lead.segment.label,
        b: (chunks) => <strong>{chunks}</strong>,
        share: `${fmt.sharePct(lead.segment.percentage)}%`,
        figure: () => (
          <MoneyFigure>
            {lead.isOwed && '−'}
            {fmt.value(Math.abs(lead.segment.value))}
          </MoneyFigure>
        ),
      })}
      table={null}
    >
      <div ref={ref} className="af-climb" data-draw={isFirst || undefined}>
        <div className="af-climb-ruler">
          <LyingStaff start={start} end={end} format={fmt.axisValue} />
        </div>
        <ul>
          {steps.map(({ segment, from, to, start: begins }, index) => {
            const isOwed = isDebt(segment);
            const bar = barOf(pct(from), pct(to));
            return (
              <li key={segment.key} style={{ '--af-step': index } as React.CSSProperties}>
                <span className="af-climb-name">
                  {segment.label}
                  {segment.kind === 'cash' && reading === 'calculated' && (
                    <span>
                      <Dot reading="calculated" />
                      {t('calculatedPoint')}
                    </span>
                  )}
                  {bar.isEnlarged && <span>{tHero('notToScale')}</span>}
                </span>
                <span aria-hidden className="af-climb-track">
                  {index > 0 && <b style={{ left: `${pct(begins)}%` }} />}
                  <i
                    data-kind={isOwed ? 'owed' : segment.kind}
                    style={{ left: `${bar.left}%`, width: `${bar.width}%` }}
                  />
                </span>
                <span className="af-climb-value">
                  <MoneyFigure>
                    {isOwed && segment.value > 0 && '−'}
                    {fmt.value(segment.value)}
                  </MoneyFigure>
                  <span>{fmt.sharePct(segment.percentage)}%</span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </Figure>
  );
}
