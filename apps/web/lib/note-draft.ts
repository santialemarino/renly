/*
 * The note being written in the box that opens from any page, kept on this device until it is saved.
 *
 * One slot per user in localStorage, holding the text and the id the note is saved under. The slot is
 * what decides which note is being written, in every tab: a tab types under the id it finds there, and a
 * save replaces that id. So a tab left open on a text that another tab has already saved can never write
 * over that note, and a retry, even after a reload, is still the same note.
 */

export interface NoteDraft {
  clientId: string;
  body: string;
}

const KEY_PREFIX = 'renly-note-draft:';

// `crypto.randomUUID` exists only on https and localhost, so not on a phone opening a local address.
function newClientId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

const newDraft = (body = ''): NoteDraft => ({ clientId: newClientId(), body });

// The slot, or null when it is empty, unreadable or holds something else.
function readSlot(key: string): NoteDraft | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<NoteDraft> | null;
    return typeof value?.clientId === 'string' && typeof value.body === 'string'
      ? { clientId: value.clientId, body: value.body }
      : null;
  } catch {
    return null;
  }
}

// Whether the device took it: storage can be blocked or full.
function writeSlot(key: string, draft: NoteDraft): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

// Removes every draft on this device, whoever wrote it. For signing out.
export function clearNoteDrafts() {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(KEY_PREFIX))
      .forEach((key) => localStorage.removeItem(key));
  } catch {
    // Blocked storage never held one.
  }
}

export interface NoteDraftState extends NoteDraft {
  // False when the device did not take the text, so it lives only as long as this page.
  kept: boolean;
}

const INITIAL: NoteDraftState = { clientId: '', body: '', kept: true };

export function createNoteDraftStore(userId: string) {
  const key = `${KEY_PREFIX}${userId}`;
  let state = INITIAL;
  const listeners = new Set<() => void>();

  function set(draft: NoteDraft, kept: boolean) {
    if (draft.clientId === state.clientId && draft.body === state.body && kept === state.kept) {
      return;
    }
    state = { ...draft, kept };
    listeners.forEach((listener) => listener());
  }

  /*
   * Takes the slot in, as another tab may have written or saved since. A text the device never took is
   * newer than the slot, so it stays, under the slot's id. A slot that is gone changes nothing: the text
   * on screen is then the only copy.
   */
  function pull() {
    const slot = readSlot(key);
    if (!slot) {
      if (!state.clientId) set(newDraft(), true);
    } else if (state.kept) {
      set(slot, true);
    } else {
      set({ clientId: slot.clientId, body: state.body }, false);
    }
  }

  // Keeps the text as typed, under the slot's id. NUL is dropped, as the API can't store it.
  function write(body: string) {
    const clientId = readSlot(key)?.clientId ?? (state.clientId || newClientId());
    const draft = { clientId, body: body.replaceAll('\0', '') };
    set(draft, writeSlot(key, draft));
  }

  /*
   * Moves on to a new note once `sent` is saved. What another tab typed after it was sent stays, as a new
   * note; an id that has moved on already means another tab did this. The empty slot is written rather than
   * removed, so the other tabs learn that the id they hold is used.
   */
  function saved(sent: NoteDraft) {
    pull();
    if (state.clientId !== sent.clientId) return;
    const next = newDraft(state.body === sent.body ? '' : state.body);
    set(next, writeSlot(key, next));
  }

  function subscribe(listener: () => void) {
    // Only signing out removes the slot, and that drops the text in every tab.
    const onStorage = (event: StorageEvent) => {
      if (event.key === key && event.newValue === null) set(newDraft(), true);
      else if (event.key === key) pull();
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
    saved,
    // One save at a time across tabs, so a slow one can't land on top of a newer one.
    exclusively: async <T>(save: () => Promise<T>): Promise<T> =>
      navigator.locks ? await navigator.locks.request(key, save) : save(),
  };
}

export type NoteDraftStore = ReturnType<typeof createNoteDraftStore>;
