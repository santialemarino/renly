import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { InlineLink } from '@/components/inline-link';

interface ColumnHeaderProps {
  title: string;
  // The page with all of them, and the link's whole name: "See all" alone says nothing out of its column.
  href: string;
  linkName: string;
  children?: ReactNode;
}

// The row both columns open with, as high with a button in it as without.
export function ColumnHeader({ title, href, linkName, children }: ColumnHeaderProps) {
  const t = useTranslations('today');

  return (
    <div className="flex flex-wrap min-h-9 items-center justify-between mb-4 gap-x-4 gap-y-2">
      <h2 className="text-paragraph-semibold">{title}</h2>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <InlineLink href={href} color="muted" ariaLabel={linkName}>
          {t('seeAll')}
        </InlineLink>
        {children}
      </div>
    </div>
  );
}
