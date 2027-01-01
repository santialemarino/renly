'use client';

import { useRef } from 'react';
import { useTranslations } from 'next-intl';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@repo/ui/components';
import type { Task } from '@/lib/api/tasks';
import { useFormatters } from '@/lib/i18n/formatters';
import { noteFirstLine } from '@/lib/notes';
import { TASK_DAY_FORMAT } from '@/lib/tasks';

export type TaskDeleteScope = 'this' | 'all';

interface TaskDeleteDialogProps {
  // The repeating task to delete; null closes it. The last one stays on show while it closes.
  task: Task | null;
  // The day of the time that takes its place.
  nextOn: string | null;
  // Places the focus instead of the dialog, when what opened it is gone.
  onCloseAutoFocus: (event: Event) => void;
  onClose: () => void;
  onDelete: (scope: TaskDeleteScope) => void;
  // What is being deleted right now.
  deleting: TaskDeleteScope | null;
}

// Which times of a repeating task to delete: this one, whose next takes its place, or all of them.
export function TaskDeleteDialog({
  task,
  nextOn,
  onCloseAutoFocus,
  onClose,
  onDelete,
  deleting,
}: TaskDeleteDialogProps) {
  const fmt = useFormatters();
  const t = useTranslations('tasks.delete');
  const last = useRef({ task, nextOn });
  if (task) last.current = { task, nextOn };
  const shown = last.current;

  return (
    <Dialog open={task !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="task-delete-dialog" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t('repeating.title')}</DialogTitle>
        </DialogHeader>
        <DialogDescription className="wrap-anywhere">
          {shown.task &&
            shown.nextOn &&
            t('repeating.description', {
              task: noteFirstLine(shown.task.title),
              day: fmt.date(shown.nextOn, TASK_DAY_FORMAT),
            })}
        </DialogDescription>
        <div className="flex flex-col pt-2 gap-y-2">
          {/* Not `disabled` while it deletes, which would drop the focus: a failure leaves it here. */}
          {(['this', 'all'] as const).map((scope) => (
            <Button
              key={scope}
              variant={scope === 'this' ? 'outline' : 'destructive'}
              size="lg"
              onClick={() => deleting === null && onDelete(scope)}
              aria-disabled={deleting !== null}
              data-testid={`task-delete-${scope}`}
              className="w-full aria-disabled:opacity-50"
            >
              {deleting === scope ? t('deleting') : t(`repeating.${scope}`)}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="lg"
            onClick={onClose}
            data-testid="task-delete-cancel"
            className="w-full"
          >
            {t('cancel')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
