'use client';

import { useId } from 'react';
import type { LucideIcon } from 'lucide-react';

import { Pill } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { SlidingFill, SlidingLabel } from '@/components/sliding-fill';
import { ANIMATION_SLIDE } from '@/lib/constants/animations';
import { useOptimisticPick } from '@/lib/hooks/use-optimistic-pick';

// The pill's own corner (`rounded-md`), for the fill that slides between them.
const PILL_RADIUS = 6;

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
 * A small segmented control: one `Pill` per value inside a bordered group, exactly one of them active.
 *
 * ONE component because a list-page toolbar now carries two of these — the scope filter and the
 * snapshots grid's column interval — and two copies of the same control are two things that stop
 * looking alike. Built on `Pill` rather than `ToggleGroup` so it matches the archived pill it sits
 * beside, with `animate-pulse-scale` for the press-in feedback the motion convention gives a
 * segmented control.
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
    <div
      className="isolate flex h-9 min-w-fit items-center p-0.5 bg-background border border-border rounded-lg shadow-xs"
      role="group"
      aria-label={label}
    >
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
              'group/pill relative h-full px-2.5 border-0 bg-transparent shadow-none active:animate-pulse-scale text-paragraph-sm motion-reduce:transition-none',
              // Selected, the fill is the pill's colour, and focus keeps the brand button's ring. The
              // focused one sits above the fill of the pill beside it, which touches it.
              active ? 'hover:bg-transparent' : 'focus-visible:z-2 focus-visible:focus-line',
            )}
          >
            {active && (
              <SlidingFill
                group={fillGroup}
                value={shown}
                radius={PILL_RADIUS}
                className="transition-colors duration-200 group-hover/pill:bg-brand-hover"
              />
            )}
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
