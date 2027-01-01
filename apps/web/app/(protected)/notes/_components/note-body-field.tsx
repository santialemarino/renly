'use client';

import { useLayoutEffect, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { useForm, useFormContext } from 'react-hook-form';

import { Textarea } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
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
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import { NOTE_BODY_MAX } from '@/lib/constants/api-constants';
import { useFormatters } from '@/lib/i18n/formatters';

const MotionTextarea = motion.create(Textarea);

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
  // What the quick save box writes as a task: one line of text, so the field is low and Enter alone saves.
  task?: boolean;
  className?: string;
  inputClassName?: string;
}

/*
 * A note's text, the same in the quick save box and in the edit dialog. It takes focus as it mounts, at the
 * end of a text that was already there, and Command or Control + Enter saves.
 *
 * It is the same field for a task, so the switch between the two in the box keeps the text, the cursor and
 * a phone's keyboard, and the field only changes its height.
 */
export function NoteBodyField({
  saving,
  onTextChange,
  hint,
  problem,
  testId,
  task = false,
  className,
  inputClassName,
}: NoteBodyFieldProps) {
  const t = useTranslations(task ? 'tasks.form.title' : 'notes.field');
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
        <FormItem required className={cn('min-h-0 [&>:not(textarea)]:shrink-0', className)}>
          <FormLabel>{t('label')}</FormLabel>
          <FormControl>
            {/* 16px text on a phone: Safari zooms the page into a field with less. */}
            <MotionTextarea
              {...field}
              initial={false}
              animate={{ height: task ? '5rem' : '13rem' }}
              transition={{ duration: ANIMATION_DEFAULT }}
              ref={(element: HTMLTextAreaElement | null) => {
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
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                if (!task && !event.metaKey && !event.ctrlKey) return;
                event.preventDefault();
                if (!event.repeat) event.currentTarget.form?.requestSubmit();
              }}
              readOnly={saving}
              placeholder={t('placeholder')}
              enterKeyHint={task ? 'done' : undefined}
              data-testid={testId}
              className={cn(
                'min-h-20 max-h-[50dvh] shrink text-paragraph md:text-paragraph-sm wrap-anywhere',
                inputClassName,
              )}
            />
          </FormControl>
          <FormMessage>{problem}</FormMessage>
          {hint !== undefined && (
            <FormDescription className="min-h-4.5 text-paragraph-xs">{hint}</FormDescription>
          )}
        </FormItem>
      )}
    />
  );
}
