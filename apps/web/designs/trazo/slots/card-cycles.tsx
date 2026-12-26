'use client';

import { useTranslations } from 'next-intl';

import type { CardCyclesSlotProps } from '@/designs/types';

const DAYS = 31;
const LABELS = [1, 5, 10, 15, 20, 25, 31];
// The middle of a day's place on the ruler, in percent.
const at = (day: number) => ((day - 0.5) / DAYS) * 100;

// When every card closes and when it is due, on one ruler, so the days they share are seen at once.
export function CardCycles({ cards, today }: CardCyclesSlotProps) {
  const t = useTranslations('designPreview.trazo.cycles');
  if (cards.length === 0) return null;

  return (
    <section className="tz-cycles" data-testid="trazo-cycles" aria-label={t('title')}>
      <h3>{t('title')}</h3>
      <div className="tz-cycles-board">
        <div aria-hidden className="tz-cycles-scale">
          <div>
            {LABELS.map((day) => (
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
              <span className="tz-cycles-name">{name}</span>
              <span className="tz-cycles-words">
                {closingDay === dueDay
                  ? t('sameDay', { day: closingDay })
                  : t('days', { closing: closingDay, due: dueDay })}
              </span>
              <span aria-hidden className="tz-cycles-track">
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
                  <b
                    key={from}
                    style={{ left: `${at(from!)}%`, width: `${at(to!) - at(from!)}%` }}
                  />
                ))}
                <i data-kind="close" style={{ left: `${at(closingDay)}%` }} />
                <i data-kind="due" style={{ left: `${at(dueDay)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      </div>
      <p aria-hidden className="tz-legend">
        <span className="tz-key">
          <i data-kind="close" />
          {t('closes')}
        </span>
        <span className="tz-key">
          <i data-kind="due" />
          {t('due')}
        </span>
        {today !== null && (
          <span className="tz-key">
            <i data-kind="today" />
            {t('today')}
          </span>
        )}
      </p>
    </section>
  );
}
