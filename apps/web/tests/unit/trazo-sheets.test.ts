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
import { toSheets } from '@/designs/trazo/slots/sheets';
import type { ShellNavigation, ShellNavItem } from '@/designs/types';

/*
 * The Trazo tabs name the pages they hold, so a destination added to the app's menu would be missing from
 * them without a word. Each money page must land in exactly one tab, and one hidden from a newcomer in none.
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
  toSheets(nav).flatMap(({ items }) => items.map(({ href }) => href));

const MONEY_PAGES = [
  ROUTES.dashboard,
  ...[FINANCES_GROUP, COMMITMENTS_GROUP, PORTFOLIO_GROUP, SHARED_GROUP].flatMap((group) =>
    group.map(({ href }) => href),
  ),
];

describe('trazo: the tabs', () => {
  it('hold every money page once', () => {
    expect(hrefs(navigation()).sort()).toEqual([...MONEY_PAGES].sort());
  });

  it('leave out what a newcomer is not offered yet, and the tab with nothing left', () => {
    const newcomer = toSheets(navigation({ isNewcomer: true }));
    const reached = newcomer.flatMap(({ items }) => items.map(({ key }) => key));
    expect(reached).not.toContain('creditCards');
    expect(reached).not.toContain('collections');
    expect(newcomer.map(({ key }) => key)).not.toContain('cards');
    expect(newcomer.map(({ key }) => key)).not.toContain('commitments');
  });

  it('mark the tab of the page on screen, and only that one', () => {
    const sheets = toSheets(navigation({ active: 'income' }));
    expect(sheets.filter(({ active }) => active).map(({ key }) => key)).toEqual(['entries']);
  });
});
