'use client';

import { usePathname } from 'next/navigation';
import { Archive, ListEnd, SearchX, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { EmptyState } from '@/components/empty-state';
import { useKeepFocusNear } from '@/lib/hooks/use-keep-focus-near';
import { useSearchParamsNavigation } from '@/lib/hooks/use-search-params-navigation';
import { LIST_FILTER_PARAMS, type ListEmptyKind } from '@/lib/list-empty';
import { announceListFiltersCleared } from '@/lib/list-filters-cleared';

const CLEARED_FILTERS = Object.fromEntries(LIST_FILTER_PARAMS.map((key) => [key, null]));

export interface ListEmptyStateProps {
  // From `resolveListEmptyKind`.
  kind: ListEmptyKind;
  // The list's own card, shown for `none`. The other kinds read the same on every list.
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  // Replaces the shared sentence of the filtered card, for a list with no search to suggest.
  filteredDescription?: string;
}

/*
 * The empty state of a list page. The caller gives the card for "nothing yet"; the filtered, archived
 * and past-the-end cards are shared, with the button that gets the reader out of each.
 */
export function ListEmptyState({
  kind,
  icon,
  title,
  description,
  action,
  filteredDescription,
}: ListEmptyStateProps) {
  const t = useTranslations('common.listEmpty');
  const { navigate } = useSearchParamsNavigation(usePathname(), { resetPage: true });
  const { ref, keepFocus } = useKeepFocusNear<HTMLButtonElement>();

  function clearFilters() {
    keepFocus();
    announceListFiltersCleared();
    navigate(CLEARED_FILTERS);
  }

  function goToFirstPage() {
    keepFocus();
    navigate({});
  }

  if (kind === 'filtered') {
    return (
      <EmptyState
        icon={SearchX}
        title={t('filtered.title')}
        description={filteredDescription ?? t('filtered.description')}
        action={
          <Button
            ref={ref}
            variant="outline"
            onClick={clearFilters}
            data-testid="list-empty-clear-filters"
          >
            {t('filtered.action')}
          </Button>
        }
      />
    );
  }
  if (kind === 'archived') {
    return <EmptyState icon={Archive} title={t('archived.title')} />;
  }
  if (kind === 'pastEnd') {
    return (
      <EmptyState
        icon={ListEnd}
        title={t('pastEnd.title')}
        description={t('pastEnd.description')}
        action={
          <Button
            ref={ref}
            variant="outline"
            onClick={goToFirstPage}
            data-testid="list-empty-first-page"
          >
            {t('pastEnd.action')}
          </Button>
        }
      />
    );
  }
  return <EmptyState icon={icon} title={title} description={description} action={action} />;
}
