'use client';

import { useTranslations } from 'next-intl';

import { Approx, Tick } from '@/designs/trazo/marks/marks';
import type { TableRowMarkSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

// Rows whose own date is the date of the check, printed in the same cell as the mark.
const DATED_KINDS: readonly TableRowMarkSlotProps['kind'][] = ['expense', 'income'];

/*
 * The margin of a ruled row. `tables.css` reads `data-tz-mark` to write the row's figures in ink or in
 * pencil. Nothing on record, nothing drawn.
 */
export function TableRowMark({ kind, provenance }: TableRowMarkSlotProps) {
  const t = useTranslations('designPreview.trazo.mark');
  const fmt = useFormatters();

  if (provenance.status === 'unknown') return null;

  const isChecked = provenance.status === 'checked';
  const note =
    provenance.asOf === null
      ? t('neverChecked')
      : t(isChecked ? 'checkedOn' : 'estimatedSince', { date: fmt.date(provenance.asOf) });

  return (
    <span className="tz-row-mark" data-tz-mark={provenance.status}>
      {isChecked ? <Tick /> : <Approx />}
      <span className={DATED_KINDS.includes(kind) ? 'sr-only' : 'tz-row-note'}>{note}</span>
    </span>
  );
}
