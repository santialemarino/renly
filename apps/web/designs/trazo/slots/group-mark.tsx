import type { GroupMarkSlotProps } from '@/designs/types';

const MOST = 5;
const RADIUS = 6;
const STEP = 17;

// The people of a group, as points joined by one line. The number itself is beside it in the table.
export function GroupMark({ members }: GroupMarkSlotProps) {
  const count = Math.max(1, Math.min(MOST, members));
  const width = RADIUS * 2 + STEP * (count - 1) + 2;
  return (
    <svg
      aria-hidden
      className="tz-group-mark"
      width={width}
      height={14}
      viewBox={`0 0 ${width} 14`}
    >
      <path d={`M7 7H${width - 7}`} />
      {Array.from({ length: count }, (_, index) => (
        <circle key={index} cx={7 + index * STEP} cy={7} r={RADIUS - 1} data-you={index === 0} />
      ))}
    </svg>
  );
}
