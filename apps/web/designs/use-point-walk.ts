'use client';

import { useState, type KeyboardEvent, type PointerEvent } from 'react';

import { nearestIndex } from '@/designs/chart-scale';

// How many points a page key jumps.
const PAGE = 6;

/*
 * Walking along a drawing: the pointer, a finger or the arrow keys move from point to point. `xs` says
 * where each point stands, left to right, and `texts` what each one says to a screen reader. `handlers` go
 * on the element the drawing fills, whose left edge is where `xs` starts. `active` is null when nobody is
 * reading.
 */
export function usePointWalk(label: string, xs: number[], texts: string[]) {
  const [picked, setPicked] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);

  const last = xs.length - 1;
  // Fewer points may arrive with a new period.
  const active = picked === null ? null : Math.min(picked, last);
  const at = active ?? last;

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

  const handlers = {
    role: 'slider',
    tabIndex: 0,
    'aria-label': label,
    'aria-valuemin': 0,
    'aria-valuemax': last,
    'aria-valuenow': at,
    'aria-valuetext': texts[at],
    onPointerMove: handleMove,
    onPointerDown: handleMove,
    onPointerLeave: () => setPicked(focused ? at : null),
    onFocus: () => {
      setFocused(true);
      setPicked(at);
    },
    onBlur: () => {
      setFocused(false);
      setPicked(null);
    },
    onKeyDown: handleKeyDown,
  };

  return { active, handlers };
}
