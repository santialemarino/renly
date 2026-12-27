'use client';

import { useId, useRef, useState } from 'react';
import { Palette, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '@repo/ui/lib';
import { CURRENT_DESIGN } from '@/designs/constants';
import type { DesignOption, DesignTheme } from '@/designs/types';

const THEMES: DesignTheme[] = ['light', 'dark'];

// Its own neutral look and the system's font, so it never reads as part of the design it switches.
const CONTROL_STYLES =
  'min-h-11 px-3 bg-neutral-800 border border-neutral-600 rounded-lg outline-none cursor-pointer hover:bg-neutral-700 focus-visible:ring-3 focus-visible:ring-neutral-400 disabled:opacity-50 disabled:pointer-events-none';

interface DesignSwitcherProps {
  // The design on screen, `current` for today's look.
  design: string;
  // Null where there is no theme to choose.
  theme: DesignTheme | null;
  options: DesignOption[];
  onDesignChange: (slug: string) => void;
  onThemeChange: (theme: DesignTheme) => void;
  onReplay: () => void;
}

/*
 * The preview's own control: one 44px button at the right edge until opened. It sits above the bottom
 * strip, where a design may put its navigation and its add button and where the cookie notice opens (the
 * taller one, on a phone), and below every overlay.
 */
export function DesignSwitcher({
  design,
  theme,
  options,
  onDesignChange,
  onThemeChange,
  onReplay,
}: DesignSwitcherProps) {
  const t = useTranslations('designPreview');
  const id = useId();
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  const themes: readonly DesignTheme[] =
    options.find((option) => option.slug === design)?.themes ?? [];

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    setOpen(false);
    toggleRef.current?.focus();
  }

  return (
    <section
      aria-label={t('label')}
      data-testid="design-switcher"
      onKeyDown={handleKeyDown}
      className="flex flex-col [@media(max-height:480px)]:flex-row items-end gap-2 fixed right-3 bottom-[calc(14rem+env(safe-area-inset-bottom))] md:bottom-24 [@media(max-height:480px)]:bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 text-paragraph-sm text-white"
      style={{ fontFamily: 'system-ui, sans-serif' }}
    >
      {open && (
        <div
          id={`${id}-panel`}
          className="flex flex-col w-64 max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-8rem)] p-3 gap-y-3 overflow-y-auto [@media(max-height:480px)]:max-h-[calc(100dvh-5rem)] bg-neutral-900 border border-neutral-600 rounded-xl shadow-lg"
        >
          <div className="flex flex-col gap-y-1">
            <label htmlFor={`${id}-design`}>{t('design')}</label>
            <select
              id={`${id}-design`}
              value={design}
              onChange={(event) => onDesignChange(event.target.value)}
              className={CONTROL_STYLES}
            >
              <option value={CURRENT_DESIGN}>{t('current')}</option>
              {options.map(({ slug, label }) => (
                <option key={slug} value={slug}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div role="group" aria-label={t('theme')} className="grid grid-cols-2 gap-x-2">
            {THEMES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={theme === option}
                disabled={theme === null || !themes.includes(option)}
                onClick={() => onThemeChange(option)}
                className={cn(CONTROL_STYLES, theme === option && 'border-white')}
              >
                {t(option)}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onReplay}
            className={cn('flex items-center justify-center gap-x-2', CONTROL_STYLES)}
          >
            <RotateCcw aria-hidden className="size-4" />
            {t('replay')}
          </button>
        </div>
      )}
      <button
        ref={toggleRef}
        type="button"
        aria-label={t('label')}
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        onClick={() => setOpen(!open)}
        className={cn('grid size-11 place-items-center px-0 shadow-lg', CONTROL_STYLES)}
      >
        <Palette aria-hidden className="size-5" />
      </button>
    </section>
  );
}
