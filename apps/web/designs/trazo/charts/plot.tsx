'use client';

import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import { nearestIndex } from '@/designs/trazo/charts/scale';

// How many points a page key jumps.
const PAGE = 6;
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
  const [picked, setPicked] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);

  const last = xs.length - 1;
  // Fewer points may arrive with a new period.
  const active = picked === null ? null : Math.min(picked, last);
  const at = active ?? last;
  const x = active === null ? 0 : xs[active]!;
  const isPastHalf = x > width / 2;

  function handleMove(event: PointerEvent<HTMLDivElement>) {
    const { left } = event.currentTarget.getBoundingClientRect();
    setPicked(nearestIndex(xs, event.clientX - left));
  }

  function handleKeyDown(event: KeyboardEvent) {
    const moves: Record<string, number> = {
      ArrowLeft: at - 1,
      ArrowDown: at - 1,
      ArrowRight: at + 1,
      ArrowUp: at + 1,
      PageDown: at - PAGE,
      PageUp: at + PAGE,
      Home: 0,
      End: last,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setPicked(Math.max(0, Math.min(last, next)));
  }

  return (
    <div
      className="tz-plot"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={at}
      aria-valuetext={texts[at]}
      onPointerMove={handleMove}
      onPointerDown={handleMove}
      onPointerLeave={() => setPicked(focused ? at : null)}
      onFocus={() => {
        setFocused(true);
        setPicked(at);
      }}
      onBlur={() => {
        setFocused(false);
        setPicked(null);
      }}
      onKeyDown={handleKeyDown}
    >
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
