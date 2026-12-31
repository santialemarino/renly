'use client';

import { createContext, useContext } from 'react';

/*
 * The modules the person has on, as the layout read them, so a page that asks needs no read of its own.
 * Null when the settings could not be read.
 */
export const EnabledModulesContext = createContext<readonly string[] | null>(null);

export function useEnabledModules(): readonly string[] | null {
  return useContext(EnabledModulesContext);
}
