'use client';

import { useState } from 'react';
import { CheckCheck, ListTodo, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { TaskDialog } from '@/app/(protected)/tasks/_components/task-dialog';
import { TaskGroups } from '@/app/(protected)/tasks/_components/task-groups';
import { TaskRowDialogs } from '@/app/(protected)/tasks/_components/task-row-dialogs';
import { useTaskList } from '@/app/(protected)/tasks/_components/use-task-list';
import { EmptyState } from '@/components/empty-state';
import { FadeSwap } from '@/components/fade-swap';
import { SegmentedPills } from '@/components/segmented-pills';
import { TablePagination } from '@/components/table-pagination';
import { ROUTES } from '@/config/routes';
import type { Task } from '@/lib/api/tasks';
import { useSearchParamsNavigation } from '@/lib/hooks/use-search-params-navigation';
import { useToday } from '@/lib/hooks/use-today';
import { TASKS_TABS, type TasksTab } from '@/lib/tasks';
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
  const t = useTranslations('tasks');
  const today = useToday(serverToday, timeZone);
  const { navigate, isPending: isNavigating } = useSearchParamsNavigation(ROUTES.tasks);

  const list = useTaskList({ tasks, tab, today });
  const { visible, sectionRef, followTask, saveNew } = list;
  const [adding, setAdding] = useState(false);

  const visibleTotal = total - (tasks.length - visible.length);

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
                <TaskGroups list={list} />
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

      <TaskDialog open={adding} onOpenChange={setAdding} task={null} today={today} save={saveNew} />
      <TaskRowDialogs list={list} />
    </section>
  );
}
