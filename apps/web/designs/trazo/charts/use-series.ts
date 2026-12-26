'use client';

import { useEffect, useRef, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';

import { lerpDomain, lineDomain, timeDomain, type Domain } from '@/designs/trazo/charts/scale';
import type { NetWorthChartPoint } from '@/designs/types';

const AXIS_SECONDS = 0.24;
const EASE = [0.2, 0.8, 0.2, 1] as const;

export interface Series {
  points: NetWorthChartPoint[];
  currency: string | null;
  x: Domain;
  y: Domain;
}

export function seriesOf(points: NetWorthChartPoint[], currency: string | null): Series {
  const values = points.flatMap(({ value, ownValue }) =>
    ownValue === null ? [value] : [value, ownValue],
  );
  return {
    points,
    currency,
    x: timeDomain(points.map(({ date }) => date)),
    y: lineDomain(values),
  };
}

/*
 * The line on screen while the period changes: first the axis moves under the old line, then the new line
 * is drawn on it, so the reader sees that the measure changed and not the money. `generation` counts the
 * lines drawn. Another currency is another measure altogether, so it changes at once.
 */
export function useSeries(points: NetWorthChartPoint[], currency: string | null) {
  const reduce = useReducedMotion() ?? false;
  const [shown, setShown] = useState(() => seriesOf(points, currency));
  const [generation, setGeneration] = useState(0);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    const from = shownRef.current;
    const isSame =
      from.currency === currency &&
      from.points.length === points.length &&
      from.points.every(
        (point, index) =>
          point.date === points[index]!.date &&
          point.value === points[index]!.value &&
          point.ownValue === points[index]!.ownValue,
      );
    const target = seriesOf(points, currency);
    // The same line on its own axis is settled. On another axis it was caught between two periods.
    const isSettled = (['x', 'y'] as const).every(
      (axis) => from[axis].min === target[axis].min && from[axis].max === target[axis].max,
    );
    if (isSame && isSettled) return;

    if (reduce || from.currency !== currency) {
      setShown(target);
      return;
    }
    const controls = animate(0, 1, {
      duration: AXIS_SECONDS,
      ease: EASE,
      onUpdate: (share) =>
        setShown({
          ...from,
          x: lerpDomain(from.x, target.x, share),
          y: lerpDomain(from.y, target.y, share),
        }),
      onComplete: () => {
        setShown(target);
        if (!isSame) setGeneration((count) => count + 1);
      },
    });
    return () => controls.stop();
  }, [points, currency, reduce]);

  return { shown, generation };
}
