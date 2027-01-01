'use client';

import { useEffect, useRef } from 'react';

import { sharedGroupPath } from '@/config/routes';
import { usePendingRouter } from '@/lib/hooks/use-pending-router';

/*
 * Leaves the page of a pot the viewer has just hidden from themselves, for its group's page. It replaces
 * the entry, so Back does not land on a page that no longer opens. `isLeaving` lasts until it lands.
 *
 * Does nothing once the pot's page is gone: a save can end after the viewer went somewhere else.
 */
export function useLeaveHiddenPot(groupId: number) {
  const { replace, isPending } = usePendingRouter();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function leave() {
    if (mounted.current) replace(sharedGroupPath(groupId));
  }

  return { leave, isLeaving: isPending };
}
