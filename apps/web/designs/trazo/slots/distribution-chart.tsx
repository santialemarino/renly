'use client';

import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ChartFigure, EmptyFigure } from '@/designs/trazo/charts/chart-figure';
import { useDrawing } from '@/designs/trazo/charts/use-drawing';
import type { DistributionChartSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

/*
 * What a total is made of, as a measured ledger: every name with its own figure and its share, and a
 * bracket as long as that share. One name alone has nothing to be compared with, so it is a sentence.
 */
export function DistributionChart({
  title,
  emptyLabel,
  slices,
  dataKey,
  toggle,
  footer,
}: DistributionChartSlotProps) {
  const t = useTranslations('designPreview.trazo.chart');
  const fmt = useFormatters();
  const { ref, isFirst } = useDrawing(`distribution-${dataKey}`);

  const top = slices[0];
  if (!top) {
    return <EmptyFigure title={title} label={emptyLabel} controls={toggle} footer={footer} />;
  }

  const largest = slices.reduce((best, slice) => (slice.value > best.value ? slice : best), top);
  const isAlone = slices.length === 1;

  return (
    <ChartFigure
      testId="trazo-chart-distribution"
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
      isAlone={isAlone}
    >
      <div ref={ref}>
        {(!isAlone || top.extra) && (
          <ul key={dataKey} className="tz-shares" data-draw={isFirst || undefined}>
            {slices.map(({ name, value, percentage, extra }, index) => (
              <li key={name} style={{ '--tz-step': index } as React.CSSProperties}>
                <span className="tz-share-name">{name}</span>
                <span className="tz-share-extra">{extra}</span>
                <MoneyFigure className="tz-share-value">{fmt.value(value)}</MoneyFigure>
                <span className="tz-share-pct">{fmt.sharePct(percentage)}%</span>
                <span aria-hidden className="tz-share-track">
                  <i
                    data-top={(name === largest.name && !isAlone) || undefined}
                    style={{ width: `${Math.max(0, Math.min(100, percentage))}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ChartFigure>
  );
}
