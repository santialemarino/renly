'use client';

import { useLayoutEffect, useState } from 'react';

import { useHasDesignSlot } from '@/designs/design-context';
import type { ReconcileMomentSlotProps } from '@/designs/types';

type ReconcileFigures = Omit<ReconcileMomentSlotProps, 'onDone'>;

/*
 * What a reconcile dialog does once its save has succeeded. Today it closes at once; when the active
 * design draws the moment, the dialog stays open on these figures until the design calls `onDone`.
 */
export function useReconcileMoment(open: boolean, onOpenChange: (open: boolean) => void) {
  const isDrawn = useHasDesignSlot('reconcileMoment');
  const [figures, setFigures] = useState<ReconcileFigures | null>(null);

  // Cleared on the next opening rather than on close, so the dialog keeps its body while it fades out.
  useLayoutEffect(() => {
    if (open) setFigures(null);
  }, [open]);

  // Null when the save answered with no figures to show: then it closes, as today.
  function finish(settled: ReconcileFigures | null) {
    if (isDrawn && settled) setFigures(settled);
    else onOpenChange(false);
  }

  return { figures, finish, isDrawn };
}
