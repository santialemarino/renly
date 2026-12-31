import { resolveListScope } from '@/lib/list-scope';

/*
 * Why a list page has no rows to show, as four different facts:
 * - `none`: there is nothing yet.
 * - `filtered`: a search or a filter hides what there is.
 * - `archived`: archived rows are being shown too, and there are none of any kind.
 * - `pastEnd`: the list has rows, but not on this page.
 */
export type ListEmptyKind = 'none' | 'filtered' | 'archived' | 'pastEnd';

/*
 * Every URL param that narrows a list. One list for both halves of the rule, so "Clear filters" always
 * clears exactly what made the page say "nothing matches". `show_archived` is not here: it widens the
 * list rather than narrowing it.
 */
export const LIST_FILTER_PARAMS = [
  'search',
  'category',
  'collection_ids',
  'payment_method',
  'date_from',
  'date_to',
  'scope',
  'kind',
] as const;

type ListFilterParam = (typeof LIST_FILTER_PARAMS)[number];

// Whether the URL narrows the list. A page that sanitizes a param passes the value it ended up using.
export function hasActiveListFilters(
  params: Partial<Record<ListFilterParam, string | string[]>>,
): boolean {
  return LIST_FILTER_PARAMS.some((key) => {
    const value = params[key];
    if (key === 'scope') return typeof value === 'string' && resolveListScope(value) !== 'all';
    return !!value && value.length > 0;
  });
}

/*
 * Whether the list holds nothing at all, so a search or a filter would have nothing to act on and the
 * page leaves them out. Never while a filter is on: hiding it then would leave no way back.
 */
export function isListBlank(kind: ListEmptyKind): boolean {
  return kind === 'none' || kind === 'archived';
}

interface ListEmptyFacts {
  // Rows matching the current filters across all pages, not the rows on this page.
  total: number;
  hasActiveFilters: boolean;
  showArchived?: boolean;
}

/*
 * Which of the four a list with no rows on screen is. A filter outranks the archived view, because
 * clearing it is what can bring rows back.
 */
export function resolveListEmptyKind({
  total,
  hasActiveFilters,
  showArchived = false,
}: ListEmptyFacts): ListEmptyKind {
  if (total > 0) return 'pastEnd';
  if (hasActiveFilters) return 'filtered';
  return showArchived ? 'archived' : 'none';
}
