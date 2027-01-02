'use client';

import { useCallback, useState } from 'react';
import { CheckCheck, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { DayHeading } from '@/app/(protected)/_components/day-heading';
import { TaskDialog } from '@/app/(protected)/tasks/_components/task-dialog';
import { TaskGroups } from '@/app/(protected)/tasks/_components/task-groups';
import { TaskRowDialogs } from '@/app/(protected)/tasks/_components/task-row-dialogs';
import { useTaskList } from '@/app/(protected)/tasks/_components/use-task-list';
import { ColumnHeader } from '@/app/(protected)/today/_components/column-header';
import { DoneToday } from '@/app/(protected)/today/_components/done-today';
import { EmptyState } from '@/components/empty-state';
import { FadeSwap } from '@/components/fade-swap';
import { ROUTES } from '@/config/routes';
import type { Task } from '@/lib/api/tasks';
import type { PageWrites } from '@/lib/hooks/use-page-writes';

interface TodayTasksProps {
  tasks: Task[];
  done: Task[];
  today: string;
  writes: PageWrites;
}

// The tasks to do by today, those of the days gone by first, and the ones done today folded below them.
export function TodayTasks({ tasks, done, today, writes }: TodayTasksProps) {
  const t = useTranslations('today.tasks');
  const tTasks = useTranslations('tasks');
  const toDo = useTaskList({ tasks, tab: 'todo', today, writes });
  const doneList = useTaskList({ tasks: done, tab: 'done', today, writes });

  // Both lists fall back on the same section for the focus: the done one goes with its last task.
  const { sectionRef: toDoRef } = toDo;
  const { sectionRef: doneRef } = doneList;
  const sectionRef = useCallback(
    (section: HTMLElement | null) => {
      toDoRef.current = section;
      doneRef.current = section;
    },
    [toDoRef, doneRef],
  );

  // The day a new task starts on stays the one it was opened on, or midnight would clear what was typed.
  const [adding, setAdding] = useState({ open: false, day: today });

  // The list a task was last ticked in. Until it is read again, that task is not among the done ones yet.
  const [tickedIn, setTickedIn] = useState<Task[] | null>(null);
  const someDone = done.length > 0 || tickedIn === tasks;
  const empty = toDo.visible.length > 0 ? null : someDone ? 'allDone' : 'empty';

  async function handleTick(task: Task) {
    setTickedIn(tasks);
    const cameBack = await toDo.handleTick(task);
    if (cameBack) setTickedIn(null);
    return cameBack;
  }

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label={t('title')}
      onFocus={({ target }) => toDo.followTask(target)}
      data-testid="today-tasks"
      className="outline-none"
    >
      <ColumnHeader title={t('title')} href={ROUTES.tasks} linkName={t('seeAll')}>
        <Button
          brand
          size="lg"
          onClick={() => setAdding({ open: true, day: today })}
          aria-haspopup="dialog"
          data-testid="task-new"
        >
          <Plus />
          {tTasks('new.title')}
        </Button>
      </ColumnHeader>

      <FadeSwap view={empty ?? 'tasks'}>
        {empty ? (
          <div className="pb-6">
            <DayHeading>{tTasks('sections.today')}</DayHeading>
            <EmptyState
              icon={CheckCheck}
              title={t(`${empty}.title`)}
              description={t(`${empty}.description`)}
              className="bg-muted/30 rounded-1.5xl"
            />
          </div>
        ) : (
          <TaskGroups list={{ ...toDo, handleTick }} />
        )}
      </FadeSwap>
      <DoneToday list={doneList} />

      <TaskDialog
        open={adding.open}
        onOpenChange={(open) => setAdding((current) => ({ ...current, open }))}
        task={null}
        today={today}
        startDay={adding.day}
        save={toDo.saveNew}
      />
      <TaskRowDialogs list={toDo} />
      <TaskRowDialogs list={doneList} />
    </section>
  );
}
