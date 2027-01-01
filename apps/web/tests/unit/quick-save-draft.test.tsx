import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  asTaskTitle,
  clearQuickSaveDrafts,
  createQuickSaveDraftStore,
  savedOtherwise,
} from '@/lib/quick-save-draft';

/*
 * The draft of the quick save box. Two stores on one localStorage stand for two tabs: neither sees what the
 * other does until it is told (a storage event) or looks (it comes back to the front).
 */

const KEY = 'renly-note-draft:1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function openTab(userId = '1') {
  const store = createQuickSaveDraftStore(userId);
  store.pull();
  return store;
}

// Types `body` and sends it, with no answer yet.
function send(tab: ReturnType<typeof openTab>, body: string) {
  tab.write(body);
  return tab.take('note')!;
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
    expect(first).toEqual({
      clientId: expect.stringMatching(UUID),
      kind: 'note',
      body: 'milk',
      day: null,
    });
    expect(tab.take('note')).toEqual(first);
    expect(openTab().take('note')).toEqual(first);

    tab.write('milk and eggs');
    expect(send(tab, 'milk')).toEqual(first);
  });

  it('another text has another, once one was sent', () => {
    const tab = openTab();
    const first = send(tab, 'milk');
    const second = send(tab, 'milk and eggs');
    expect(second.body).toBe('milk and eggs');
    expect(second.clientId).not.toBe(first.clientId);
    expect(openTab().take('note')).toEqual(second);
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
      expect(tab.get().sent).toEqual([]);
      expect(send(tab, 'milk').clientId).not.toBe(first.clientId);
    }
  });

  it('sends nothing when there is nothing to send', () => {
    const tab = openTab();
    expect(tab.take('note')).toBeNull();
    tab.write(' \n');
    expect(tab.take('note')).toBeNull();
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
    expect(openTab().get()).toMatchObject({ body: 'milk', sent: [], logout: '' });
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

    clearQuickSaveDrafts();
    expect(openTab('1').get()).toMatchObject({ body: '', sent: [] });
    expect(openTab('2').get()).toMatchObject({ body: '', sent: [] });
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
      clearQuickSaveDrafts();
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
    clearQuickSaveDrafts();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a save still going when it happens brings nothing back', () => {
    const tab = openTab();
    const attempt = send(tab, 'milk');
    clearQuickSaveDrafts();
    tab.saved(attempt);
    expect(tab.get()).toMatchObject({ body: '', sent: [] });
  });
});

describe('storage that is full or blocked', () => {
  it('keeps the text and its id in memory, and says it is not kept', () => {
    const tab = openTab();
    refuseWrites();
    const attempt = send(tab, 'milk');
    expect(tab.get()).toMatchObject({ body: 'milk', kept: false });
    expect(tab.take('note')).toEqual(attempt);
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
    expect(() => clearQuickSaveDrafts()).not.toThrow();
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
    expect(b.take('note')).toEqual(attempt);
    a.saved(attempt);
    // Written again before the second answer: that answer is about the first note.
    a.write('milk');
    b.saved(attempt);
    expect(b.get().body).toBe('milk');
    expect(a.take('note')!.clientId).not.toBe(attempt.clientId);
  });

  it('a text one tab saved is gone from the other, so it is not saved again', () => {
    const [a, b] = [openTab(), openTab()];
    const attempt = send(a, 'milk');
    b.pull();
    a.saved(attempt);
    expect(b.take('note')).toBeNull();
  });

  it('what one types while the other saves stays, as a new note', () => {
    const [a, b] = [openTab(), openTab()];
    const attempt = send(a, 'milk');
    b.pull();
    b.write('milk and eggs');
    a.saved(attempt);
    expect(a.get().body).toBe('milk and eggs');
    expect(a.take('note')!.clientId).not.toBe(attempt.clientId);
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

describe('a note or a task', () => {
  const DAY = '2027-01-04';

  it('each has its own id for the same text, kept through a reload', () => {
    const tab = openTab();
    const note = send(tab, 'milk\neggs');
    const task = tab.take('task')!;
    expect(task).toEqual({
      clientId: expect.stringMatching(UUID),
      kind: 'task',
      body: 'milk eggs',
      day: null,
    });
    expect(task.clientId).not.toBe(note.clientId);
    for (const again of [tab, openTab()]) {
      expect(again.take('note')).toEqual(note);
      expect(again.take('task')).toEqual(task);
    }
  });

  it('another day is another task, and going back to the first finds its id', () => {
    const tab = openTab();
    tab.write('milk');
    const noDay = tab.take('task')!;
    tab.pickDay(DAY);
    expect(openTab().get().day).toBe(DAY);
    const planned = tab.take('task')!;
    expect(planned).toMatchObject({ day: DAY });
    expect(planned.clientId).not.toBe(noDay.clientId);
    tab.pickDay(null);
    expect(tab.take('task')).toEqual(noDay);
  });

  it('either one saved takes the text, the day and every id', () => {
    for (const kind of ['note', 'task'] as const) {
      const tab = openTab();
      const note = send(tab, 'milk\neggs');
      tab.pickDay(DAY);
      const task = tab.take('task')!;
      tab.saved(kind === 'note' ? note : task);
      expect(openTab().get()).toMatchObject({ body: '', day: null, sent: [] });
    }
  });

  it('a text or a day changed meanwhile by another tab is kept or dropped with the text', () => {
    const [a, b] = [openTab(), openTab()];
    a.write('milk');
    const attempt = a.take('task')!;
    b.pull();
    b.write('bread');
    b.pickDay(DAY);
    a.saved(attempt);
    expect(a.get()).toMatchObject({ body: 'bread', day: DAY });
  });

  it('an attempt kept before there were tasks is a note', () => {
    const clientId = '0b0e7e0a-0000-4000-8000-000000000000';
    localStorage.setItem(
      KEY,
      JSON.stringify({ body: 'milk', sent: { clientId, body: 'milk' }, logout: '' }),
    );
    const tab = openTab();
    expect(savedOtherwise(tab.get(), 'task')).toBe('note');
    expect(tab.take('task')!.clientId).not.toBe(clientId);
    expect(tab.take('note')!.clientId).toBe(clientId);
  });

  it('a day that is not one is no day', () => {
    localStorage.setItem(KEY, '{"body":"milk","day":"soon","sent":[7,null,{"kind":"x"}]}');
    expect(openTab().get()).toMatchObject({ body: 'milk', day: null, sent: [] });
  });

  it('tells when the words may already be saved otherwise', () => {
    const tab = openTab();
    const may = () => [savedOtherwise(tab.get(), 'note'), savedOtherwise(tab.get(), 'task')];
    tab.write('milk\neggs');
    expect(may()).toEqual([null, null]);
    tab.take('note');
    expect(may()).toEqual([null, 'note']);
    tab.take('task');
    // The note may never have arrived, so it could still be a second one.
    expect(may()).toEqual(['task', null]);
    tab.pickDay(DAY);
    expect(may()).toEqual(['task', 'task']);
    tab.write('bread');
    expect(may()).toEqual([null, null]);
  });

  it('forgets the day when it opens with no text, and when signing out', () => {
    const tab = openTab();
    tab.pickDay(DAY);
    tab.open();
    expect(tab.get().day).toBeNull();
    tab.write('milk');
    tab.pickDay(DAY);
    tab.open();
    expect(tab.get().day).toBe(DAY);
    clearQuickSaveDrafts();
    expect(openTab().get().day).toBeNull();
  });

  // As `str.splitlines()` and `str.strip()` do in Python.
  it("makes a task's text one line as the API does", () => {
    expect(asTaskTitle(' a \r\n\n b\vc\x1cd\x85e\u2028f\ng ')).toBe('a b c d e f g');
    expect(asTaskTitle('a  b\tc\x1fd')).toBe('a  b\tc\x1fd');
  });
});
