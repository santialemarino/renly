import { beforeEach, describe, expect, it, vi } from 'vitest';

import { clearNoteDrafts, createNoteDraftStore } from '@/lib/note-draft';

/*
 * The draft of the note box. Two stores on one localStorage stand for two tabs: neither sees what the
 * other does until it is told (a storage event) or looks (it comes back to the front).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function openTab(userId = '1') {
  const store = createNoteDraftStore(userId);
  store.pull();
  return store;
}

// What `store` would send now, as the box does it.
function take(store: ReturnType<typeof openTab>) {
  store.pull();
  const { clientId, body } = store.get();
  return { clientId, body };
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

describe('one tab', () => {
  it('keeps the text and its id through a reload, and through every retry', () => {
    const before = openTab();
    before.write('milk');
    const first = take(before);
    expect(first.clientId).toMatch(UUID);
    expect(take(openTab())).toEqual(first);

    before.write('milk and eggs');
    expect(take(before)).toEqual({ clientId: first.clientId, body: 'milk and eggs' });
  });

  it('starts an empty note under a new id once saved, and not before', () => {
    const tab = openTab();
    tab.write('milk');
    const sent = take(tab);
    tab.saved(sent);
    expect(tab.get().body).toBe('');
    expect(tab.get().clientId).toMatch(UUID);
    expect(tab.get().clientId).not.toBe(sent.clientId);
    expect(take(openTab())).toEqual(take(tab));
  });

  it("keeps each user's draft apart, and signing out removes them all and nothing else", () => {
    localStorage.setItem('other', 'kept');
    openTab('1').write('mine');
    expect(openTab('2').get().body).toBe('');
    openTab('2').write('theirs');
    expect(openTab('1').get().body).toBe('mine');

    clearNoteDrafts();
    expect(openTab('1').get().body).toBe('');
    expect(openTab('2').get().body).toBe('');
    expect(localStorage.getItem('other')).toBe('kept');
  });

  it('starts empty on a slot that holds something else', () => {
    localStorage.setItem('renly-note-draft:1', '{"body":3}');
    expect(openTab().get().body).toBe('');
    localStorage.setItem('renly-note-draft:1', 'not json');
    expect(openTab().get().body).toBe('');
  });

  it('drops the NUL characters the API refuses', () => {
    const tab = openTab();
    tab.write('mi\0lk');
    expect(tab.get().body).toBe('milk');
  });
});

describe('storage that is full or blocked', () => {
  it('keeps the text and its id in memory, and says it is not kept', () => {
    const tab = openTab();
    refuseWrites();
    tab.write('milk');
    const sent = take(tab);
    expect(tab.get()).toMatchObject({ body: 'milk', kept: false });
    expect(take(tab)).toEqual(sent);
    tab.saved(sent);
    expect(tab.get().body).toBe('');
    expect(tab.get().clientId).not.toBe(sent.clientId);
  });

  it('works when even reading throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    refuseWrites();
    const tab = openTab();
    tab.write('milk');
    expect(take(tab).body).toBe('milk');
  });

  it('never falls back to the older text the device still holds', () => {
    const tab = openTab();
    tab.write('mil');
    const { clientId } = tab.get();
    refuseWrites();
    tab.write('milk');
    expect(take(tab)).toEqual({ clientId, body: 'milk' });
  });
});

describe('two tabs', () => {
  it('write the same note: what one types, the other goes on from', () => {
    const [a, b] = [openTab(), openTab()];
    a.write('milk');
    b.pull();
    expect(take(b)).toEqual(take(a));
    b.write('milk and eggs');
    a.pull();
    expect(take(a)).toEqual(take(b));
  });

  it('a text one tab saved is gone from the other, so it is not saved again', () => {
    const [a, b] = [openTab(), openTab()];
    a.write('milk');
    b.pull();
    a.saved(take(a));
    expect(take(b).body).toBe('');
  });

  it('a tab that missed the save types a new note, never over the saved one', () => {
    const [a, b] = [openTab(), openTab()];
    a.write('milk');
    b.pull();
    const sent = take(a);
    a.saved(sent);
    // No event and no pull: the first thing this tab does is type.
    b.write('something else');
    expect(take(b).clientId).not.toBe(sent.clientId);
  });

  it('what one types while the other saves stays, as a new note', () => {
    const [a, b] = [openTab(), openTab()];
    a.write('milk');
    b.pull();
    const sent = take(a);
    b.write('milk and eggs');
    a.saved(sent);
    expect(take(a).body).toBe('milk and eggs');
    expect(take(a).clientId).not.toBe(sent.clientId);
    expect(take(b)).toEqual(take(a));
  });

  it('hears the other tab, and forgets the text only when that one signs out', () => {
    const key = 'renly-note-draft:1';
    const tab = openTab();
    const stop = tab.subscribe(() => {});
    openTab().write('milk');
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }));
    expect(tab.get().body).toBe('milk');

    // The browser's own data was cleared: this tab holds the only copy.
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null }));
    window.dispatchEvent(new Event('focus'));
    expect(tab.get().body).toBe('milk');

    window.dispatchEvent(new StorageEvent('storage', { key, newValue: null }));
    expect(tab.get().body).toBe('');
    stop();
  });
});
