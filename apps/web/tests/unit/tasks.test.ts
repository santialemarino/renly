import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createTask,
  deleteTask,
  markTaskDone,
  moveTask,
  putTaskBack,
  updateTask,
} from '@/app/(protected)/tasks/tasks-actions';
import { buildTaskFormSchema } from '@/app/(protected)/tasks/tasks-form-schema';
import { getTasks, type Task } from '@/lib/api/tasks';
import { TASK_TITLE_MAX } from '@/lib/constants/api-constants';
import { createFormatters } from '@/lib/i18n/create-formatters';
import {
  groupTasksDone,
  groupTasksToDo,
  resolveTasksTab,
  tasksPath,
  withMovedDays,
} from '@/lib/tasks';
import { todayInTimezone } from '@/lib/utils/dates';

const api = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: api }));

const TODAY = '2026-12-31';

const task = (id: number, dueOn: string | null, over: Partial<Task> = {}): Task => ({
  id,
  title: `task ${id}`,
  dueOn,
  doneAt: null,
  createdAt: `2026-12-01T00:00:0${id}Z`,
  repeat: null,
  ...over,
});

const answer = (status: number, body: unknown = null) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status });

beforeEach(() => void api.mockReset());

describe('the tab and page in the URL', () => {
  it.each([
    [undefined, 'todo'],
    ['done', 'done'],
    ['DONE', 'todo'],
    ['x', 'todo'],
  ] as const)('?tab=%s is %s', (raw, tab) => {
    expect(resolveTasksTab(raw)).toBe(tab);
  });

  it('leaves the defaults out', () => {
    expect([tasksPath('todo'), tasksPath('todo', 3), tasksPath('done', 2)]).toEqual([
      '/tasks',
      '/tasks?page=3',
      '/tasks?tab=done&page=2',
    ]);
  });
});

describe('groupTasksToDo', () => {
  const shape = (tasks: Task[], today = TODAY) =>
    groupTasksToDo(tasks, today).map(({ key, name, tasks: own }) => [
      key,
      name,
      own.map(({ id }) => id),
    ]);

  it('puts each task under its day, in the order they came', () => {
    const tasks = [
      task(1, '2026-11-02'),
      task(2, '2026-12-30'),
      task(3, TODAY),
      task(4, '2027-01-01'),
      task(5, '2027-01-02'),
      task(6, '2027-01-02'),
      task(7, '2027-02-01'),
      task(8, null),
    ];
    expect(shape(tasks)).toEqual([
      ['earlier', 'earlier', [1, 2]],
      ['today', 'today', [3]],
      ['tomorrow', 'tomorrow', [4]],
      ['2027-01-02', null, [5, 6]],
      ['2027-02-01', null, [7]],
      ['none', 'none', [8]],
    ]);
  });

  it('has no section without tasks', () => {
    expect(shape([])).toEqual([]);
    expect(shape([task(1, null)])).toEqual([['none', 'none', [1]]]);
  });

  it('gives a section split between two pages its heading on both', () => {
    const tasks = [task(1, TODAY), task(2, TODAY), task(3, TODAY), task(4, null)];
    expect(shape(tasks.slice(0, 2))).toEqual([['today', 'today', [1, 2]]]);
    expect(shape(tasks.slice(2))).toEqual([
      ['today', 'today', [3]],
      ['none', 'none', [4]],
    ]);
  });

  it("changes section at the person's midnight, not at UTC's", () => {
    vi.useFakeTimers();
    try {
      const sectionAt = (now: string, timeZone: string) => {
        vi.setSystemTime(new Date(now));
        return shape([task(1, TODAY)], todayInTimezone(timeZone))[0]?.[0];
      };
      const zone = 'America/Argentina/Buenos_Aires';
      expect(sectionAt('2026-12-31T02:59:59Z', zone)).toBe('tomorrow');
      expect(sectionAt('2026-12-31T03:00:00Z', zone)).toBe('today');
      expect(sectionAt('2027-01-01T02:59:59Z', zone)).toBe('today');
      expect(sectionAt('2027-01-01T03:00:00Z', zone)).toBe('earlier');
      expect(sectionAt('2027-01-01T02:59:59Z', 'UTC')).toBe('earlier');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('groupTasksDone', () => {
  it("goes by the reader's day it was done, whatever day it was for", () => {
    const tasks = [
      task(1, null, { doneAt: '2026-12-28T03:00:00Z' }),
      task(2, TODAY, { doneAt: '2026-12-28T02:59:59Z' }),
    ];
    const keys = (timeZone: string) =>
      groupTasksDone(tasks, createFormatters('en', timeZone).timestampDate).map(({ key }) => key);
    expect(keys('America/Argentina/Buenos_Aires')).toEqual(['Dec 28, 2026', 'Dec 27, 2026']);
    expect(keys('UTC')).toEqual(['Dec 28, 2026']);
  });
});

describe('withMovedDays', () => {
  const tasks = [task(1, '2026-12-01'), task(3, TODAY), task(4, null), task(5, null)];

  it('puts a moved task where the API will, by when it was written', () => {
    expect(withMovedDays(tasks, new Map([[1, TODAY]])).map(({ id }) => id)).toEqual([1, 3, 4, 5]);
    expect(withMovedDays(tasks, new Map([[5, TODAY]])).map(({ id }) => id)).toEqual([1, 3, 5, 4]);
  });

  it('is the same array when none of these moved', () => {
    expect(withMovedDays(tasks, new Map())).toBe(tasks);
    expect(withMovedDays(tasks, new Map([[9, TODAY]]))).toBe(tasks);
  });
});

describe('the form', () => {
  const messages = { required: 'required', tooLong: 'too long', needsDay: 'needs a day' };
  const problem = (values: object, repeats = false) =>
    buildTaskFormSchema(messages, repeats).safeParse(values).error?.issues[0]?.message;

  it('trims the text and refuses a blank one', () => {
    const schema = buildTaskFormSchema(messages, false);
    expect(schema.parse({ title: '  milk ', day: null })).toEqual({ title: 'milk', day: null });
    expect(problem({ title: '  ', day: null })).toBe('required');
  });

  it('counts characters as the API does, an emoji as one', () => {
    expect(problem({ title: '😀'.repeat(TASK_TITLE_MAX), day: null })).toBeUndefined();
    expect(problem({ title: 'x'.repeat(TASK_TITLE_MAX + 1), day: null })).toBe('too long');
  });

  it('refuses to leave a repeating task without a day', () => {
    expect(problem({ title: 'milk', day: null }, true)).toBe('needs a day');
    expect(problem({ title: 'milk', day: TODAY }, true)).toBeUndefined();
  });
});

describe('what goes to the API and back', () => {
  const RULE = {
    every: 2,
    unit: 'week',
    weekdays: [1, 4],
    month_by: null,
    repeat_from: 'due',
    until: '2027-06-01',
    times: null,
  };

  it('sends a repeat back exactly as it came, without its place in the series', async () => {
    api.mockResolvedValueOnce(
      answer(200, {
        items: [
          {
            id: 7,
            title: 'water the plants',
            due_on: TODAY,
            done_at: null,
            created_at: '2026-12-01T00:00:00Z',
            repeat: { ...RULE, position: 3, next_on: '2027-01-04' },
          },
        ],
        total: 1,
        page_size: 25,
      }),
    );
    const { items } = await getTasks({ done: false, page: 1 });
    expect(items[0]!.repeat!.nextOn).toBe('2027-01-04');

    api.mockResolvedValueOnce(answer(200, {}));
    await updateTask(7, { title: 'water them', day: TODAY }, items[0]!.repeat!.rule);
    expect(api).toHaveBeenLastCalledWith('/tasks/7', {
      method: 'PUT',
      body: { title: 'water them', due_on: TODAY, repeat: RULE },
    });
  });

  it.each([
    ['create', () => createTask('c', { title: 'a', day: null }), '/tasks'],
    ['move', () => moveTask(7, TODAY), '/tasks/7/day'],
    ['delete', () => deleteTask(7), '/tasks/7'],
    ['done', () => markTaskDone(7), '/tasks/7/done'],
    ['put back', () => putTaskBack(7), '/tasks/7/put-back'],
  ])('%s tells saved, gone and failed apart', async (_, write, path) => {
    const results = [];
    for (const status of [200, 404, 500]) {
      api.mockResolvedValueOnce(answer(status, { repeat: {} }));
      results.push(await write());
    }
    expect(results).toEqual(['ok', 'gone', 'failed']);
    expect(api.mock.calls[0]![0]).toBe(path);
  });

  it('says when a task put back no longer repeats', async () => {
    api.mockResolvedValueOnce(answer(200, { repeat: null }));
    expect(await putTaskBack(7)).toBe('once');
  });
});
