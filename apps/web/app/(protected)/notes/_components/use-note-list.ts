'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import {
  deleteNote,
  markNoteDone,
  putNoteBack,
  updateNote,
} from '@/app/(protected)/notes/notes-actions';
import type { NoteFormValues } from '@/app/(protected)/notes/notes-form-schema';
import type { Note } from '@/lib/api/notes';
import { DIALOG_EXIT_MS } from '@/lib/constants/animations';
import { useLeavingRows } from '@/lib/hooks/use-leaving-rows';
import type { PageWrites } from '@/lib/hooks/use-page-writes';
import { groupNotesByDay, type NotesTab } from '@/lib/notes';

interface NoteListOptions {
  // The same array until the list changes, as `useLeavingRows` asks.
  notes: Note[];
  // Whether these are the ones on the list or the done ones.
  tab: NotesTab;
  today: string;
  timeZone?: string;
  writes?: PageWrites;
}

/*
 * A list of notes under their days, and what can be done with each: shown by `NoteGroups`, with its dialogs in
 * `NoteRowDialogs`. The section around them takes `sectionRef` and a tabindex of -1.
 *
 * "Done" and "Put back" take the note off the screen on the click and write behind it (`useLeavingRows`).
 */
export function useNoteList({ notes, tab, today, timeZone, writes }: NoteListOptions) {
  const t = useTranslations('notes');
  const { sectionRef, visible, leave, takeOff, write, refresh, returnFocus } = useLeavingRows({
    rows: notes,
    tab,
    rowSelector: (id) => `[data-note-id="${id}"]`,
    writes,
  });

  // The notes edited so far, each with its own dialog: one closed while it saves may have to come back.
  const [edits, setEdits] = useState<{ note: Note; open: boolean }[]>([]);
  const [deleting, setDeleting] = useState<Note | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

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

  async function saveEdit(id: number, values: NoteFormValues) {
    const result = await write(() => updateNote(id, values));
    refresh();
    return result;
  }

  function closeDelete() {
    if (!isDeleting) setDeleting(null);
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

  return {
    visible,
    days: groupNotesByDay(visible, tab, today, timeZone),
    sectionRef,
    returnFocus,
    handleMove,
    edits,
    setEditOpen,
    saveEdit,
    deleting,
    setDeleting,
    isDeleting,
    closeDelete,
    handleDelete,
  };
}

export type NoteList = ReturnType<typeof useNoteList>;
