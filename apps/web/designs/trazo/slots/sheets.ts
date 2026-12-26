import type { ShellNavigation, ShellNavItem } from '@/designs/types';

/*
 * The app's destinations as the sheets of a workbook: one row of tabs, each holding one page or a few that
 * answer the same question. `rank` says from which width a tab has room in the row (`shell.css`); the
 * index of sheets always lists them all.
 */
export type SheetKey =
  | 'overview'
  | 'month'
  | 'entries'
  | 'accounts'
  | 'cards'
  | 'commitments'
  | 'portfolio'
  | 'shared';

export interface Sheet {
  key: SheetKey;
  rank: 1 | 2 | 3;
  // Only the pages this visitor is offered; a sheet with none is left out.
  items: ShellNavItem[];
  active: boolean;
}

const RANKS: Record<SheetKey, Sheet['rank']> = {
  overview: 1,
  month: 2,
  entries: 1,
  accounts: 1,
  cards: 2,
  commitments: 3,
  portfolio: 1,
  shared: 2,
};

export function toSheets({
  dashboard,
  finances,
  commitments,
  portfolio,
  shared,
}: ShellNavigation): Sheet[] {
  const finance = (...keys: string[]) => finances.items.filter(({ key }) => keys.includes(key));
  const pages: [SheetKey, ShellNavItem[]][] = [
    ['overview', [dashboard]],
    ['month', finance('financeDashboard')],
    ['entries', finance('expenses', 'income').reverse()],
    ['accounts', finance('accounts')],
    ['cards', finance('creditCards')],
    ['commitments', commitments.visible ? commitments.items : []],
    ['portfolio', portfolio.items],
    ['shared', shared.items],
  ];
  return pages.flatMap(([key, all]) => {
    const items = all.filter((item) => item.visible);
    if (items.length === 0) return [];
    return [{ key, rank: RANKS[key], items, active: items.some((item) => item.active) }];
  });
}
