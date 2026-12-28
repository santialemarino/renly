'use client';

import { useEffect } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Textarea,
} from '@repo/ui/components';
import type { NoteWriteResult } from '@/app/(protected)/notes/notes-actions';
import {
  buildNoteFormSchema,
  type NoteFormValues,
} from '@/app/(protected)/notes/notes-form-schema';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import type { Note } from '@/lib/api/notes';
import { NOTE_BODY_MAX } from '@/lib/constants/api-constants';
import { useFormatters } from '@/lib/i18n/formatters';

interface NoteEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The note last opened. It stays through the close, so the form does not blank out on its way.
  note: Note | undefined;
  save: (id: number, values: NoteFormValues) => Promise<NoteWriteResult>;
}

// A save that did not go through leaves the dialog open with the text in it.
export function NoteEditDialog({ open, onOpenChange, note, save }: NoteEditDialogProps) {
  const fmt = useFormatters();
  const t = useTranslations('notes');
  const tCommon = useTranslations('common');

  const form = useForm<NoteFormValues>({
    resolver: zodResolver(
      buildNoteFormSchema(
        tCommon('form.errors.required'),
        tCommon('form.errors.tooLong', { max: fmt.value(NOTE_BODY_MAX) }),
      ),
    ),
    defaultValues: { body: '' },
  });
  const { isDirty, isSubmitting } = form.formState;

  useEffect(() => {
    if (open) form.reset({ body: note?.body ?? '' });
  }, [open, note, form]);

  // Not while saving: if the save fails, the text has to still be here.
  function handleOpenChange(next: boolean) {
    if (!isSubmitting) onOpenChange(next);
  }

  async function onSubmit(values: NoteFormValues) {
    if (!note) return;
    const result = await save(note.id, values);
    if (result !== 'ok') {
      toast.error(result === 'gone' ? t('edit.gone') : t('edit.error'));
      return;
    }
    toast.success(t('edit.success'));
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* The title and the field's label are the whole story, so there is no description. A stray tap
          outside does not throw away an edit. */}
      <DialogContent aria-describedby={undefined} closeOnClickOutside={!isDirty}>
        <DialogHeader>
          <DialogTitle>{t('edit.title')}</DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form id="note-form" noValidate onSubmit={form.handleSubmit(onSubmit)}>
            <FormField
              control={form.control}
              name="body"
              render={({ field }) => (
                <FormItem required>
                  <FormLabel>{t('edit.label')}</FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      placeholder={t('edit.placeholder')}
                      className="min-h-40 max-h-[50dvh] wrap-anywhere"
                      data-testid="note-edit-body"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            {t('edit.cancel')}
          </Button>
          <Button
            brand
            type="submit"
            form="note-form"
            disabled={isSubmitting}
            data-testid="note-edit-save"
          >
            {isSubmitting ? t('edit.cta.loading') : t('edit.cta.label')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
