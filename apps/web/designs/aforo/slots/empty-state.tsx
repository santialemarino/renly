import type { EmptyStateSlotProps } from '@/designs/types';

const HEIGHT = 96;
const DIVISION = 8;
const DIVISIONS = Array.from({ length: HEIGHT / DIVISION }, (_, index) => index);

// Nothing to measure yet: the staff stands there and the level rests on its zero.
export function EmptyState({ icon, title, description }: EmptyStateSlotProps) {
  return (
    <div className="af-empty">
      <svg
        aria-hidden
        className="af-empty-staff"
        width="40"
        height={HEIGHT}
        viewBox={`0 0 40 ${HEIGHT}`}
      >
        <path
          d={DIVISIONS.map((index) => {
            const y = HEIGHT - (index + 1) * DIVISION;
            const place = index % 10;
            if (place < 5) return `M0 ${y}h${place % 2 === 0 ? 14 : 4}v${DIVISION}H0z`;
            return `M0 ${y}h8v1.2H0z`;
          }).join('')}
        />
      </svg>
      <div className="af-empty-words">
        <p className="af-empty-title">
          <span aria-hidden>{icon}</span>
          {title}
        </p>
        <p>{description}</p>
      </div>
    </div>
  );
}
