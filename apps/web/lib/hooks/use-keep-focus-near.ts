'use client';

import { useCallback, useRef } from 'react';

// Containers a screen reader or the Tab order handles badly as a focus target.
const TABLE_PARTS = 'table, thead, tbody, tfoot, tr, td, th';

/*
 * Keeps the keyboard's place when a button removes itself: "Clear filters", "Show all" or Retry goes
 * away with the card it sits in, and the browser would drop the focus to the top of the document.
 *
 * Focus moves to the closest container still on the page, so the next Tab lands on the first control of
 * what replaced the card. Only for a press (`keepFocus`), and only while the button still has the focus:
 * a reader who has moved on, or who left through a link, is not pulled back.
 *
 * The ref's cleanup runs just before React takes the button off the page, when its ancestors can still
 * be read; which of them survive is known once that commit ends, hence the microtask.
 */
export function useKeepFocusNear<T extends HTMLElement>() {
  const pressed = useRef(false);

  const ref = useCallback((node: T | null) => {
    if (!node) return;
    return () => {
      const wasPressed = pressed.current;
      pressed.current = false;
      if (!wasPressed || document.activeElement !== node) return;
      const ancestors: HTMLElement[] = [];
      for (
        let next = node.parentElement;
        next && next !== document.body;
        next = next.parentElement
      ) {
        if (!next.matches(TABLE_PARTS)) ancestors.push(next);
      }
      queueMicrotask(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        const container = ancestors.find((ancestor) => ancestor.isConnected);
        if (container) focusContainer(container);
      });
    };
  }, []);

  const keepFocus = useCallback(() => {
    pressed.current = true;
  }, []);

  return { ref, keepFocus };
}

// Focuses a container that is not a control, leaving it as it was once focus moves on.
function focusContainer(container: HTMLElement) {
  if (!container.hasAttribute('tabindex')) {
    const { outline } = container.style;
    container.tabIndex = -1;
    container.style.outline = 'none';
    container.addEventListener(
      'blur',
      () => {
        if (container.getAttribute('tabindex') === '-1') container.removeAttribute('tabindex');
        container.style.outline = outline;
      },
      { once: true },
    );
  }
  container.focus({ preventScroll: true });
}
