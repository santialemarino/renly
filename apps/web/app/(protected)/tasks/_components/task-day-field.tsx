'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { useFormContext } from 'react-hook-form';

import { DatePickerInput } from '@/components/date-picker-input';
import { FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import { PillToggleGroup } from '@/components/pill-toggle-group';
import { addDays } from '@/lib/utils/dates';

const QUICK_DAYS = ['today', 'tomorrow', 'none'] as const;

interface TaskDayFieldProps {
  saving: boolean;
  today: string;
  onPick: (day: string | null) => void;
}

// The day of a task, the same in the task dialog and in the quick save box: three quick picks and any date.
export function TaskDayField({ saving, today, onPick }: TaskDayFieldProps) {
  const t = useTranslations('tasks.form.day');
  const { control } = useFormContext<{ day: string | null }>();
  const labelId = useId();

  const days = { today, tomorrow: addDays(today, 1), none: null };

  return (
    <FormField
      control={control}
      name="day"
      render={({ field, fieldState }) => (
        <FormItem>
          <FormLabel id={labelId} htmlFor={undefined}>
            {t('label')}
          </FormLabel>
          <div
            role="group"
            aria-labelledby={labelId}
            className="flex flex-col sm:flex-row items-start sm:items-center gap-2"
          >
            <PillToggleGroup
              items={QUICK_DAYS.map((quick) => ({ value: quick, label: t(quick) }))}
              // None of them for any other day, which the picker shows.
              value={QUICK_DAYS.find((quick) => days[quick] === field.value) ?? ''}
              onValueChange={(quick) => onPick(days[quick as keyof typeof days])}
              ariaLabel={t('quick')}
              disabled={saving}
            />
            <DatePickerInput
              ref={field.ref}
              value={field.value ?? undefined}
              onChange={onPick}
              placeholder={t('placeholder')}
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
  );
}
