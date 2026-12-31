import { TableCell, TableRow } from '@repo/ui/components';
import { ListEmptyState, type ListEmptyStateProps } from '@/components/list-empty-state';

interface TableEmptyRowProps extends ListEmptyStateProps {
  colSpan: number;
}

/*
 * The empty row of a data table: a `ListEmptyState` in one cell across every column.
 *
 * The content is as wide as what is visible of the table and stays put while it scrolls sideways. On a
 * phone the table is wider than the screen, and centring in the cell would put the text past the edge.
 * `data-table-empty` is what makes the table's scroller the container that `100cqi` measures.
 */
export function TableEmptyRow({ colSpan, ...content }: TableEmptyRowProps) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={colSpan} className="p-0">
        <div data-table-empty className="sticky left-0 w-[100cqi]">
          <ListEmptyState {...content} />
        </div>
      </TableCell>
    </TableRow>
  );
}
