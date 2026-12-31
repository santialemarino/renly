'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Archive, Plus } from 'lucide-react';
import { LayoutGroup, motion } from 'motion/react';

import { Button, Pill, SearchInput } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { ANIMATION_DEFAULT, DEBOUNCE_MS } from '@/lib/constants/animations';
import { SEARCH_MAX } from '@/lib/constants/api-constants';
import { useSearchParamsNavigation } from '@/lib/hooks/use-search-params-navigation';
import { onListFiltersCleared } from '@/lib/list-filters-cleared';

// The row: everything wraps, so a narrow screen stacks rather than overflows.
const TOOLBAR_ROW = 'flex flex-wrap items-center gap-x-3 gap-y-2';

// The search item grows; `min-w-48` matches `SearchInput`'s own container minimum.
const TOOLBAR_SEARCH = 'min-w-48 flex-1';

// The filters group takes its own row until `lg`, where it joins the search row.
const TOOLBAR_FILTERS = 'flex flex-wrap items-center gap-x-3 gap-y-2 basis-full lg:basis-auto';

// The trailing actions group (archived pill, extra actions, add) takes its own row until `md`.
const TOOLBAR_ACTIONS = 'flex flex-wrap basis-full md:basis-auto items-center gap-x-3 gap-y-2';

// With no search to grow before it, the actions group is pushed to the end of the row instead.
const TOOLBAR_ACTIONS_ALONE = 'md:ml-auto';

// One control inside the filters or actions group: never narrower than its content, sharing the rest.
// Every control in the row is 36px high, so a `trailing` button takes `size="lg"`.
const TOOLBAR_ITEM = 'min-w-fit flex-1';

/*
 * The add button, as one all-or-nothing group: a label with no handler (or the reverse) is a type error
 * rather than a button that silently fails to render. Left out entirely on a list that creates nothing
 * from its toolbar — the snapshots grid, whose rows come from the investments it lists.
 */
type EntityListToolbarAddProps =
  | {
      addLabel: string;
      onAdd: () => void;
      // Keeps the button on screen but inert — e.g. collections at their soft limit.
      addDisabled?: boolean;
    }
  | { addLabel?: never; onAdd?: never; addDisabled?: never };

type EntityListToolbarProps = EntityListToolbarAddProps & {
  route: string;
  // The list holds nothing at all (`isListBlank`): the search and the filters are left out, and the
  // archived pill and the actions stay.
  blank?: boolean;
  // Search/filter changes reset pagination on the paginated list pages (expenses/income/investments).
  resetPage?: boolean;
  // Also the search field's ACCESSIBLE NAME — it has no visible label, so `SearchInput` requires a
  // placeholder and names itself from it rather than taking a second string that says the same thing.
  searchPlaceholder: string;
  // Renders the archived-toggle pill when provided.
  showArchivedLabel?: string;
  // Extra filter controls rendered in their own layout group between search and the trailing actions.
  filters?: React.ReactNode;
  // Extra trailing content rendered between the archived pill and the add button (e.g. the investments import link).
  trailing?: React.ReactNode;
  // Dialogs owned by the page toolbar, kept inside the LayoutGroup to match the current markup.
  children?: React.ReactNode;
};

/*
 * THE list-page toolbar: debounced search, optional filter slot, optional archived pill, trailing
 * actions and an optional add button — each in its own animated layout group.
 *
 * Every list page renders this rather than its own row, and `tests/unit/list-toolbar-ownership.test.ts`
 * fails otherwise. Two pages once hand-rolled a copy; each kept the pre-fix `min-w-0` search item after
 * the fix below landed here, which left the snapshots filters dead under the search input at 1024px.
 */
export function EntityListToolbar({
  route,
  blank = false,
  resetPage = false,
  searchPlaceholder,
  showArchivedLabel,
  addLabel,
  onAdd,
  addDisabled,
  filters,
  trailing,
  children,
}: EntityListToolbarProps) {
  const searchParams = useSearchParams();
  const { navigate } = useSearchParamsNavigation(route, { resetPage });
  const urlSearch = searchParams.get('search') ?? '';
  const [search, setSearch] = useState(urlSearch);
  // The search the URL holds or is on its way to hold — see the note on the debounce effect below.
  const settledSearch = useRef(urlSearch);
  // The searches written from here that the URL has not shown yet, oldest first.
  const sentSearches = useRef<string[]>([]);

  const showArchived = searchParams.get('show_archived') === 'true';

  /*
   * The field follows a search changed from elsewhere: the empty list's "Clear filters", or the
   * browser's back button. A search sent from here arrives in the URL too, by which time the user may
   * have typed more, so that one never touches the field.
   */
  useEffect(() => {
    const sent = sentSearches.current.lastIndexOf(urlSearch);
    if (sent !== -1) {
      sentSearches.current.splice(0, sent + 1);
      return;
    }
    if (urlSearch === settledSearch.current) return;
    settledSearch.current = urlSearch;
    setSearch(urlSearch);
  }, [urlSearch]);

  // "Clear filters" also drops a word still waiting to be searched, which the URL knows nothing about.
  useEffect(
    () =>
      onListFiltersCleared(() => {
        settledSearch.current = '';
        sentSearches.current = [];
        setSearch('');
      }),
    [],
  );

  /*
   * The debounced search, SKIPPED while the field says what the URL already does.
   *
   * On mount `search` already equals what the URL says, so navigating would be a no-op — except for
   * `resetPage`, which deletes the `page` param. That made every full load of a URL beyond page one —
   * a bookmark, a shared link, a browser refresh — bounce back to page one 300ms after it rendered,
   * on all three paginated lists. Only a full load is affected: a client-side pager click leaves this
   * component mounted, so the effect never re-runs.
   */
  useEffect(() => {
    if (search === settledSearch.current) return;
    const timer = setTimeout(() => {
      settledSearch.current = search;
      sentSearches.current.push(search);
      navigate({ search });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  return (
    <LayoutGroup>
      <div className={TOOLBAR_ROW} data-testid="entity-list-toolbar">
        {/*
         * `min-w-48` and not `min-w-0`, matching `SearchInput`'s own container minimum.
         *
         * The two have to agree or the flex item lies about how far it can shrink: the item would go
         * to 166px while the 192px input inside it kept its width and OVERFLOWED to the right, over
         * whatever filter control came next. Measured at 1440px once this toolbar carried a third
         * filter — a 14px overlap, with the input's background painting over the control's border.
         * With the minimum stated, the row wraps instead, which `flex-wrap` was already there for.
         */}
        {!blank && (
          <motion.div
            layout
            transition={{ duration: ANIMATION_DEFAULT }}
            className={TOOLBAR_SEARCH}
          >
            <SearchInput
              placeholder={searchPlaceholder}
              value={search}
              maxLength={SEARCH_MAX}
              surface
              onChange={(e) => setSearch(e.target.value)}
              onClear={() => setSearch('')}
            />
          </motion.div>
        )}

        {filters && !blank && (
          <motion.div
            layout
            transition={{ duration: ANIMATION_DEFAULT }}
            className={TOOLBAR_FILTERS}
          >
            {filters}
          </motion.div>
        )}

        <motion.div
          layout
          transition={{ duration: ANIMATION_DEFAULT }}
          className={cn(TOOLBAR_ACTIONS, blank && TOOLBAR_ACTIONS_ALONE)}
        >
          {showArchivedLabel && (
            <Pill
              active={showArchived}
              aria-pressed={showArchived}
              onClick={() => navigate({ show_archived: showArchived ? null : 'true' })}
              className={cn('h-9', TOOLBAR_ITEM)}
            >
              <Archive className="size-4" />
              {showArchivedLabel}
            </Pill>
          )}
          {trailing}
          {/* One testid on the shared primitive, so every list page's add button is already
              reachable — the same rule ConfirmDialog's confirm button follows. */}
          {addLabel && (
            <Button
              brand
              size="lg"
              onClick={onAdd}
              disabled={addDisabled}
              className={TOOLBAR_ITEM}
              data-testid="entity-list-add"
            >
              <Plus className="size-4" />
              {addLabel}
            </Button>
          )}
        </motion.div>

        {children}
      </div>
    </LayoutGroup>
  );
}
