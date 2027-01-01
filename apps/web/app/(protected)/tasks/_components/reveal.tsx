'use client';

import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';

import { LIST_COLLAPSE } from '@/lib/constants/animations';

interface RevealProps {
  show: boolean;
  children: ReactNode;
}

// A part of the task form that opens and closes in height. Its parent is a column with a `gap-y-5`, which
// the negative margin takes back so that closed it leaves no gap.
export function Reveal({ show, children }: RevealProps) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div {...LIST_COLLAPSE} className="-mt-5">
          <div className="flex flex-col pt-5 gap-y-5">{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
