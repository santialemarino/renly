'use server';

import type { NoteFormValues } from '@/app/(protected)/notes/notes-form-schema';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

// 'gone' = the note was deleted meanwhile, from another tab or device.
export type NoteWriteResult = 'ok' | 'gone' | 'failed';

function writeResult(res: Response): NoteWriteResult {
  if (res.ok) return 'ok';
  return res.status === 404 ? 'gone' : 'failed';
}

export async function updateNote(id: number, values: NoteFormValues): Promise<NoteWriteResult> {
  return writeResult(
    await authenticatedFetch(`/notes/${id}`, { method: 'PUT', body: { body: values.body } }),
  );
}

export async function deleteNote(id: number): Promise<NoteWriteResult> {
  return writeResult(await authenticatedFetch(`/notes/${id}`, { method: 'DELETE' }));
}

export async function markNoteDone(id: number): Promise<NoteWriteResult> {
  return writeResult(await authenticatedFetch(`/notes/${id}/done`, { method: 'POST' }));
}

export async function putNoteBack(id: number): Promise<NoteWriteResult> {
  return writeResult(await authenticatedFetch(`/notes/${id}/put-back`, { method: 'POST' }));
}
