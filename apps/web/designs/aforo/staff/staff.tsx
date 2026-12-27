import type { ReactNode } from 'react';

import type { StaffNumbers } from '@/designs/aforo/staff/numbers';
import { STAFF_WIDTH, staffMarks, type StaffScale } from '@/designs/aforo/staff/scale';

interface StaffProps {
  scale: StaffScale;
  level: number;
  numbers: StaffNumbers['numbers'];
  children?: ReactNode;
}

// A number with this many characters or more is set smaller, so it stays clear of the pattern.
const LONG_NUMBER = 5;

// The staff itself. Decoration for a screen reader: whoever draws it says the level in words.
export function Staff({ scale, level, numbers, children }: StaffProps) {
  const { reached, beyond, under } = staffMarks(scale, level);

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
      {numbers.map(({ value, y, text }) => (
        <span key={value} data-long={text.length >= LONG_NUMBER || undefined} style={{ top: y }}>
          {text}
        </span>
      ))}
      {children}
    </div>
  );
}
