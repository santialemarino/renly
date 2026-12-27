import type { GroupMarkSlotProps } from '@/designs/types';

const MOST = 9;
const STEP = 5;
const HEIGHT = 16;

// The people of a group as the marks of a scale, the reader's the tall one. The number is beside it.
export function GroupMark({ members }: GroupMarkSlotProps) {
  const count = Math.max(1, Math.min(MOST, members));
  const width = (count - 1) * STEP + 3;
  return (
    <svg
      aria-hidden
      className="af-group-mark"
      width={width}
      height={HEIGHT}
      viewBox={`0 0 ${width} ${HEIGHT}`}
    >
      {Array.from({ length: count }, (_, index) => (
        <path
          key={index}
          data-you={index === 0 || undefined}
          d={`M${1.5 + index * STEP} ${HEIGHT}V${index === 0 ? 1 : 7}`}
        />
      ))}
    </svg>
  );
}
