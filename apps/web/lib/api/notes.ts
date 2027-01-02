import 'server-only';

import type { Page, PageRaw } from '@/lib/api/types';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

// --- Raw types (API JSON shape, snake_case) ---

interface NoteRaw {
  id: number;
  body: string;
  done_at: string | null;
  created_at: string;
}

// --- Frontend types (camelCase) ---

export interface Note {
  id: number;
  body: string;
  // When it was marked done; null while it is on the list.
  doneAt: string | null;
  createdAt: string;
}

// --- Mappers ---

function mapNote(raw: NoteRaw): Note {
  return { id: raw.id, body: raw.body, doneAt: raw.done_at, createdAt: raw.created_at };
}

// --- API functions ---

// One page of the user's notes: the ones on the list, newest first, or the done ones, last done first.
export async function getNotes({
  done,
  page,
  pageSize,
}: {
  done: boolean;
  page: number;
  // The API's own when left out.
  pageSize?: number;
}): Promise<Page<Note>> {
  const qs = new URLSearchParams({ done: String(done), page: String(page) });
  if (pageSize) qs.set('page_size', String(pageSize));
  const res = await authenticatedFetch(`/notes?${qs.toString()}`, { method: 'GET' });
  if (!res.ok) throw new Error('Failed to fetch notes');
  const raw: PageRaw<NoteRaw> = await res.json();
  return { items: raw.items.map(mapNote), total: raw.total, pageSize: raw.page_size };
}
