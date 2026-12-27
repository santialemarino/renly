import { lyingMarks } from '@/designs/aforo/staff/scale';

interface LyingStaffProps {
  start: number;
  end: number;
  format: (value: number) => string;
  // How many divisions, more or less.
  count?: number;
  // Places, 0 to 100, somebody else writes a number at: the scale leaves its own out there.
  taken?: number[];
}

const TICKS = { minor: 5, middle: 9, major: 14 };
// A number this close to the end would run past it.
const LAST_NUMBER = 96;
const TAKEN_ROOM = 8;

// The staff laid on its side: the ruler every horizontal drawing measures from.
export function LyingStaff({ start, end, format, count, taken = [] }: LyingStaffProps) {
  const marks = lyingMarks(start, end, count);
  const majors = marks.filter(({ size }) => size === 'major');
  const numbered = majors.length > 1 ? majors : marks.filter(({ size }) => size !== 'minor');

  return (
    <div aria-hidden className="af-lying">
      <svg viewBox="0 0 1000 14" preserveAspectRatio="none">
        <path
          d={marks.map(({ at, size }) => `M${(at * 10).toFixed(1)} 14v-${TICKS[size]}`).join('')}
        />
      </svg>
      {numbered
        .filter(
          ({ at }) => at < LAST_NUMBER && taken.every((other) => Math.abs(at - other) > TAKEN_ROOM),
        )
        .map(({ value, at }) => (
          <span
            key={value}
            data-zero={value === 0 || undefined}
            data-first={at === 0 || undefined}
            style={{ left: `${at}%` }}
          >
            {format(value)}
          </span>
        ))}
    </div>
  );
}
