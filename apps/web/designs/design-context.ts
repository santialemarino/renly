'use client';

import { createContext, useContext } from 'react';

import type { DesignSlotName, DesignSlots } from '@/designs/types';

/*
 * The active design's slot components; null for today's look. In its own module so `DesignSlot`, which
 * ships on every page, never reaches the registry or a design's code.
 */
export const DesignSlotsContext = createContext<DesignSlots | null>(null);

// Whether the active design draws a slot, for a container that must behave differently when it does.
export function useHasDesignSlot(name: DesignSlotName): boolean {
  return Boolean(useContext(DesignSlotsContext)?.[name]);
}
