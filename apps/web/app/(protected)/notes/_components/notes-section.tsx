'use client';

import { CheckCheck, StickyNote } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '@repo/ui/lib';
import { QuickSaveTrigger } from '@/app/(protected)/_components/quick-save-trigger';
import { NoteGroups } from '@/app/(protected)/notes/_components/note-groups';
import { NoteRowDialogs } from '@/app/(protected)/notes/_components/note-row-dialogs';
import { useNoteList } from '@/app/(protected)/notes/_components/use-note-list';
import { EmptyState } from '@/components/empty-state';
import { FadeSwap } from '@/components/fade-swap';
import { SegmentedPills } from '@/components/segmented-pills';
import { TablePagination } from '@/components/table-pagination';
import { ROUTES } from '@/config/routes';
import type { Note } from '@/lib/api/notes';
import { useSearchParamsNavigation } from '@/lib/hooks/use-search-params-navigation';
import { useToday } from '@/lib/hooks/use-today';
import { NOTES_TABS, type NotesTab } from '@/lib/notes';
import { totalPages } from '@/lib/utils/pagination';

interface NotesSectionProps {
  notes: Note[];
  total: number;
  pageSize: number;
  tab: NotesTab;
  page: number;
  // The person's today as the server had it, and the timezone it is told in.
  today: string;
  timeZone?: string;
}

// The page's body: the two tabs, the notes under their days, and what can be done with each.
export function NotesSection({
  notes,
  total,
  pageSize,
  tab,
  page,
  today: serverToday,
  timeZone,
}: NotesSectionProps) {
  const t = useTranslations('notes');
  const today = useToday(serverToday, timeZone);
  const { navigate, isPending: isNavigating } = useSearchParamsNavigation(ROUTES.notes);
  const list = useNoteList({ notes, tab, today, timeZone });
  const { visible, sectionRef } = list;

  const visibleTotal = total - (notes.length - visible.length);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label={t('title')}
      className="flex flex-col w-full max-w-3xl items-start gap-y-6 outline-none"
    >
      <div className="flex w-full items-center justify-between gap-x-4">
        <SegmentedPills
          value={tab}
          options={NOTES_TABS}
          onChange={(next, showPick) =>
            navigate({ tab: next === 'done' ? next : null, page: null }, showPick)
          }
          label={t('tabs.label')}
          labelFor={(option) => t(`tabs.${option}`)}
        />
        <QuickSaveTrigger variant="page" />
      </div>

      <div
        className={cn('w-full transition-opacity', isNavigating && 'opacity-60')}
        aria-busy={isNavigating}
      >
        <FadeSwap view={visibleTotal === 0 ? `empty-${tab}` : 'notes'}>
          {visibleTotal === 0 ? (
            <EmptyState
              icon={tab === 'done' ? CheckCheck : StickyNote}
              title={t(`empty.${tab}.title`)}
              description={t(`empty.${tab}.description`)}
              action={tab === 'list' && <QuickSaveTrigger variant="empty" />}
              className="bg-muted/30 rounded-1.5xl"
            />
          ) : (
            <>
              {/* Another tab or page swaps in at once; only a note coming or going moves. */}
              <div key={`${tab}-${page}`}>
                <NoteGroups list={list} />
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

      <NoteRowDialogs list={list} />
    </section>
  );
}
