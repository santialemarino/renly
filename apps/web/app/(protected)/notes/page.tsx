import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { QuickSaveTrigger } from '@/app/(protected)/_components/quick-save-trigger';
import { NotesSection } from '@/app/(protected)/notes/_components/notes-section';
import { getNotes } from '@/lib/api/notes';
import { getSettings } from '@/lib/api/settings';
import { resolvePageParam } from '@/lib/list-scope';
import { hasModule } from '@/lib/modules';
import { notesPath, resolveNotesTab } from '@/lib/notes';
import { generatePageMetadata } from '@/lib/utils/page-metadata';
import { totalPages } from '@/lib/utils/pagination';
import { startRead } from '@/lib/utils/start-read';

export async function generateMetadata() {
  return await generatePageMetadata('notes');
}

interface NotesPageProps {
  searchParams: Promise<{ tab?: string; page?: string }>;
}

export default async function NotesPage({ searchParams }: NotesPageProps) {
  const t = await getTranslations('notes');
  const query = await searchParams;
  const tab = resolveNotesTab(query.tab);
  const page = resolvePageParam(query.page);

  // Started beside the settings and awaited after the check, so the page is gone for someone without the
  // module whatever the notes answer. A real 404, as the admin pages give, hides that the page exists.
  const notesRead = startRead(getNotes({ done: tab === 'done', page }));
  const settings = await getSettings();
  if (!hasModule(settings.modules, 'day')) notFound();

  const notes = await notesRead;
  // A page past the end: a stale link, or the last note of the last page just left it.
  if (notes.items.length === 0 && notes.total > 0) {
    redirect(notesPath(tab, totalPages(notes.total, notes.pageSize)));
  }

  return (
    <div className="flex flex-col flex-1 items-start p-8 gap-y-4">
      <div className="flex w-full max-w-3xl items-start justify-between gap-x-4">
        <PageHeader title={t('title')} subtitle={t('subtitle')} />
        <QuickSaveTrigger variant="page" />
      </div>
      <NotesSection
        notes={notes.items}
        total={notes.total}
        pageSize={notes.pageSize}
        tab={tab}
        page={page}
      />
    </div>
  );
}
