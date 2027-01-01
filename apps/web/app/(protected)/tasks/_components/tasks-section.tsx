'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CheckCheck, ListTodo, Plus } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import {
  TaskDeleteDialog,
  type TaskDeleteScope,
} from '@/app/(protected)/tasks/_components/task-delete-dialog';
import { TaskDialog } from '@/app/(protected)/tasks/_components/task-dialog';
import { TaskRow } from '@/app/(protected)/tasks/_components/task-row';
import {
  createTask,
  deleteTask,
  markTaskDone,
  moveTask,
  putTaskBack,
  updateTask,
} from '@/app/(protected)/tasks/tasks-actions';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { FadeSwap } from '@/components/fade-swap';
import { SegmentedPills } from '@/components/segmented-pills';
import { TablePagination } from '@/components/table-pagination';
import { ROUTES } from '@/config/routes';
import type { Task } from '@/lib/api/tasks';
import { DIALOG_EXIT_MS, LIST_COLLAPSE } from '@/lib/constants/animations';
import { useLeavingRows } from '@/lib/hooks/use-leaving-rows';
import { useSearchParamsNavigation } from '@/lib/hooks/use-search-params-navigation';
import { useToday } from '@/lib/hooks/use-today';
import { useFormatters } from '@/lib/i18n/formatters';
import { noteFirstLine } from '@/lib/notes';
import { nextDayIfSkipped } from '@/lib/task-repeat';
import {
  groupTasksDone,
  groupTasksToDo,
  TASK_DAY_FORMAT,
  TASKS_TABS,
  withMovedDays,
  type TaskSection,
  type TasksTab,
} from '@/lib/tasks';
import { totalPages } from '@/lib/utils/pagination';

interface TasksSectionProps {
  tasks: Task[];
  total: number;
  pageSize: number;
  tab: TasksTab;
  page: number;
  // The person's today as the server had it, and the timezone it is told in.
  today: string;
  timeZone?: string;
}

/*
 * The page's body: the two tabs, the tasks under their days, and what can be done with each. A done task is
 * put back before it is edited, so it has no Edit.
 *
 * Ticking a task and putting one back take it off the screen on the click and write behind it
 * (`useLeavingRows`). "Move to today" does the same between two sections. The page is read again after
 * every write, which is also what brings the next time of a repeating task, or takes it away.
 */
export function TasksSection({
  tasks,
  total,
  pageSize,
  tab,
  page,
  today: serverToday,
  timeZone,
}: TasksSectionProps) {
  const fmt = useFormatters();
  const t = useTranslations('tasks');
  const today = useToday(serverToday, timeZone);
  const { navigate, isPending: isNavigating } = useSearchParamsNavigation(ROUTES.tasks);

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
  });

  // The new task's dialog, and the tasks edited so far, each with its own: one closed while it saves may
  // have to come back.
  const [adding, setAdding] = useState(false);
  const [edits, setEdits] = useState<{ task: Task; open: boolean }[]>([]);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [deletingScope, setDeletingScope] = useState<TaskDeleteScope | null>(null);

  // Only a repeating task with a next time leaves something to choose.
  const nextIfDeleted = deleting && nextDayIfSkipped(deleting, today);
  const asksWhich = nextIfDeleted !== null;

  const visibleTotal = total - (tasks.length - visible.length);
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

  function sectionTitle({ key, name }: TaskSection) {
    if (name) return t(`sections.${name}`);
    return tab === 'done' ? key : fmt.date(key, TASK_DAY_FORMAT);
  }

  // The day of a task whose section says another thing: gone by, or not the day it was done.
  function dayOf({ dueOn }: Task, { key, name }: TaskSection): string | null {
    if (!dueOn) return null;
    if (tab === 'done') {
      const planned = fmt.date(dueOn);
      return planned === key ? null : t('plannedFor', { day: planned });
    }
    return name === 'earlier' ? fmt.date(dueOn, TASK_DAY_FORMAT) : null;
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

  function setEditOpen(task: Task, open: boolean) {
    setEdits((current) => [...current.filter((edit) => edit.task.id !== task.id), { task, open }]);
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

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label={t('title')}
      onFocus={({ target }) => followTask(target)}
      className="flex flex-col w-full max-w-3xl items-start gap-y-6 outline-none"
    >
      <div className="flex flex-wrap w-full items-center justify-between gap-x-4 gap-y-2">
        <SegmentedPills
          value={tab}
          options={TASKS_TABS}
          onChange={(next, showPick) =>
            navigate({ tab: next === 'done' ? next : null, page: null }, showPick)
          }
          label={t('tabs.label')}
          labelFor={(option) => t(`tabs.${option}`)}
        />
        <Button
          brand
          size="lg"
          onClick={() => setAdding(true)}
          aria-haspopup="dialog"
          data-testid="task-new"
        >
          <Plus />
          {t('new.title')}
        </Button>
      </div>

      <div
        className={cn('w-full transition-opacity', isNavigating && 'opacity-60')}
        aria-busy={isNavigating}
      >
        <FadeSwap view={visibleTotal === 0 ? `empty-${tab}` : 'tasks'}>
          {visibleTotal === 0 ? (
            <EmptyState
              icon={tab === 'done' ? CheckCheck : ListTodo}
              title={t(`empty.${tab}.title`)}
              description={t(`empty.${tab}.description`)}
              className="bg-muted/30 rounded-1.5xl"
            />
          ) : (
            <>
              {/* Another tab or page swaps in at once; only a task coming, going or moving moves. */}
              <div key={`${tab}-${page}`}>
                <AnimatePresence initial={false}>
                  {sections.map((section) => (
                    <motion.div key={section.key} data-task-day={section.key} {...LIST_COLLAPSE}>
                      <h3 className="pb-2 text-paragraph-sm-medium text-muted-foreground first-letter:uppercase">
                        {sectionTitle(section)}
                      </h3>
                      <ul aria-label={sectionTitle(section)} className="pb-4">
                        <AnimatePresence initial={false}>
                          {section.tasks.map((task) => (
                            <motion.li key={task.id} {...LIST_COLLAPSE}>
                              <div className="pb-2">
                                <TaskRow
                                  task={task}
                                  day={dayOf(task, section)}
                                  onTick={() => handleTick(task)}
                                  onMoveToToday={
                                    section.name === 'earlier'
                                      ? () => void handleMoveToToday(task)
                                      : undefined
                                  }
                                  onEdit={
                                    tab === 'todo' ? () => setEditOpen(task, true) : undefined
                                  }
                                  onDelete={() => setDeleting(task)}
                                />
                              </div>
                            </motion.li>
                          ))}
                        </AnimatePresence>
                      </ul>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
              <TablePagination
                page={page}
                totalPages={totalPages(visibleTotal, pageSize)}
                totalLabel={t('count', { count: visibleTotal })}
                onPageChange={(next) => navigate({ page: next === 1 ? null : String(next) })}
              />
            </>
          )}
        </FadeSwap>
      </div>

      <TaskDialog
        open={adding}
        onOpenChange={setAdding}
        task={null}
        today={today}
        save={async (values, clientId) => {
          const result = await write(() => createTask(clientId, values));
          refresh();
          return result;
        }}
      />
      {edits.map(({ task, open }) => (
        <TaskDialog
          key={task.id}
          open={open}
          onOpenChange={(next) => setEditOpen(task, next)}
          task={task}
          today={today}
          onCloseAutoFocus={returnFocus}
          save={async (values) => {
            const result = await write(() => updateTask(task.id, values));
            refresh();
            return result;
          }}
        />
      ))}
      <ConfirmDialog
        open={deleting !== null && !asksWhich}
        onOpenChange={(open) => {
          if (!open) closeDelete();
        }}
        onCloseAutoFocus={returnFocus}
        entity={asksWhich ? null : deleting}
        title={t('delete.title')}
        description={({ title }) => t('delete.description', { task: noteFirstLine(title) })}
        onConfirm={() => handleDelete('this')}
        loading={deletingScope !== null}
        loadingLabel={t('delete.deleting')}
        confirmLabel={t('delete.confirm')}
        cancelLabel={t('delete.cancel')}
      />
      <TaskDeleteDialog
        task={asksWhich ? deleting : null}
        nextOn={nextIfDeleted}
        onCloseAutoFocus={returnFocus}
        onClose={closeDelete}
        onDelete={(scope) => void handleDelete(scope)}
        deleting={deletingScope}
      />
    </section>
  );
}
