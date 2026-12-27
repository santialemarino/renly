import { Circle } from 'lucide-react';
import { describe, expect, it } from 'vitest';

import {
  COMMITMENTS_GROUP,
  FINANCES_GROUP,
  PORTFOLIO_GROUP,
  SETTINGS_GROUP,
  SHARED_GROUP,
} from '@/config/nav';
import { ROUTES } from '@/config/routes';
import { toPlaces } from '@/designs/aforo/slots/places';
import type { ShellNavigation, ShellNavItem } from '@/designs/types';

/*
 * The Aforo places name the pages they hold, so a destination added to the app's menu would be missing
 * from them without a word. Each money page must land in exactly one, and one hidden from a newcomer in none.
 */

const HIDDEN = new Set(['creditCards', 'collections']);

function navigation({ isNewcomer = false, active = '' } = {}): ShellNavigation {
  const toItem = ({ key, href }: { key: string; href: string }): ShellNavItem => ({
    key,
    href,
    label: key,
    icon: Circle,
    active: key === active,
    visible: !isNewcomer || !HIDDEN.has(key),
  });
  const group = (label: string, items: readonly { key: string; href: string }[]) => {
    const shown = items.map(toItem);
    return { label, icon: Circle, items: shown, active: shown.some((item) => item.active) };
  };
  return {
    dashboard: toItem({ key: 'dashboard', href: ROUTES.dashboard }),
    finances: group('finances', FINANCES_GROUP),
    commitments: { ...group('commitments', COMMITMENTS_GROUP), visible: !isNewcomer },
    portfolio: group('portfolio', PORTFOLIO_GROUP),
    shared: group('shared', SHARED_GROUP),
    settings: group('settings', SETTINGS_GROUP),
    admin: null,
    help: toItem({ key: 'help', href: ROUTES.help }),
  };
}

const hrefs = (nav: ShellNavigation) =>
  toPlaces(nav).flatMap(({ items }) => items.map(({ href }) => href));

const MONEY_PAGES = [
  ROUTES.dashboard,
  ...[FINANCES_GROUP, COMMITMENTS_GROUP, PORTFOLIO_GROUP, SHARED_GROUP].flatMap((group) =>
    group.map(({ href }) => href),
  ),
];

describe('aforo: the places', () => {
  it('hold every money page once', () => {
    expect(hrefs(navigation()).sort()).toEqual([...MONEY_PAGES].sort());
  });

  it('open on the page people come for', () => {
    expect(toPlaces(navigation()).map(({ items }) => items[0]!.href)).toEqual([
      ROUTES.dashboard,
      ROUTES.expenses,
      ROUTES.accounts,
      ROUTES.shared,
    ]);
  });

  it('leave out what a newcomer is not offered yet', () => {
    const reached = hrefs(navigation({ isNewcomer: true }));
    for (const { href } of COMMITMENTS_GROUP) expect(reached).not.toContain(href);
    expect(reached).not.toContain(ROUTES.creditCards);
    expect(reached).toContain(ROUTES.accounts);
  });

  it('mark the place of the page on screen, and only that one', () => {
    const places = toPlaces(navigation({ active: 'income' }));
    expect(places.filter(({ active }) => active).map(({ key }) => key)).toEqual(['entries']);
  });
});
