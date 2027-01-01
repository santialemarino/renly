import type { Task, TaskRepeat, TaskRepeatRule } from '@/lib/api/tasks';
import { TASK_REPEAT_MAX } from '@/lib/constants/api-constants';
import type { TaskRepeatFrom, TaskRepeatMonthBy, TaskRepeatUnit } from '@/lib/constants/tasks';
import { addDays } from '@/lib/utils/dates';

/*
 * How a repeating task works: which day comes after this one, and what the choices of the form mean. Pure,
 * on days written YYYY-MM-DD.
 *
 * `nextRepeatDay` is the API's `next_repeat_day` again, so the dialog can show the next day of a rule that
 * isn't saved yet. One list of cases is read by a test on each side.
 */

const WEEK = 7;
const MONTHS_IN_YEAR = 12;
const WORKDAYS = [1, 2, 3, 4, 5];

// --- Days ---

// 1 Monday to 7 Sunday.
export function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay() || WEEK;
}

// Which of its weekday a day is in its month, 1 to 5. A fifth one stands for the last of every month.
export function weekOfMonth(day: string): number {
  return Math.ceil(partsOf(day).date / WEEK);
}

// The numbers of a day.
export function partsOf(day: string) {
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
  return { year, month, date };
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / (24 * 60 * 60 * 1000);
}

// A day of the month that many months after the one `day` is in; past the month's end, its last day.
function inMonthAfter(day: string, months: number, date: number): string {
  const { year, month } = partsOf(day);
  const total = year * MONTHS_IN_YEAR + month - 1 + months;
  const first = new Date(0);
  first.setUTCFullYear(Math.floor(total / MONTHS_IN_YEAR), (total % MONTHS_IN_YEAR) + 1, 0);
  first.setUTCDate(Math.min(date, first.getUTCDate()));
  return first.toISOString().slice(0, 10);
}

// --- The next day ---

// What a rule says about its days, whenever it ends.
export type RepeatPattern = Omit<TaskRepeatRule, 'until' | 'times'>;

// Where one task is in its series.
export type RepeatPlace = Pick<TaskRepeat, 'anchorOn' | 'standsOn' | 'position'>;

// The day of the time after this one, were it done today, or null when this is the last.
export function nextRepeatDay(
  rule: TaskRepeatRule,
  { anchorOn, standsOn, position }: RepeatPlace,
  today: string,
): string | null {
  if (rule.times !== null && (position ?? 1) >= rule.times) return null;
  const day =
    rule.from === 'done'
      ? step(rule, today)
      : firstMatchAfter(rule, anchorOn, standsOn > today ? standsOn : today);
  // Past the year 9999, the last a date can hold, a day is written with a sign.
  if (day.startsWith('+')) return null;
  return rule.until !== null && day > rule.until ? null : day;
}

/*
 * The day of the time that takes the place of a task deleted only this once, or null when none does. One
 * counted from the day it is done is skipped, not done, so it is counted from its own day when that is
 * still to come.
 */
export function nextDayIfSkipped(
  { dueOn, doneAt, repeat }: Pick<Task, 'dueOn' | 'doneAt' | 'repeat'>,
  today: string,
): string | null {
  if (!repeat || doneAt !== null) return null;
  const from = repeat.rule.from === 'done' && dueOn !== null && dueOn > today ? dueOn : today;
  return nextRepeatDay(repeat.rule, repeat, from);
}

// A day moved by the chosen number of units.
function step({ every, unit }: RepeatPattern, day: string): string {
  if (unit === 'day') return addDays(day, every);
  if (unit === 'week') return addDays(day, every * WEEK);
  const months = unit === 'year' ? every * MONTHS_IN_YEAR : every;
  return inMonthAfter(day, months, partsOf(day).date);
}

// The first day of the pattern after `after`, worked out from the anchor so a month end never drifts.
function firstMatchAfter(pattern: RepeatPattern, anchor: string, after: string): string {
  const { every, unit } = pattern;
  if (unit === 'day') return addDays(after, every - (daysBetween(anchor, after) % every));
  if (unit === 'week') return firstWeekdayAfter(pattern, anchor, after);
  const months = unit === 'year' ? every * MONTHS_IN_YEAR : every;
  const [from, to] = [partsOf(anchor), partsOf(after)];
  const passed = (to.year - from.year) * MONTHS_IN_YEAR + to.month - from.month;
  const reached = Math.floor(passed / months) * months;
  const day = monthMatch(pattern, anchor, reached);
  return day > after ? day : monthMatch(pattern, anchor, reached + months);
}

// Weeks start on Monday and are counted from the anchor's own.
function firstWeekdayAfter({ every, weekdays }: RepeatPattern, anchor: string, after: string) {
  const days = weekdays ?? [];
  const firstMonday = addDays(anchor, 1 - weekdayOf(anchor));
  const weeks = Math.floor(daysBetween(firstMonday, after) / WEEK);
  const monday = addDays(firstMonday, Math.floor(weeks / every) * every * WEEK);
  const inThisWeek = days.map((weekday) => addDays(monday, weekday - 1)).find((day) => day > after);
  return inThisWeek ?? addDays(monday, every * WEEK + (days[0] ?? 1) - 1);
}

// The day of the pattern in the month that many months after the anchor's.
function monthMatch({ monthBy }: RepeatPattern, anchor: string, months: number): string {
  if (monthBy !== 'weekday') return inMonthAfter(anchor, months, partsOf(anchor).date);
  const first = inMonthAfter(anchor, months, 1);
  const offset = (weekdayOf(anchor) - weekdayOf(first) + WEEK) % WEEK;
  const day = addDays(first, offset + (weekOfMonth(anchor) - 1) * WEEK);
  return day.slice(0, -3) === first.slice(0, -3) ? day : addDays(day, -WEEK);
}

// --- An edit ---

// Whether two rules fall on the same days, however each of them ends.
export function samePattern(one: RepeatPattern, other: RepeatPattern): boolean {
  return (
    one.every === other.every &&
    one.unit === other.unit &&
    one.monthBy === other.monthBy &&
    one.from === other.from &&
    String(one.weekdays) === String(other.weekdays)
  );
}

/*
 * Where a task will be in its series once it is saved with this rule and day: where it was while the
 * pattern stays, which another day or another end leaves alone, and at the start of a new one otherwise.
 */
export function placeOnceSaved(
  rule: TaskRepeatRule,
  day: string,
  current: TaskRepeat | null,
): RepeatPlace {
  const kept = current && samePattern(rule, current.rule) ? current : null;
  return {
    anchorOn: kept?.anchorOn ?? day,
    standsOn: kept?.standsOn ?? day,
    position: rule.times === null ? null : (kept?.position ?? 1),
  };
}

// --- The form ---

export const REPEAT_CHOICES = [
  'never',
  'day',
  'weekdays',
  'week',
  'month',
  'year',
  'custom',
] as const;

export type RepeatChoice = (typeof REPEAT_CHOICES)[number];

export const REPEAT_ENDS = ['never', 'date', 'times'] as const;

export type RepeatEnd = (typeof REPEAT_ENDS)[number];

// How the task repeats as the form holds it, with numbers as they are typed. The parts from `every` to
// `from` count only for Custom.
export interface RepeatDraft {
  choice: RepeatChoice;
  every?: string;
  unit?: TaskRepeatUnit;
  // Null until they are picked by hand: until then it is the weekday of the task's day.
  weekdays?: number[] | null;
  monthBy?: TaskRepeatMonthBy;
  from?: TaskRepeatFrom;
  ends?: RepeatEnd;
  until?: string | null;
  times?: string;
}

const NEVER: Required<RepeatDraft> = {
  choice: 'never',
  every: '1',
  unit: 'week',
  weekdays: null,
  monthBy: 'day',
  from: 'due',
  ends: 'never',
  until: null,
  times: '',
};

// The ready-made choice a rule is, or Custom.
function choiceOf({ rule, anchorOn }: TaskRepeat): RepeatChoice {
  const { every, unit, weekdays, monthBy, from } = rule;
  if (every !== 1 || from !== 'due' || monthBy === 'weekday') return 'custom';
  if (unit !== 'week') return unit;
  if (String(weekdays) === String(WORKDAYS)) return 'weekdays';
  return String(weekdays) === String(weekdayOf(anchorOn)) ? 'week' : 'custom';
}

// What Custom starts from, so that it means what the choice before it meant.
function customPartsOf({ every, unit, weekdays, monthBy, from }: RepeatPattern) {
  return { every: String(every), unit, weekdays, monthBy: monthBy ?? 'day', from };
}

export function draftOf(current: TaskRepeat | null): RepeatDraft {
  if (!current) return NEVER;
  const { rule } = current;
  return {
    choice: choiceOf(current),
    ...customPartsOf(rule),
    ends: rule.until !== null ? 'date' : rule.times !== null ? 'times' : 'never',
    until: rule.until,
    times: rule.times === null ? '' : String(rule.times),
  };
}

// The draft with Custom picked, which starts as the choice before it: for none, every week.
export function asCustom(draft: RepeatDraft, day: string, current: TaskRepeat | null): RepeatDraft {
  if (draft.choice === 'custom') return draft;
  const choice = draft.choice === 'never' ? 'week' : draft.choice;
  const pattern = patternOf({ ...draft, choice }, day, current);
  if (!pattern) return { ...draft, choice: 'custom' };
  const parts = customPartsOf(pattern);
  const followsDay = choice === 'week' && !isCurrentChoice({ ...draft, choice }, current);
  return { ...draft, choice: 'custom', ...parts, ...(followsDay && { weekdays: null }) };
}

// Whether the draft is at the ready-made choice the task already has, which then stays exactly as it is.
function isCurrentChoice({ choice }: RepeatDraft, current: TaskRepeat | null): boolean {
  return current !== null && choice !== 'custom' && choice === choiceOf(current);
}

// A whole number from 1 to the most the API takes, or null.
function countOf(typed: string | undefined): number | null {
  const count = Number(typed);
  return Number.isInteger(count) && count >= 1 && count <= TASK_REPEAT_MAX ? count : null;
}

// The pattern the draft stands for on a task of that day, or null while a part of it is missing.
export function patternOf(
  draft: RepeatDraft,
  day: string,
  current: TaskRepeat | null,
): RepeatPattern | null {
  if (current && isCurrentChoice(draft, current)) return current.rule;
  const simple = { every: 1, weekdays: null, monthBy: null, from: 'due' } as const;
  switch (draft.choice) {
    case 'never':
      return null;
    case 'day':
    case 'year':
      return { ...simple, unit: draft.choice };
    case 'weekdays':
      return { ...simple, unit: 'week', weekdays: WORKDAYS };
    case 'week':
      return { ...simple, unit: 'week', weekdays: [weekdayOf(day)] };
    case 'month':
      return { ...simple, unit: 'month', monthBy: 'day' };
    case 'custom': {
      const { unit = 'week', from = 'due' } = draft;
      const every = countOf(draft.every);
      const weekdays =
        unit === 'week' && from === 'due' ? (draft.weekdays ?? [weekdayOf(day)]) : null;
      if (every === null || weekdays?.length === 0) return null;
      const monthBy = from === 'done' ? 'day' : (draft.monthBy ?? 'day');
      return { every, unit, weekdays, monthBy: unit === 'month' ? monthBy : null, from };
    }
  }
}

// What is missing or wrong in a draft, by the field it is in.
export type RepeatProblem =
  | { field: 'every' | 'times'; kind: 'count' }
  | { field: 'weekdays'; kind: 'weekdays' }
  | { field: 'until'; kind: 'missing' | 'early' }
  | { field: 'times'; kind: 'passed'; position: number };

/*
 * The rule the draft stands for on a task of that day, or what keeps it from being one. An end is checked
 * only when something changed: a last time left undone may be moved past it.
 */
export function readDraft(
  draft: RepeatDraft,
  day: string,
  current: TaskRepeat | null,
): { rule: TaskRepeatRule | null; problems: RepeatProblem[] } {
  if (draft.choice === 'never') return { rule: null, problems: [] };
  const problems: RepeatProblem[] = [];
  const pattern = patternOf(draft, day, current);
  if (!pattern) {
    if (countOf(draft.every) === null) problems.push({ field: 'every', kind: 'count' });
    if (draft.weekdays?.length === 0) problems.push({ field: 'weekdays', kind: 'weekdays' });
  }

  const until = draft.ends === 'date' ? (draft.until ?? null) : null;
  const times = draft.ends === 'times' ? countOf(draft.times) : null;
  const kept = pattern && current && samePattern(pattern, current.rule) ? current : null;
  const unchanged = kept?.rule.until === until && kept.rule.times === times;
  const position = kept?.position ?? 1;
  if (draft.ends === 'date' && until === null) problems.push({ field: 'until', kind: 'missing' });
  else if (until !== null && until < day && !unchanged)
    problems.push({ field: 'until', kind: 'early' });
  if (draft.ends === 'times' && times === null) problems.push({ field: 'times', kind: 'count' });
  else if (times !== null && times < position)
    problems.push({ field: 'times', kind: 'passed', position });

  if (!pattern || problems.length > 0) return { rule: null, problems };
  const { every, unit, weekdays, monthBy, from } = pattern;
  return { rule: { every, unit, weekdays, monthBy, from, until, times }, problems };
}
