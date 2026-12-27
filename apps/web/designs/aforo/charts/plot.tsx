'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { usePointWalk } from '@/designs/use-point-walk';

interface PlotProps {
  // What the arrows walk along, e.g. the chart's title.
  label: string;
  width: number;
  height: number;
  // Where each point stands, left to right, and how high.
  xs: number[];
  ys: number[];
  // Each point in words, for a screen reader.
  texts: string[];
  readout: (index: number) => ReactNode;
  children: (active: number | null) => ReactNode;
}

// How far from the line the plate stands.
const CLEAR = 14;

// A drawing one can walk along: a reading line rests on the nearest point and a plate says what it reads.
export function Plot({ label, width, height, xs, ys, texts, readout, children }: PlotProps) {
  const { active, handlers } = usePointWalk(label, xs, texts);
  const plate = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    if (!plate.current) return;
    const { offsetWidth, offsetHeight } = plate.current;
    setSize((known) =>
      known.width === offsetWidth && known.height === offsetHeight
        ? known
        : { width: offsetWidth, height: offsetHeight },
    );
  }, [active, width]);

  const x = active === null ? 0 : xs[active]!;
  const y = active === null ? 0 : ys[active]!;
  const over = y - CLEAR - size.height;

  return (
    <div className="af-plot" {...handlers}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
        {children(active)}
      </svg>
      {active !== null && (
        <div
          ref={plate}
          aria-hidden
          className="af-readout"
          style={{
            left: Math.max(0, Math.min(width - size.width, x - size.width / 2)),
            top: over < 0 ? y + CLEAR : over,
          }}
        >
          {readout(active)}
        </div>
      )}
    </div>
  );
}
