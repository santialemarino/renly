'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useFormContext, useWatch } from 'react-hook-form';

import { RepeatSummary } from '@/app/(protected)/tasks/_components/repeat-summary';
import { Reveal } from '@/app/(protected)/tasks/_components/reveal';
import { useRepeatWords } from '@/app/(protected)/tasks/_components/use-repeat-words';
import { WeekdayToggles } from '@/app/(protected)/tasks/_components/weekday-toggles';
import type { TaskFormInput } from '@/app/(protected)/tasks/tasks-form-schema';
import { DatePickerInput } from '@/components/date-picker-input';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import { FormCombobox } from '@/components/form-combobox';
import { IntegerInput } from '@/components/integer-input';
import { InfoHint } from '@/components/styled-hint';
import type { TaskRepeat } from '@/lib/api/tasks';
import { TASK_REPEAT_FROM, TASK_REPEAT_MONTH_BY, TASK_REPEAT_UNITS } from '@/lib/constants/tasks';
import {
  asCustom,
  patternOf,
  placeOnceSaved,
  REPEAT_CHOICES,
  REPEAT_ENDS,
  weekdayOf,
  type RepeatChoice,
  type RepeatDraft,
} from '@/lib/task-repeat';

// 16px text on a phone: Safari zooms the page into a field with less.
const TYPED_TEXT = 'text-paragraph md:text-paragraph-sm';

// The parts that can be wrong.
const CHECKED_PARTS = ['every', 'weekdays', 'until', 'times'] as const;

interface TaskRepeatFieldsProps {
  saving: boolean;
  today: string;
  // How the task being edited repeats now; null for a new one or one that doesn't.
  current: TaskRepeat | null;
}

/*
 * How a task repeats: the ready-made choices, Custom with its parts, and when it ends, each shown only once
 * the one before asks for it. What each choice means is in `lib/task-repeat.ts`.
 */
export function TaskRepeatFields({ saving, today, current }: TaskRepeatFieldsProps) {
  const t = useTranslations('tasks.repeat');
  const words = useRepeatWords();
  const form = useFormContext<TaskFormInput>();
  const day = useWatch({ control: form.control, name: 'day' });
  const draft = useWatch({ control: form.control, name: 'repeat' });
  const weekdaysLabelId = useId();
  const untilLabelId = useId();
  // Whether the day was filled in here, for a repeat picked with none, and is still that one.
  const [filledDay, setFilledDay] = useState(false);
  if (filledDay && day !== today) setFilledDay(false);

  const { isSubmitted, errors } = form.formState;
  const planned = day ?? today;
  const { choice, unit = 'week', from = 'due', monthBy = 'day', ends = 'never' } = draft;
  const isWeekly = unit === 'week' && from === 'due';
  const isMonthly = unit === 'month' && from === 'due';

  // Before Save, only what is already said to be wrong is checked again, in case the change settled it. The
  // parts changed are their own field's to check.
  function change(patch: Partial<RepeatDraft>) {
    form.setValue('repeat', { ...form.getValues('repeat'), ...patch }, { shouldDirty: true });
    if (isSubmitted) void form.trigger(['day', 'repeat']);
    else {
      const wrong = CHECKED_PARTS.filter((part) => errors.repeat?.[part] && !(part in patch));
      if (wrong.length > 0) void form.trigger(wrong.map((part) => `repeat.${part}` as const));
    }
  }

  function pickChoice(next: RepeatChoice) {
    change(next === 'custom' ? asCustom(draft, planned, current) : { choice: next });
    const pickDay = (value: string | null) =>
      form.setValue('day', value, { shouldDirty: true, shouldValidate: true });
    if (next !== 'never' && day === null) {
      pickDay(today);
      setFilledDay(true);
    } else if (next === 'never' && filledDay) {
      // It was there only for the repeat.
      pickDay(null);
    }
  }

  // A wrong number is said at once, and a missing one only once Save was pressed.
  function typeCount(name: 'every' | 'times', value: string) {
    change({ [name]: value });
    if (value) void form.trigger(`repeat.${name}`);
    else if (!isSubmitted) form.clearErrors(`repeat.${name}`);
  }

  // "On day 12" or "On the second Tuesday", of the day a rule with that choice would be counted from.
  function monthOption(by: (typeof TASK_REPEAT_MONTH_BY)[number]): string {
    const pattern = patternOf({ ...draft, monthBy: by }, planned, current);
    const rule = pattern && { ...pattern, until: null, times: null };
    const anchor = rule ? placeOnceSaved(rule, planned, current).anchorOn : planned;
    return by === 'day'
      ? t('custom.onDay', { day: Number(anchor.slice(-2)) })
      : t('custom.onWeekday', { weekday: words.weekdayOfMonth(anchor) });
  }

  return (
    <>
      <FormField
        control={form.control}
        name="repeat.choice"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('label')}</FormLabel>
            <FormControl>
              <FormCombobox
                ref={field.ref}
                value={field.value}
                onValueChange={(next) => pickChoice(next as RepeatChoice)}
                options={REPEAT_CHOICES.map((value) => ({ value, label: t(`choices.${value}`) }))}
                disabled={saving}
                data-testid="task-repeat"
              />
            </FormControl>
            <InfoHint show={filledDay} parentGap={8} testId="task-repeat-day-hint">
              {t('dayFilled')}
            </InfoHint>
          </FormItem>
        )}
      />

      <Reveal show={choice === 'custom'}>
        <FormField
          control={form.control}
          name="repeat.every"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('custom.every')}</FormLabel>
              <div className="flex gap-x-2">
                <FormControl>
                  <IntegerInput
                    ref={field.ref}
                    value={field.value}
                    onChange={(value) => typeCount('every', value)}
                    disabled={saving}
                    data-testid="task-repeat-every"
                    containerClassName="w-20 shrink-0"
                    className={TYPED_TEXT}
                  />
                </FormControl>
                <FormCombobox
                  value={unit}
                  onValueChange={(value) =>
                    change({ unit: TASK_REPEAT_UNITS.find((one) => one === value) })
                  }
                  options={TASK_REPEAT_UNITS.map((value) => ({
                    value,
                    label: t(`custom.units.${value}`, { count: Number(field.value) }),
                  }))}
                  disabled={saving}
                  aria-label={t('custom.unit')}
                  data-testid="task-repeat-unit"
                  triggerClassName="flex-1 w-auto min-w-0"
                />
              </div>
              <FormMessage />
            </FormItem>
          )}
        />
        <Reveal show={isWeekly}>
          <FormField
            control={form.control}
            name="repeat.weekdays"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormLabel id={weekdaysLabelId} htmlFor={undefined}>
                  {t('custom.weekdays')}
                </FormLabel>
                <WeekdayToggles
                  ref={field.ref}
                  value={field.value ?? [weekdayOf(planned)]}
                  onValueChange={(weekdays) => {
                    change({ weekdays });
                    void form.trigger('repeat.weekdays');
                  }}
                  disabled={saving}
                  invalid={fieldState.invalid}
                  aria-labelledby={weekdaysLabelId}
                />
                <FormMessage />
              </FormItem>
            )}
          />
        </Reveal>
        <Reveal show={isMonthly}>
          <FormField
            control={form.control}
            name="repeat.monthBy"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('custom.month')}</FormLabel>
                <FormControl>
                  <FormCombobox
                    ref={field.ref}
                    value={monthBy}
                    onValueChange={(value) =>
                      change({ monthBy: TASK_REPEAT_MONTH_BY.find((one) => one === value) })
                    }
                    options={TASK_REPEAT_MONTH_BY.map((value) => ({
                      value,
                      label: monthOption(value),
                    }))}
                    disabled={saving}
                    data-testid="task-repeat-month"
                  />
                </FormControl>
              </FormItem>
            )}
          />
        </Reveal>
        <FormField
          control={form.control}
          name="repeat.from"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('custom.from')}</FormLabel>
              <FormControl>
                <FormCombobox
                  ref={field.ref}
                  value={from}
                  onValueChange={(value) =>
                    change({ from: TASK_REPEAT_FROM.find((one) => one === value) })
                  }
                  options={TASK_REPEAT_FROM.map((value) => ({
                    value,
                    label: t(`custom.${value}`),
                  }))}
                  disabled={saving}
                  data-testid="task-repeat-from"
                />
              </FormControl>
            </FormItem>
          )}
        />
      </Reveal>

      <Reveal show={choice !== 'never'}>
        <FormField
          control={form.control}
          name="repeat.ends"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('ends.label')}</FormLabel>
              <FormControl>
                <FormCombobox
                  ref={field.ref}
                  value={ends}
                  onValueChange={(value) =>
                    change({ ends: REPEAT_ENDS.find((one) => one === value) })
                  }
                  options={REPEAT_ENDS.map((value) => ({ value, label: t(`ends.${value}`) }))}
                  disabled={saving}
                  data-testid="task-repeat-ends"
                />
              </FormControl>
            </FormItem>
          )}
        />
        <Reveal show={ends === 'date'}>
          <FormField
            control={form.control}
            name="repeat.until"
            render={({ field, fieldState }) => (
              <FormItem>
                <FormLabel id={untilLabelId} htmlFor={undefined}>
                  {t('ends.until')}
                </FormLabel>
                <div role="group" aria-labelledby={untilLabelId}>
                  <DatePickerInput
                    ref={field.ref}
                    value={field.value ?? undefined}
                    onChange={(until) => {
                      change({ until });
                      void form.trigger('repeat.until');
                    }}
                    placeholder={t('ends.untilPlaceholder')}
                    minDate={planned}
                    disabled={saving}
                    aria-invalid={fieldState.invalid}
                    data-testid="task-repeat-until"
                  />
                </div>
                <FormMessage />
              </FormItem>
            )}
          />
        </Reveal>
        <Reveal show={ends === 'times'}>
          <FormField
            control={form.control}
            name="repeat.times"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('ends.count')}</FormLabel>
                <FormControl>
                  <IntegerInput
                    ref={field.ref}
                    value={field.value}
                    onChange={(value) => typeCount('times', value)}
                    placeholder={t('ends.countPlaceholder')}
                    disabled={saving}
                    data-testid="task-repeat-times"
                    className={TYPED_TEXT}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </Reveal>
      </Reveal>

      <RepeatSummary draft={draft} day={day} today={today} current={current} />
    </>
  );
}
