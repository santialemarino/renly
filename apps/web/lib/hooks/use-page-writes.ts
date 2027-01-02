'use client';

import { useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';

/*
 * The writes of a page and the reading of it again after them.
 *
 * - `write` sends one. A write that throws counts as 'failed'.
 * - `refresh` reads the page again once something has changed and no write is under way, so several rows
 *   dealt with in a row don't get in each other's way. The caller runs it after every write, its message
 *   shown.
 * - `reread` is for a page that is out of date without a write, as after midnight. With a write under way
 *   it waits for the `refresh` after it.
 */
export function usePageWrites() {
  const router = useRouter();
  const [, startTransition] = useTransition();
  // Writes under way, and whether the page has something new to read since it was last read.
  const writes = useRef({ pending: 0, changed: false });

  async function write<Result>(send: () => Promise<Result>): Promise<Result | 'failed'> {
    writes.current.pending += 1;
    const result = await send().catch(() => 'failed' as const);
    writes.current.pending -= 1;
    if (result !== 'failed') writes.current.changed = true;
    return result;
  }

  function refresh() {
    if (writes.current.pending > 0 || !writes.current.changed) return;
    writes.current.changed = false;
    startTransition(() => router.refresh());
  }

  function reread() {
    writes.current.changed = true;
    refresh();
  }

  return { write, refresh, reread };
}

export type PageWrites = ReturnType<typeof usePageWrites>;
