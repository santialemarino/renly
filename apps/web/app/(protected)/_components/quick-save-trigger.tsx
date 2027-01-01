'use client';

import { useSyncExternalStore } from 'react';
import { SquarePen } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { QUICK_SAVE_KEY, useQuickSave } from '@/app/(protected)/_components/quick-save-context';
import { isApplePlatform } from '@/lib/utils/keyboard';

const VARIANTS = {
  sidebar: {
    variant: 'outline',
    size: 'lg',
    className: 'hidden md:flex w-full relative gap-2 [&_svg]:size-5 text-paragraph-medium',
  },
  bar: { variant: 'ghost', size: 'icon-lg', className: 'ml-auto [&_svg]:size-5' },
  // Below `md` the top bar's button is always on screen, so the page's would be a second one. 36px, as
  // every control in a list's toolbar row.
  page: { variant: 'default', size: 'lg', className: 'hidden md:inline-flex' },
  // As the button of every other empty state.
  empty: { variant: 'outline', size: 'default', className: '' },
} as const;

const noChanges = () => () => {};

interface QuickSaveTriggerProps {
  variant: keyof typeof VARIANTS;
}

// Opens the quick save box. Nothing at all for someone without Your day.
export function QuickSaveTrigger({ variant }: QuickSaveTriggerProps) {
  const t = useTranslations('notes');
  const quickSave = useQuickSave();
  // Only the browser knows which keys these are, so the server leaves them out.
  const apple = useSyncExternalStore(noChanges, isApplePlatform, () => null);
  if (!quickSave) return null;

  const { className, ...button } = VARIANTS[variant];
  const keys = QUICK_SAVE_KEY.toUpperCase();

  return (
    <Button
      {...button}
      brand={variant === 'page'}
      onClick={quickSave.open}
      aria-haspopup="dialog"
      aria-keyshortcuts={apple === null ? undefined : `${apple ? 'Meta' : 'Control'}+${keys}`}
      data-testid={`quick-save-${variant}`}
      className={className}
    >
      <SquarePen />
      <span className={cn(variant === 'bar' && 'sr-only')}>{t('new.title')}</span>
      {variant === 'sidebar' && apple !== null && (
        <kbd
          aria-hidden
          className="absolute right-3 font-sans text-paragraph-xs text-muted-foreground"
        >
          {apple ? '⌘' : 'Ctrl'} {keys}
        </kbd>
      )}
    </Button>
  );
}
