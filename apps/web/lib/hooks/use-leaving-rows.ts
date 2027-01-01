'use client';

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

interface LeavingRowsOptions<Row> {
  // The server's list for the tab shown, in the order the rows are on screen. The same array until the list
  // changes: a new one on every render never settles ("Too many re-renders").
  rows: Row[];
  tab: string;
  // Finds a row's element inside the section. The element has to take focus from script.
  rowSelector: (id: number) => string;
}

/*
 * A list whose rows leave the screen on the click and are written behind it.
 *
 * - `leave` takes a row off, writes, and brings the row back if the write fails. It answers null, and
 *   writes nothing, for a row already on its way out (the second click of a double click).
 * - `write` is for a change that keeps its row on screen, or takes it off later with `takeOff`.
 * - `refresh` reads the page again once something has changed and no write is under way, so several
 *   rows dealt with in a row don't get in each other's way. The caller runs it after every write, its
 *   message shown.
 *
 * A write that throws counts as 'failed'.
 *
 * Focus inside a row that leaves goes to the row beside it, or to the section (which needs `sectionRef` and
 * a tabindex of -1) after the last one. The same when a fresh list no longer holds the row. If a dialog
 * opened from that row has the focus, it is placed when the dialog closes, through `returnFocus`, which the
 * caller gives the dialog as its `onCloseAutoFocus`.
 */
export function useLeavingRows<Row extends { id: number }>({
  rows,
  tab,
  rowSelector,
}: LeavingRowsOptions<Row>) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const sectionRef = useRef<HTMLElement>(null);

  // The rows taken off this tab that the server's list still holds.
  const [left, setLeft] = useState<{ tab: string; ids: number[] }>({ tab, ids: [] });
  const [shownRows, setShownRows] = useState(rows);

  // Writes under way, and whether one has gone through since the page was last read.
  const writes = useRef({ pending: 0, changed: false });

  const leftIds = left.tab === tab ? left.ids : [];
  // A new read of the list: what it no longer holds needs no hiding any more.
  if (shownRows !== rows) {
    setShownRows(rows);
    setLeft({ tab, ids: leftIds.filter((id) => rows.some((row) => row.id === id)) });
  }

  const visible = rows.filter(({ id }) => !leftIds.includes(id));
  // The same, as it is this instant: a second click on a row already leaving comes from the old render.
  const onScreen = useRef(new Set<number>());
  useLayoutEffect(() => {
    onScreen.current = new Set(visible.map(({ id }) => id));
  });

  const elementOf = (id: number) => sectionRef.current?.querySelector<HTMLElement>(rowSelector(id));

  // The row the reader is on, or opened a dialog from, and whether a fresh list took it away since.
  const focusedRow = useRef<{ id: number; element: HTMLElement } | null>(null);
  const lostRow = useRef<{ id: number; order: number[] } | null>(null);
  const order = useRef<number[]>([]);

  const noteFocus = useRef<(target: Element) => void>(() => {});
  useLayoutEffect(() => {
    noteFocus.current = (target) => {
      if (target.closest('[role="dialog"]')) return;
      lostRow.current = null;
      focusedRow.current = null;
      if (!sectionRef.current?.contains(target)) return;
      visible.some(({ id }) => {
        const element = elementOf(id);
        if (!element?.contains(target)) return false;
        focusedRow.current = { id, element };
        return true;
      });
    };
  });
  useEffect(() => {
    const handleFocusIn = ({ target }: FocusEvent) => {
      if (target instanceof Element) noteFocus.current(target);
    };
    // Focus that leaves for nowhere, as with a click on the page, is no longer on the row. A row taken off
    // the page loses it the same way, and that one still counts.
    const handleFocusOut = ({ target, relatedTarget }: FocusEvent) => {
      if (relatedTarget) return;
      queueMicrotask(() => {
        const row = focusedRow.current?.element;
        if (row?.isConnected && target instanceof Node && row.contains(target) && !hasFocus()) {
          focusedRow.current = null;
        }
      });
    };
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  // After the caller's own layout effects, which may be what `rowSelector` goes by.
  useEffect(() => {
    const before = order.current;
    order.current = visible.map(({ id }) => id);
    const row = focusedRow.current;
    if (!row || !before.includes(row.id) || order.current.includes(row.id)) return;
    focusedRow.current = null;
    lostRow.current = { id: row.id, order: before };
    // Still on screen while it closes up, or already gone. Anywhere else, the focus is in a dialog.
    if (!hasFocus() || row.element.contains(document.activeElement)) placeLostFocus();
  });

  // Focuses the first row after the lost one that is still there, or the closest before it.
  function placeLostFocus() {
    const lost = lostRow.current;
    if (!lost) return;
    lostRow.current = null;
    const index = lost.order.indexOf(lost.id);
    const candidates = [...lost.order.slice(index + 1), ...lost.order.slice(0, index).reverse()];
    const beside = candidates.find((id) => order.current.includes(id)) ?? order.current[0];
    const target = beside === undefined ? sectionRef.current : elementOf(beside);
    target?.focus({ preventScroll: true });
  }

  function returnFocus(event: Event) {
    if (!lostRow.current || hasFocus()) return;
    event.preventDefault();
    placeLostFocus();
  }

  function moveFocusFrom(id: number) {
    const active = document.activeElement;
    if (active && active !== document.body && !elementOf(id)?.contains(active)) return;
    const index = visible.findIndex((row) => row.id === id);
    const beside = visible[index + 1] ?? visible[index - 1];
    const target = beside ? elementOf(beside.id) : sectionRef.current;
    target?.focus({ preventScroll: true });
  }

  function takeOff(id: number) {
    moveFocusFrom(id);
    setLeft((current) => ({
      tab,
      ids: current.tab === tab ? [...current.ids, id] : [id],
    }));
  }

  function bringBack(id: number) {
    setLeft((current) => ({ ...current, ids: current.ids.filter((leftId) => leftId !== id) }));
  }

  async function write<Result>(send: () => Promise<Result>): Promise<Result | 'failed'> {
    writes.current.pending += 1;
    const result = await send().catch(() => 'failed' as const);
    writes.current.pending -= 1;
    if (result !== 'failed') writes.current.changed = true;
    return result;
  }

  async function leave<Result>(
    id: number,
    send: () => Promise<Result>,
  ): Promise<Result | 'failed' | null> {
    if (!onScreen.current.delete(id)) return null;
    takeOff(id);
    const result = await write(send);
    if (result === 'failed') bringBack(id);
    return result;
  }

  function refresh() {
    if (writes.current.pending > 0 || !writes.current.changed) return;
    writes.current.changed = false;
    startTransition(() => router.refresh());
  }

  return { sectionRef, visible, leave, takeOff, write, refresh, returnFocus };
}

function hasFocus(): boolean {
  return document.activeElement !== null && document.activeElement !== document.body;
}
