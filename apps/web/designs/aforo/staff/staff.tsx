import type { CSSProperties, ReactNode } from 'react';

import {
  baseOf,
  STAFF_WIDTH,
  staffMarks,
  staffY,
  type StaffScale,
} from '@/designs/aforo/staff/scale';
import type { Formatters } from '@/lib/i18n/create-formatters';

interface StaffProps {
  scale: StaffScale;
  level: number;
  format: Formatters['axisValue'];
  // Pixels where another line crosses the staff: a number under one would be cut, so it is left out.
  crossings?: number[];
  children?: ReactNode;
}

// How close a line may come to the middle of a number.
const NUMBER_CLEAR = 17;
const LONGEST_NUMBER = 4;

/*
 * The staff itself, every number on it counted in `baseOf` of the largest. Decoration for a screen reader:
 * whoever draws it says the level in words.
 */
export function Staff({ scale, level, format, crossings = [], children }: StaffProps) {
  const { reached, beyond, under, numbers } = staffMarks(scale, level);
  const base = baseOf(numbers.at(-1)?.value ?? 0);
  const lines = [staffY(scale, level), ...crossings];

  return (
    <div aria-hidden className="af-staff" style={{ height: scale.height }}>
      <svg
        viewBox={`0 0 ${STAFF_WIDTH} ${scale.height}`}
        preserveAspectRatio="none"
        height={scale.height}
      >
        <rect className="af-staff-under" y={scale.zero} width="100" height="100%" />
        <path className="af-staff-beyond" d={beyond} />
        <path className="af-staff-reached" d={reached} />
        <path className="af-staff-ticks" d={under} />
      </svg>
      {numbers.map(({ value, y }) => {
        const text = format(value / base);
        const middle = y - 13;
        const isClear = lines.every((line) => Math.abs(line - middle) > NUMBER_CLEAR);
        if (middle < 10 || !isClear || text.length > LONGEST_NUMBER) return null;
        return (
          <span key={value} style={{ top: y } as CSSProperties}>
            {text}
          </span>
        );
      })}
      {children}
    </div>
  );
}
