'use client';

import { useLayoutEffect, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useForm, useFormContext } from 'react-hook-form';

import { Textarea } from '@repo/ui/components';
import {
  buildNoteFormSchema,
  type NoteFormValues,
} from '@/app/(protected)/notes/notes-form-schema';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/form';
import { NOTE_BODY_MAX } from '@/lib/constants/api-constants';
import { useFormatters } from '@/lib/i18n/formatters';

// The form around the field, with the rules of a note's text.
export function useNoteForm(body: string) {
  const fmt = useFormatters();
  const t = useTranslations('common.form.errors');
  return useForm<NoteFormValues>({
    resolver: zodResolver(
      buildNoteFormSchema(t('required'), t('tooLong', { max: fmt.value(NOTE_BODY_MAX) })),
    ),
    defaultValues: { body },
  });
}

interface NoteBodyFieldProps {
  saving: boolean;
  onTextChange?: (body: string) => void;
  // A line under the field. Its room is kept while it is empty, so nothing moves when it comes.
  hint?: string;
  // What went wrong with a save, said where the field's own errors are.
  problem?: string | null;
  testId: string;
}

/*
 * A note's text, the same in the note box and in the edit dialog. It takes focus as it mounts, at the end
 * of a text that was already there, and Command or Control + Enter saves.
 */
export function NoteBodyField({ saving, onTextChange, hint, problem, testId }: NoteBodyFieldProps) {
  const t = useTranslations('notes.field');
  const form = useFormContext<NoteFormValues>();
  const input = useRef<HTMLTextAreaElement>(null);

  // Here and not in the dialog's own focus step, which comes too late for a phone's keyboard: it comes up
  // only for a field focused during the tap.
  useLayoutEffect(() => {
    const { current } = input;
    current?.focus();
    current?.setSelectionRange(current.value.length, current.value.length);
  }, []);

  return (
    <FormField
      control={form.control}
      name="body"
      render={({ field }) => (
        // Where room is short, only the text gives way.
        <FormItem required className="min-h-0 [&>:not(textarea)]:shrink-0">
          <FormLabel>{t('label')}</FormLabel>
          <FormControl>
            {/* 16px text on a phone: Safari zooms the page into a field with less. */}
            <Textarea
              {...field}
              ref={(element) => {
                field.ref(element);
                input.current = element;
              }}
              onChange={(event) => {
                field.onChange(event);
                onTextChange?.(event.target.value);
                // Too long is said at once, and blank only once Save was pressed.
                if (event.target.value.trim()) void form.trigger('body');
                else form.clearErrors('body');
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();
                if (!event.repeat) event.currentTarget.form?.requestSubmit();
              }}
              readOnly={saving}
              placeholder={t('placeholder')}
              data-testid={testId}
              className="h-52 min-h-20 max-h-[50dvh] shrink text-paragraph md:text-paragraph-sm wrap-anywhere"
            />
          </FormControl>
          <FormMessage>{problem}</FormMessage>
          {hint !== undefined && (
            <FormDescription className="min-h-4 text-paragraph-xs">{hint}</FormDescription>
          )}
        </FormItem>
      )}
    />
  );
}
