import { ROUTES } from '@/config/routes';
import type { Note } from '@/lib/api/notes';
import { addDays, dayInTimezone } from '@/lib/utils/dates';

/*
 * The notes page's rules: which tab and page the URL asks for, how the notes fall into days, and where
 * a long one is shortened. Pure, so each is tested without rendering the list.
 */

export const NOTES_TABS = ['list', 'done'] as const;

export type NotesTab = (typeof NOTES_TABS)[number];

// A note is shortened once it passes either of the first two, down to the last two. The gap between them
// keeps "Show all" from ever revealing only a word or a line.
const LONG_CHARS = 420;
const LONG_LINES = 9;
const PREVIEW_CHARS = 300;
const PREVIEW_LINES = 6;
// A cut inside a word moves back to the last space, unless that would drop more than this.
const PREVIEW_WORD_SLACK = 40;
// The same two for the line a note is named by.
const NAME_CHARS = 60;
const NAME_WORD_SLACK = 20;

// The tab the URL asks for. Anything but Done is the list.
export function resolveNotesTab(raw: string | undefined): NotesTab {
  return raw === 'done' ? 'done' : 'list';
}

// The address of one page of a tab, with the defaults left out.
export function notesPath(tab: NotesTab, page = 1): string {
  const params = new URLSearchParams();
  if (tab === 'done') params.set('tab', 'done');
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `${ROUTES.notes}?${query}` : ROUTES.notes;
}

// The days named by a word. Any other is named by its date.
type NamedDay = 'today' | 'yesterday';

export interface NoteDay {
  // The day (YYYY-MM-DD), which tells two apart.
  key: string;
  name: NamedDay | null;
  notes: Note[];
}

function dayName(day: string, today: string): NamedDay | null {
  if (day === today) return 'today';
  return day === addDays(today, -1) ? 'yesterday' : null;
}

/*
 * The notes under the day they were written, or done on the Done tab, as the reader's timezone tells it.
 * The rows arrive ordered by that same moment, so a day is always contiguous.
 */
export function groupNotesByDay(
  notes: readonly Note[],
  tab: NotesTab,
  today: string,
  timeZone?: string,
): NoteDay[] {
  return notes.reduce<NoteDay[]>((days, note) => {
    const moment = (tab === 'done' && note.doneAt) || note.createdAt;
    const key = dayInTimezone(new Date(moment), timeZone);
    const last = days.at(-1);
    if (last?.key === key) last.notes.push(note);
    else days.push({ key, name: dayName(key, today), notes: [note] });
    return days;
  }, []);
}

/*
 * The start of a long note, or null when the note is shown whole. Cut by its text rather than by its
 * height on screen, so the server and the browser agree and nothing moves once the page is live.
 */
export function notePreview(body: string): string | null {
  const lines = body.split('\n');
  if (body.length <= LONG_CHARS && lines.length <= LONG_LINES) return null;
  const head = lines.slice(0, PREVIEW_LINES).join('\n');
  if (head.length <= PREVIEW_CHARS) return `${head.trimEnd()}…`;
  return shorten(head, PREVIEW_CHARS, PREVIEW_WORD_SLACK);
}

// A note's first line with something on it, shortened when it is long, to name the note by.
export function noteFirstLine(body: string): string {
  const line = body.trim().split('\n', 1)[0]!.trimEnd();
  return line.length <= NAME_CHARS ? line : shorten(line, NAME_CHARS, NAME_WORD_SLACK);
}

function shorten(text: string, chars: number, wordSlack: number): string {
  const cut = text.slice(0, chars);
  const space = cut.search(/\s\S*$/);
  const atWord = space >= chars - wordSlack ? cut.slice(0, space) : cut;
  // Never half of a character made of two units, such as an emoji.
  return `${atWord.replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`;
}
