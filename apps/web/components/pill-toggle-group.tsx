'use client';

import { useId, useState } from 'react';
import type { LucideIcon } from 'lucide-react';

import { ToggleGroup, ToggleGroupItem } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { SlidingFill, SlidingHighlight, SlidingLabel } from '@/components/sliding-fill';
import { ANIMATION_SLIDE } from '@/lib/constants/animations';

// The corners, all a shape decides. The fill's is a number, for motion to keep it while the fill
// changes width: `rounded-md`, or more than half an option's height for round ends.
const SHAPES = {
  round: {
    track: 'rounded-full data-[size=sm]:rounded-full',
    option: 'rounded-full',
    fillRadius: 9999,
  },
  square: { track: 'rounded-lg data-[size=sm]:rounded-lg', option: 'rounded-md', fillRadius: 6 },
};

interface PillToggleGroupItem {
  value: string;
  label: string;
  icon?: LucideIcon;
}

interface PillToggleGroupProps {
  items: PillToggleGroupItem[];
  value: string;
  onValueChange: (value: string) => void;
  shape?: keyof typeof SHAPES;
  disabled?: boolean;
  // Accessible name for the group. Radix already gives the root `role="group"`, but the items only
  // carry their own words — so without this a screen reader announces the choices and never the
  // question. Optional because a caller with a visible, adjacent heading may already answer it.
  ariaLabel?: string;
  itemClassName?: string;
  className?: string;
}

/*
 * A segmented control: a few options on one track, always one picked, with one brand fill that slides
 * to the option picked (`SlidingFill`). Round on the dashboards, in the side menu and in forms; the
 * square toolbar filters are this too, through `SegmentedPills`. A caller whose value comes back
 * through the URL passes the one from `useOptimisticPick`, so the slide starts on the click.
 *
 * From the keyboard it is ONE Tab stop, and Tab lands on the picked option. The arrows move the focus and
 * Enter or Space picks: moving never picks by itself, because a pick can load the page again.
 *
 * The CONTROL draws the focus line and glow, like a field, so nothing is drawn over the option beside
 * the focused one. Inside it a light grey slides to the focused option (`SlidingHighlight`); with none
 * showing, the focus is on the picked one.
 *
 * `shrink-0` is load-bearing: beside a title in a card header the labels always show whole, and the row
 * around the group makes room, which is the layout's job and not the control's.
 */
export function PillToggleGroup({
  items,
  value,
  onValueChange,
  shape = 'round',
  disabled,
  ariaLabel,
  itemClassName,
  className,
}: PillToggleGroupProps) {
  const fillGroup = useId();
  const highlightGroup = useId();
  // The option that had focus last, where the highlight waits. Each visit counts, so that coming back
  // draws the highlight in place instead of sliding it from where the last visit left it.
  const [marked, setMarked] = useState({ option: value, visit: 0 });
  const { track, option, fillRadius } = SHAPES[shape];

  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onValueChange(v)}
      disabled={disabled}
      aria-label={ariaLabel}
      variant="outline"
      size="sm"
      // In spacing units: 2px between options. Not 0, which joins them into one square-edged strip.
      spacing={0.5}
      className={cn(
        // 36px tall in all, like the fields and dropdowns it shares a toolbar with.
        'isolate h-9 shrink-0 p-0.5 bg-background border border-border shadow-xs transition-[border-color,box-shadow] duration-200 motion-reduce:transition-none',
        'has-[:focus-visible]:border-ring has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring-glow',
        track,
        className,
      )}
    >
      {items.map(({ value: itemValue, label, icon: Icon }) => (
        <ToggleGroupItem
          key={itemValue}
          value={itemValue}
          onFocus={({ currentTarget, relatedTarget }) => {
            // Tab goes through the group itself on its way in, so only another option counts.
            const group = currentTarget.parentElement;
            const stayed = relatedTarget !== group && !!group?.contains(relatedTarget);
            setMarked(({ visit }) => ({ option: itemValue, visit: stayed ? visit : visit + 1 }));
          }}
          style={{ transitionDuration: `${ANIMATION_SLIDE}s` }}
          className={cn(
            'group/option relative h-full px-2.5 border-transparent shadow-none outline-none data-[state=on]:bg-transparent data-[state=on]:text-brand-foreground transition-[color,background-color] motion-reduce:transition-none',
            // Unstacked while focused, so the fill arriving in it still passes under the other labels.
            'focus:z-auto focus-visible:z-auto',
            option,
            itemClassName,
          )}
        >
          {itemValue === marked.option && (
            <SlidingHighlight
              key={marked.visit}
              group={`${highlightGroup}-${marked.visit}`}
              value={marked.option}
              radius={fillRadius}
            />
          )}
          {itemValue === value && (
            <SlidingFill group={fillGroup} value={value} radius={fillRadius} />
          )}
          <SlidingLabel>
            {Icon && <Icon className="size-3.5" />}
            {label}
          </SlidingLabel>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
