import { afterEach, describe, expect, it, vi } from 'vitest';

import { QUICK_SAVE_KEY } from '@/app/(protected)/_components/quick-save-context';
import { isPageShortcut } from '@/lib/utils/keyboard';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

// Presses `init` with focus on the element matching `selector`, and says whether it was the shortcut.
function press(init: KeyboardEventInit, selector = 'body', agent = WINDOWS): boolean {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
  let matched = false;
  const listen = (event: KeyboardEvent) => {
    matched = isPageShortcut(event, QUICK_SAVE_KEY);
  };
  window.addEventListener('keydown', listen);
  document
    .querySelector(selector)!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true, ...init }));
  window.removeEventListener('keydown', listen);
  return matched;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('the shortcut that opens the quick save box', () => {
  it('is Command on Apple and Control everywhere else', () => {
    expect(press({ metaKey: true }, 'body', MAC)).toBe(true);
    expect(press({ ctrlKey: true }, 'body', MAC)).toBe(false);
    expect(press({ ctrlKey: true })).toBe(true);
    expect(press({ metaKey: true })).toBe(false);
    expect(press({ ctrlKey: true, key: 'I' })).toBe(true);
  });

  it('is nothing else: no bare letter, no other key, no extra modifier, no held key', () => {
    expect(press({})).toBe(false);
    expect(press({ ctrlKey: true, key: 'k' })).toBe(false);
    expect(press({ ctrlKey: true, shiftKey: true })).toBe(false);
    // AltGr, which types letters on Spanish and other keyboards, arrives as Control and Alt.
    expect(press({ ctrlKey: true, altKey: true })).toBe(false);
    expect(press({ ctrlKey: true, repeat: true })).toBe(false);
  });

  it.each([
    ['<input>', false],
    ['<textarea></textarea>', false],
    ['<select></select>', false],
    ['<div contenteditable="true"></div>', false],
    ['<input type="checkbox">', true],
    ['<button></button>', true],
  ])('with focus on %s: %s', (html, expected) => {
    document.body.innerHTML = html;
    expect(press({ ctrlKey: true }, 'body > *')).toBe(expected);
  });

  it.each(['dialog', 'alertdialog'])('does nothing under an open %s', (role) => {
    document.body.innerHTML = `<button></button><div role="${role}"></div>`;
    expect(press({ ctrlKey: true }, 'button')).toBe(false);
  });
});
