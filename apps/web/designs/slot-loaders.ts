'use client';

import type { DesignSlots } from '@/designs/types';

/*
 * How the browser gets each design's slots, one line per folder of `designs/`, by slug:
 * `<slug>: () => import('@/designs/<slug>/slots')`.
 *
 * Apart from the registry because server modules read that one: an `import()` of client components
 * reachable from the root layout puts them among every page's scripts, preview on or off. Only
 * `design-provider`, which loads on demand, may import this file.
 */
export const SLOT_LOADERS: Readonly<Record<string, () => Promise<{ slots: DesignSlots }>>> = {
  trazo: () => import('@/designs/trazo/slots'),
  aforo: () => import('@/designs/aforo/slots'),
};
