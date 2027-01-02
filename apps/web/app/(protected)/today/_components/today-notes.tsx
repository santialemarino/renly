'use client';

import { StickyNote } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { DayHeading } from '@/app/(protected)/_components/day-heading';
import { NoteGroups } from '@/app/(protected)/notes/_components/note-groups';
import { NoteRowDialogs } from '@/app/(protected)/notes/_components/note-row-dialogs';
import { useNoteList } from '@/app/(protected)/notes/_components/use-note-list';
import { ColumnHeader } from '@/app/(protected)/today/_components/column-header';
import { EmptyState } from '@/components/empty-state';
import { FadeSwap } from '@/components/fade-swap';
import { ROUTES } from '@/config/routes';
import type { Note } from '@/lib/api/notes';
import type { PageWrites } from '@/lib/hooks/use-page-writes';

interface TodayNotesProps {
  notes: Note[];
  today: string;
  timeZone?: string;
  writes: PageWrites;
}

// The notes written today that are not done.
export function TodayNotes({ notes, today, timeZone, writes }: TodayNotesProps) {
  const t = useTranslations('today.notes');
  const tNotes = useTranslations('notes');
  const list = useNoteList({ notes, tab: 'list', today, timeZone, writes });
  const isEmpty = list.visible.length === 0;

  return (
    <section
      ref={list.sectionRef}
      tabIndex={-1}
      aria-label={t('title')}
      data-testid="today-notes"
      className="outline-none"
    >
      <ColumnHeader title={t('title')} href={ROUTES.notes} linkName={t('seeAll')} />

      <FadeSwap view={isEmpty ? 'empty' : 'notes'}>
        {isEmpty ? (
          <>
            <DayHeading>{tNotes('days.today')}</DayHeading>
            <EmptyState
              icon={StickyNote}
              title={t('empty.title')}
              description={t('empty.description')}
              className="bg-muted/30 rounded-1.5xl"
            />
          </>
        ) : (
          <NoteGroups list={list} />
        )}
      </FadeSwap>

      <NoteRowDialogs list={list} />
    </section>
  );
}
