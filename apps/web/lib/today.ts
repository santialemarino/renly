import type { Note } from '@/lib/api/notes';
import type { Task } from '@/lib/api/tasks';
import type { Page } from '@/lib/api/types';
import { dayInTimezone } from '@/lib/utils/dates';

/*
 * What the Today page shows, and how it is read off the paged lists. Pure, so each rule is tested without
 * rendering the page.
 */

// A task to do by the end of a day (YYYY-MM-DD): planned for it, or for one gone by.
export function isDueBy({ dueOn }: Task, day: string): boolean {
  return dueOn !== null && dueOn <= day;
}

export function isDoneOn({ doneAt }: Task, day: string, timeZone?: string): boolean {
  return doneAt !== null && dayInTimezone(new Date(doneAt), timeZone) === day;
}

export function isWrittenOn({ createdAt }: Note, day: string, timeZone?: string): boolean {
  return dayInTimezone(new Date(createdAt), timeZone) === day;
}

/*
 * The rows at the start of a paged list that `belongs` accepts, from as many pages as they fill. The list's
 * order has to put them first: the page after is read only while the last row of this one still belongs.
 * A row pushed on to the next page between two reads comes twice, and is kept once.
 */
export async function readWhile<Row extends { id: number }>(
  first: Page<Row>,
  read: (page: number) => Promise<Page<Row>>,
  belongs: (row: Row) => boolean,
): Promise<Row[]> {
  const rows = new Map<number, Row>();
  for (let page = 1, current = first; ; page += 1, current = await read(page)) {
    for (const row of current.items) {
      if (belongs(row)) rows.set(row.id, row);
    }
    const last = current.items.at(-1);
    if (!last || !belongs(last) || page * current.pageSize >= current.total) {
      return [...rows.values()];
    }
  }
}
