'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import type { TaskDeleteScope } from '@/app/(protected)/tasks/_components/task-delete-dialog';
import {
  createTask,
  deleteTask,
  markTaskDone,
  moveTask,
  putTaskBack,
  updateTask,
} from '@/app/(protected)/tasks/tasks-actions';
import type { TaskFormValues } from '@/app/(protected)/tasks/tasks-form-schema';
import type { Task } from '@/lib/api/tasks';
import { DIALOG_EXIT_MS } from '@/lib/constants/animations';
import { useLeavingRows } from '@/lib/hooks/use-leaving-rows';
import type { PageWrites } from '@/lib/hooks/use-page-writes';
import { useFormatters } from '@/lib/i18n/formatters';
import { groupTasksDone, groupTasksToDo, withMovedDays, type TasksTab } from '@/lib/tasks';

interface TaskListOptions {
  // The same array until the list changes, as `useLeavingRows` asks.
  tasks: Task[];
  // Whether these are the ones to do or the done ones.
  tab: TasksTab;
  today: string;
  writes?: PageWrites;
}

/*
 * A list of tasks under their days, and what can be done with each: shown by `TaskGroups`, with its dialogs in
 * `TaskRowDialogs`. The section around them takes `sectionRef`, a tabindex of -1, and `followTask` on focus.
 *
 * Ticking a task and putting one back take it off the screen on the click and write behind it
 * (`useLeavingRows`). "Move to today" does the same between two sections. The page is read again after
 * every write, which is also what brings the next time of a repeating task, or takes it away.
 */
export function useTaskList({ tasks, tab, today, writes }: TaskListOptions) {
  const fmt = useFormatters();
  const t = useTranslations('tasks');

  // The tasks moved to another day that the server's list may still hold on the old one, by id. One that
  // is written goes with the next list.
  const [moves, setMoves] = useState<ReadonlyMap<number, { day: string; written: boolean }>>(
    new Map(),
  );
  const [shownTasks, setShownTasks] = useState(tasks);
  if (shownTasks !== tasks) {
    setShownTasks(tasks);
    setMoves(new Map([...moves].filter(([, { written }]) => !written)));
  }
  const rows = useMemo(
    () => withMovedDays(tasks, new Map([...moves].map(([id, { day }]) => [id, day]))),
    [tasks, moves],
  );

  // The section each task is in, as it is this instant: a second click on "Move to today" comes from the
  // old render.
  const placed = useRef(new Map<number, string>());
  const { sectionRef, visible, leave, takeOff, write, refresh, returnFocus } = useLeavingRows({
    rows,
    tab,
    // By its section too: a task that changed section is on screen twice while the old one closes up.
    rowSelector: (id) => `[data-task-day="${placed.current.get(id)}"] [data-task-id="${id}"]`,
    writes,
  });

  // The tasks edited so far, each with its own dialog: one closed while it saves may have to come back.
  const [edits, setEdits] = useState<{ task: Task; open: boolean }[]>([]);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [deletingScope, setDeletingScope] = useState<TaskDeleteScope | null>(null);

  const sections =
    tab === 'done' ? groupTasksDone(visible, fmt.timestampDate) : groupTasksToDo(visible, today);
  useLayoutEffect(() => {
    placed.current = new Map(
      sections.flatMap(({ key, tasks: own }) => own.map(({ id }) => [id, key] as const)),
    );
    if (document.activeElement instanceof HTMLElement) followTask(document.activeElement);
  });

  // Focus on a task that is now in another section goes with it: to the same button there, or to the task.
  function followTask(focused: HTMLElement) {
    const old = focused.closest<HTMLElement>('[data-task-id]');
    const oldKey = old?.closest<HTMLElement>('[data-task-day]')?.dataset.taskDay;
    const key = placed.current.get(Number(old?.dataset.taskId));
    if (!old || key === undefined || key === oldKey) return;
    const now = sectionRef.current?.querySelector<HTMLElement>(
      `[data-task-day="${key}"] [data-task-id="${old.dataset.taskId}"]`,
    );
    const { testid } = focused.dataset;
    const same = testid && now?.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    // Only the keyboard's reader needs the page to follow.
    (same || now)?.focus({ preventScroll: !focused.matches(':focus-visible') });
  }

  // Answers whether the task had to come back.
  async function handleTick({ id, repeat }: Task): Promise<boolean> {
    const copy = tab === 'done' ? 'putBack' : 'done';
    const result = await leave(id, () => (tab === 'done' ? putTaskBack(id) : markTaskDone(id)));
    if (result === null) return false;
    if (result === 'failed') {
      toast.error(t(`${copy}.error`));
    } else if (result === 'gone') {
      toast.error(t('gone'));
    } else {
      const stopped = result === 'once' && repeat !== null;
      toast.success(t(stopped ? 'putBack.once' : `${copy}.success`), { id: 'task-moved' });
    }
    refresh();
    return result === 'failed';
  }

  function setMove(id: number, move: { day: string; written: boolean } | null) {
    setMoves((current) => {
      const next = new Map(current);
      if (move) next.set(id, move);
      else next.delete(id);
      return next;
    });
  }

  async function handleMoveToToday({ id }: Task) {
    if (placed.current.get(id) !== 'earlier') return;
    placed.current.set(id, 'today');
    setMove(id, { day: today, written: false });
    const result = await write(() => moveTask(id, today));
    setMove(id, result === 'failed' ? null : { day: today, written: true });
    if (result === 'failed') toast.error(t('move.error'));
    else if (result === 'gone') toast.error(t('gone'));
    else toast.success(t('move.success'), { id: 'task-moved' });
    refresh();
  }

  async function saveNew(values: TaskFormValues, clientId: string) {
    const result = await write(() => createTask(clientId, values));
    refresh();
    return result;
  }

  function setEditOpen(task: Task, open: boolean) {
    setEdits((current) => [...current.filter((edit) => edit.task.id !== task.id), { task, open }]);
  }

  async function saveEdit({ id }: Task, values: TaskFormValues) {
    const result = await write(() => updateTask(id, values));
    refresh();
    return result;
  }

  function closeDelete() {
    if (deletingScope === null) setDeleting(null);
  }

  async function handleDelete(scope: TaskDeleteScope) {
    if (!deleting) return;
    const { id } = deleting;
    setDeletingScope(scope);
    const result = await write(() => deleteTask(id, scope));
    setDeletingScope(null);
    if (result === 'failed') {
      toast.error(t('delete.error'));
      refresh();
      return;
    }
    // One already deleted elsewhere is what was asked for.
    toast.success(t('delete.success'));
    setDeleting(null);
    // The task goes once the dialog is out of its way, so it can be seen going.
    setTimeout(() => {
      takeOff(id);
      refresh();
    }, DIALOG_EXIT_MS);
  }

  return {
    tab,
    today,
    visible,
    sections,
    sectionRef,
    followTask,
    returnFocus,
    saveNew,
    handleTick,
    handleMoveToToday,
    edits,
    setEditOpen,
    saveEdit,
    deleting,
    setDeleting,
    deletingScope,
    closeDelete,
    handleDelete,
  };
}

export type TaskList = ReturnType<typeof useTaskList>;
