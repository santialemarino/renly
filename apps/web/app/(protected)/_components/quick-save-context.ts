'use client';

import { createContext, useContext } from 'react';

/*
 * What a button needs from the quick save box: a way to open it. Null for someone without Your day, and then
 * the buttons render nothing. Apart from the box itself, so the sidebar's imports never reach it.
 */

/*
 * Command or Control + I, "I" for idea. The page gets it before the browser does, and what it hides is
 * small: Firefox's page info and Safari's "email this page". N, T and W can't be taken from a browser, J
 * and E are its downloads and search, K is kept for the app's own search, and Option or Alt types letters
 * such as "ñ" on some keyboards.
 */
export const QUICK_SAVE_KEY = 'i';

export interface QuickSaveControls {
  open: () => void;
}

export const QuickSaveContext = createContext<QuickSaveControls | null>(null);

export function useQuickSave(): QuickSaveControls | null {
  return useContext(QuickSaveContext);
}
