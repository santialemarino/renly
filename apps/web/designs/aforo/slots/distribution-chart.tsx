'use client';

import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { barOf } from '@/designs/aforo/charts/bar';
import { EmptyFigure, Figure } from '@/designs/aforo/charts/figure';
import { LyingStaff } from '@/designs/aforo/staff/lying-staff';
import type { DistributionChartSlotProps } from '@/designs/types';
import { useDrawing } from '@/designs/use-drawing';
import { useFormatters } from '@/lib/i18n/formatters';

// The ruler reaches the largest share, and never less than this much of the total.
const LEAST_END = 10;

// What a total is made of: every name measured from the same zero, on a ruler of percentages.
export function DistributionChart({
  title,
  emptyLabel,
  slices,
  dataKey,
  toggle,
  footer,
}: DistributionChartSlotProps) {
  const t = useTranslations('designPreview.aforo.chart');
  const tHero = useTranslations('designPreview.aforo.hero');
  const fmt = useFormatters();
  const { ref, isFirst } = useDrawing(`distribution-${dataKey}`);

  const top = slices[0];
  if (!top) {
    return <EmptyFigure title={title} label={emptyLabel} controls={toggle} footer={footer} />;
  }

  const largest = slices.reduce((best, slice) => (slice.value > best.value ? slice : best), top);
  const isAlone = slices.length === 1;
  const end = Math.max(LEAST_END, ...slices.map(({ percentage }) => percentage));

  return (
    <Figure
      testId="aforo-chart-distribution"
      title={title}
      summary={t.rich(isAlone ? 'allIn' : 'mostIn', {
        name: largest.name,
        b: (chunks) => <strong>{chunks}</strong>,
        share: `${fmt.sharePct(largest.percentage)}%`,
        figure: () => <MoneyFigure>{fmt.value(largest.value)}</MoneyFigure>,
      })}
      table={null}
      controls={toggle}
      footer={footer}
    >
      <div ref={ref}>
        {(!isAlone || top.extra) && (
          <div key={dataKey} className="af-shares" data-draw={isFirst || undefined}>
            {!isAlone && (
              <div className="af-shares-ruler">
                <LyingStaff start={0} end={end} format={(value) => `${fmt.pct(value)}%`} />
              </div>
            )}
            <ul>
              {slices.map(({ name, value, percentage, extra }, index) => {
                const bar = barOf(0, Math.min(100, (percentage / end) * 100));
                return (
                  <li key={name} style={{ '--af-step': index } as React.CSSProperties}>
                    <span className="af-share-name">
                      {name}
                      {extra && <span>{extra}</span>}
                      {bar.isEnlarged && <span>{tHero('notToScale')}</span>}
                    </span>
                    <span aria-hidden className="af-share-track">
                      <i
                        data-top={(name === largest.name && !isAlone) || undefined}
                        style={{ width: `${bar.width}%` }}
                      />
                    </span>
                    <span className="af-share-value">
                      <MoneyFigure>{fmt.value(value)}</MoneyFigure>
                      <span>{fmt.sharePct(percentage)}%</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </Figure>
  );
}
