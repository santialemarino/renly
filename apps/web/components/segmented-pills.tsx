'use client';

import type { LucideIcon } from 'lucide-react';

import { PillToggleGroup } from '@/components/pill-toggle-group';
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
 * A toolbar filter with a few values: the square `PillToggleGroup`, wired to the URL.
 *
 * Every one of these FILTERS, and none of them is a mode: the selection lives in the URL, where it is
 * visible and gone on the next visit, rather than in remembered state that could quietly narrow a page
 * somebody then misreads as the whole. The URL answers a moment after the click, so the control shows
 * the option picked at once (`useOptimisticPick`) and the fill slides to it.
 */
export function SegmentedPills<T extends string>({
  value,
  options,
  onChange,
  label,
  labelFor,
  iconFor,
}: SegmentedPillsProps<T>) {
  const [shown, pick] = useOptimisticPick(value, onChange);

  return (
    <PillToggleGroup
      shape="square"
      items={options.map((option) => ({
        value: option,
        label: labelFor(option),
        icon: iconFor?.(option),
      }))}
      value={shown}
      // Radix types the value as `string`; it can only be one of `options`.
      onValueChange={(next) => pick(next as T)}
      ariaLabel={label}
      itemClassName="active:animate-pulse-scale"
    />
  );
}
