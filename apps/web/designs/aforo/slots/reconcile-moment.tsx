'use client';

import { useState, type CSSProperties } from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from '@repo/ui/components';
import { MoneyFigure } from '@/components/money-figure';
import { Dot } from '@/designs/aforo/marks/dot';
import { NUMBER_CLEAR, windowNumbers } from '@/designs/aforo/staff/numbers';
import { StaffUnit } from '@/designs/aforo/staff/staff-unit';
import { staffWindow, windowMarks, windowY } from '@/designs/aforo/staff/window';
import { useRememberedMoment, useReplayedMoment } from '@/designs/moment-replay';
import type { ReconcileMomentSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

const HEIGHT = 300;

/*
 * The reading is taken. The level Renly had calculated stays as a dashed line, the solid one leaves it and
 * settles where the balance really is, and what lies between them is the difference. Only the figures the
 * save answered with: nothing counts up between them. It stays until the reader closes it.
 */
export function ReconcileMoment({ onDone, ...figures }: ReconcileMomentSlotProps) {
  const t = useTranslations('designPreview.aforo');
  const fmt = useFormatters();
  const [plays, setPlays] = useState(0);

  const { accountName, currencyCode, asOf, before, after, difference } = figures;

  useRememberedMoment(figures);

  const amount = (value: string) => fmt.amount(value, currencyCode);
  const gap = Number(difference);
  const view = staffWindow(HEIGHT, Number(before), Number(after));
  const calculated = windowY(view, Number(before));
  const read = windowY(view, Number(after));
  const zero = windowY(view, 0);
  const hasZero = zero > 0 && zero < HEIGHT;
  const marks = windowMarks(view, (y) =>
    [calculated, read].every((line) => Math.abs(line - y) > NUMBER_CLEAR),
  );
  const { base, numbers } = windowNumbers(marks, fmt.value);
  const isOver = read <= calculated;
  // Printed once, beside the balance; the figures read on their own say it too.
  const spokenCurrency = <span className="sr-only"> {currencyCode}</span>;

  return (
    <div className="af-moment" data-testid="aforo-moment">
      <p className="af-moment-name">{accountName ?? t('moment.balance')}</p>
      <div
        key={plays}
        className="af-moment-board"
        data-same={gap === 0 || undefined}
        style={
          {
            height: HEIGHT,
            '--af-from': `${(calculated - read).toFixed(1)}px`,
            '--af-chars': Math.max(amount(before).length, amount(after).length),
          } as CSSProperties
        }
      >
        <div aria-hidden className="af-staff" data-torn={!hasZero || undefined}>
          <svg viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" height={HEIGHT}>
            {zero < HEIGHT && (
              <rect
                className="af-staff-under"
                y={Math.max(0, zero)}
                width="100"
                height={HEIGHT - Math.max(0, zero)}
              />
            )}
            <path className="af-staff-reached" d={marks.over} />
            <path className="af-staff-ticks" d={marks.under} />
          </svg>
          {numbers.map(({ value, y, text }) => (
            <span key={value} data-under={value < 0 || undefined} style={{ top: y }}>
              {text}
            </span>
          ))}
        </div>
        <StaffUnit base={base} currency={currencyCode} />
        {hasZero && <i aria-hidden className="af-zero" style={{ top: zero }} />}
        {gap !== 0 && (
          <i
            aria-hidden
            className="af-moment-gap"
            data-side={isOver ? 'over' : 'under'}
            style={{ top: Math.min(calculated, read), height: Math.abs(calculated - read) }}
          />
        )}
        <i aria-hidden className="af-moment-calculated" style={{ top: calculated }} />
        <i aria-hidden className="af-moment-read" style={{ top: read }} />
        <p
          className="af-moment-before"
          data-side={isOver ? 'under' : 'over'}
          style={{ top: calculated }}
        >
          <span>{gap === 0 ? t('moment.same') : t('moment.before')}</span>
          {gap !== 0 && (
            <MoneyFigure>
              {amount(before)}
              {spokenCurrency}
            </MoneyFigure>
          )}
        </p>
        {gap !== 0 && (
          <p className="af-moment-difference" style={{ top: (calculated + read) / 2 }}>
            <span>{t('moment.difference')}</span>
            <MoneyFigure>
              {gap > 0 && '+'}
              {amount(difference)}
              {spokenCurrency}
            </MoneyFigure>
          </p>
        )}
        <p className="af-moment-after" data-side={isOver ? 'over' : 'under'} style={{ top: read }}>
          <span>{t('moment.after')}</span>
          <MoneyFigure>
            <small>{currencyCode}</small> {amount(after)}
          </MoneyFigure>
        </p>
      </div>
      <p role="status" key={`read-${plays}`} className="af-moment-check">
        <Dot reading="read" />
        {t('readings.read', { date: fmt.date(asOf) })}
      </p>
      <div className="af-moment-actions">
        <Button type="button" variant="ghost" onClick={() => setPlays(plays + 1)}>
          <RotateCcw aria-hidden className="size-4" />
          {t('moment.again')}
        </Button>
        <Button type="button" autoFocus onClick={onDone}>
          {t('moment.done')}
        </Button>
      </div>
    </div>
  );
}

// Plays the last reading of the visit again when the switcher asks for the page's motion.
export function MomentReplay() {
  const t = useTranslations('designPreview.aforo.moment');
  const { figures, open, setOpen } = useReplayedMoment();

  if (!figures) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <ReconcileMoment {...figures} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
