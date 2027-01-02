'use client';

import { useTranslations } from 'next-intl';

import { TaskDeleteDialog } from '@/app/(protected)/tasks/_components/task-delete-dialog';
import { TaskDialog } from '@/app/(protected)/tasks/_components/task-dialog';
import type { TaskList } from '@/app/(protected)/tasks/_components/use-task-list';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { noteFirstLine } from '@/lib/notes';
import { nextDayIfSkipped } from '@/lib/task-repeat';

interface TaskRowDialogsProps {
  list: TaskList;
}

// What the rows of a list open: the edit dialogs and the delete one.
export function TaskRowDialogs({ list }: TaskRowDialogsProps) {
  const t = useTranslations('tasks');
  const { today, returnFocus, deleting, deletingScope, closeDelete, handleDelete } = list;

  // Only a repeating task with a next time leaves something to choose.
  const nextIfDeleted = deleting && nextDayIfSkipped(deleting, today);
  const asksWhich = nextIfDeleted !== null;

  return (
    <>
      {list.edits.map(({ task, open }) => (
        <TaskDialog
          key={task.id}
          open={open}
          onOpenChange={(next) => list.setEditOpen(task, next)}
          task={task}
          today={today}
          onCloseAutoFocus={returnFocus}
          save={(values) => list.saveEdit(task, values)}
        />
      ))}
      <ConfirmDialog
        open={deleting !== null && !asksWhich}
        onOpenChange={(open) => {
          if (!open) closeDelete();
        }}
        onCloseAutoFocus={returnFocus}
        entity={asksWhich ? null : deleting}
        title={t('delete.title')}
        description={({ title }) => t('delete.description', { task: noteFirstLine(title) })}
        onConfirm={() => handleDelete('this')}
        loading={deletingScope !== null}
        loadingLabel={t('delete.deleting')}
        confirmLabel={t('delete.confirm')}
        cancelLabel={t('delete.cancel')}
      />
      <TaskDeleteDialog
        task={asksWhich ? deleting : null}
        nextOn={nextIfDeleted}
        onCloseAutoFocus={returnFocus}
        onClose={closeDelete}
        onDelete={(scope) => void handleDelete(scope)}
        deleting={deletingScope}
      />
    </>
  );
}
