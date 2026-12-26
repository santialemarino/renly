import Link from 'next/link';
import { ChevronDown } from 'lucide-react';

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
  const isMany = items.length > MAX_ON_PHONE;
  const active = items.find((item) => item.active);
  const links = items.map((item) => (
    <Link key={item.key} href={item.href} aria-current={item.active ? 'page' : undefined}>
      {labelFor(item)}
    </Link>
  ));

  return (
    <nav aria-label={label} data-testid="page-tabs">
      <div className="tz-segments tz-page-tabs" data-many={isMany || undefined}>
        {links}
      </div>
      {/* Where they would take three rows, they fold under the name of the page on screen. */}
      {isMany && (
        <details key={active?.key} className="tz-page-fold">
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
