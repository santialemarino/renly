import type { ComponentProps, ReactNode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TodaySection } from '@/app/(protected)/today/_components/today-section';
import { ROUTES } from '@/config/routes';
import type { Note } from '@/lib/api/notes';
import type { Task } from '@/lib/api/tasks';
import en from '../../translations/en.json';
import es from '../../translations/es.json';

/*
 * The Today page as it is used: what each column shows and says when it is empty, that an action takes its
 * row away and reads the page again, and what midnight does to a page left open. How the lists themselves
 * behave is in the tasks' and the notes' own suites.
 */

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const actions = vi.hoisted(() => ({
  createTask: vi.fn(),
  updateTask: vi.fn(),
  moveTask: vi.fn(),
  deleteTask: vi.fn(),
  markTaskDone: vi.fn(),
  putTaskBack: vi.fn(),
  deleteNote: vi.fn(),
  markNoteDone: vi.fn(),
  putNoteBack: vi.fn(),
  updateNote: vi.fn(),
}));
vi.mock('@/app/(protected)/tasks/tasks-actions', () => actions);
vi.mock('@/app/(protected)/notes/notes-actions', () => actions);

// A row that leaves is gone at once.
vi.mock('motion/react', () => {
  const MOTION_PROPS = ['initial', 'animate', 'exit', 'transition'];
  const own = (props: object) =>
    Object.fromEntries(Object.entries(props).filter(([name]) => !MOTION_PROPS.includes(name)));
  return {
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
    motion: {
      div: (props: object) => <div {...own(props)} />,
      li: (props: object) => <li {...own(props)} />,
    },
    useReducedMotion: () => true,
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
  RowActionButton: ({ onClick, testId }: { onClick: () => void; testId: string }) => (
    <button onClick={onClick} data-testid={testId} />
  ),
}));
vi.mock('@/components/empty-state', () => ({
  EmptyState: ({ title }: { title: string }) => <p data-testid="empty">{title}</p>,
}));
// Only what the page gives them: each dialog has its own suite.
vi.mock('@/app/(protected)/tasks/_components/task-dialog', () => ({
  TaskDialog: ({
    open,
    task,
    startDay,
    save,
  }: {
    open: boolean;
    task: Task | null;
    startDay?: string;
    save: (values: object, clientId: string) => Promise<unknown>;
  }) =>
    open ? (
      <button
        data-testid="save-task"
        onClick={() => void save({ title: task?.title ?? 'new', day: startDay }, 'client')}
      >
        {startDay}
      </button>
    ) : null,
}));
vi.mock('@/app/(protected)/tasks/_components/task-delete-dialog', () => ({
  TaskDeleteDialog: () => null,
}));
vi.mock('@/app/(protected)/notes/_components/note-edit-dialog', () => ({
  NoteEditDialog: ({
    open,
    note,
    save,
  }: {
    open: boolean;
    note: Note;
    save: (id: number, values: object) => Promise<unknown>;
  }) =>
    open ? (
      <button data-testid="save-note" onClick={() => void save(note.id, { body: 'edited' })} />
    ) : null,
}));
vi.mock('@/components/confirm-dialog', () => ({
  ConfirmDialog: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) =>
    open ? <button data-testid="confirm" onClick={onConfirm} /> : null,
}));

const ZONE = 'America/Argentina/Buenos_Aires';
const TODAY = '2026-12-31';
const NEXT_DAY = '2027-01-01';
// Ten at night on Dec 31 in Buenos Aires, and already the next day in UTC.
const TONIGHT = '2027-01-01T01:00:00Z';

const task = (id: number, dueOn = TODAY, doneAt: string | null = null): Task => ({
  id,
  title: `task ${id}`,
  dueOn,
  doneAt,
  createdAt: `2026-01-01T00:00:0${id}Z`,
  repeat: null,
});
const note = (id: number, createdAt = TONIGHT): Note => ({
  id,
  body: `note ${id}`,
  doneAt: null,
  createdAt,
});

interface Lists {
  tasks?: Task[];
  done?: Task[];
  notes?: Note[];
  today?: string;
}

const page = ({ tasks = [], done = [], notes = [], today = TODAY }: Lists, locale = 'en') => (
  <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : es} timeZone={ZONE}>
    <TodaySection today={today} timeZone={ZONE} tasks={tasks} done={done} notes={notes} />
  </NextIntlClientProvider>
);

const COPY = en.today;
const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));
const column = (name: 'tasks' | 'notes') => screen.getByTestId(`today-${name}`);
const headings = (name: 'tasks' | 'notes') =>
  within(column(name))
    .getAllByRole('heading', { level: 3 })
    .map(({ textContent }) => textContent);
const empty = (name: 'tasks' | 'notes') =>
  within(column(name)).queryByTestId('empty')?.textContent ?? null;
const row = (id: number) => document.querySelector<HTMLElement>(`[data-task-id="${id}"]`);
const inRow = (id: number, testId: string) =>
  row(id)!.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
const card = (id: number) => document.querySelector<HTMLElement>(`[data-note-id="${id}"]`);
const inCard = (id: number, testId: string) =>
  card(id)!.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
const fold = () => screen.queryByTestId('today-done');

beforeEach(() => {
  vi.useFakeTimers();
  // A minute to midnight in Buenos Aires.
  vi.setSystemTime(new Date('2027-01-01T02:59:00Z'));
  refresh.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue('ok');
});
afterEach(() => void vi.useRealTimers());

describe('the two columns', () => {
  it('open on a day heading each, whatever there is', () => {
    const view = render(page({ tasks: [task(1, '2026-12-30'), task(2)], notes: [note(1)] }));
    expect([headings('tasks'), headings('notes')]).toEqual([['Earlier', 'Today'], ['Today']]);
    view.rerender(page({}));
    expect([headings('tasks'), headings('notes')]).toEqual([['Today'], ['Today']]);
  });

  it('link to the whole lists, by a name that says which', () => {
    render(page({}));
    const links = screen.getAllByRole('link', { name: /^See all (tasks|notes)$/ });
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      [COPY.seeAll, ROUTES.tasks],
      [COPY.seeAll, ROUTES.notes],
    ]);
  });

  it.each([
    ['en', 'Thursday, December 31st, 2026'],
    ['es', 'jueves, 31 de diciembre de 2026'],
  ])('are under the whole date, in %s', (locale, date) => {
    render(page({}, locale));
    // Drawn with a capital by the style, whatever the language writes.
    expect(screen.getByText(date)).toHaveClass('first-letter:uppercase');
  });
});

describe('with nothing to show', () => {
  it('says there is nothing for today, and no done line', () => {
    render(page({}));
    expect([empty('tasks'), empty('notes')]).toEqual([
      COPY.tasks.empty.title,
      COPY.notes.empty.title,
    ]);
    expect(fold()).toBeNull();
  });

  it('says it is all done when something was', () => {
    render(page({ done: [task(1, TODAY, TONIGHT)] }));
    expect(empty('tasks')).toBe(COPY.tasks.allDone.title);
  });

  it('says so from the last tick, before the page is read again', async () => {
    render(page({ tasks: [task(1)] }));
    await click(inRow(1, 'task-tick'));
    expect(empty('tasks')).toBe(COPY.tasks.allDone.title);
  });

  it('and not from the last delete', async () => {
    render(page({ tasks: [task(1)] }));
    await click(inRow(1, 'task-delete'));
    await click(screen.getByTestId('confirm'));
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(empty('tasks')).toBe(COPY.tasks.empty.title);
  });

  it('nor from a tick that failed, when the task is then deleted', async () => {
    actions.markTaskDone.mockResolvedValue('failed');
    render(page({ tasks: [task(1)] }));
    await click(inRow(1, 'task-tick'));
    await click(inRow(1, 'task-delete'));
    await click(screen.getByTestId('confirm'));
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(empty('tasks')).toBe(COPY.tasks.empty.title);
  });
});

describe('the tasks', () => {
  it('ticked, leave at once and the page is read again', async () => {
    render(page({ tasks: [task(1), task(2)] }));
    act(() => inRow(1, 'task-tick').focus());
    await click(inRow(1, 'task-tick'));
    expect(actions.markTaskDone).toHaveBeenCalledWith(1);
    expect(row(1)).toBeNull();
    expect(row(2)).toHaveFocus();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('come back when the tick fails', async () => {
    actions.markTaskDone.mockResolvedValue('failed');
    render(page({ tasks: [task(1)] }));
    await click(inRow(1, 'task-tick'));
    expect(row(1)).not.toBeNull();
    expect(toast.error).toHaveBeenCalledWith(en.tasks.done.error);
  });

  it('of an earlier day move to today', async () => {
    render(page({ tasks: [task(1, '2026-12-30')] }));
    await click(inRow(1, 'task-move'));
    expect(actions.moveTask).toHaveBeenCalledWith(1, TODAY);
    expect(headings('tasks')).toEqual(['Today']);
  });

  it('are edited and deleted', async () => {
    render(page({ tasks: [task(1)] }));
    await click(inRow(1, 'task-edit'));
    await click(screen.getByTestId('save-task'));
    expect(actions.updateTask).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ title: 'task 1' }),
    );
    await click(inRow(1, 'task-delete'));
    await click(screen.getByTestId('confirm'));
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(actions.deleteTask).toHaveBeenCalledWith(1, 'this');
    expect(row(1)).toBeNull();
  });

  it('start on the day the dialog was opened, and keep it past midnight', async () => {
    render(page({}));
    await click(screen.getByTestId('task-new'));
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(screen.getByTestId('save-task')).toHaveTextContent(TODAY);
    await click(screen.getByTestId('save-task'));
    expect(actions.createTask).toHaveBeenCalledWith('client', { title: 'new', day: TODAY });
  });
});

describe('the done line', () => {
  const done = [task(1, TODAY, TONIGHT), task(2, '2026-12-30', TONIGHT)];

  it('counts them, closed, and opens to show them', async () => {
    render(page({ done }));
    expect(fold()).toHaveTextContent('2 done today');
    expect(fold()).toHaveAttribute('aria-expanded', 'false');
    expect(row(1)).toBeNull();
    await click(fold()!);
    expect(fold()).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(fold()!.getAttribute('aria-controls')!)).toContainElement(
      row(1),
    );
    expect(row(2)).toHaveTextContent('For Dec 30, 2026');
    await click(fold()!);
    expect(row(1)).toBeNull();
  });

  it('puts one back, goes with the last one, and leaves the focus on the tasks', async () => {
    render(page({ done: [done[0]!] }));
    await click(fold()!);
    act(() => inRow(1, 'task-tick').focus());
    await click(inRow(1, 'task-tick'));
    expect(actions.putTaskBack).toHaveBeenCalledWith(1);
    expect(fold()).toBeNull();
    expect(column('tasks')).toHaveFocus();
    // Not "nothing for today" on the way to the task coming back.
    expect(empty('tasks')).toBe(COPY.tasks.allDone.title);
  });
});

describe('the notes', () => {
  it('done, leave at once and the page is read again', async () => {
    render(page({ notes: [note(1)] }));
    await click(inCard(1, 'note-done'));
    expect(actions.markNoteDone).toHaveBeenCalledWith(1);
    expect(empty('notes')).toBe(COPY.notes.empty.title);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('are edited and deleted', async () => {
    render(page({ notes: [note(1), note(2)] }));
    await click(inCard(1, 'note-edit'));
    await click(screen.getByTestId('save-note'));
    expect(actions.updateNote).toHaveBeenCalledWith(1, { body: 'edited' });
    await click(inCard(1, 'note-delete'));
    await click(screen.getByTestId('confirm'));
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(actions.deleteNote).toHaveBeenCalledWith(1);
    expect(card(1)).toBeNull();
    expect(card(2)).not.toBeNull();
  });
});

it('reads the page again only once the writes of both columns have ended', async () => {
  let answer: (result: string) => void = () => {};
  actions.markTaskDone.mockImplementationOnce(() => new Promise((done) => (answer = done)));
  render(page({ tasks: [task(1)], notes: [note(1)] }));
  await click(inRow(1, 'task-tick'));
  await click(inCard(1, 'note-done'));
  expect(refresh).not.toHaveBeenCalled();
  await act(async () => answer('ok'));
  expect(refresh).toHaveBeenCalledTimes(1);
});

describe('left open past midnight', () => {
  const lists = { tasks: [task(1)], done: [task(2, TODAY, TONIGHT)], notes: [note(1)] };
  const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

  it("moves yesterday's out at once and is read again, once", async () => {
    const view = render(page(lists));
    expect(refresh).not.toHaveBeenCalled();
    await pass(60_000);
    expect(screen.getByText('Friday, January 1st, 2027')).toBeInTheDocument();
    expect(headings('tasks')).toEqual(['Earlier']);
    expect(fold()).toBeNull();
    expect(empty('notes')).toBe(COPY.notes.empty.title);
    expect(refresh).toHaveBeenCalledTimes(1);
    // A server still on the day before is not asked again and again.
    view.rerender(page({ ...lists, tasks: [...lists.tasks] }));
    await pass(180_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('has nothing to read on a page the server already made for the new day', async () => {
    const view = render(page(lists));
    // Read again after a write, a moment before this clock turns.
    view.rerender(page({ tasks: [task(1, NEXT_DAY)], today: NEXT_DAY }));
    await pass(60_000);
    expect(headings('tasks')).toEqual(['Today']);
    expect(refresh).not.toHaveBeenCalled();
  });
});
