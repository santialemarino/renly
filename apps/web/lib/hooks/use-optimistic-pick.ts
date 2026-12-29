'use client';

import { useOptimistic, useTransition } from 'react';

/*
 * The value a picker shows when the real one comes back through the URL: the option just picked, from
 * the click itself, until the navigation it started lands (or is dropped, which puts the real value
 * back). `onPick` starts that navigation, and must do nothing else that has to show at once.
 */
export function useOptimisticPick<T>(value: T, onPick: (next: T) => void) {
  const [shown, show] = useOptimistic(value);
  const [, startTransition] = useTransition();

  function pick(next: T) {
    startTransition(() => {
      show(next);
      onPick(next);
    });
  }

  return [shown, pick] as const;
}
