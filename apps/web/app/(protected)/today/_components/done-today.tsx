'use client';

import { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { TaskGroups } from '@/app/(protected)/tasks/_components/task-groups';
import type { TaskList } from '@/app/(protected)/tasks/_components/use-task-list';
import { LIST_COLLAPSE } from '@/lib/constants/animations';

interface DoneTodayProps {
  list: TaskList;
}

// How many tasks were done today, which opens to show them. Not there at all with none.
export function DoneToday({ list }: DoneTodayProps) {
  return (
    <AnimatePresence initial={false}>
      {list.visible.length > 0 && (
        <motion.div key="done" {...LIST_COLLAPSE}>
          <DoneFold list={list} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// Apart, so that it is closed again once it has been away.
function DoneFold({ list }: DoneTodayProps) {
  const t = useTranslations('today.tasks');
  const id = useId();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        data-testid="today-done"
        className="h-8 -ml-2.5 text-muted-foreground"
      >
        <ChevronRight
          className={cn(
            'transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
        {t('done', { count: list.visible.length })}
      </Button>
      <div id={id}>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div key="list" {...LIST_COLLAPSE}>
              <div className="pt-2">
                <TaskGroups list={list} plain />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
