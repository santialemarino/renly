import { TableHead } from '@repo/ui/components';
import { SortIcon } from '@/components/sort-icon';
import type { SortOrder } from '@/lib/api/types';

interface SortableTableHeadProps<T extends string> {
  label: string;
  column: T;
  sortBy: T | null;
  sortOrder: SortOrder;
  onSort: (column: T) => void;
  className?: string;
}

// Sortable column header: the shared sort-button treatment (hover color shift; on keyboard focus an
// underline that stays plus the icon's focus-bump, via the group/sort focusable group) wrapping the
// column's SortIcon.
export function SortableTableHead<T extends string>({
  label,
  column,
  sortBy,
  sortOrder,
  onSort,
  className,
}: SortableTableHeadProps<T>) {
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className="group/sort flex items-center gap-x-1 underline decoration-transparent underline-offset-4 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:decoration-current transition-colors"
      >
        {label}
        <SortIcon active={sortBy === column} order={sortOrder} />
      </button>
    </TableHead>
  );
}
