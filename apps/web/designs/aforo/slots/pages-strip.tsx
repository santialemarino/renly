'use client';

import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { AppShellSlotProps, ShellNavItem } from '@/designs/types';

// How many a phone holds without a third row.
const MAX_ON_PHONE = 3;

interface PagesStripProps {
  label: string;
  items: ShellNavItem[];
  labelFor: (item: ShellNavItem) => string;
  // A newcomer's way to the pages still put away.
  disclosure: AppShellSlotProps['disclosure'];
}

// The pages of the place on screen, under the bar. They wrap, and a phone folds a long list.
export function PagesStrip({ label, items, labelFor, disclosure }: PagesStripProps) {
  const t = useTranslations('sidebar');
  const isMany = items.length > MAX_ON_PHONE;
  const active = items.find((item) => item.active);
  const links = items.map((item) => (
    <Link key={item.key} href={item.href} aria-current={item.active ? 'page' : undefined}>
      {labelFor(item)}
    </Link>
  ));

  return (
    <nav aria-label={label} className="af-pages" data-testid="page-tabs">
      <div className="af-pages-row" data-many={isMany || undefined}>
        {items.length > 1 && links}
        {disclosure && !disclosure.expanded && (
          <button type="button" onClick={disclosure.onToggle}>
            {t('showMore')}
          </button>
        )}
      </div>
      {isMany && (
        <details key={active?.key} className="af-pages-fold">
          <summary>
            {active ? labelFor(active) : label}
            <ChevronDown aria-hidden />
          </summary>
          {links}
        </details>
      )}
    </nav>
  );
}
