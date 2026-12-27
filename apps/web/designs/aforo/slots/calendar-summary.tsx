'use client';

import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import type { CalendarSummarySlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

// Room for the deepest day, however many things fall on it.
const LINE = 14;
const DROP = 22;

/*
 * The month laid down as a scale, with a plumb line let down from every day something falls due: as many
 * weights on it as payments. Under it, what each kind adds up to.
 */
export function CalendarSummary({
  daysInMonth,
  today,
  marks,
  totals,
  hasCardCharges,
}: CalendarSummarySlotProps) {
  const t = useTranslations('designPreview.aforo.calendar');
  const fmt = useFormatters();
  if (marks.length === 0) return null;

  const days = Array.from({ length: daysInMonth }, (_, index) => {
    const day = index + 1;
    return { day, falls: marks.filter((mark) => mark.day === day) };
  });
  const deepest = Math.max(...days.map(({ falls }) => falls.length));
  const groups = [
    { key: 'commitments', kind: 'plan' },
    { key: 'cardDues', kind: 'card' },
    { key: 'paid', kind: 'paid' },
  ] as const;

  return (
    <section className="af-calendar" data-testid="aforo-calendar">
      <div
        aria-hidden
        className="af-month"
        style={{
          gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))`,
          paddingBottom: DROP + deepest * LINE,
        }}
      >
        {days.map(({ day, falls }) => (
          <div
            key={day}
            data-today={day === today || undefined}
            data-major={day === 1 || day % 5 === 0 || undefined}
          >
            <span>{day}</span>
            {falls.length > 0 && (
              <b style={{ height: DROP + falls.length * LINE - 8 }}>
                {falls.map(({ kind }, index) => (
                  <i key={index} data-kind={kind} style={{ bottom: index * LINE - 6 }} />
                ))}
              </b>
            )}
          </div>
        ))}
      </div>
      <dl className="af-calendar-totals">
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
                    <small>{currency}</small> {fmt.amount(amount, currency)}
                  </MoneyFigure>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
      {hasCardCharges && totals.cardDues.length > 0 && (
        <p className="af-calendar-note">{t('overlap')}</p>
      )}
    </section>
  );
}
