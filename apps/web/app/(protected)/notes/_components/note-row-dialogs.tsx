'use client';

import { useTranslations } from 'next-intl';

import { NoteEditDialog } from '@/app/(protected)/notes/_components/note-edit-dialog';
import type { NoteList } from '@/app/(protected)/notes/_components/use-note-list';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { noteFirstLine } from '@/lib/notes';

interface NoteRowDialogsProps {
  list: NoteList;
}

// What the notes of a list open: the edit dialogs and the delete one.
export function NoteRowDialogs({ list }: NoteRowDialogsProps) {
  const t = useTranslations('notes');

  return (
    <>
      {list.edits.map(({ note, open }) => (
        <NoteEditDialog
          key={note.id}
          open={open}
          onOpenChange={(next) => list.setEditOpen(note, next)}
          note={note}
          onCloseAutoFocus={list.returnFocus}
          save={list.saveEdit}
        />
      ))}
      <ConfirmDialog
        open={list.deleting !== null}
        onCloseAutoFocus={list.returnFocus}
        onOpenChange={(open) => {
          if (!open) list.closeDelete();
        }}
        entity={list.deleting}
        title={t('delete.title')}
        description={(note) => t('delete.description', { note: noteFirstLine(note.body) })}
        onConfirm={list.handleDelete}
        loading={list.isDeleting}
        loadingLabel={t('delete.deleting')}
        confirmLabel={t('delete.confirm')}
        cancelLabel={t('delete.cancel')}
      />
    </>
  );
}
