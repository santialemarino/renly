import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { TasksSection } from '@/app/(protected)/tasks/_components/tasks-section';
import { getSettings } from '@/lib/api/settings';
import { getTasks } from '@/lib/api/tasks';
import { resolvePageParam } from '@/lib/list-scope';
import { hasModule } from '@/lib/modules';
import { resolveTasksTab, tasksPath } from '@/lib/tasks';
import { todayInTimezone } from '@/lib/utils/dates';
import { generatePageMetadata } from '@/lib/utils/page-metadata';
import { totalPages } from '@/lib/utils/pagination';
import { startRead } from '@/lib/utils/start-read';

export async function generateMetadata() {
  return await generatePageMetadata('tasks');
}

interface TasksPageProps {
  searchParams: Promise<{ tab?: string; page?: string }>;
}

export default async function TasksPage({ searchParams }: TasksPageProps) {
  const t = await getTranslations('tasks');
  const query = await searchParams;
  const tab = resolveTasksTab(query.tab);
  const page = resolvePageParam(query.page);

  // Started beside the settings and awaited after the check, so the page is gone for someone without the
  // module whatever the tasks answer. A real 404, as the admin pages give, hides that the page exists.
  const tasksRead = startRead(getTasks({ done: tab === 'done', page }));
  const settings = await getSettings();
  if (!hasModule(settings.modules, 'day')) notFound();

  const tasks = await tasksRead;
  // A page past the end: a stale link, or the last task of the last page just left it.
  if (tasks.items.length === 0 && tasks.total > 0) {
    redirect(tasksPath(tab, totalPages(tasks.total, tasks.pageSize)));
  }

  const timeZone = settings.timezone ?? undefined;

  return (
    <div className="flex flex-col flex-1 items-start p-8 gap-y-4">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <TasksSection
        tasks={tasks.items}
        total={tasks.total}
        pageSize={tasks.pageSize}
        tab={tab}
        page={page}
        today={todayInTimezone(timeZone)}
        timeZone={timeZone}
      />
    </div>
  );
}
