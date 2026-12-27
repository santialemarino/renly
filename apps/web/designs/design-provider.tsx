'use client';

import { Fragment, lazy, useState, type ReactNode } from 'react';

import { COOKIE_MAX_AGE_1_YEAR } from '@/config/constants';
import { CURRENT_DESIGN, DESIGN_COOKIE, DESIGN_THEME_COOKIE } from '@/designs/constants';
import { DesignSlotsContext } from '@/designs/design-context';
import { DesignSwitcher } from '@/designs/design-switcher';
import { SLOT_LOADERS } from '@/designs/slot-loaders';
import type { DesignOption, DesignTheme } from '@/designs/types';

interface SlotsProviderProps {
  children: ReactNode;
}

/*
 * One lazy provider per design, so a visitor downloads the slots of the design on screen only. All of a
 * design's slots arrive together: a slot that first appears later (a dialog) never suspends the page.
 */
const SLOT_PROVIDERS = new Map(
  Object.entries(SLOT_LOADERS).map(([slug, loadSlots]) => [
    slug,
    lazy(async () => {
      const { slots } = await loadSlots();
      return {
        default: ({ children }: SlotsProviderProps) => (
          <DesignSlotsContext.Provider value={slots}>{children}</DesignSlotsContext.Provider>
        ),
      };
    }),
  ]),
);

function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${COOKIE_MAX_AGE_1_YEAR}; samesite=lax`;
}

// Colours change with no transition: a fade would leave the page half in each theme while it lasts.
function switchAtOnce(change: () => void) {
  const still = document.createElement('style');
  still.textContent = '*, *::before, *::after { transition: none !important; }';
  document.head.append(still);
  change();
  // Reading a style applies both sheets before the transitions come back.
  document.querySelectorAll('*').forEach((element) => getComputedStyle(element).color);
  still.remove();
}

interface DesignProviderProps {
  // The design the server resolved, `current` for today's look.
  design: string;
  theme: DesignTheme;
  options: DesignOption[];
  children: ReactNode;
}

export function DesignProvider({
  design,
  theme: initialTheme,
  options,
  children,
}: DesignProviderProps) {
  const [theme, setTheme] = useState(initialTheme);
  const [replays, setReplays] = useState(0);

  const SlotsProvider = SLOT_PROVIDERS.get(design) ?? Fragment;

  // The server draws the design, its stylesheet and its attributes, so a change is a full load.
  function handleDesignChange(slug: string) {
    writeCookie(DESIGN_COOKIE, slug);
    window.location.reload();
  }

  function handleThemeChange(next: DesignTheme) {
    writeCookie(DESIGN_THEME_COOKIE, next);
    switchAtOnce(() => {
      document.documentElement.dataset.theme = next;
    });
    setTheme(next);
  }

  // Remounts the page, so every entrance plays again.
  function handleReplay() {
    const next = replays + 1;
    document.documentElement.dataset.replay = String(next);
    setReplays(next);
  }

  return (
    <>
      <SlotsProvider>
        <Fragment key={replays}>{children}</Fragment>
      </SlotsProvider>
      <DesignSwitcher
        design={design}
        theme={design === CURRENT_DESIGN ? null : theme}
        options={options}
        onDesignChange={handleDesignChange}
        onThemeChange={handleThemeChange}
        onReplay={handleReplay}
      />
    </>
  );
}
