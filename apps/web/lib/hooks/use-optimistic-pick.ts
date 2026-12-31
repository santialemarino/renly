'use client';

import { useOptimistic } from 'react';

/*
 * The value a picker shows when the real one comes back through the URL: the option just picked, from
 * the click itself, until the navigation it started lands (or is dropped, which puts the real value
 * back). `onPick` starts that navigation and hands it `showPick` as its `optimistic` step, because the
 * pick lasts exactly as long as the transition it is shown in.
 */
export function useOptimisticPick<T>(value: T, onPick: (next: T, showPick: () => void) => void) {
  const [shown, show] = useOptimistic(value);
  return [shown, (next: T) => onPick(next, () => show(next))] as const;
}
