import type { Page } from '@playwright/test';

import type { Clipping } from './overflow';
import { CLIPPED_MARK_ATTRIBUTE } from './text-clipping';

/*
 * Whether a note's text really leaves its box. The clipping sweep measures every character, and in text
 * that keeps its spaces the one at the end of a line hangs past the edge: invisible, and nothing is cut.
 * Any other text keeps no such spaces, so what the sweep found in it stands.
 */
export async function wordsRunOut(page: Page, clipping: Clipping): Promise<boolean> {
  return page.locator(`[${CLIPPED_MARK_ATTRIBUTE}="${clipping.index}"]`).evaluate((element) => {
    if (!element.closest('[data-testid="note"]')) return true;
    const text = element.firstChild;
    if (!(text instanceof Text)) return true;
    const edge = element.getBoundingClientRect().right;
    return [...text.data.matchAll(/\S+/g)].some(({ 0: word, index }) => {
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + word.length);
      return [...range.getClientRects()].some(({ right }) => right > edge + 1);
    });
  });
}
