'use client';

import { useCallback, useSyncExternalStore } from 'react';

import { todayInTimezone } from '@/lib/utils/dates';

const CHECK_MS = 60_000;

function subscribe(onChange: () => void) {
  const timer = setInterval(onChange, CHECK_MS);
  document.addEventListener('visibilitychange', onChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onChange);
  };
}

/*
 * Today (YYYY-MM-DD) in a timezone, kept right on a page left open past midnight. It starts from the day
 * the server rendered with, so both draw the same page.
 */
export function useToday(serverToday: string, timeZone?: string): string {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => todayInTimezone(timeZone), [timeZone]),
    () => serverToday,
  );
}
