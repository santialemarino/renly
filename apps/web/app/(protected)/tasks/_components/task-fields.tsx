'use client';

import { useId, useLayoutEffect, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useForm, useFormContext } from 'react-hook-form';

import { Input } from '@repo/ui/components';
import { TaskRepeatFields } from '@/app/(protected)/tasks/_components/task-repeat-fields';
import {
  buildTaskFormSchema,
  type TaskFormInput,
  type TaskFormValues,
} from '@/app/(protected)/tasks/tasks-form-schema';
import { DatePickerInput } from '@/components/date-picker-input';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import { PillToggleGroup } from '@/components/pill-toggle-group';
import type { TaskRepeat } from '@/lib/api/tasks';
import { TASK_REPEAT_MAX, TASK_TITLE_MAX } from '@/lib/constants/api-constants';
import { useVisibleArea } from '@/lib/hooks/use-visible-area';
import { useFormatters } from '@/lib/i18n/formatters';
import { draftOf, type RepeatProblem } from '@/lib/task-repeat';
import { addDays } from '@/lib/utils/dates';

const QUICK_DAYS = ['today', 'tomorrow', 'none'] as const;

// The form around the fields, with the rules of a task. `current` is how the one being edited repeats now.
export function useTaskForm(current: TaskRepeat | null) {
  const fmt = useFormatters();
  const t = useTranslations();

  function repeatMessage(problem: RepeatProblem): string {
    switch (problem.kind) {
      case 'count':
        return t('tasks.repeat.errors.count', { max: fmt.value(TASK_REPEAT_MAX) });
      case 'missing':
        return t('common.form.errors.required');
      case 'passed':
        return t('tasks.repeat.errors.passed', { position: problem.position });
      default:
        return t(`tasks.repeat.errors.${problem.kind}`);
    }
  }

  return useForm<TaskFormInput, unknown, TaskFormValues>({
    resolver: zodResolver(
      buildTaskFormSchema(
        {
          required: t('common.form.errors.required'),
          tooLong: t('common.form.errors.tooLong', { max: fmt.value(TASK_TITLE_MAX) }),
          needsDay: t('tasks.form.day.needed'),
          repeat: repeatMessage,
        },
        current,
      ),
    ),
    defaultValues: { title: '', day: null, repeat: draftOf(null) },
  });
}

interface TaskFieldsProps {
  saving: boolean;
  today: string;
  // How the task being edited repeats now; null for a new one or one that doesn't.
  current: TaskRepeat | null;
}

/*
 * A task's text, day and repeat, the same for a new one and an edit. The text takes focus as it mounts, at the end
 * of what was already there, and Enter saves.
 */
export function TaskFields({ saving, today, current }: TaskFieldsProps) {
  const t = useTranslations('tasks.form');
  const form = useFormContext<TaskFormInput>();
  const input = useRef<HTMLInputElement>(null);
  const dayLabelId = useId();
  useVisibleArea();

  const days = { today, tomorrow: addDays(today, 1), none: null };

  // Here and not in the dialog's own focus step, which comes too late for a phone's keyboard: it comes up
  // only for a field focused during the tap.
  useLayoutEffect(() => {
    const { current } = input;
    current?.focus();
    current?.setSelectionRange(current.value.length, current.value.length);
  }, []);

  function pickDay(day: string | null) {
    form.setValue('day', day, { shouldDirty: true, shouldValidate: true });
    // The day it stops repeating has to be this one or later.
    if (form.getValues('repeat.until')) void form.trigger('repeat.until');
  }

  return (
    <>
      <FormField
        control={form.control}
        name="title"
        render={({ field }) => (
          <FormItem required>
            <FormLabel>{t('title.label')}</FormLabel>
            <FormControl>
              {/* 16px text on a phone: Safari zooms the page into a field with less. */}
              <Input
                {...field}
                ref={(element) => {
                  field.ref(element);
                  input.current = element;
                }}
                onChange={(event) => {
                  field.onChange(event);
                  // Too long is said at once, and blank only once Save was pressed.
                  if (event.target.value.trim()) void form.trigger('title');
                  else form.clearErrors('title');
                }}
                onKeyDown={(event) => {
                  // Held down, it saves once.
                  if (event.key === 'Enter' && event.repeat) event.preventDefault();
                }}
                readOnly={saving}
                placeholder={t('title.placeholder')}
                autoComplete="off"
                enterKeyHint="done"
                data-testid="task-title"
                className="text-paragraph md:text-paragraph-sm"
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="day"
        render={({ field, fieldState }) => (
          <FormItem>
            <FormLabel id={dayLabelId} htmlFor={undefined}>
              {t('day.label')}
            </FormLabel>
            <div
              role="group"
              aria-labelledby={dayLabelId}
              className="flex flex-col sm:flex-row items-start sm:items-center gap-2"
            >
              <PillToggleGroup
                items={QUICK_DAYS.map((quick) => ({ value: quick, label: t(`day.${quick}`) }))}
                // None of them for any other day, which the picker shows.
                value={QUICK_DAYS.find((quick) => days[quick] === field.value) ?? ''}
                onValueChange={(quick) => pickDay(days[quick as keyof typeof days])}
                ariaLabel={t('day.quick')}
                disabled={saving}
              />
              <DatePickerInput
                ref={field.ref}
                value={field.value ?? undefined}
                onChange={pickDay}
                placeholder={t('day.placeholder')}
                disabled={saving}
                aria-invalid={fieldState.invalid}
                data-testid="task-day"
                className="sm:w-auto sm:flex-1 min-w-0"
              />
            </div>
            <FormMessage />
          </FormItem>
        )}
      />
      <TaskRepeatFields saving={saving} today={today} current={current} />
    </>
  );
}
