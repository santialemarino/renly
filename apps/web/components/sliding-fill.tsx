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
 * HTML already has it in place. Motion's shared `layoutId` draws the slide when it leaves one option
 * for another, and only then (`layoutDependency`): content that shifts the whole control moves the fill
 * with it, still.
 * Under reduced motion `MotionProvider` makes the move instant.
 *
 * Keyboard focus draws nothing on it: the control around it takes the focus line. Only high contrast
 * mode, which paints every fill alike, outlines it.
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
      className="absolute -inset-px z-1 bg-brand transition-colors duration-200 group-hover/option:bg-brand-hover forced-colors:group-focus-visible/option:outline-2 forced-colors:group-focus-visible/option:-outline-offset-4"
    />
  );
}

/*
 * Where the keyboard is, on an option that is not picked: a grey, a step darker than hover, that slides
 * with the arrows the way the fill slides with a pick. It has no line of its own, which would sit right
 * inside the control's. Rendered inside the option that had focus last, under the fill, so it
 * comes out from beneath the blue. It fades with the control's own focus line, on an element inside the
 * sliding one because motion writes the opacity of what it slides.
 */
export function SlidingHighlight({ group, value, radius }: SlidingFillProps) {
  return (
    <motion.span
      aria-hidden
      layoutId={group}
      layoutDependency={value}
      transition={{ duration: ANIMATION_SLIDE, ease: EASE_SLIDE }}
      style={{ borderRadius: radius }}
      data-testid="sliding-highlight"
      className="absolute -inset-px"
    >
      <span className="absolute inset-0 bg-border rounded-[inherit] opacity-0 transition-opacity duration-200 group-has-[:focus-visible]/toggle-group:opacity-100 motion-reduce:transition-none forced-colors:group-focus-visible/option:outline-2 forced-colors:group-focus-visible/option:-outline-offset-2" />
    </motion.span>
  );
}

interface SlidingLabelProps {
  children: React.ReactNode;
}

// An option's words (and icon), above whatever slides under them.
export function SlidingLabel({ children }: SlidingLabelProps) {
  return <span className="relative z-2 inline-flex items-center gap-x-1.5">{children}</span>;
}
