'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';

import { DayHeading } from '@/app/(protected)/_components/day-heading';
import { TaskRow } from '@/app/(protected)/tasks/_components/task-row';
import type { TaskList } from '@/app/(protected)/tasks/_components/use-task-list';
import type { Task } from '@/lib/api/tasks';
import { LIST_COLLAPSE } from '@/lib/constants/animations';
import { useFormatters } from '@/lib/i18n/formatters';
import { TASK_DAY_FORMAT, type TaskSection } from '@/lib/tasks';

interface TaskGroupsProps {
  list: TaskList;
  // Leaves the days' headings out, where what is around the list already says the day.
  plain?: boolean;
}

// The tasks of a list under their days. A task coming, going or moving moves the ones around it.
export function TaskGroups({ list, plain = false }: TaskGroupsProps) {
  const fmt = useFormatters();
  const t = useTranslations('tasks');
  const { tab, sections, handleTick, handleMoveToToday, setEditOpen, setDeleting } = list;

  function sectionTitle({ key, name }: TaskSection) {
    if (name) return t(`sections.${name}`);
    return tab === 'done' ? key : fmt.date(key, TASK_DAY_FORMAT);
  }

  // The day of a task whose section says another thing: gone by, or not the day it was done.
  function dayOf({ dueOn }: Task, { key, name }: TaskSection): string | null {
    if (!dueOn) return null;
    if (tab === 'done') {
      const planned = fmt.date(dueOn);
      return planned === key ? null : t('plannedFor', { day: planned });
    }
    return name === 'earlier' ? fmt.date(dueOn, TASK_DAY_FORMAT) : null;
  }

  return (
    <AnimatePresence initial={false}>
      {sections.map((section) => (
        <motion.div key={section.key} data-task-day={section.key} {...LIST_COLLAPSE}>
          {!plain && <DayHeading>{sectionTitle(section)}</DayHeading>}
          <ul aria-label={sectionTitle(section)} className="pb-4">
            <AnimatePresence initial={false}>
              {section.tasks.map((task) => (
                <motion.li key={task.id} {...LIST_COLLAPSE}>
                  <div className="pb-2">
                    <TaskRow
                      task={task}
                      day={dayOf(task, section)}
                      onTick={() => handleTick(task)}
                      onMoveToToday={
                        section.name === 'earlier' ? () => void handleMoveToToday(task) : undefined
                      }
                      onEdit={tab === 'todo' ? () => setEditOpen(task, true) : undefined}
                      onDelete={() => setDeleting(task)}
                    />
                  </div>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </motion.div>
      ))}
    </AnimatePresence>
  );
}
