import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskRow } from '@/app/(protected)/tasks/_components/task-row';
import { TasksSection } from '@/app/(protected)/tasks/_components/tasks-section';
import type { Task, TaskRepeat, TaskRepeatRule } from '@/lib/api/tasks';
import { addDays, todayInTimezone } from '@/lib/utils/dates';
import messages from '../../translations/en.json';

/*
 * The list as it is used: a task leaves or moves on the click and is written behind it, once however often
 * it is clicked; focus goes with it; and every write ends in a fresh read of the page.
 */

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh, replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/tasks',
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const actions = vi.hoisted(() => ({
  createTask: vi.fn(),
  updateTask: vi.fn(),
  moveTask: vi.fn(),
  deleteTask: vi.fn(),
  markTaskDone: vi.fn(),
  putTaskBack: vi.fn(),
}));
vi.mock('@/app/(protected)/tasks/tasks-actions', () => actions);

// A row that leaves is gone at once, or with `slow` stays on screen as it does while it closes up.
const motionMock = vi.hoisted(() => ({ slow: false }));
vi.mock('motion/react', async () => {
  const { Children, useRef } = await import('react');
  const MOTION_PROPS = ['initial', 'animate', 'exit', 'transition'];
  const own = (props: object) =>
    Object.fromEntries(Object.entries(props).filter(([name]) => !MOTION_PROPS.includes(name)));
  return {
    AnimatePresence: ({ children }: { children: ReactNode }) => {
      const shown = useRef<ReactElement[]>([]);
      const now = Children.toArray(children) as ReactElement[];
      const leaving = shown.current.filter(({ key }) => !now.some((child) => child.key === key));
      shown.current = now;
      return motionMock.slow ? [...leaving, ...now] : now;
    },
    motion: {
      div: (props: object) => <div {...own(props)} />,
      li: (props: object) => <li {...own(props)} />,
    },
  };
});
vi.mock('@repo/ui/components', () => ({
  Button: (props: ComponentProps<'button'> & { brand?: boolean }) => (
    <button
      type="button"
      {...Object.fromEntries(Object.entries(props).filter(([name]) => name !== 'brand'))}
    />
  ),
  Tooltip: ({ children }: { children: ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: ReactNode }) => children,
  TooltipContent: () => null,
}));
vi.mock('@/components/row-action-button', () => ({
  RowActionButton: ({
    tooltip,
    onClick,
    testId,
  }: {
    tooltip: string;
    onClick: () => void;
    testId: string;
  }) => <button aria-label={tooltip} onClick={onClick} data-testid={testId} />,
}));
vi.mock('@/components/segmented-pills', () => ({ SegmentedPills: () => null }));
vi.mock('@/components/table-pagination', () => ({
  TablePagination: ({ totalLabel }: { totalLabel: string }) => (
    <p data-testid="count">{totalLabel}</p>
  ),
}));
vi.mock('@/components/empty-state', () => ({
  EmptyState: ({ title }: { title: string }) => <p>{title}</p>,
}));
// Only what the page gives it: the dialog has its own suite.
vi.mock('@/app/(protected)/tasks/_components/task-dialog', () => ({
  TaskDialog: ({
    open,
    task,
    save,
  }: {
    open: boolean;
    task: Task | null;
    save: (values: object, clientId: string) => Promise<unknown>;
  }) =>
    open ? (
      <button
        data-testid="save"
        onClick={() =>
          void save({ title: `${task?.title} edited`, day: null, repeat: null }, 'client')
        }
      />
    ) : null,
}));
vi.mock('@/components/confirm-dialog', () => ({
  ConfirmDialog: <T,>({
    open,
    entity,
    description,
    onConfirm,
    onOpenChange,
    onCloseAutoFocus,
  }: {
    open: boolean;
    entity: T | null;
    description: (entity: T) => string;
    onConfirm: () => void;
    onOpenChange: (open: boolean) => void;
    onCloseAutoFocus?: (event: Event) => void;
  }) => (
    <>
      {open && entity && (
        <div role="dialog">
          <p>{description(entity)}</p>
          <button data-testid="confirm" onClick={onConfirm} />
          <button data-testid="cancel" onClick={() => onOpenChange(false)} />
        </div>
      )}
      {/* The real dialog says it has closed once it is gone. */}
      <button
        data-testid="confirm-closed"
        onClick={(event) => onCloseAutoFocus?.(event.nativeEvent)}
      />
    </>
  ),
}));

vi.mock('@/app/(protected)/tasks/_components/task-delete-dialog', () => ({
  TaskDeleteDialog: ({
    task,
    nextOn,
    onDelete,
    onClose,
    onCloseAutoFocus,
  }: {
    task: Task | null;
    nextOn: string | null;
    onDelete: (scope: 'this' | 'all') => void;
    onClose: () => void;
    onCloseAutoFocus?: (event: Event) => void;
  }) => (
    <>
      {task && (
        <div role="dialog">
          {(['this', 'all'] as const).map((scope) => (
            <button key={scope} data-testid={`delete-${scope}`} onClick={() => onDelete(scope)}>
              {nextOn}
            </button>
          ))}
          <button data-testid="cancel" onClick={onClose} />
        </div>
      )}
      <button
        data-testid="choice-closed"
        onClick={(event) => onCloseAutoFocus?.(event.nativeEvent)}
      />
    </>
  ),
}));

const COPY = messages.tasks;
const TODAY = todayInTimezone('UTC');
const RULE: TaskRepeatRule = {
  every: 1,
  unit: 'week',
  weekdays: [1],
  monthBy: null,
  from: 'due',
  until: null,
  times: 12,
};
const repeat = (nextOn: string | null): TaskRepeat => ({
  rule: RULE,
  anchorOn: '2026-01-05',
  standsOn: '2026-01-19',
  position: 3,
  nextOn,
});

const task = (id: number, dueOn: string | null, over: Partial<Task> = {}): Task => ({
  id,
  title: `task ${id}`,
  dueOn,
  doneAt: null,
  createdAt: `2026-01-01T00:00:0${id}Z`,
  repeat: null,
  ...over,
});

const page = (tasks: Task[], tab: 'todo' | 'done' = 'todo') => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <TasksSection
      tasks={tasks}
      total={tasks.length}
      pageSize={25}
      tab={tab}
      page={1}
      today={TODAY}
      timeZone="UTC"
    />
  </NextIntlClientProvider>
);

const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));
const row = (id: number) => document.querySelector<HTMLElement>(`[data-task-id="${id}"]`);
const inRow = (id: number, testId: string) =>
  row(id)!.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
const sectionOf = (id: number) =>
  row(id)?.closest<HTMLElement>('[data-task-day]')?.dataset.taskDay ?? null;

// Leaves an action unanswered until the returned function is called.
function hold(action: keyof typeof actions) {
  let answer: (result: string) => void = () => {};
  actions[action].mockImplementationOnce(() => new Promise((done) => (answer = done)));
  return (result: string) => act(async () => answer(result));
}

beforeEach(() => {
  motionMock.slow = false;
  refresh.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue('ok');
});

describe('"Move to today"', () => {
  const TASKS = [task(1, '2020-01-01'), task(2, '2020-01-02'), task(3, TODAY)];

  it('is only on the tasks of the days gone by, which say their own day', () => {
    render(page([...TASKS, task(4, null)]));
    expect(screen.getAllByTestId('task-move')).toHaveLength(2);
    expect(row(1)).toHaveTextContent('Wed, Jan 1, 2020');
    expect(row(3)).not.toHaveTextContent(/\d{4}/);
  });

  it('moves the task at once and writes it once, even when clicked twice', async () => {
    const answer = hold('moveTask');
    render(page(TASKS));
    const button = inRow(1, 'task-move');
    // Both clicks reach the same button, before the page draws again.
    await act(async () => {
      button.click();
      button.click();
    });
    expect(sectionOf(1)).toBe('today');
    expect(actions.moveTask.mock.calls).toEqual([[1, TODAY]]);
    await answer('ok');
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalled();
  });

  it('takes focus along, to the task itself when the button is gone', async () => {
    motionMock.slow = true;
    hold('moveTask');
    render(page(TASKS));
    act(() => inRow(1, 'task-move').focus());
    await click(inRow(1, 'task-move'));
    const moved = document.querySelector('[data-task-day="today"] [data-task-id="1"]');
    expect(moved).toHaveFocus();
  });

  it('puts it back where it was when it fails, and it can be tried again', async () => {
    const answer = hold('moveTask');
    render(page(TASKS));
    await click(inRow(1, 'task-move'));
    await answer('failed');
    expect(toast.error).toHaveBeenCalledWith(COPY.move.error);
    expect(sectionOf(1)).toBe('earlier');
    await click(inRow(1, 'task-move'));
    expect(actions.moveTask).toHaveBeenCalledTimes(2);
  });

  it('keeps a move still being written through a fresh list', async () => {
    hold('moveTask');
    const view = render(page(TASKS));
    await click(inRow(1, 'task-move'));
    view.rerender(page([...TASKS]));
    expect(sectionOf(1)).toBe('today');
  });

  it('goes by the fresh list once it is read', async () => {
    const view = render(page(TASKS));
    await click(inRow(1, 'task-move'));
    // Moved again from somewhere else meanwhile.
    view.rerender(page([task(1, '2020-01-05'), task(3, TODAY)]));
    expect(sectionOf(1)).toBe('earlier');
  });
});

describe('ticking', () => {
  // Filled in, as a done task shows it.
  const isTicked = (id: number) =>
    inRow(id, 'task-tick').firstElementChild!.classList.contains('bg-brand');

  it.each([
    ['stays on while the row closes up', false, true],
    ['goes off when the row has to come back', true, false],
  ])('the tick %s', async (_, cameBack, ticked) => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TaskRow task={task(1, null)} day={null} onTick={async () => cameBack} onDelete={vi.fn()} />
      </NextIntlClientProvider>,
    );
    expect(isTicked(1)).toBe(false);
    await click(inRow(1, 'task-tick'));
    expect(isTicked(1)).toBe(ticked);
  });

  it('keeps the tick on through a double click, and takes it off if it fails', async () => {
    motionMock.slow = true;
    const answer = hold('markTaskDone');
    render(page([task(1, null), task(2, null)]));
    const button = inRow(1, 'task-tick');
    await act(async () => {
      button.click();
      button.click();
    });
    expect(isTicked(1)).toBe(true);
    expect(actions.markTaskDone).toHaveBeenCalledTimes(1);
    await answer('failed');
    expect(isTicked(1)).toBe(false);
  });

  it('takes the task and its empty section off at once, and brings both back if it fails', async () => {
    const answer = hold('markTaskDone');
    render(page([task(1, '2020-01-01'), task(2, null)]));
    await click(inRow(1, 'task-tick'));
    expect(row(1)).toBeNull();
    expect(document.querySelector('[data-task-day="earlier"]')).toBeNull();
    expect(screen.getByTestId('count')).toHaveTextContent('1 task');
    await answer('failed');
    expect(toast.error).toHaveBeenCalledWith(COPY.done.error);
    expect(sectionOf(1)).toBe('earlier');
  });

  it('moves focus to the task beside it, across sections, and reads the page again', async () => {
    render(page([task(1, '2020-01-01'), task(2, null)]));
    act(() => inRow(1, 'task-tick').focus());
    await click(inRow(1, 'task-tick'));
    expect(row(2)).toHaveFocus();
    expect(refresh).toHaveBeenCalled();
  });

  it('empties the page after the last one', async () => {
    render(page([task(1, null)]));
    await click(inRow(1, 'task-tick'));
    expect(screen.getByText(COPY.empty.todo.title)).toBeInTheDocument();
  });
});

describe('the Done tab', () => {
  const doneAt = '2026-12-20T12:00:00Z';

  it('has no Edit, and says the day a task was for when it was another', () => {
    render(page([task(1, '2026-12-18', { doneAt }), task(2, '2026-12-20', { doneAt })], 'done'));
    expect(screen.queryByTestId('task-edit')).toBeNull();
    expect(screen.queryByTestId('task-move')).toBeNull();
    expect(inRow(1, 'task-tick')).toHaveAccessibleName(COPY.actions.putBack);
    expect(row(1)).toHaveTextContent('Dec 18, 2026');
    expect(row(2)).not.toHaveTextContent('2026');
  });

  it.each([
    ['one that repeated comes back alone', repeat(null), 'once', COPY.putBack.once],
    ['one that repeated still does', repeat(null), 'ok', COPY.putBack.success],
    ['one that never repeated', null, 'once', COPY.putBack.success],
  ])('puts back: %s', async (_, repeated, result, message) => {
    actions.putTaskBack.mockResolvedValue(result);
    render(page([task(1, '2026-12-20', { doneAt, repeat: repeated })], 'done'));
    await click(inRow(1, 'task-tick'));
    expect(toast.success).toHaveBeenCalledWith(message, expect.anything());
    expect(refresh).toHaveBeenCalled();
  });
});

describe('edit and delete', () => {
  it('sends what the dialog gives it', async () => {
    render(page([task(1, TODAY)]));
    await click(inRow(1, 'task-edit'));
    await click(screen.getByTestId('save'));
    const values = { title: 'task 1 edited', day: null, repeat: null };
    expect(actions.updateTask).toHaveBeenCalledWith(1, values);
    expect(refresh).toHaveBeenCalled();
  });

  it.each([
    ['ok', true],
    ['gone', true],
    ['failed', false],
  ])(
    'a delete that answers %s reads the page again only if it went through',
    async (result, leaves) => {
      vi.useFakeTimers();
      try {
        actions.deleteTask.mockResolvedValue(result);
        render(page([task(1, TODAY), task(2, TODAY)]));
        await click(inRow(1, 'task-delete'));
        await click(screen.getByTestId('confirm'));
        await act(async () => void vi.runOnlyPendingTimers());
        expect(row(1) === null).toBe(leaves);
        expect(refresh).toHaveBeenCalledTimes(leaves ? 1 : 0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(['this', 'all'] as const)('a repeating one goes for "%s"', async (scope) => {
    render(page([task(1, TODAY, { repeat: repeat('2030-01-07') })]));
    await click(inRow(1, 'task-delete'));
    expect(screen.queryByTestId('confirm')).toBeNull();
    await click(screen.getByTestId(`delete-${scope}`));
    expect(actions.deleteTask).toHaveBeenCalledWith(1, scope);
  });

  it('counts one put off from its own day, not from today, when it goes by the day it is done', async () => {
    const day = addDays(TODAY, 19);
    const rule = { ...RULE, every: 3, weekdays: null, from: 'done' as const, times: null };
    const nextOn = addDays(TODAY, 21);
    const fromDone = { ...repeat(nextOn), rule, position: null };
    const ends = { ...fromDone, rule: { ...rule, until: addDays(TODAY, 30) } };
    render(page([task(1, day, { repeat: fromDone }), task(2, day, { repeat: ends })]));
    await click(inRow(1, 'task-delete'));
    expect(screen.getByTestId('delete-this')).toHaveTextContent(addDays(day, 21));
    await click(screen.getByTestId('delete-this'));
    // Skipped, the other one is past its end: nothing takes its place.
    await click(inRow(2, 'task-delete'));
    expect(screen.getByTestId('confirm')).toBeInTheDocument();
    expect(screen.queryByTestId('delete-this')).toBeNull();
  });

  it('has nothing to choose for the last time, a done one or a one-off', async () => {
    const done = { doneAt: '2026-12-20T12:00:00Z', repeat: repeat(null) };
    const last = { ...repeat(null), rule: { ...RULE, times: 3 } };
    render(page([task(1, TODAY, { repeat: last }), task(2, TODAY, done), task(3, TODAY)]));
    for (const id of [1, 2, 3]) {
      await click(inRow(id, 'task-delete'));
      expect(screen.queryByTestId('delete-this')).toBeNull();
      await click(screen.getByTestId('confirm'));
      expect(actions.deleteTask).toHaveBeenLastCalledWith(id, 'this');
    }
  });
});

describe('a task deleted somewhere else while its delete dialog is open', () => {
  it.each([
    ['a one-off', null, 'confirm-closed'],
    ['a repeating one', repeat('2030-01-07'), 'choice-closed'],
  ])('%s: closing the dialog moves focus to the task beside it', async (_, repeats, closed) => {
    const first = task(1, TODAY, { repeat: repeats });
    const view = render(page([first, task(2, TODAY)]));
    act(() => inRow(1, 'task-delete').focus());
    await click(inRow(1, 'task-delete'));
    act(() => screen.getByTestId('cancel').focus());
    view.rerender(page([task(2, TODAY)]));
    await click(screen.getByTestId('cancel'));
    expect(document.body).toHaveFocus();
    await click(screen.getByTestId(closed));
    expect(row(2)).toHaveFocus();
  });
});

describe('how a task repeats, in the list', () => {
  const line = (id: number) =>
    inRow(id, 'task-repeats')?.textContent?.replaceAll('\u00a0', ' ') ?? null;

  it('is told in words, with its place and its next day', () => {
    render(
      page([
        task(1, TODAY, { repeat: repeat('2030-01-07') }),
        task(2, TODAY, { repeat: repeat(null) }),
        task(3, TODAY),
      ]),
    );
    expect(line(1)).toBe('Every week on Monday · 3 of 12 · Next: Mon, Jan 7, 2030');
    expect(line(2)).toBe('Every week on Monday · 3 of 12 · This is the last time');
    expect(line(3)).toBeNull();
  });

  it('says the day it ends, and keeps its place in one piece', () => {
    const ending = { ...repeat(null), rule: { ...RULE, times: null, until: '2030-01-07' } };
    render(
      page([
        task(1, TODAY, { repeat: { ...ending, position: null } }),
        task(2, TODAY, { repeat: repeat(null) }),
      ]),
    );
    expect(line(1)).toBe('Every week on Monday, until Jan 7, 2030 · This is the last time');
    expect(inRow(2, 'task-repeats')?.textContent).toContain('3\u00a0of\u00a012');
  });

  it('has no next day once it is done, and no place without a number of times', () => {
    const endless = { ...repeat(null), rule: { ...RULE, times: null }, position: null };
    const doneAt = '2026-12-20T12:00:00Z';
    render(
      page(
        [
          task(1, '2026-12-20', { doneAt, repeat: repeat(null) }),
          task(2, '2026-12-20', { doneAt, repeat: endless }),
        ],
        'done',
      ),
    );
    expect(line(1)).toBe('Every week on Monday · 3 of 12');
    expect(line(2)).toBe('Every week on Monday');
  });
});
