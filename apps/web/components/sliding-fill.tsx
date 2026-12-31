'use client';

import { motion } from 'motion/react';

import { ANIMATION_SLIDE, EASE_SLIDE } from '@/lib/constants/animations';

interface SlidingFillProps {
  // One id per control (`useId`): the fill slides between the options that share it.
  group: string;
  // The option it is drawn in. Only a change of this slides it.
  value: string;
  // In px, and as a number: motion keeps the corners round while the fill changes width.
  radius: number;
}

/*
 * The brand fill of a segmented control, which slides from the option left to the option picked.
 *
 * Rendered INSIDE the selected option and filling it, its border included, so it needs no measuring: a
 * label of another width, a resize or a change of language moves it with its option, and the server's
 * HTML already has it in place. Motion's shared `layoutId` draws the slide when it leaves one option for another, and
 * only then (`layoutDependency`): content that shifts the whole control moves the fill with it, still.
 * Under reduced motion `MotionProvider` makes the move instant.
 *
 * While its option has keyboard focus it draws the focus line: white, 2px inside its own edge, and an
 * outline, which high contrast mode keeps.
 *
 * The options stay unstacked (no z-index, no transform) inside an `isolate` group, and their labels go
 * in a `SlidingLabel`, so the fill passes over a neighbour's background and under every label.
 */
export function SlidingFill({ group, value, radius }: SlidingFillProps) {
  return (
    <motion.span
      aria-hidden
      layoutId={group}
      layoutDependency={value}
      transition={{ duration: ANIMATION_SLIDE, ease: EASE_SLIDE }}
      style={{ borderRadius: radius }}
      data-testid="sliding-fill"
      className="absolute -inset-px z-1 bg-brand transition-colors duration-200 group-hover/option:bg-brand-hover group-focus-visible/option:outline-[1.5px] group-focus-visible/option:-outline-offset-[3.5px] group-focus-visible/option:outline-brand-foreground"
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
