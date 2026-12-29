/*
 * The note being written in the box that opens from any page, kept on this device until it is saved.
 *
 * One slot per user in localStorage, shared by every tab: the text, and the last attempt to save it that
 * nobody confirmed. An attempt's id belongs to one exact text and is made when that text is sent. The same
 * text sent again, even after a reload or from another tab, goes under the same id, so it is stored once.
 * Any other text gets a new id, and so does the same one typed again after the box was emptied: the API
 * never changes a note it already has, so an attempt that arrived without our knowing, or arrives late,
 * costs an extra note at worst and never a text.
 */

export interface NoteAttempt {
  clientId: string;
  body: string;
}

interface NoteDraft {
  body: string;
  // The last attempt sent and not confirmed, which may or may not have arrived.
  sent: NoteAttempt | null;
  // Marks the last logout on this device, for a tab that missed it. Empty before the first.
  logout: string;
}

const KEY_PREFIX = 'renly-note-draft:';

// `crypto.randomUUID` exists only on https and localhost, so not on a phone opening a local address.
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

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

// The slot, or null when it is empty, unreadable or holds something else.
function readSlot(key: string): NoteDraft | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<NoteDraft> | null;
    if (typeof value?.body !== 'string') return null;
    const { body, sent, logout } = value;
    const known = typeof sent?.clientId === 'string' && typeof sent.body === 'string';
    return { body, sent: known ? sent : null, logout: typeof logout === 'string' ? logout : '' };
  } catch {
    return null;
  }
}

// Whether the device took it: storage can be blocked or full.
function writeSlot(key: string, { body, sent, logout }: NoteDraft): boolean {
  try {
    localStorage.setItem(key, JSON.stringify({ body, sent, logout }));
    return true;
  } catch {
    return false;
  }
}

/*
 * Empties every draft on this device, whoever wrote it. For signing out. The slot stays, marked, because a
 * tab that finds none can't tell a logout from storage the browser cleared, where its text is the only copy.
 */
export function clearNoteDrafts() {
  try {
    const empty: NoteDraft = { body: '', sent: null, logout: newId() };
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

export interface NoteDraftState extends NoteDraft {
  // False when the device did not take the draft, so it lives only as long as this page.
  kept: boolean;
}

const INITIAL: NoteDraftState = { body: '', sent: null, logout: '', kept: true };

export function createNoteDraftStore(userId: string) {
  const key = `${KEY_PREFIX}${userId}`;
  let state = INITIAL;
  const listeners = new Set<() => void>();

  function set(next: NoteDraftState) {
    state = next;
    listeners.forEach((listener) => listener());
  }

  const put = (draft: NoteDraft) => set({ ...draft, kept: writeSlot(key, draft) });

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

  /*
   * Keeps the text as typed. NUL is dropped, as the API can't store it. Emptying the box lets go of the last
   * attempt, so the same words typed later are a new note.
   */
  function write(typed: string) {
    const slot = readSlot(key);
    const body = typed.replaceAll('\0', '');
    put({
      body,
      sent: asStored(body) ? ((state.kept && slot) || state).sent : null,
      logout: slot?.logout || state.logout,
    });
  }

  /*
   * What to send now, or null when there is nothing to: another tab may have saved the text. Remembered
   * before it goes, so a retry finds the id whatever happens to this page.
   */
  function take(): NoteAttempt | null {
    pull();
    const body = asStored(state.body);
    if (!body) return null;
    const sent = state.sent?.body === body ? state.sent : { clientId: newId(), body };
    put({ ...state, sent });
    return sent;
  }

  /*
   * Moves on once `attempt` is saved: its text goes, and its id with it, so the same words written again are
   * a new note. A text typed meanwhile stays. If the attempt is no longer the last one, another tab has
   * already moved on.
   */
  function saved(attempt: NoteAttempt) {
    pull();
    if (state.sent?.clientId !== attempt.clientId) return;
    const body = asStored(state.body) === attempt.body ? '' : state.body;
    put({ ...state, body, sent: null });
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
    pull,
    write,
    take,
    saved,
  };
}
