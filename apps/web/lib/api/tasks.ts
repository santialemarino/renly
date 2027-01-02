import 'server-only';

import type { Page, PageRaw } from '@/lib/api/types';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import type { TaskRepeatFrom, TaskRepeatMonthBy, TaskRepeatUnit } from '@/lib/constants/tasks';

// --- Raw types (API JSON shape, snake_case) ---

// How a task repeats, in the body of a save too.
export interface TaskRepeatRuleRaw {
  every: number;
  unit: TaskRepeatUnit;
  weekdays: number[] | null;
  month_by: TaskRepeatMonthBy | null;
  from: TaskRepeatFrom;
  until: string | null;
  times: number | null;
}

interface TaskRepeatRaw extends TaskRepeatRuleRaw {
  anchor_on: string;
  stands_on: string;
  position: number | null;
  next_on: string | null;
}

interface TaskRaw {
  id: number;
  title: string;
  due_on: string | null;
  done_at: string | null;
  created_at: string;
  repeat: TaskRepeatRaw | null;
}

// --- Frontend types (camelCase) ---

// How a task repeats. An edit that leaves it alone sends it back as it came.
export interface TaskRepeatRule {
  every: number;
  unit: TaskRepeatUnit;
  // In order, 1 Monday to 7 Sunday; only for a weekly one counted from the planned day.
  weekdays: number[] | null;
  // Only for a monthly one.
  monthBy: TaskRepeatMonthBy | null;
  from: TaskRepeatFrom;
  // The last day it may fall on, or how many times in all; never both.
  until: string | null;
  times: number | null;
}

export interface TaskRepeat {
  rule: TaskRepeatRule;
  // The day the pattern is counted from.
  anchorOn: string;
  // The day of the pattern this time stands for, which the task's own day leaves when it is moved.
  standsOn: string;
  // Which of its `times` this one is, from 1; null without them.
  position: number | null;
  // The day of the next time, or null when this is the last one or it is done.
  nextOn: string | null;
}

export interface Task {
  id: number;
  title: string;
  // The day it is planned for (YYYY-MM-DD); null for no day.
  dueOn: string | null;
  // When it was marked done; null while it is to do.
  doneAt: string | null;
  createdAt: string;
  // Null for one that doesn't repeat.
  repeat: TaskRepeat | null;
}

// --- Mappers ---

function mapRepeat(raw: TaskRepeatRaw): TaskRepeat {
  const { every, unit, weekdays, from, until, times } = raw;
  return {
    rule: { every, unit, weekdays, monthBy: raw.month_by, from, until, times },
    anchorOn: raw.anchor_on,
    standsOn: raw.stands_on,
    position: raw.position,
    nextOn: raw.next_on,
  };
}

function mapTask(raw: TaskRaw): Task {
  return {
    id: raw.id,
    title: raw.title,
    dueOn: raw.due_on,
    doneAt: raw.done_at,
    createdAt: raw.created_at,
    repeat: raw.repeat && mapRepeat(raw.repeat),
  };
}

// --- API functions ---

// One page of the user's tasks: the ones to do, by day with no day last, or the done ones, last done first.
export async function getTasks({
  done,
  page,
  pageSize,
}: {
  done: boolean;
  page: number;
  // The API's own when left out.
  pageSize?: number;
}): Promise<Page<Task>> {
  const qs = new URLSearchParams({ done: String(done), page: String(page) });
  if (pageSize) qs.set('page_size', String(pageSize));
  const res = await authenticatedFetch(`/tasks?${qs.toString()}`, { method: 'GET' });
  if (!res.ok) throw new Error('Failed to fetch tasks');
  const raw: PageRaw<TaskRaw> = await res.json();
  return { items: raw.items.map(mapTask), total: raw.total, pageSize: raw.page_size };
}
