'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { TaskFields, useTaskForm } from '@/app/(protected)/tasks/_components/task-fields';
import type { TaskWriteResult } from '@/app/(protected)/tasks/tasks-actions';
import type { TaskFormValues } from '@/app/(protected)/tasks/tasks-form-schema';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Form } from '@/components/form';
import type { Task, TaskRepeat } from '@/lib/api/tasks';
import { IN_VISIBLE_AREA } from '@/lib/hooks/use-visible-area';
import { noteFirstLine } from '@/lib/notes';
import { draftOf, placeOnceSaved } from '@/lib/task-repeat';
import { newClientId } from '@/lib/utils/client-id';

interface TaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The task to edit, or null for a new one.
  task: Task | null;
  today: string;
  // The day a new task starts on; none when left out. Another one while it is open clears what was typed.
  startDay?: string | null;
  // `clientId` is the same for the same values sent again, so a new task is never stored twice.
  save: (values: TaskFormValues, clientId: string) => Promise<TaskWriteResult>;
  // Composed over the dialog's own way of giving the focus back.
  onCloseAutoFocus?: (event: Event) => void;
}

// What saving these values makes of a task, whose next day only the list knows.
function afterSave(
  { title, day, repeat }: TaskFormValues,
  current: TaskRepeat | null,
): Pick<Task, 'title' | 'dueOn' | 'repeat'> {
  if (!repeat || day === null) return { title, dueOn: day, repeat: null };
  const place = placeOnceSaved(repeat, day, current);
  return { title, dueOn: day, repeat: { rule: repeat, ...place, nextOn: null } };
}

/*
 * Adds a task or edits one. Every way of closing it asks first when something was changed, except while
 * that is being saved: if the save then fails, the dialog comes back with everything in it. For that, it
 * has to stay mounted while it is closed, and each task edited has one of its own.
 */
export function TaskDialog({
  open,
  onOpenChange,
  task,
  today,
  startDay = null,
  save,
  onCloseAutoFocus,
}: TaskDialogProps) {
  const t = useTranslations('tasks');
  // Not the form's own `isSubmitting`, which a second submit turns off while the first is still saving.
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const inFlight = useRef(false);
  // Whether the form holds values that were sent and aren't saved, which opening must not replace.
  const unsaved = useRef(false);
  // The last values sent and the id they went under, until they are saved or dropped.
  const attempt = useRef<{ clientId: string; sent: string } | null>(null);
  // `task` as it was last saved here, until the list is read again and brings a newer one.
  const [saved, setSaved] = useState<{ over: Task; task: Task } | null>(null);
  const mounted = useRef(false);

  const shown = saved && saved.over === task ? saved.task : task;
  const current = shown?.repeat ?? null;
  const form = useTaskForm(current);
  const { isDirty } = form.formState;
  const mode = task ? 'edit' : 'new';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Before the fields mount, so the cursor goes to the end of this text.
  useLayoutEffect(() => {
    if (!open || unsaved.current) return;
    attempt.current = null;
    form.reset({
      title: shown?.title ?? '',
      day: shown ? shown.dueOn : startDay,
      repeat: draftOf(shown?.repeat ?? null),
    });
  }, [open, shown, startDay, form]);

  function close() {
    if (!inFlight.current) unsaved.current = false;
    setAsking(false);
    onOpenChange(false);
  }

  function handleOpenChange(next: boolean) {
    if (next) onOpenChange(true);
    else if (isDirty && !saving) setAsking(true);
    else close();
  }

  async function onSubmit(values: TaskFormValues) {
    if (inFlight.current) return;
    inFlight.current = true;
    unsaved.current = true;
    setSaving(true);
    const sent = JSON.stringify(values);
    if (attempt.current?.sent !== sent) attempt.current = { clientId: newClientId(), sent };
    const result = await save(values, attempt.current.clientId);
    inFlight.current = false;
    setSaving(false);
    if (result === 'ok') {
      if (task) setSaved({ over: task, task: { ...task, ...afterSave(values, current) } });
      toast.success(t(`${mode}.success`));
      close();
      return;
    }
    // The page was left meanwhile, and what was typed with it.
    if (!mounted.current) {
      toast.error(t(`${mode}.leftError`, { task: noteFirstLine(values.title) }));
      return;
    }
    toast.error(task && result === 'gone' ? t('edit.gone') : t(`${mode}.error`));
    onOpenChange(true);
  }

  const formId = `task-form-${task?.id ?? 'new'}`;

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        {/* The title and the fields' labels are the whole story, so there is no description. */}
        <DialogContent
          aria-describedby={undefined}
          onCloseAutoFocus={onCloseAutoFocus}
          data-testid="task-dialog"
          className={cn(IN_VISIBLE_AREA, 'overflow-y-auto')}
        >
          <DialogHeader>
            <DialogTitle>{t(`${mode}.title`)}</DialogTitle>
          </DialogHeader>

          <Form {...form}>
            <form
              id={formId}
              noValidate
              onSubmit={form.handleSubmit(onSubmit)}
              className="flex flex-col gap-y-5"
            >
              <TaskFields saving={saving} today={today} current={current} />
            </form>
          </Form>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => handleOpenChange(false)}
              data-testid="task-cancel"
            >
              {t('form.cancel')}
            </Button>
            <Button brand type="submit" form={formId} pending={saving} data-testid="task-save">
              {saving ? t('form.cta.loading') : t('form.cta.label')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        entity={mode}
        title={t(`${mode}.discard.title`)}
        description={() => t(`${mode}.discard.description`)}
        onConfirm={close}
        loadingLabel={t('form.discard.confirm')}
        confirmLabel={t('form.discard.confirm')}
        cancelLabel={t('form.discard.cancel')}
      />
    </>
  );
}
