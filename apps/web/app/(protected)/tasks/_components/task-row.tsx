'use client';

import { useState } from 'react';
import { Pencil, Repeat, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { TaskTick } from '@/app/(protected)/tasks/_components/task-tick';
import { RowActionButton } from '@/components/row-action-button';
import type { Task } from '@/lib/api/tasks';

interface TaskRowProps {
  task: Task;
  // The day it is for, where the section doesn't say it.
  day: string | null;
  // Done, or put back. Answers whether the row had to come back.
  onTick: () => Promise<boolean>;
  // Only for a task whose day went by.
  onMoveToToday?: () => void;
  // Only for a task to do.
  onEdit?: () => void;
  onDelete: () => void;
}

// One task: the tick, its text, its day where that is not said above, and what can be done with it.
export function TaskRow({ task, day, onTick, onMoveToToday, onEdit, onDelete }: TaskRowProps) {
  const t = useTranslations('tasks');
  // The tick answers the press, on a row already leaving. Off again only if the row had to come back.
  const [ticking, setTicking] = useState(false);

  const isDone = task.doneAt !== null;

  async function handleTick() {
    setTicking(true);
    if (await onTick()) setTicking(false);
  }

  return (
    // Focusable only by script: focus lands here when the task beside it leaves the list.
    <div
      tabIndex={-1}
      data-task-id={task.id}
      data-testid="task"
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start px-4 py-3 gap-x-4 gap-y-1 bg-card border border-border rounded-xl outline-none focus-visible:focus-line scroll-mt-20 md:scroll-mt-4"
    >
      <TaskTick
        ticked={isDone !== ticking}
        instant={ticking}
        label={isDone ? t('actions.putBack') : t('actions.done')}
        onClick={() => void handleTick()}
      />
      <p className="wrap-anywhere text-paragraph-sm">
        {task.title}
        {task.repeat && (
          <Repeat
            role="img"
            aria-label={t('repeats')}
            data-testid="task-repeats"
            className="inline-block size-3.5 ml-1.5 align-[-0.15em] text-muted-foreground"
          />
        )}
      </p>
      <div className="flex -my-1.5 -mr-1.5 gap-x-1">
        {onEdit && (
          <RowActionButton
            icon={Pencil}
            tooltip={t('actions.edit')}
            onClick={onEdit}
            testId="task-edit"
          />
        )}
        <RowActionButton
          icon={Trash2}
          tooltip={t('actions.delete')}
          variant="destructive"
          onClick={onDelete}
          testId="task-delete"
        />
      </div>
      {day && (
        <div className="flex flex-wrap col-start-2 col-span-2 items-center gap-x-3 gap-y-1">
          <span className="text-paragraph-xs text-muted-foreground first-letter:uppercase">
            {day}
          </span>
          {onMoveToToday && (
            <Button
              variant="outline"
              size="sm"
              onClick={onMoveToToday}
              data-testid="task-move"
              className="h-8 md:h-7"
            >
              {t('actions.moveToToday')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
