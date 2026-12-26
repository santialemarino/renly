import type { ReactNode } from 'react';
import Link from 'next/link';

import type { ShellNavItem } from '@/designs/types';

interface MenuListProps {
  // Left out when the list says enough on its own.
  label?: string;
  items: ShellNavItem[];
  // Rows after the destinations, each its own `<li>`.
  children?: ReactNode;
}

export function MenuList({ label, items, children }: MenuListProps) {
  return (
    <section className="tz-menu-group">
      {label && <h2>{label}</h2>}
      <ul>
        {items.map(({ key, href, label: itemLabel, active }) => (
          <li key={key}>
            <Link href={href} aria-current={active ? 'page' : undefined} className="tz-menu-row">
              {itemLabel}
            </Link>
          </li>
        ))}
        {children}
      </ul>
    </section>
  );
}
