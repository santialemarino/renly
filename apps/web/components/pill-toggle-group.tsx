'use client';

import { useId } from 'react';

import { ToggleGroup, ToggleGroupItem } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import {
  SEGMENTED_OPTION,
  SEGMENTED_OPTION_PICKED,
  SEGMENTED_TRACK,
  SlidingFill,
  SlidingLabel,
} from '@/components/sliding-fill';
import { ANIMATION_SLIDE } from '@/lib/constants/animations';

interface PillToggleGroupItem {
  value: string;
  label: string;
}

interface PillToggleGroupProps {
  items: PillToggleGroupItem[];
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  // Accessible name for the group. Radix already gives the root `role="group"`, but the items only
  // carry their own words — so without this a screen reader announces the choices and never the
  // question. Optional because a caller with a visible, adjacent heading may already answer it.
  ariaLabel?: string;
  itemClassName?: string;
  className?: string;
}

/*
 * Pill-style toggle group used across the dashboard (period picker, distribution, currency), with one
 * brand fill that slides to the option picked (`SlidingFill`). A caller whose value comes back through
 * the URL passes the one from `useOptimisticPick`, so the slide starts on the click.
 *
 * `shrink-0` is load-bearing: beside a title in a card header the labels always show whole, and the row
 * around the group makes room, which is the layout's job and not the control's. Nothing here clips
 * either, so an option's focus line shows whole.
 */
export function PillToggleGroup({
  items,
  value,
  onValueChange,
  disabled,
  ariaLabel,
  itemClassName,
  className,
}: PillToggleGroupProps) {
  const fillGroup = useId();

  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onValueChange(v)}
      disabled={disabled}
      aria-label={ariaLabel}
      variant="outline"
      size="sm"
      // In spacing units, and only to keep the group from joining its options: the track sets the gap.
      spacing={0.5}
      className={cn(SEGMENTED_TRACK, 'shrink-0 data-[size=sm]:rounded-full', className)}
    >
      {items.map((item) => (
        <ToggleGroupItem
          key={item.value}
          value={item.value}
          style={{ transitionDuration: `${ANIMATION_SLIDE}s` }}
          className={cn(
            SEGMENTED_OPTION,
            // Unstacked while focused, so the fill arriving in it still passes under the other labels.
            'data-[state=on]:bg-transparent focus:z-auto focus-visible:z-auto',
            item.value === value && SEGMENTED_OPTION_PICKED,
            'data-[state=on]:text-brand-foreground',
            itemClassName,
          )}
        >
          {item.value === value && <SlidingFill group={fillGroup} value={value} />}
          <SlidingLabel>{item.label}</SlidingLabel>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
