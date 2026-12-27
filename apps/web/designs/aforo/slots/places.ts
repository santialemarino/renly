import type { ShellNavigation, ShellNavItem } from '@/designs/types';

/*
 * The app's destinations as four places, few enough that the bar shows them all on every width. A place
 * with more than one page lists them under the bar.
 */
export type PlaceKey = 'worth' | 'entries' | 'accounts' | 'shared';

export interface Place {
  key: PlaceKey;
  // Only the pages this visitor is offered; a place with none is left out.
  items: ShellNavItem[];
  active: boolean;
}

export function toPlaces({
  dashboard,
  finances,
  commitments,
  portfolio,
  shared,
}: ShellNavigation): Place[] {
  // In the order given: the first page is where a place opens.
  const finance = (...keys: string[]) =>
    keys.flatMap((key) => finances.items.filter((item) => item.key === key));
  const pages: [PlaceKey, ShellNavItem[]][] = [
    ['worth', [dashboard, ...finance('financeDashboard'), ...portfolio.items]],
    [
      'entries',
      [...finance('expenses', 'income'), ...(commitments.visible ? commitments.items : [])],
    ],
    ['accounts', finance('accounts', 'creditCards')],
    ['shared', shared.items],
  ];
  return pages.flatMap(([key, all]) => {
    const items = all.filter(({ visible }) => visible);
    return items.length === 0 ? [] : [{ key, items, active: items.some(({ active }) => active) }];
  });
}
