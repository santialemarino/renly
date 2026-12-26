'use client';

import { motion, useReducedMotion } from 'motion/react';

// Both strokes have the same points, so one bends into the other.
const PENCIL = 'M-2 10.5C28 5.5 60 13.5 92 8.5L97 9.5L104 7.5';
const PENCIL_UNDER = 'M1 8.5C31 13.5 63 5.5 95 10.5L100 9.5L107 11.5';
const RULED = 'M0 9C30 9 62 9 92 9L98.5 15.5L112 1.5';
const RULED_NO_TICK = 'M0 9C30 9 62 9 92 9L92 9L92 9';

const FIRM_SECONDS = 0.4;
const EASE = [0.2, 0.8, 0.2, 1] as const;

/*
 * `ruled`: the brand's own mark, or every balance compared with reality. `line`: ruled, with no tick, when
 * there is nothing on record to claim. `pencil`: some balance is still worked out.
 */
export type StrokeState = 'ruled' | 'line' | 'pencil';

interface WordmarkStrokeProps {
  state: StrokeState;
}

// The stroke under the name. It is drawn loose and straightens as it is ruled.
export function WordmarkStroke({ state }: WordmarkStrokeProps) {
  const reduce = useReducedMotion() ?? false;
  const isPencil = state === 'pencil';
  const d = isPencil ? PENCIL : state === 'ruled' ? RULED : RULED_NO_TICK;

  return (
    <svg aria-hidden viewBox="0 0 120 18" className="tz-stroke" data-stroke={state}>
      <motion.path
        initial={{ d: PENCIL }}
        animate={{ d }}
        transition={{ duration: reduce ? 0 : FIRM_SECONDS, ease: EASE }}
      />
      {isPencil && <path d={PENCIL_UNDER} className="tz-stroke-under" />}
    </svg>
  );
}
