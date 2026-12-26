'use client';

import type { ReactNode } from 'react';

import { usePointWalk } from '@/designs/use-point-walk';

// How far from the crosshair the readout stands.
const READOUT_GAP = 14;

interface PlotProps {
  // What the arrows walk along, e.g. the chart's title.
  label: string;
  width: number;
  height: number;
  // Where each point stands, left to right.
  xs: number[];
  // Each point in words, for a screen reader.
  texts: string[];
  readout: (index: number) => ReactNode;
  children: (active: number | null) => ReactNode;
}

/*
 * A drawing one can walk along: the pointer, a finger or the arrow keys move a red pencil from point to
 * point, and a label beside it says the date and the figure.
 */
export function Plot({ label, width, height, xs, texts, readout, children }: PlotProps) {
  const { active, handlers } = usePointWalk(label, xs, texts);
  const x = active === null ? 0 : xs[active]!;
  const isPastHalf = x > width / 2;

  return (
    <div className="tz-plot" {...handlers}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
        {children(active)}
      </svg>
      {active !== null && (
        <div
          aria-hidden
          className="tz-readout"
          style={isPastHalf ? { right: width - x + READOUT_GAP } : { left: x + READOUT_GAP }}
        >
          {readout(active)}
        </div>
      )}
    </div>
  );
}
