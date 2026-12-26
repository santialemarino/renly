import Link from 'next/link';

import type { ShellNavItem } from '@/designs/types';

// How many fit in two rows of a phone.
const MAX_ON_PHONE = 4;

interface PageTabsProps {
  label: string;
  items: ShellNavItem[];
  labelFor: (item: ShellNavItem) => string;
}

// The pages of the sheet on screen. They wrap rather than scroll, so none is ever cut.
export function PageTabs({ label, items, labelFor }: PageTabsProps) {
  return (
    <nav
      aria-label={label}
      className="tz-segments tz-page-tabs"
      data-many={items.length > MAX_ON_PHONE || undefined}
      data-testid="page-tabs"
    >
      {items.map((item) => (
        <Link key={item.key} href={item.href} aria-current={item.active ? 'page' : undefined}>
          {labelFor(item)}
        </Link>
      ))}
    </nav>
  );
}
