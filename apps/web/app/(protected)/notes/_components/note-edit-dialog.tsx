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
import { NoteBodyField, useNoteForm } from '@/app/(protected)/notes/_components/note-body-field';
import type { NoteWriteResult } from '@/app/(protected)/notes/notes-actions';
import type { NoteFormValues } from '@/app/(protected)/notes/notes-form-schema';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Form } from '@/components/form';
import type { Note } from '@/lib/api/notes';

interface NoteEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  note: Note;
  save: (id: number, values: NoteFormValues) => Promise<NoteWriteResult>;
  // Composed over the dialog's own way of giving the focus back.
  onCloseAutoFocus?: (event: Event) => void;
}

/*
 * Edits one note. Every way of closing it asks first when the text was changed, except while that text is
 * being saved: if the save then fails, the dialog comes back with the text in it. For that, each note has
 * a dialog of its own, which has to stay mounted while it is closed.
 */
export function NoteEditDialog({
  open,
  onOpenChange,
  note,
  save,
  onCloseAutoFocus,
}: NoteEditDialogProps) {
  const t = useTranslations('notes.edit');
  const form = useNoteForm(note.body);
  const { isDirty } = form.formState;
  // Not the form's own `isSubmitting`, which a second submit turns off while the first is still saving.
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const inFlight = useRef(false);
  // Whether the form holds a text that was sent and isn't saved, which opening must not replace.
  const unsaved = useRef(false);
  // The text last saved over `note`, until the list is read again and brings a newer one.
  const saved = useRef<{ over: Note; body: string } | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Before the field mounts, so its cursor goes to the end of this text.
  useLayoutEffect(() => {
    if (!open || unsaved.current) return;
    form.reset({ body: saved.current?.over === note ? saved.current.body : note.body });
  }, [open, note, form]);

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

  async function onSubmit(values: NoteFormValues) {
    if (inFlight.current) return;
    inFlight.current = true;
    unsaved.current = true;
    setSaving(true);
    const result = await save(note.id, values);
    inFlight.current = false;
    setSaving(false);
    if (result === 'ok') {
      saved.current = { over: note, body: values.body };
      toast.success(t('success'));
      close();
      return;
    }
    // The page was left meanwhile, and the text with it.
    if (!mounted.current) {
      toast.error(t('leftError'));
      return;
    }
    toast.error(result === 'gone' ? t('gone') : t('error'));
    onOpenChange(true);
    // Save lost focus while it was disabled.
    if (document.activeElement === document.body) form.setFocus('body');
  }

  const formId = `note-form-${note.id}`;

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        {/* The title and the field's label are the whole story, so there is no description. */}
        <DialogContent
          aria-describedby={undefined}
          onCloseAutoFocus={onCloseAutoFocus}
          data-testid="note-edit-dialog"
        >
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
          </DialogHeader>

          <Form {...form}>
            <form id={formId} noValidate onSubmit={form.handleSubmit(onSubmit)}>
              <NoteBodyField saving={saving} testId="note-edit-body" />
            </form>
          </Form>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => handleOpenChange(false)}
              data-testid="note-edit-cancel"
            >
              {t('cancel')}
            </Button>
            <Button
              brand
              type="submit"
              form={formId}
              disabled={saving}
              data-testid="note-edit-save"
            >
              {saving ? t('cta.loading') : t('cta.label')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        entity={note}
        title={t('discard.title')}
        description={() => t('discard.description')}
        onConfirm={close}
        loadingLabel={t('discard.confirm')}
        confirmLabel={t('discard.confirm')}
        cancelLabel={t('discard.cancel')}
      />
    </>
  );
}
