'use client';

import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import type { CalendarSummarySlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

// The month as a ruler, a mark standing on every day something falls due, and what it adds up to.
export function CalendarSummary({
  daysInMonth,
  today,
  marks,
  totals,
  hasCardCharges,
}: CalendarSummarySlotProps) {
  const t = useTranslations('designPreview.trazo.calendar');
  const fmt = useFormatters();
  if (marks.length === 0) return null;

  const days = Array.from({ length: daysInMonth }, (_, index) => index + 1);
  const groups = [
    { key: 'commitments', kind: 'plan' },
    { key: 'cardDues', kind: 'card' },
    { key: 'paid', kind: 'paid' },
  ] as const;

  return (
    <section className="tz-calendar" data-testid="trazo-calendar">
      <div
        aria-hidden
        className="tz-month"
        style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}
      >
        {days.map((day) => (
          <div key={day} data-today={day === today || undefined}>
            <span className="tz-month-marks">
              {marks
                .filter((mark) => mark.day === day)
                .map((mark, index) => (
                  <i key={index} data-kind={mark.kind} />
                ))}
            </span>
            <span className="tz-month-day" data-major={day === 1 || day % 5 === 0 || undefined}>
              {day}
            </span>
          </div>
        ))}
      </div>
      <dl className="tz-calendar-totals">
        {groups.map(({ key, kind }) => {
          const amounts = totals[key];
          if (amounts.length === 0) return null;
          return (
            <div key={key}>
              <dt>
                <i aria-hidden data-kind={kind} />
                {t(key)}
              </dt>
              <dd>
                {amounts.map(({ currency, amount }) => (
                  <MoneyFigure key={currency}>
                    {fmt.amount(amount, currency)} <small>{currency}</small>
                  </MoneyFigure>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
      {hasCardCharges && totals.cardDues.length > 0 && (
        <p className="tz-calendar-note">{t('overlap')}</p>
      )}
    </section>
  );
}
