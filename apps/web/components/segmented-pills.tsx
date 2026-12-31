'use client';

import { useId } from 'react';
import type { LucideIcon } from 'lucide-react';

import { Pill } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import {
  SEGMENTED_OPTION,
  SEGMENTED_OPTION_PICKED,
  SEGMENTED_TRACK,
  SlidingFill,
  SlidingLabel,
} from '@/components/sliding-fill';
import { ANIMATION_SLIDE } from '@/lib/constants/animations';
import { useOptimisticPick } from '@/lib/hooks/use-optimistic-pick';

interface SegmentedPillsProps<T extends string> {
  value: T;
  options: readonly T[];
  // Starts the navigation that brings the value back, passing `showPick` on as its `optimistic` step.
  onChange: (value: T, showPick: () => void) => void;
  // Accessible name for the group, since the individual pills only carry their own words.
  label: string;
  labelFor: (option: T) => string;
  iconFor?: (option: T) => LucideIcon | undefined;
}

/*
 * A small segmented control: one `Pill` per value on a shared track, exactly one of them active.
 *
 * ONE component because a list-page toolbar now carries two of these — the scope filter and the
 * snapshots grid's column interval — and two copies of the same control are two things that stop
 * looking alike. Looks like `PillToggleGroup` (both take `SEGMENTED_TRACK` and `SEGMENTED_OPTION`);
 * built on `Pill`, as the archived pill it sits beside is, with `animate-pulse-scale` for the press-in
 * feedback the motion convention gives a segmented control.
 *
 * Every one of these FILTERS, and none of them is a mode: the selection lives in the URL, where it is
 * visible and gone on the next visit, rather than in remembered state that could quietly narrow a page
 * somebody then misreads as the whole. The URL answers a moment after the click, so the control shows
 * the option picked at once (`useOptimisticPick`) and one brand fill slides to it (`SlidingFill`).
 *
 * 36px tall in all, like the fields and dropdowns it shares a toolbar with.
 */
export function SegmentedPills<T extends string>({
  value,
  options,
  onChange,
  label,
  labelFor,
  iconFor,
}: SegmentedPillsProps<T>) {
  const fillGroup = useId();
  const [shown, pick] = useOptimisticPick(value, onChange);

  return (
    <div className={cn(SEGMENTED_TRACK, 'min-w-fit')} role="group" aria-label={label}>
      {options.map((option) => {
        const active = shown === option;
        const Icon = iconFor?.(option);
        return (
          <Pill
            key={option}
            active={active}
            aria-pressed={active}
            onClick={() => pick(option)}
            style={{ transitionDuration: `${ANIMATION_SLIDE}s` }}
            className={cn(
              SEGMENTED_OPTION,
              'active:animate-pulse-scale',
              active && SEGMENTED_OPTION_PICKED,
            )}
          >
            {active && <SlidingFill group={fillGroup} value={shown} />}
            <SlidingLabel>
              {Icon && <Icon className="size-3.5" />}
              {labelFor(option)}
            </SlidingLabel>
          </Pill>
        );
      })}
    </div>
  );
}
