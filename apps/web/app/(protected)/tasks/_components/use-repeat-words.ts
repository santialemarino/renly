'use client';

import { useTranslations } from 'next-intl';

import type { TaskRepeatRule } from '@/lib/api/tasks';
import { useFormatters } from '@/lib/i18n/formatters';
import { partsOf, weekdayOf, weekOfMonth } from '@/lib/task-repeat';
import { TASK_DAY_FORMAT } from '@/lib/tasks';

const WORKDAYS = '1,2,3,4,5';

// How a repeating task is told in words, the same in the list and in its dialog.
export function useRepeatWords() {
  const fmt = useFormatters();
  const t = useTranslations('tasks.repeat.words');

  // "second Tuesday", and "last Tuesday" for a fifth one.
  function weekdayOfMonth(day: string): string {
    return t('weekdayOfMonth', {
      place: String(weekOfMonth(day)),
      weekday: fmt.weekday(weekdayOf(day), 'long'),
    });
  }

  // "Every 2 weeks on Monday and Thursday". `anchor` is the day the pattern is counted from.
  function pattern(
    { every, unit, weekdays, monthBy, from }: TaskRepeatRule,
    anchor: string,
  ): string {
    if (from === 'done') return t(`done.${unit}`, { every });
    if (unit === 'day') return t('day', { every });
    if (unit === 'week') {
      if (every === 1 && String(weekdays) === WORKDAYS) return t('workdays');
      const days = (weekdays ?? []).map((weekday) => t('onWeekday', { weekday: String(weekday) }));
      return t('week', { every, days: fmt.list(days) });
    }
    const { year, month, date } = partsOf(anchor);
    if (unit === 'year') return t('year', { every, month: fmt.monthLong(year, month), day: date });
    return monthBy === 'weekday'
      ? t('monthByWeekday', { every, weekday: weekdayOfMonth(anchor) })
      : t('monthByDay', { every, day: date });
  }

  // "Every week on Friday, until Jan 29, 2027".
  function rule(chosen: TaskRepeatRule, anchor: string): string {
    const words = pattern(chosen, anchor);
    return chosen.until === null ? words : t('until', { rule: words, day: fmt.date(chosen.until) });
  }

  // The same, and ", 12 times" where the task's place among them is not shown beside it.
  function ruleWithTimes(chosen: TaskRepeatRule, anchor: string): string {
    const words = rule(chosen, anchor);
    return chosen.times === null ? words : t('times', { rule: words, times: chosen.times });
  }

  // "Next: Mon, Jan 11, 2027", or that this is the last time.
  function next({ from }: TaskRepeatRule, day: string | null): string {
    if (day === null) return t('last');
    return t(from === 'done' ? 'nextIfToday' : 'next', { day: fmt.date(day, TASK_DAY_FORMAT) });
  }

  return { rule, ruleWithTimes, next, weekdayOfMonth };
}
