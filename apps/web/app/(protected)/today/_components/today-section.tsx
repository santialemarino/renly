'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { TodayNotes } from '@/app/(protected)/today/_components/today-notes';
import { TodayTasks } from '@/app/(protected)/today/_components/today-tasks';
import type { Note } from '@/lib/api/notes';
import type { Task } from '@/lib/api/tasks';
import { usePageWrites } from '@/lib/hooks/use-page-writes';
import { useToday } from '@/lib/hooks/use-today';
import { useFormatters } from '@/lib/i18n/formatters';
import { isDoneOn, isDueBy, isWrittenOn } from '@/lib/today';

interface TodaySectionProps {
  // The person's today as the server had it, and the timezone it is told in.
  today: string;
  timeZone?: string;
  // The tasks to do by today, the ones done today and the notes written today.
  tasks: Task[];
  done: Task[];
  notes: Note[];
}

/*
 * The page's body: the day's tasks and the day's notes, side by side where there is room. Left open past
 * midnight, it drops what is no longer today's at once, and is read again for what the new day brings.
 */
export function TodaySection({
  today: serverToday,
  timeZone,
  tasks,
  done,
  notes,
}: TodaySectionProps) {
  const fmt = useFormatters();
  const t = useTranslations('today');
  const today = useToday(serverToday, timeZone);
  const writes = usePageWrites();

  // The last day the page was read again for: once each, whatever day the server answers with.
  const askedFor = useRef(serverToday);
  useEffect(() => {
    if (today === serverToday || askedFor.current === today) return;
    askedFor.current = today;
    writes.reread();
  });

  const toDoNow = useMemo(() => tasks.filter((task) => isDueBy(task, today)), [tasks, today]);
  const doneNow = useMemo(
    () => done.filter((task) => isDoneOn(task, today, timeZone)),
    [done, today, timeZone],
  );
  const notesNow = useMemo(
    () => notes.filter((note) => isWrittenOn(note, today, timeZone)),
    [notes, today, timeZone],
  );

  return (
    <div className="flex flex-col flex-1 items-start p-8 gap-y-6">
      <PageHeader
        title={t('title')}
        subtitle={
          <span className="inline-block first-letter:uppercase">
            {fmt.date(today, 'EEEE, PPP')}
          </span>
        }
      />
      {/*
       * The line between the two: across where they are stacked, and down the whole height side by side.
       * The notes get a larger share from `xl` on, where the tasks still fit on one line with less.
       */}
      <div className="grid w-full max-w-7xl lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <div className="min-w-0 pb-8 lg:pb-0 lg:pr-6">
          <TodayTasks tasks={toDoNow} done={doneNow} today={today} writes={writes} />
        </div>
        <div className="min-w-0 pt-8 lg:pt-0 lg:pl-6 border-t lg:border-t-0 lg:border-l border-border">
          <TodayNotes notes={notesNow} today={today} timeZone={timeZone} writes={writes} />
        </div>
      </div>
    </div>
  );
}
