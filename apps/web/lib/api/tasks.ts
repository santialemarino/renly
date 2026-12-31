import 'server-only';

import type { Page, PageRaw } from '@/lib/api/types';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

// --- Raw types (API JSON shape, snake_case) ---

interface TaskRepeatRaw extends Record<string, unknown> {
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

export interface TaskRepeat {
  // How it repeats, in the API's own words: an edit sends it back as it came.
  rule: Record<string, unknown>;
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

// `position` and `next_on` say where the task is in its series. They are not part of how it repeats.
function mapRepeat(raw: TaskRepeatRaw): TaskRepeat {
  const rule: Record<string, unknown> = { ...raw };
  delete rule.position;
  delete rule.next_on;
  return { rule, nextOn: raw.next_on };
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
}: {
  done: boolean;
  page: number;
}): Promise<Page<Task>> {
  const qs = new URLSearchParams({ done: String(done), page: String(page) });
  const res = await authenticatedFetch(`/tasks?${qs.toString()}`, { method: 'GET' });
  if (!res.ok) throw new Error('Failed to fetch tasks');
  const raw: PageRaw<TaskRaw> = await res.json();
  return { items: raw.items.map(mapTask), total: raw.total, pageSize: raw.page_size };
}
