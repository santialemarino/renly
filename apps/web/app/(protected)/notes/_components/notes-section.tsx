'use client';

import { useLayoutEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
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
  type NoteWriteResult,
} from '@/app/(protected)/notes/notes-actions';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { SegmentedPills } from '@/components/segmented-pills';
import { TablePagination } from '@/components/table-pagination';
import { ROUTES } from '@/config/routes';
import type { Note } from '@/lib/api/notes';
import { ANIMATION_DEFAULT, ANIMATION_FAST, DIALOG_EXIT_MS } from '@/lib/constants/animations';
import { useSearchParamsNavigation } from '@/lib/hooks/use-search-params-navigation';
import { useFormatters } from '@/lib/i18n/formatters';
import { groupNotesByDay, noteFirstLine, NOTES_TABS, type NotesTab } from '@/lib/notes';
import { totalPages } from '@/lib/utils/pagination';

// A note, or a whole day once its last note goes, closing up or opening. Clipped only while it moves:
// at rest the clip would cut the focus ring.
const COLLAPSE = {
  initial: { height: 0, opacity: 0, overflow: 'hidden' },
  animate: { height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } },
  exit: { height: 0, opacity: 0, overflow: 'hidden' },
  transition: { duration: ANIMATION_DEFAULT },
};

interface NotesSectionProps {
  notes: Note[];
  total: number;
  pageSize: number;
  tab: NotesTab;
  page: number;
}

/*
 * The page's body: the two tabs, the notes under their days, and what can be done with each.
 *
 * "Done" and "Put back" take the note off the screen on the click and write behind it; a write that
 * fails brings the note back. The page is read again only once no write is under way, so several notes
 * dealt with in a row don't get in each other's way.
 */
export function NotesSection({ notes, total, pageSize, tab, page }: NotesSectionProps) {
  const fmt = useFormatters();
  const t = useTranslations('notes');
  const router = useRouter();
  const { navigate, isPending: isNavigating } = useSearchParamsNavigation(ROUTES.notes);
  const [, startTransition] = useTransition();
  const sectionRef = useRef<HTMLElement>(null);

  // The notes taken off this tab that the server's list still holds.
  const [left, setLeft] = useState<{ tab: NotesTab; ids: number[] }>({ tab, ids: [] });
  const [shownNotes, setShownNotes] = useState(notes);
  // The notes edited so far, each with its own dialog: one closed while it saves may have to come back.
  const [edits, setEdits] = useState<{ note: Note; open: boolean }[]>([]);
  const [deleting, setDeleting] = useState<Note | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Writes under way, and whether one has gone through since the page was last read.
  const writes = useRef({ pending: 0, changed: false });

  const leftIds = left.tab === tab ? left.ids : [];
  // A new read of the list: what it no longer holds needs no hiding any more.
  if (shownNotes !== notes) {
    setShownNotes(notes);
    setLeft({ tab, ids: leftIds.filter((id) => notes.some((note) => note.id === id)) });
  }

  const visible = notes.filter(({ id }) => !leftIds.includes(id));
  const visibleTotal = total - (notes.length - visible.length);
  // The same, as it is this instant: a second click on a note already leaving comes from the old render.
  const onScreen = useRef(new Set<number>());
  useLayoutEffect(() => {
    onScreen.current = new Set(visible.map(({ id }) => id));
  });
  const days = groupNotesByDay(visible, tab, fmt.timestampDate);

  function takeOff(id: number) {
    moveFocusFrom(id);
    setLeft((current) => ({
      tab,
      ids: current.tab === tab ? [...current.ids, id] : [id],
    }));
  }

  function bringBack(id: number) {
    setLeft((current) => ({ ...current, ids: current.ids.filter((leftId) => leftId !== id) }));
  }

  // Focus inside a note that is leaving goes to the one beside it, or to the page's body after the last.
  function moveFocusFrom(id: number) {
    const cardOf = (noteId: number) =>
      sectionRef.current?.querySelector<HTMLElement>(`[data-note-id="${noteId}"]`);
    const active = document.activeElement;
    if (active && active !== document.body && !cardOf(id)?.contains(active)) return;
    const index = visible.findIndex((note) => note.id === id);
    const beside = visible[index + 1] ?? visible[index - 1];
    const target = beside ? cardOf(beside.id) : sectionRef.current;
    target?.focus({ preventScroll: true });
  }

  async function write(send: () => Promise<NoteWriteResult>): Promise<NoteWriteResult> {
    writes.current.pending += 1;
    const result = await send().catch((): NoteWriteResult => 'failed');
    writes.current.pending -= 1;
    if (result !== 'failed') writes.current.changed = true;
    return result;
  }

  // Reads the page again if something changed and nothing else is being written.
  function refresh() {
    if (writes.current.pending > 0 || !writes.current.changed) return;
    writes.current.changed = false;
    startTransition(() => router.refresh());
  }

  async function handleMove(note: Note) {
    if (!onScreen.current.delete(note.id)) return;
    const [send, copy] =
      tab === 'done' ? [putNoteBack, 'putBack' as const] : [markNoteDone, 'done' as const];
    takeOff(note.id);
    const result = await write(() => send(note.id));
    if (result === 'failed') {
      bringBack(note.id);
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
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={visibleTotal === 0 ? `empty-${tab}` : 'notes'}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: ANIMATION_FAST }}
          >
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
                      <motion.div key={day.label} {...COLLAPSE}>
                        <h3 className="pb-2 text-paragraph-sm-medium text-muted-foreground">
                          {day.label}
                        </h3>
                        <ul aria-label={day.label} className="pb-4">
                          <AnimatePresence initial={false}>
                            {day.notes.map((note) => (
                              <motion.li key={note.id} {...COLLAPSE}>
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
          </motion.div>
        </AnimatePresence>
      </div>

      {edits.map(({ note, open }) => (
        <NoteEditDialog
          key={note.id}
          open={open}
          onOpenChange={(next) => setEditOpen(note, next)}
          note={note}
          save={async (id, values) => {
            const result = await write(() => updateNote(id, values));
            refresh();
            return result;
          }}
        />
      ))}
      <ConfirmDialog
        open={deleting !== null}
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
