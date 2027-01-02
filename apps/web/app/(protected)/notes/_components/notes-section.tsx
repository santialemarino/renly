'use client';

import { useState } from 'react';
import { CheckCheck, StickyNote } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { cn } from '@repo/ui/lib';
import { QuickSaveTrigger } from '@/app/(protected)/_components/quick-save-trigger';
import { NoteCard } from '@/app/(protected)/notes/_components/note-card';
import { NoteEditDialog } from '@/app/(protected)/notes/_components/note-edit-dialog';
import {
  deleteNote,
  markNoteDone,
  putNoteBack,
  updateNote,
} from '@/app/(protected)/notes/notes-actions';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { FadeSwap } from '@/components/fade-swap';
import { SegmentedPills } from '@/components/segmented-pills';
import { TablePagination } from '@/components/table-pagination';
import { ROUTES } from '@/config/routes';
import type { Note } from '@/lib/api/notes';
import { DIALOG_EXIT_MS, LIST_COLLAPSE } from '@/lib/constants/animations';
import { useLeavingRows } from '@/lib/hooks/use-leaving-rows';
import { useSearchParamsNavigation } from '@/lib/hooks/use-search-params-navigation';
import { useToday } from '@/lib/hooks/use-today';
import { useFormatters } from '@/lib/i18n/formatters';
import {
  groupNotesByDay,
  noteFirstLine,
  NOTES_TABS,
  type NoteDay,
  type NotesTab,
} from '@/lib/notes';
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

/*
 * The page's body: the two tabs, the notes under their days, and what can be done with each.
 *
 * "Done" and "Put back" take the note off the screen on the click and write behind it (`useLeavingRows`).
 */
export function NotesSection({
  notes,
  total,
  pageSize,
  tab,
  page,
  today: serverToday,
  timeZone,
}: NotesSectionProps) {
  const fmt = useFormatters();
  const t = useTranslations('notes');
  const today = useToday(serverToday, timeZone);
  const { navigate, isPending: isNavigating } = useSearchParamsNavigation(ROUTES.notes);
  const { sectionRef, visible, leave, takeOff, write, refresh, returnFocus } = useLeavingRows({
    rows: notes,
    tab,
    rowSelector: (id) => `[data-note-id="${id}"]`,
  });

  // The notes edited so far, each with its own dialog: one closed while it saves may have to come back.
  const [edits, setEdits] = useState<{ note: Note; open: boolean }[]>([]);
  const [deleting, setDeleting] = useState<Note | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const visibleTotal = total - (notes.length - visible.length);
  const days = groupNotesByDay(visible, tab, today, timeZone);

  function dayTitle({ key, name }: NoteDay) {
    return name ? t(`days.${name}`) : fmt.date(key);
  }

  async function handleMove(note: Note) {
    const [send, copy] =
      tab === 'done' ? [putNoteBack, 'putBack' as const] : [markNoteDone, 'done' as const];
    const result = await leave(note.id, () => send(note.id));
    if (result === null) return;
    if (result === 'failed') {
      toast.error(t(`${copy}.error`));
    } else if (result === 'gone') {
      toast.error(t('gone'));
    } else {
      toast.success(t(`${copy}.success`), { id: 'note-moved' });
    }
    refresh();
  }

  function setEditOpen(note: Note, open: boolean) {
    setEdits((current) => [...current.filter((edit) => edit.note.id !== note.id), { note, open }]);
  }

  async function handleDelete() {
    if (!deleting) return;
    const { id } = deleting;
    setIsDeleting(true);
    const result = await write(() => deleteNote(id));
    setIsDeleting(false);
    if (result === 'failed') {
      toast.error(t('delete.error'));
      refresh();
      return;
    }
    // One already deleted elsewhere is what was asked for.
    toast.success(t('delete.success'));
    setDeleting(null);
    // The note goes once the dialog is out of its way, so it can be seen going.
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
                <AnimatePresence initial={false}>
                  {days.map((day) => (
                    <motion.div key={day.key} {...LIST_COLLAPSE}>
                      <h3 className="pb-2 text-paragraph-sm-medium text-muted-foreground">
                        {dayTitle(day)}
                      </h3>
                      <ul aria-label={dayTitle(day)} className="pb-4">
                        <AnimatePresence initial={false}>
                          {day.notes.map((note) => (
                            <motion.li key={note.id} {...LIST_COLLAPSE}>
                              <div className="pb-2">
                                <NoteCard
                                  note={note}
                                  onMove={() => void handleMove(note)}
                                  onEdit={() => setEditOpen(note, true)}
                                  onDelete={() => setDeleting(note)}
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

      {edits.map(({ note, open }) => (
        <NoteEditDialog
          key={note.id}
          open={open}
          onOpenChange={(next) => setEditOpen(note, next)}
          note={note}
          onCloseAutoFocus={returnFocus}
          save={async (id, values) => {
            const result = await write(() => updateNote(id, values));
            refresh();
            return result;
          }}
        />
      ))}
      <ConfirmDialog
        open={deleting !== null}
        onCloseAutoFocus={returnFocus}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleting(null);
        }}
        entity={deleting}
        title={t('delete.title')}
        description={(note) => t('delete.description', { note: noteFirstLine(note.body) })}
        onConfirm={handleDelete}
        loading={isDeleting}
        loadingLabel={t('delete.deleting')}
        confirmLabel={t('delete.confirm')}
        cancelLabel={t('delete.cancel')}
      />
    </section>
  );
}
