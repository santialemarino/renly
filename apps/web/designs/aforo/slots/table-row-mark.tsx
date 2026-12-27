'use client';

import { useTranslations } from 'next-intl';

import { Dot } from '@/designs/aforo/marks/dot';
import type { TableRowMarkSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

/*
 * How the row's figure is known, in words after its dot. `tables.css` reads `data-af-mark` to draw the
 * level at the row's edge. Nothing on record, nothing drawn.
 */
export function TableRowMark({ provenance }: TableRowMarkSlotProps) {
  const t = useTranslations('designPreview.aforo.readings');
  const fmt = useFormatters();

  if (provenance.status === 'unknown') return null;

  const reading = provenance.status === 'checked' ? 'read' : 'calculated';
  return (
    <span className="af-row-mark" data-af-mark={reading}>
      <Dot reading={reading} />
      {provenance.asOf === null ? t('never') : t(reading, { date: fmt.date(provenance.asOf) })}
    </span>
  );
}
