'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';

import { cn } from '@repo/ui/lib';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';

interface RevealProps {
  show: boolean;
  children: ReactNode;
}

// A part of a form that opens and closes in height, as in the task form and the quick save box. Its parent is
// a column with a `gap-y-5`, which the negative margin takes back so that closed it leaves no gap.
export function Reveal({ show, children }: RevealProps) {
  return (
    <AnimatePresence initial={false}>{show && <RevealPart>{children}</RevealPart>}</AnimatePresence>
  );
}

interface RevealPartProps {
  children: ReactNode;
}

/*
 * Clipped only while it moves: at rest the clip would cut the focus line of what is inside, and without it
 * the part still closed would spill over what is below. By the clock, because motion lets a clip go as soon
 * as the opening starts, whatever its delay.
 */
function RevealPart({ children }: RevealPartProps) {
  const isPresent = useIsPresent();
  const [moving, setMoving] = useState(true);
  useEffect(() => {
    if (!isPresent) return setMoving(true);
    const timer = setTimeout(() => setMoving(false), ANIMATION_DEFAULT * 1000);
    return () => clearTimeout(timer);
  }, [isPresent]);

  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: ANIMATION_DEFAULT }}
      className={cn('shrink-0 -mt-5', (moving || !isPresent) && 'overflow-hidden')}
    >
      <div className="flex flex-col pt-5 gap-y-5">{children}</div>
    </motion.div>
  );
}
