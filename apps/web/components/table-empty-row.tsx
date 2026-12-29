import type { LucideIcon } from 'lucide-react';

import { TableCell, TableRow } from '@repo/ui/components';
import { EmptyState } from '@/components/empty-state';
import { ListEmptyState, type ListEmptyStateProps } from '@/components/list-empty-state';

// The older shape, for the lists that do not pass a `kind` yet: the card while onboarding, one plain
// line afterwards.
interface PlainEmptyProps {
  kind?: never;
  firstRun?: boolean;
  icon: LucideIcon;
  title: string;
  description: string;
  plain: string;
}

type TableEmptyRowProps = { colSpan: number } & (ListEmptyStateProps | PlainEmptyProps);

function RowContent(props: ListEmptyStateProps | PlainEmptyProps) {
  if (props.kind) return <ListEmptyState {...props} />;
  if (props.firstRun) {
    return <EmptyState icon={props.icon} title={props.title} description={props.description} />;
  }
  return (
    <p className="px-2 py-10 whitespace-normal text-center text-muted-foreground">{props.plain}</p>
  );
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
          <RowContent {...content} />
        </div>
      </TableCell>
    </TableRow>
  );
}
