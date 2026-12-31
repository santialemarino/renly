'use client';

import { motion } from 'motion/react';

import { ANIMATION_SLIDE, EASE_SLIDE } from '@/lib/constants/animations';

// More than half an option's height, so the fill's ends are round. A number, for motion to keep them so
// while the fill changes width.
const ROUND_RADIUS = 9999;

/*
 * The look of a segmented control, the same for both: the app's switch, with words on it. A soft grey
 * track, 36px tall like the fields beside it, and options that never touch it or each other, so the
 * fill reads as one part moving inside.
 */
export const SEGMENTED_TRACK =
  'isolate flex h-9 items-center p-1 gap-1 bg-muted border border-border rounded-full';

// The focus line goes on the option's own edge and its glow in the gap around it, so neither meets the
// fill beside it. The picked one keeps the brand ring, which fits in the gap too.
export const SEGMENTED_OPTION =
  'group/option relative h-full min-w-0 px-2.5 bg-transparent border border-transparent rounded-full shadow-none outline-none text-paragraph-sm text-muted-foreground hover:bg-transparent hover:text-foreground focus-visible:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring-glow forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-solid transition-[color,border-color,box-shadow] motion-reduce:transition-none';
export const SEGMENTED_OPTION_PICKED =
  'text-brand-foreground hover:text-brand-foreground focus-visible:text-brand-foreground focus-visible:border-transparent focus-visible:ring-brand/50';

interface SlidingFillProps {
  // One id per control (`useId`): the fill slides between the options that share it.
  group: string;
  // The option it is drawn in. Only a change of this slides it.
  value: string;
}

/*
 * The brand fill of a segmented control, which slides from the option left to the option picked.
 *
 * Rendered INSIDE the selected option and filling it to the edge, its border included, so it needs no
 * measuring: a label of another width, a resize or a change of language moves it with its option, and
 * the server's HTML already has it in place. Motion's shared `layoutId` draws the slide when it leaves
 * one option for another, and only then (`layoutDependency`): content that shifts the whole control
 * moves the fill with it, still. Under reduced motion `MotionProvider` makes the move instant.
 *
 * The options stay unstacked (no z-index, no transform) inside an `isolate` group, and their labels go
 * in a `SlidingLabel`, so the fill passes over a neighbour's background and under every label.
 */
export function SlidingFill({ group, value }: SlidingFillProps) {
  return (
    <motion.span
      aria-hidden
      layoutId={group}
      layoutDependency={value}
      transition={{ duration: ANIMATION_SLIDE, ease: EASE_SLIDE }}
      style={{ borderRadius: ROUND_RADIUS }}
      data-testid="sliding-fill"
      className="absolute -inset-px z-1 bg-brand shadow-xs transition-colors duration-200 group-hover/option:bg-brand-hover"
    />
  );
}

interface SlidingLabelProps {
  children: React.ReactNode;
}

// An option's words (and icon), above the fill passing under them.
export function SlidingLabel({ children }: SlidingLabelProps) {
  return <span className="relative z-2 inline-flex items-center gap-x-1.5">{children}</span>;
}
