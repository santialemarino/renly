import { notFound } from 'next/navigation';

import { TodaySection } from '@/app/(protected)/today/_components/today-section';
import { getNotes } from '@/lib/api/notes';
import { getSettings } from '@/lib/api/settings';
import { getTasks } from '@/lib/api/tasks';
import { API_MAX_PAGE_SIZE } from '@/lib/constants/api-constants';
import { hasModule } from '@/lib/modules';
import { isDoneOn, isDueBy, isWrittenOn, readWhile } from '@/lib/today';
import { todayInTimezone } from '@/lib/utils/dates';
import { generatePageMetadata } from '@/lib/utils/page-metadata';
import { startRead } from '@/lib/utils/start-read';

const pageSize = API_MAX_PAGE_SIZE;

export async function generateMetadata() {
  return await generatePageMetadata('today');
}

const readToDo = (page: number) => getTasks({ done: false, page, pageSize });
const readDone = (page: number) => getTasks({ done: true, page, pageSize });
const readNotes = (page: number) => getNotes({ done: false, page, pageSize });

export default async function TodayPage() {
  // Started beside the settings and awaited after the check, so the page is gone for someone without the
  // module whatever the lists answer. A real 404, as the admin pages give, hides that the page exists.
  const firstReads = startRead(Promise.all([readToDo(1), readDone(1), readNotes(1)]));
  const settings = await getSettings();
  if (!hasModule(settings.modules, 'day')) notFound();

  const [firstToDo, firstDone, firstNotes] = await firstReads;
  const timeZone = settings.timezone ?? undefined;
  const today = todayInTimezone(timeZone);
  const [tasks, done, notes] = await Promise.all([
    readWhile(firstToDo, readToDo, (task) => isDueBy(task, today)),
    readWhile(firstDone, readDone, (task) => isDoneOn(task, today, timeZone)),
    readWhile(firstNotes, readNotes, (note) => isWrittenOn(note, today, timeZone)),
  ]);

  return <TodaySection today={today} timeZone={timeZone} tasks={tasks} done={done} notes={notes} />;
}
