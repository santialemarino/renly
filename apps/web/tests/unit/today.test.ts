import { describe, expect, it, vi } from 'vitest';

import type { Note } from '@/lib/api/notes';
import type { Task } from '@/lib/api/tasks';
import { isDoneOn, isDueBy, isWrittenOn, readWhile } from '@/lib/today';

const ZONE = 'America/Argentina/Buenos_Aires';
const task = (over: Partial<Task>): Task => ({
  id: 1,
  title: 'task',
  dueOn: null,
  doneAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  repeat: null,
  ...over,
});

describe("what is today's", () => {
  it.each([
    ['2026-12-30', true],
    ['2026-12-31', true],
    ['2027-01-01', false],
    [null, false],
  ])('a task for %s is to do by Dec 31: %s', (dueOn, expected) => {
    expect(isDueBy(task({ dueOn }), '2026-12-31')).toBe(expected);
  });

  // Either side of midnight in Buenos Aires (UTC-3).
  it.each([
    ['2027-01-01T02:59:59Z', '2026-12-31'],
    ['2027-01-01T03:00:00Z', '2027-01-01'],
  ])("a moment is on the person's day, not UTC's: %s", (moment, day) => {
    const note: Note = { id: 1, body: 'note', doneAt: null, createdAt: moment };
    for (const other of ['2026-12-31', '2027-01-01']) {
      expect(isDoneOn(task({ doneAt: moment }), other, ZONE)).toBe(other === day);
      expect(isWrittenOn(note, other, ZONE)).toBe(other === day);
    }
  });

  it('a task to do was done on no day', () => {
    expect(isDoneOn(task({}), '2026-12-31', ZONE)).toBe(false);
  });
});

describe('readWhile', () => {
  // Pages of two. The rows that belong are the ones under 10.
  const list = (...pages: number[][]) => {
    const pageOf = (page: number) => ({
      items: (pages[page - 1] ?? []).map((id) => ({ id })),
      total: pages.flat().length,
      pageSize: 2,
    });
    const read = vi.fn(async (page: number) => pageOf(page));
    const rows = readWhile(pageOf(1), read, ({ id }) => id < 10);
    return { read, ids: rows.then((found) => found.map(({ id }) => id)) };
  };

  it.each([
    ['nothing at all', [[]], [], []],
    ['a first page that ends past them', [[1, 10], [11]], [1], []],
    ['a full last page', [[1, 2]], [1, 2], []],
    [
      'several pages, and no further than it has to',
      [[1, 2], [3, 4], [5, 10], [11]],
      [1, 2, 3, 4, 5],
      [2, 3],
    ],
    ['a page of none after a full one', [[1, 2], [10, 11], [12]], [1, 2], [2]],
    [
      'a row pushed on to the next page',
      [
        [1, 2],
        [2, 3],
      ],
      [1, 2, 3],
      [2],
    ],
  ])('%s', async (_, pages, expected, read) => {
    const found = list(...pages);
    expect(await found.ids).toEqual(expected);
    expect(found.read.mock.calls.map(([page]) => page)).toEqual(read);
  });
});
