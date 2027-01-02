'use client';

import type { Ref } from 'react';

import { ToggleGroup, ToggleGroupItem } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';

interface ToggleOption {
  value: number;
  // What fits in the button, and the whole word for a screen reader.
  short: string;
  name: string;
}

interface OptionTogglesProps {
  ref?: Ref<HTMLDivElement>;
  options: ToggleOption[];
  value: number[];
  onValueChange: (value: number[]) => void;
  disabled?: boolean;
  invalid?: boolean;
  // The columns they are laid out in.
  className: string;
  'aria-labelledby'?: string;
  'data-testid'?: string;
}

// A few short options, such as the weekdays, any number of them on. One Tab stop, with the arrows between them.
export function OptionToggles({
  ref,
  options,
  value,
  onValueChange,
  disabled,
  invalid,
  className,
  ...rest
}: OptionTogglesProps) {
  return (
    <ToggleGroup
      ref={ref}
      type="multiple"
      value={value.map(String)}
      onValueChange={(next) => onValueChange(next.map(Number).sort((a, b) => a - b))}
      disabled={disabled}
      spacing={1}
      className={cn('grid w-full', className)}
      {...rest}
    >
      {options.map(({ value: option, short, name }) => (
        <ToggleGroupItem
          key={option}
          value={String(option)}
          aria-label={name}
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
          <span className="inline-block first-letter:uppercase">{short}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
