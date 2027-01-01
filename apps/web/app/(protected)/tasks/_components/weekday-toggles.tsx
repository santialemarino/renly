'use client';

import type { Ref } from 'react';

import { ToggleGroup, ToggleGroupItem } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { useFormatters } from '@/lib/i18n/formatters';

// From Monday in every language, because that is where the weeks of "every 2 weeks" start.
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

interface WeekdayTogglesProps {
  ref?: Ref<HTMLDivElement>;
  value: number[];
  onValueChange: (weekdays: number[]) => void;
  disabled?: boolean;
  invalid?: boolean;
  'aria-labelledby'?: string;
}

// The seven weekdays, any number of them on. One Tab stop, with the arrows between them.
export function WeekdayToggles({
  ref,
  value,
  onValueChange,
  disabled,
  invalid,
  ...aria
}: WeekdayTogglesProps) {
  const fmt = useFormatters();

  return (
    <ToggleGroup
      ref={ref}
      type="multiple"
      value={value.map(String)}
      onValueChange={(next) => onValueChange(next.map(Number).sort((a, b) => a - b))}
      disabled={disabled}
      spacing={1}
      data-testid="task-repeat-weekdays"
      className="grid w-full grid-cols-7"
      {...aria}
    >
      {WEEKDAYS.map((weekday) => (
        <ToggleGroupItem
          key={weekday}
          value={String(weekday)}
          aria-label={fmt.weekday(weekday, 'long')}
          className={cn(
            'w-full min-w-0 h-9 px-0 bg-input border border-border rounded-lg shadow-xs outline-none',
            'hover:bg-muted hover:border-border-3 hover:text-foreground',
            'data-[state=on]:bg-brand data-[state=on]:border-brand data-[state=on]:text-brand-foreground data-[state=on]:hover:bg-brand-hover',
            'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring-glow focus-visible:focus-line-contrast data-[state=on]:focus-visible:ring-brand/50',
            'transition-[color,background-color,border-color,box-shadow] duration-200',
            'text-paragraph-xs-medium',
            invalid && 'border-destructive',
          )}
        >
          <span className="inline-block first-letter:uppercase">
            {fmt.weekday(weekday, 'short')}
          </span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
