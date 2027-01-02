import { cn } from '@repo/ui/lib';

const FILLS = {
  brand: 'bg-brand',
  success: 'bg-success',
  // For something that isn't moving, such as a goal on pause.
  muted: 'bg-muted-foreground/50',
} as const;

interface ProgressBarProps {
  // From 0 to 100.
  percent: number;
  label: string;
  fill?: keyof typeof FILLS;
  className?: string;
}

// How much of an amount is there. The fill slides in from the left whole, so its round end keeps its shape.
export function ProgressBar({ percent, label, fill = 'brand', className }: ProgressBarProps) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn('w-full h-2 bg-accent-2 rounded-full overflow-hidden', className)}
    >
      <div
        style={{ transform: `translateX(${percent - 100}%)` }}
        className={cn(
          'size-full rounded-full transition-transform duration-200 motion-reduce:transition-none',
          FILLS[fill],
        )}
      />
    </div>
  );
}
