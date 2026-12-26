'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';

import { ROUTES } from '@/config/routes';
import { CHECK_WINDOW_DAYS, type ProvenanceSummary } from '@/designs/provenance';
import { Approx, Tick } from '@/designs/trazo/marks/marks';
import type { StrokeState } from '@/designs/trazo/marks/wordmark-stroke';
import { useFormatters } from '@/lib/i18n/formatters';

// What the wordmark's stroke may claim about the balances. All of them checked, or no claim at all.
export function strokeFor(summary: ProvenanceSummary | null): StrokeState {
  if (summary === null) return 'line';
  if (summary.estimated > 0) return 'pencil';
  return summary.checked > 0 && summary.unknown === 0 ? 'ruled' : 'line';
}

interface BalancesNoteProps {
  provenance: ProvenanceSummary | null;
}

// The stroke, in words, beside it: how many balances are still pencil, or the oldest check of them all.
export function BalancesNote({ provenance }: BalancesNoteProps) {
  const t = useTranslations('designPreview.trazo.balances');
  const fmt = useFormatters();
  const stroke = strokeFor(provenance);

  if (provenance === null || stroke === 'line') return null;

  return (
    <Link href={ROUTES.accounts} className="tz-balances-note">
      {stroke === 'pencil' ? <Approx /> : <Tick />}
      {stroke === 'pencil'
        ? t('estimated', { count: provenance.estimated, days: CHECK_WINDOW_DAYS })
        : t('checked', { date: fmt.date(provenance.oldestChecked ?? '') })}
    </Link>
  );
}
