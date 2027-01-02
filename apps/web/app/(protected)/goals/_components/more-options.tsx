'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { ComboboxChevron } from '@/components/combobox-chevron';
import { Reveal } from '@/components/reveal';

interface MoreOptionsProps {
  // Open from the start when one of them is in use, so nothing that counts is out of sight.
  defaultOpen?: boolean;
  children: ReactNode;
}

// What most people don't need, one step deeper. Its parent is a column with a `gap-y-5`, as for `Reveal`.
export function MoreOptions({ defaultOpen = false, children }: MoreOptionsProps) {
  const t = useTranslations('goals');
  const contentId = useId();
  const [open, setOpen] = useState(defaultOpen);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={contentId}
        data-testid="more-options"
        className="self-start -ml-2.5"
      >
        {t('moreOptions')}
        <ComboboxChevron open={open} />
      </Button>
      <div id={contentId} className="contents">
        <Reveal show={open}>{children}</Reveal>
      </div>
    </>
  );
}
