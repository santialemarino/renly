import { newClientId } from '@/lib/utils/client-id';

/*
 * What is being written in the box that opens from any page, kept on this device until it is saved.
 *
 * One slot per user in localStorage, shared by every tab: the text, the day picked for it as a task, and
 * the attempts to save it that nobody confirmed. Whether it is a note or a task is not kept: the box opens
 * on Note.
 *
 * An attempt's id belongs to one exact content, and is made when that is sent: the kind, the text and the
 * day. The same content sent again, even after a reload or from another tab, goes under the same id, so it
 * is stored once. Anything else gets a new id, and so does the same text typed again after the box was
 * emptied: the API never changes what it already has, so an attempt that arrived without our knowing, or
 * arrives late, costs an extra note or task at worst and never a text.
 *
 * The attempts kept are those with the same words, one for each way they were sent. That is how switching
 * back finds its own id, and how `savedOtherwise` knows that saving now could leave the words twice.
 */

export const QUICK_SAVE_KINDS = ['note', 'task'] as const;

export type QuickSaveKind = (typeof QUICK_SAVE_KINDS)[number];

export interface SaveAttempt {
  clientId: string;
  kind: QuickSaveKind;
  // As the API stores it: a task's is on one line.
  body: string;
  // Null for a note, and for a task with no day.
  day: string | null;
}

interface Draft {
  body: string;
  day: string | null;
  // The attempts sent and not confirmed, which may or may not have arrived. The last one is the latest.
  sent: SaveAttempt[];
  // Marks the last logout on this device, for a tab that missed it. Empty before the first.
  logout: string;
}

const KEY_PREFIX = 'renly-note-draft:';

// The text as the API stores it. Not `trim()`: Python and JavaScript disagree on a few characters, and two
// texts taken for the same one here would be saved as one.
const isApiSpace = (char: string) =>
  /\p{White_Space}/u.test(char) || (char >= '\x1c' && char <= '\x1f');

function asStored(body: string): string {
  let start = 0;
  let end = body.length;
  while (start < end && isApiSpace(body[start]!)) start += 1;
  while (end > start && isApiSpace(body[end - 1]!)) end -= 1;
  return body.slice(start, end);
}

// Every character Python ends a line at.
const LINE_BREAK = new RegExp(`[${'\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029'}]`);

// A text as the title of a task, as the API makes it: its lines, trimmed, joined by a space.
export function asTaskTitle(body: string): string {
  return body.split(LINE_BREAK).map(asStored).filter(Boolean).join(' ');
}

// Whether the text has more than one line with something on it, so a task would join them.
export function hasSeveralLines(body: string): boolean {
  return LINE_BREAK.test(asStored(body));
}

// What saving the draft as `kind` sends.
function contentOf({ body, day }: Draft, kind: QuickSaveKind): Omit<SaveAttempt, 'clientId'> {
  return kind === 'task'
    ? { kind, body: asTaskTitle(body), day }
    : { kind, body: asStored(body), day: null };
}

const isSame = (a: Omit<SaveAttempt, 'clientId'>, b: Omit<SaveAttempt, 'clientId'>) =>
  a.kind === b.kind && a.body === b.body && a.day === b.day;

const sameWords = (sent: SaveAttempt[], body: string) =>
  sent.filter((attempt) => asTaskTitle(attempt.body) === asTaskTitle(body));

/*
 * What these words may already be saved as, when saving them now as `kind` would add another: an attempt
 * nobody confirmed went out as the other kind, or as a task with another day. Null when there is none, or
 * when saving now only repeats the latest attempt. Repeating an earlier one still warns: it may never have
 * arrived, and a later one may have.
 */
export function savedOtherwise(draft: Draft, kind: QuickSaveKind): QuickSaveKind | null {
  const content = contentOf(draft, kind);
  if (!content.body) return null;
  const words = sameWords(draft.sent, draft.body);
  const sent = words.slice(words.findIndex((attempt) => isSame(attempt, content)) + 1);
  if (sent.some((attempt) => attempt.kind === 'task')) return 'task';
  return kind === 'task' && sent.length > 0 ? 'note' : null;
}

const readDay = (day: unknown) =>
  typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;

// An attempt as the slot holds it, or none. One with no kind was kept when the box saved only notes.
function readAttempt(value: unknown): SaveAttempt[] {
  const { clientId, kind = 'note', body, day } = (value ?? {}) as Partial<SaveAttempt>;
  if (typeof clientId !== 'string' || typeof body !== 'string') return [];
  return QUICK_SAVE_KINDS.includes(kind) ? [{ clientId, kind, body, day: readDay(day) }] : [];
}

// The slot, or null when it is empty, unreadable or holds something else.
function readSlot(key: string): Draft | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, unknown> | null;
    if (typeof value?.body !== 'string') return null;
    const { body, day, sent, logout } = value;
    return {
      body,
      day: readDay(day),
      sent: [sent].flat().flatMap(readAttempt),
      logout: typeof logout === 'string' ? logout : '',
    };
  } catch {
    return null;
  }
}

// Whether the device took it: storage can be blocked or full.
function writeSlot(key: string, { body, day, sent, logout }: Draft): boolean {
  try {
    localStorage.setItem(key, JSON.stringify({ body, day, sent, logout }));
    return true;
  } catch {
    return false;
  }
}

/*
 * Empties every draft on this device, whoever wrote it. For signing out. The slot stays, marked, because a
 * tab that finds none can't tell a logout from storage the browser cleared, where its text is the only copy.
 */
export function clearQuickSaveDrafts() {
  try {
    const empty: Draft = { body: '', day: null, sent: [], logout: newClientId() };
    Object.keys(localStorage)
      .filter((key) => key.startsWith(KEY_PREFIX))
      .forEach((key) => {
        // Removed first: that needs no room, so the text is gone even if the mark can't be written.
        localStorage.removeItem(key);
        writeSlot(key, empty);
      });
  } catch {
    // Blocked storage never held one.
  }
}

export interface QuickSaveDraftState extends Draft {
  // False when the device did not take the draft, so it lives only as long as this page.
  kept: boolean;
}

const INITIAL: QuickSaveDraftState = { body: '', day: null, sent: [], logout: '', kept: true };

export function createQuickSaveDraftStore(userId: string) {
  const key = `${KEY_PREFIX}${userId}`;
  let state = INITIAL;
  const listeners = new Set<() => void>();

  function set(next: QuickSaveDraftState) {
    state = next;
    listeners.forEach((listener) => listener());
  }

  const put = (draft: Draft) => set({ ...draft, kept: writeSlot(key, draft) });

  /*
   * Takes the slot in, as another tab may have written, saved or logged out since. A draft the device never
   * took is newer than the slot, so it stays, unless there was a logout. A slot that is gone changes
   * nothing: the text on screen is then the only copy.
   */
  function pull() {
    const slot = readSlot(key);
    if (!slot) return;
    const loggedOut = slot.logout !== '' && slot.logout !== state.logout;
    if (!state.kept && !loggedOut) return;
    set({ ...slot, kept: true });
  }

  // For the box as it opens. A day picked for a text that was never written is not for the next one.
  function open() {
    pull();
    if (state.day !== null && !asStored(state.body)) put({ ...state, day: null });
  }

  // The newest draft there is, which a change is made over.
  function latest(): Draft {
    const slot = readSlot(key);
    return { ...((state.kept && slot) || state), logout: slot?.logout || state.logout };
  }

  /*
   * Keeps the text as typed. NUL is dropped, as the API can't store it. Emptying the box lets go of the
   * attempts, so the same words typed later are new.
   */
  function write(typed: string) {
    const draft = latest();
    const body = typed.replaceAll('\0', '');
    put({ ...draft, body, sent: asStored(body) ? draft.sent : [] });
  }

  function pickDay(day: string | null) {
    put({ ...latest(), day });
  }

  /*
   * What to send now, or null when there is nothing to: another tab may have saved the text. Remembered
   * before it goes, so a retry finds the id whatever happens to this page.
   */
  function take(kind: QuickSaveKind): SaveAttempt | null {
    pull();
    const content = contentOf(state, kind);
    if (!content.body) return null;
    const words = sameWords(state.sent, state.body);
    const known = words.find((attempt) => isSame(attempt, content));
    const attempt = known ?? { clientId: newClientId(), ...content };
    put({ ...state, sent: [...words.filter((other) => other !== known), attempt] });
    return attempt;
  }

  /*
   * Moves on once `attempt` is saved: its text and day go, and the ids with them, so the same words written
   * again are new. A text typed meanwhile stays. If the attempt is no longer there, another tab has already
   * moved on.
   */
  function saved(attempt: SaveAttempt) {
    pull();
    if (!state.sent.some(({ clientId }) => clientId === attempt.clientId)) return;
    const done = contentOf(state, attempt.kind).body === attempt.body;
    put({ ...state, ...(done && { body: '', day: null }), sent: [] });
  }

  function subscribe(listener: () => void) {
    // Signing out removes the slot before marking it, and that alone drops the text in every tab.
    const onStorage = (event: StorageEvent) => {
      if (event.key === key && event.newValue === null) set(INITIAL);
      if (event.key === key) pull();
    };
    listeners.add(listener);
    window.addEventListener('storage', onStorage);
    // A tab the browser had put to sleep gets no storage events, so it looks again when it is back.
    window.addEventListener('focus', pull);
    window.addEventListener('pageshow', pull);
    document.addEventListener('visibilitychange', pull);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', pull);
      window.removeEventListener('pageshow', pull);
      document.removeEventListener('visibilitychange', pull);
    };
  }

  return {
    get: () => state,
    getServer: () => INITIAL,
    subscribe,
    open,
    pull,
    write,
    pickDay,
    take,
    saved,
  };
}
