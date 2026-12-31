'use client';

import { useState, type ReactNode } from 'react';
import { motion } from 'motion/react';

import { ANIMATION_FAST } from '@/lib/constants/animations';

interface FadeSwapProps {
  // Which view the children are. Another one replaces it.
  view: string;
  children: ReactNode;
}

/*
 * One view in place of another, such as a list and its empty state: the new one fades in, and the first
 * one is simply there.
 *
 * The old one goes at once, on purpose. `AnimatePresence` with `mode="wait"` can stay on the wrong view
 * when a fresh read of the page brings the old one back just as it finishes fading out.
 */
export function FadeSwap({ view, children }: FadeSwapProps) {
  const [shownView, setShownView] = useState(view);
  const [swapped, setSwapped] = useState(false);
  if (shownView !== view) {
    setShownView(view);
    setSwapped(true);
  }

  return (
    <motion.div
      key={view}
      initial={swapped ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: ANIMATION_FAST }}
    >
      {children}
    </motion.div>
  );
}
