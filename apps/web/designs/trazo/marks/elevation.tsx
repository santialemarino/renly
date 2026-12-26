'use client';

import { useEffect, useId, useState } from 'react';

import { Hatch } from '@/designs/trazo/charts/patterns';
import { PitShape, VolumeShape, type VolumeVoice } from '@/designs/trazo/charts/volume';
import { whenFramesArrive } from '@/designs/trazo/charts/when-frames-arrive';

interface Board {
  // On which widths of the page it is the one drawn.
  size: 'phone' | 'tablet' | 'desktop';
  width: number;
  tallest: number;
  depth: number;
  // Each volume's height as a share of the tallest, and its voice.
  volumes: [share: number, voice: VolumeVoice][];
}

const FEW: Board['volumes'] = [
  [0.17, 'pencil'],
  [0.3, 'ink'],
  [0.38, 'pencil'],
  [0.6, 'ink'],
  [1, 'ink'],
];

const BOARDS: Board[] = [
  { size: 'phone', width: 360, tallest: 190, depth: 14, volumes: FEW },
  { size: 'tablet', width: 800, tallest: 250, depth: 30, volumes: FEW },
  {
    size: 'desktop',
    width: 1200,
    tallest: 330,
    depth: 28,
    volumes: [
      [0.04, 'ink'],
      [0.06, 'pencil'],
      [0.1, 'pencil'],
      [0.11, 'pencil'],
      [0.15, 'ink'],
      [0.18, 'ink'],
      [0.21, 'ink'],
      [0.27, 'ink'],
      [0.33, 'ink'],
      [0.6, 'ink'],
      [1, 'ink'],
    ],
  },
];

const FILL = 0.62;
const PIT = 26;
const EARTH = 13;

interface ElevationProps {
  // On its own at one size, or as wide as the page with as many volumes as fit.
  fit: 'tablet' | 'page';
}

/*
 * An elevation, as an architect draws one: what is owed dug under the ground line, then volumes from the
 * smallest to the largest, the checked ones in ink and the others still in pencil. Decoration, so it
 * stands for no figure.
 */
export function Elevation({ fit }: ElevationProps) {
  const id = useId();
  const [isDrawing, setIsDrawing] = useState(false);

  useEffect(() => whenFramesArrive(() => setIsDrawing(true)), []);

  return (
    <div aria-hidden className="tz-elevation" data-fit={fit} data-draw={isDrawing || undefined}>
      {BOARDS.filter(({ size }) => fit === 'page' || size === fit).map(
        ({ size, width, tallest, depth, volumes }) => {
          const column = width / (volumes.length + 1);
          const front = column * FILL;
          const ground = tallest + depth;
          const pencil = `${id}-${size}-pencil`;
          const red = `${id}-${size}-red`;
          return (
            <svg
              key={size}
              data-size={size}
              viewBox={`0 0 ${width} ${ground + PIT + 4}`}
              style={{ '--tz-step': 0 } as React.CSSProperties}
            >
              <defs>
                <Hatch id={pencil} tone="pencil" />
                <Hatch id={red} tone="red" />
              </defs>
              <rect x={-2000} y={ground} width={6000} height={EARTH} fill={`url(#${pencil})`} />
              <path className="tz-ground-line" d={`M-2000 ${ground}H4000`} />
              <PitShape x={2} ground={ground - 2} front={front} height={PIT} hatchId={red} />
              {volumes.map(([share, voice], index) => (
                <g key={share} style={{ '--tz-step': index + 1 } as React.CSSProperties}>
                  <VolumeShape
                    x={column * (index + 2) - front - depth - 2}
                    ground={ground}
                    front={front}
                    height={tallest * share}
                    depth={depth}
                    voice={voice}
                    hatchId={pencil}
                  />
                </g>
              ))}
            </svg>
          );
        },
      )}
    </div>
  );
}
