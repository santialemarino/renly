import type { EmptyStateSlotProps } from '@/designs/types';

// A sheet with nothing on it yet: the first line in pencil, then the ruled lines that wait.
export function EmptyState({ icon, title, description }: EmptyStateSlotProps) {
  return (
    <div className="tz-empty">
      <p className="tz-empty-title">
        <span aria-hidden className="tz-empty-icon">
          {icon}
        </span>
        {title}
      </p>
      <p className="tz-empty-description">{description}</p>
      <span aria-hidden className="tz-empty-line" />
      <span aria-hidden className="tz-empty-line" />
      <span aria-hidden className="tz-empty-line" />
    </div>
  );
}
