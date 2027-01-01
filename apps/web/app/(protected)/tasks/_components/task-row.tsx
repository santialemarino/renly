'use client';

import { useState } from 'react';
import { Pencil, Repeat as RepeatIcon, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { TaskTick } from '@/app/(protected)/tasks/_components/task-tick';
import { useRepeatWords } from '@/app/(protected)/tasks/_components/use-repeat-words';
import { RowActionButton } from '@/components/row-action-button';
import type { Task, TaskRepeat } from '@/lib/api/tasks';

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

// One task: the tick, its text, how it repeats, its day where that is not said above, and what can be done
// with it.
export function TaskRow({ task, day, onTick, onMoveToToday, onEdit, onDelete }: TaskRowProps) {
  const t = useTranslations('tasks');
  const words = useRepeatWords();
  // The tick answers the press, on a row already leaving. Off again only if the row had to come back.
  const [ticking, setTicking] = useState(false);

  const { repeat } = task;
  const isDone = task.doneAt !== null;

  // "Every week on Monday · 3 of 12 · Next: Mon, Jan 11, 2027". A done one has no next day. The
  // hard spaces keep a line from starting with the dot, and the place in one piece.
  function repeatLine({ rule, anchorOn, position, nextOn }: TaskRepeat): string {
    return [
      words.rule(rule, anchorOn),
      position !== null &&
        t('repeat.place', { position, times: rule.times ?? position }).replaceAll(' ', '\u00a0'),
      !isDone && words.next(rule, nextOn),
    ]
      .filter(Boolean)
      .join('\u00a0· ');
  }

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
      <p className="wrap-anywhere text-paragraph-sm">{task.title}</p>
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
      {repeat && (
        <p
          data-testid="task-repeats"
          className="flex col-start-2 col-span-2 items-start gap-x-1.5 text-paragraph-xs text-muted-foreground"
        >
          <RepeatIcon aria-hidden className="size-3.5 shrink-0 mt-px" />
          {repeatLine(repeat)}
        </p>
      )}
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
