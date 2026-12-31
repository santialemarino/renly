import { beforeEach, describe, expect, it, vi } from 'vitest';

import { clearNoteDrafts, createNoteDraftStore } from '@/lib/note-draft';

/*
 * The draft of the note box. Two stores on one localStorage stand for two tabs: neither sees what the
 * other does until it is told (a storage event) or looks (it comes back to the front).
 */

const KEY = 'renly-note-draft:1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function openTab(userId = '1') {
  const store = createNoteDraftStore(userId);
  store.pull();
  return store;
}

// Types `body` and sends it, with no answer yet.
function send(tab: ReturnType<typeof openTab>, body: string) {
  tab.write(body);
  return tab.take()!;
}

function refuseWrites() {
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('an id belongs to one exact text', () => {
  it('the same text again has the same id, through a reload and an edit undone', () => {
    const tab = openTab();
    const first = send(tab, 'milk');
    expect(first).toEqual({ clientId: expect.stringMatching(UUID), body: 'milk' });
    expect(tab.take()).toEqual(first);
    expect(openTab().take()).toEqual(first);

    tab.write('milk and eggs');
    expect(send(tab, 'milk')).toEqual(first);
  });

  it('another text has another, once one was sent', () => {
    const tab = openTab();
    const first = send(tab, 'milk');
    const second = send(tab, 'milk and eggs');
    expect(second.body).toBe('milk and eggs');
    expect(second.clientId).not.toBe(first.clientId);
    expect(openTab().take()).toEqual(second);
  });

  it('compares as the API trims, which is not as JavaScript does', () => {
    const tab = openTab();
    const first = send(tab, 'milk');
    expect(send(tab, '\n\x1c\x85 milk\u00a0\u3000 ')).toEqual(first);
    // A byte order mark is a character to the API.
    const marked = send(tab, '\ufeffmilk');
    expect(marked.body).toBe('\ufeffmilk');
    expect(marked.clientId).not.toBe(first.clientId);
  });

  it('the same words after a save that was confirmed are a new note', () => {
    const tab = openTab();
    const first = send(tab, 'milk');
    tab.saved(first);
    expect(tab.get().body).toBe('');
    expect(send(tab, 'milk').clientId).not.toBe(first.clientId);
  });

  it('the same words after the box was emptied are a new note', () => {
    for (const blank of ['', ' \n', '\0']) {
      const tab = openTab();
      const first = send(tab, 'milk');
      tab.write(blank);
      expect(tab.get().sent).toBeNull();
      expect(send(tab, 'milk').clientId).not.toBe(first.clientId);
    }
  });

  it('sends nothing when there is nothing to send', () => {
    const tab = openTab();
    expect(tab.take()).toBeNull();
    tab.write(' \n');
    expect(tab.take()).toBeNull();
  });
});

describe('the text', () => {
  it('stays through a reload until it is saved', () => {
    const tab = openTab();
    const attempt = send(tab, 'milk');
    expect(openTab().get().body).toBe('milk');
    tab.saved(attempt);
    expect(openTab().get().body).toBe('');
  });

  it('starts empty on a slot that holds something else', () => {
    for (const other of ['{"body":3}', 'not json', '[]', '7']) {
      localStorage.setItem(KEY, other);
      expect(openTab().get().body).toBe('');
    }
    localStorage.setItem(KEY, '{"body":"milk","sent":{"clientId":3},"logout":4}');
    expect(openTab().get()).toMatchObject({ body: 'milk', sent: null, logout: '' });
  });

  it('drops the NUL characters the API refuses', () => {
    const tab = openTab();
    tab.write('mi\0lk');
    expect(tab.get().body).toBe('milk');
  });
});

describe('signing out', () => {
  it("empties every person's draft and touches nothing else", () => {
    localStorage.setItem('other', 'kept');
    openTab('1').write('mine');
    expect(openTab('2').get().body).toBe('');
    openTab('2').write('theirs');
    expect(openTab('1').get().body).toBe('mine');

    clearNoteDrafts();
    expect(openTab('1').get()).toMatchObject({ body: '', sent: null });
    expect(openTab('2').get()).toMatchObject({ body: '', sent: null });
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/mine|theirs/);
    expect(localStorage.getItem('other')).toBe('kept');
  });

  it.each(['took', 'refused'])(
    'a tab that missed it drops the text when it looks, though the device %s it',
    (device) => {
      const [a, b] = [openTab(), openTab()];
      a.write('milk');
      b.pull();
      if (device === 'refused') {
        const full = refuseWrites();
        b.write('milk and eggs');
        full.mockRestore();
      }
      clearNoteDrafts();
      b.pull();
      expect(b.get().body).toBe('');
      // Only once: what is written after it stays.
      const full = refuseWrites();
      b.write('bread');
      full.mockRestore();
      b.pull();
      expect(b.get().body).toBe('bread');
    },
  );

  it('removes the text even when the mark cannot be written', () => {
    openTab().write('milk');
    refuseWrites();
    clearNoteDrafts();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a save still going when it happens brings nothing back', () => {
    const tab = openTab();
    const attempt = send(tab, 'milk');
    clearNoteDrafts();
    tab.saved(attempt);
    expect(tab.get()).toMatchObject({ body: '', sent: null });
  });
});

describe('storage that is full or blocked', () => {
  it('keeps the text and its id in memory, and says it is not kept', () => {
    const tab = openTab();
    refuseWrites();
    const attempt = send(tab, 'milk');
    expect(tab.get()).toMatchObject({ body: 'milk', kept: false });
    expect(tab.take()).toEqual(attempt);
    tab.saved(attempt);
    expect(tab.get().body).toBe('');
    expect(send(tab, 'milk').clientId).not.toBe(attempt.clientId);
  });

  it('never goes back to what the slot holds, neither its text nor its id', () => {
    const tab = openTab();
    const first = send(tab, 'milk');
    refuseWrites();
    tab.saved(first);
    tab.pull();
    expect(tab.get().body).toBe('');
    expect(send(tab, 'milk').clientId).not.toBe(first.clientId);
    tab.write('milk and eggs');
    tab.pull();
    expect(tab.get().body).toBe('milk and eggs');
  });

  it('works when even reading throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    refuseWrites();
    const tab = openTab();
    expect(send(tab, 'milk').body).toBe('milk');
    expect(() => clearNoteDrafts()).not.toThrow();
  });
});

describe('two tabs', () => {
  it('write the same note: what one types, the other goes on from', () => {
    const [a, b] = [openTab(), openTab()];
    a.write('milk');
    b.pull();
    expect(b.get().body).toBe('milk');
    b.write('milk and eggs');
    a.pull();
    expect(a.get().body).toBe('milk and eggs');
  });

  it('saving the same text at once are one note, and both move on', () => {
    const [a, b] = [openTab(), openTab()];
    const attempt = send(a, 'milk');
    expect(b.take()).toEqual(attempt);
    a.saved(attempt);
    // Written again before the second answer: that answer is about the first note.
    a.write('milk');
    b.saved(attempt);
    expect(b.get().body).toBe('milk');
    expect(a.take()!.clientId).not.toBe(attempt.clientId);
  });

  it('a text one tab saved is gone from the other, so it is not saved again', () => {
    const [a, b] = [openTab(), openTab()];
    const attempt = send(a, 'milk');
    b.pull();
    a.saved(attempt);
    expect(b.take()).toBeNull();
  });

  it('what one types while the other saves stays, as a new note', () => {
    const [a, b] = [openTab(), openTab()];
    const attempt = send(a, 'milk');
    b.pull();
    b.write('milk and eggs');
    a.saved(attempt);
    expect(a.get().body).toBe('milk and eggs');
    expect(a.take()!.clientId).not.toBe(attempt.clientId);
  });

  it('hears the other tab, and forgets the text only when that one signs out', () => {
    const tab = openTab();
    const stop = tab.subscribe(() => {});
    openTab().write('milk');
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: 'any' }));
    expect(tab.get().body).toBe('milk');

    // The browser's own data was cleared: this tab holds the only copy.
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }));
    window.dispatchEvent(new Event('focus'));
    expect(tab.get().body).toBe('milk');

    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: null }));
    expect(tab.get().body).toBe('');
    stop();
  });
});
