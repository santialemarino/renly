import { ROUTES } from '@/config/routes';
import type { Task } from '@/lib/api/tasks';
import { addDays } from '@/lib/utils/dates';

/*
 * The tasks page's rules: which tab and page the URL asks for, and how the tasks fall into sections. Pure,
 * so each is tested without rendering the list.
 */

// A day with its weekday, which is what a plan goes by: "Fri, Jan 1, 2027".
export const TASK_DAY_FORMAT = 'EEE, PP';

export const TASKS_TABS = ['todo', 'done'] as const;

export type TasksTab = (typeof TASKS_TABS)[number];

// The tab the URL asks for. Anything but Done is the tasks to do.
export function resolveTasksTab(raw: string | undefined): TasksTab {
  return raw === 'done' ? 'done' : 'todo';
}

// The address of one page of a tab, with the defaults left out.
export function tasksPath(tab: TasksTab, page = 1): string {
  const params = new URLSearchParams();
  if (tab === 'done') params.set('tab', 'done');
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `${ROUTES.tasks}?${query}` : ROUTES.tasks;
}

// The sections named by a word. Any other is named by its day.
export const NAMED_SECTIONS = ['earlier', 'today', 'tomorrow', 'none'] as const;

type NamedSection = (typeof NAMED_SECTIONS)[number];

export interface TaskSection {
  // Tells two sections apart: one of the names, or the day.
  key: string;
  name: NamedSection | null;
  tasks: Task[];
}

function groupBy(tasks: readonly Task[], keyOf: (task: Task) => string): TaskSection[] {
  return tasks.reduce<TaskSection[]>((sections, task) => {
    const key = keyOf(task);
    const last = sections.at(-1);
    const name = NAMED_SECTIONS.find((named) => named === key) ?? null;
    if (last?.key === key) last.tasks.push(task);
    else sections.push({ key, name, tasks: [task] });
    return sections;
  }, []);
}

/*
 * The tasks to do under the day they are for: the days gone by together, today, tomorrow, each later day,
 * and no day. The rows arrive in that order, so a section is always contiguous, and one split between two
 * pages has its heading on both.
 */
export function groupTasksToDo(tasks: readonly Task[], today: string): TaskSection[] {
  const tomorrow = addDays(today, 1);
  return groupBy(tasks, ({ dueOn }) => {
    if (dueOn === null) return 'none';
    if (dueOn < today) return 'earlier';
    if (dueOn === today) return 'today';
    return dueOn === tomorrow ? 'tomorrow' : dueOn;
  });
}

// The done tasks under the day they were done, as `dayOf` tells it from the moment.
export function groupTasksDone(
  tasks: readonly Task[],
  dayOf: (iso: string) => string,
): TaskSection[] {
  return groupBy(tasks, ({ doneAt, createdAt }) => dayOf(doneAt ?? createdAt));
}

/*
 * The tasks with some of them moved to another day, in the order the API would give them: by day with no
 * day last, and the oldest first inside a day. The same array when none moved.
 */
export function withMovedDays(tasks: Task[], days: ReadonlyMap<number, string>): Task[] {
  if (!tasks.some(({ id }) => days.has(id))) return tasks;
  // After any day there can be.
  const day = ({ dueOn }: Task) => dueOn ?? '~';
  const order = (a: string, b: string) => (a < b ? -1 : Number(a > b));
  return tasks
    .map((task) => ({ ...task, dueOn: days.get(task.id) ?? task.dueOn }))
    .sort((a, b) => order(day(a), day(b)) || order(a.createdAt, b.createdAt) || a.id - b.id);
}
