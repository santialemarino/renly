'use client';

import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from '@repo/ui/components';
import { MoneyFigure } from '@/components/money-figure';
import { Tick } from '@/designs/trazo/marks/marks';
import { ReconcileScene } from '@/designs/trazo/slots/reconcile-scene';
import type { ReconcileMomentSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

type Figures = Omit<ReconcileMomentSlotProps, 'onDone'>;

/*
 * The last check of this visit. The switcher's replay remounts the whole page, dialog included, so what
 * it should play again has to outlive the page: `MomentReplay` reads it from here.
 */
let lastMoment: { figures: Figures; replay: string | undefined } | null = null;

const replayCount = () => document.documentElement.dataset.replay;

/*
 * Pencil becomes ink, in two steps: the line Renly had worked out settles on the balance the reader typed
 * while the difference opens in red, and then ink runs along that same line. Only at the end is the
 * figure set in ink, with its tick and its date. Only the figures the save answered with: nothing counts
 * up between them. It stays until the reader closes it.
 */
export function ReconcileMoment({ onDone, ...figures }: ReconcileMomentSlotProps) {
  const t = useTranslations('designPreview.trazo.moment');
  const fmt = useFormatters();
  const [plays, setPlays] = useState(0);

  const { accountName, currencyCode, asOf, before, after, difference } = figures;

  useEffect(() => {
    lastMoment = { figures, replay: replayCount() };
    // The figures of one save never change while it is on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const amount = (value: string) => fmt.amount(value, currencyCode);
  const gap = Number(difference);

  return (
    <div className="tz-moment" data-testid="trazo-moment">
      <div key={plays} className="tz-moment-sheet">
        <p className="tz-moment-name">{accountName ?? t('balance')}</p>
        <p
          aria-hidden
          className="tz-moment-figure"
          style={{ '--tz-chars': amount(after).length } as React.CSSProperties}
        >
          <MoneyFigure>
            {amount(after)} <small>{currencyCode}</small>
          </MoneyFigure>
        </p>
        <p role="status" className="tz-moment-check">
          <Tick />
          {t('checkedOn', { date: fmt.date(asOf) })}
        </p>
        <ReconcileScene
          before={amount(before)}
          after={amount(after)}
          difference={gap === 0 ? null : `${gap > 0 ? '+' : ''}${amount(difference)}`}
          isUp={gap > 0}
          asOf={asOf}
        />
        <dl className="tz-moment-ledger">
          <div className="sr-only">
            <dt>{t('before')}</dt>
            <dd>
              <MoneyFigure>
                {amount(before)} {currencyCode}
              </MoneyFigure>
            </dd>
          </div>
          <div className="sr-only">
            <dt>{t('after')}</dt>
            <dd>
              <MoneyFigure>
                {amount(after)} {currencyCode}
              </MoneyFigure>
            </dd>
          </div>
          <div className="tz-moment-gap">
            <dt>{t('difference')}</dt>
            <dd>
              {gap === 0 ? (
                t('none')
              ) : (
                <MoneyFigure>
                  {gap > 0 && '+'}
                  {amount(difference)}
                </MoneyFigure>
              )}
            </dd>
          </div>
        </dl>
      </div>
      <div className="tz-moment-actions">
        <Button type="button" variant="ghost" onClick={() => setPlays(plays + 1)}>
          <RotateCcw aria-hidden className="size-4" />
          {t('again')}
        </Button>
        <Button type="button" autoFocus onClick={onDone}>
          {t('done')}
        </Button>
      </div>
    </div>
  );
}

// Plays the last check of the visit again when the switcher asks for the page's motion.
export function MomentReplay() {
  const t = useTranslations('designPreview.trazo.moment');
  const [figures, setFigures] = useState<Figures | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!lastMoment || lastMoment.replay === replayCount()) return;
    lastMoment.replay = replayCount();
    setFigures(lastMoment.figures);
    setOpen(true);
  }, []);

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
