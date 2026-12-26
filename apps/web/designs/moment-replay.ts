'use client';

import { useEffect, useState } from 'react';

import type { ReconcileMomentSlotProps } from '@/designs/types';

export type MomentFigures = Omit<ReconcileMomentSlotProps, 'onDone'>;

/*
 * The last check of this visit. The switcher's replay remounts the whole page, dialog included, so what
 * it should play again has to outlive the page.
 */
let lastMoment: { figures: MomentFigures; replay: string | undefined } | null = null;

const replayCount = () => document.documentElement.dataset.replay;

export function useRememberedMoment(figures: MomentFigures) {
  useEffect(() => {
    lastMoment = { figures, replay: replayCount() };
    // The figures of one save never change while it is on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

// The last check, to be played again when the switcher asks for the page's motion.
export function useReplayedMoment() {
  const [figures, setFigures] = useState<MomentFigures | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!lastMoment || lastMoment.replay === replayCount()) return;
    lastMoment.replay = replayCount();
    setFigures(lastMoment.figures);
    setOpen(true);
  }, []);

  return { figures, open, setOpen };
}
