'use client';

import { useTranslations } from 'next-intl';

import type { CardCyclesSlotProps } from '@/designs/types';

const DAYS = 31;
const ALL_DAYS = Array.from({ length: DAYS }, (_, index) => index + 1);
const NUMBERED = [1, 5, 10, 15, 20, 25, 31];
// The middle of a day's place on the scale, in percent.
const at = (day: number) => ((day - 0.5) / DAYS) * 100;

// The month as one scale over every card: a post where it closes, a weight where it is due.
export function CardCycles({ cards, today }: CardCyclesSlotProps) {
  const t = useTranslations('designPreview.aforo.cycles');
  if (cards.length === 0) return null;

  return (
    <section className="af-cycles" data-testid="aforo-cycles" aria-label={t('title')}>
      <h3>{t('title')}</h3>
      <div aria-hidden className="af-cycles-scale">
        <div>
          <svg viewBox="0 0 100 14" preserveAspectRatio="none">
            <path
              d={ALL_DAYS.map(
                (day) => `M${at(day).toFixed(2)} 14v-${NUMBERED.includes(day) ? 12 : 6}`,
              ).join('')}
            />
          </svg>
          {NUMBERED.map((day) => (
            <span key={day} style={{ left: `${at(day)}%` }}>
              {day}
            </span>
          ))}
          {today !== null && <i style={{ left: `${at(today)}%` }} />}
        </div>
      </div>
      <ul>
        {cards.map(({ id, name, closingDay, dueDay }) => (
          <li key={id}>
            <span className="af-cycles-name">
              {name}
              <span>
                {closingDay === dueDay
                  ? t('sameDay', { day: closingDay })
                  : t('days', { closing: closingDay, due: dueDay })}
              </span>
            </span>
            <span aria-hidden className="af-cycles-track">
              {/* From the close to the due day, around the end of the month when it falls after it. */}
              {(closingDay < dueDay
                ? [[closingDay, dueDay]]
                : closingDay > dueDay
                  ? [
                      [closingDay, DAYS + 0.5],
                      [0.5, dueDay],
                    ]
                  : []
              ).map(([from, to]) => (
                <b key={from} style={{ left: `${at(from!)}%`, width: `${at(to!) - at(from!)}%` }} />
              ))}
              <i data-kind="close" style={{ left: `${at(closingDay)}%` }} />
              <i data-kind="due" style={{ left: `${at(dueDay)}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <p aria-hidden className="af-legend">
        {(['close', 'due'] as const).map((kind) => (
          <span key={kind} className="af-key">
            <i data-kind={kind} />
            {t(kind)}
          </span>
        ))}
        {today !== null && (
          <span className="af-key">
            <i data-kind="today" />
            {t('today')}
          </span>
        )}
      </p>
    </section>
  );
}
