'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FolderOpen, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@repo/ui/components';
import { CollectionDeleteFormDialog } from '@/app/(protected)/collections/_components/collection-delete-form-dialog';
import { CollectionFormDialog } from '@/app/(protected)/collections/_components/collection-form-dialog';
import { RowActionButton } from '@/components/row-action-button';
import { SortableTableHead } from '@/components/sortable-table-head';
import { TableEmptyRow } from '@/components/table-empty-row';
import { TruncatingTooltip } from '@/components/truncating-tooltip';
import { ROUTES } from '@/config/routes';
import type { InvestmentCollection } from '@/lib/api/collections';
import type { SortOrder } from '@/lib/api/types';
import { sumCollectionTargets } from '@/lib/collection-targets';
import { usePendingRouter } from '@/lib/hooks/use-pending-router';
import { useFormatters } from '@/lib/i18n/formatters';
import type { ListEmptyKind } from '@/lib/list-empty';

type SortField = 'id' | 'name';

interface CollectionsDataTableProps {
  collections: InvestmentCollection[];
  investments: { id: number; name: string }[];
  sortBy?: string;
  sortOrder?: SortOrder;
  // Why there are no rows, when there are none.
  emptyKind: ListEmptyKind;
  // Every collection, unfiltered, whose targets an edit form adds its own to.
  targetCollections: InvestmentCollection[];
}

export function CollectionsDataTable({
  collections,
  investments,
  sortBy,
  sortOrder,
  emptyKind,
  targetCollections,
}: CollectionsDataTableProps) {
  const t = useTranslations('collections');
  const router = useRouter();
  const { push } = usePendingRouter();
  const searchParams = useSearchParams();

  const investmentMap = new Map(investments.map((inv) => [inv.id, inv.name]));

  const activeSortBy = (sortBy as SortField | undefined) ?? null;
  const activeSortOrder = sortOrder ?? 'asc';

  function handleSortChange(column: SortField) {
    const qs = new URLSearchParams(searchParams.toString());
    if (activeSortBy === column) {
      if (activeSortOrder === 'asc') {
        qs.set('sort_by', column);
        qs.set('sort_order', 'desc');
      } else {
        qs.delete('sort_by');
        qs.delete('sort_order');
      }
    } else {
      qs.set('sort_by', column);
      qs.set('sort_order', 'asc');
    }
    push(`${ROUTES.collections}?${qs.toString()}`, { scroll: false });
  }

  return (
    <Table label={t('title')}>
      <TableHeader>
        <TableRow>
          <TableHead className="w-12">{t('table.id')}</TableHead>
          <SortableTableHead
            label={t('table.name')}
            column="name"
            sortBy={activeSortBy}
            sortOrder={activeSortOrder}
            onSort={handleSortChange}
          />
          <TableHead className="w-24">{t('table.target')}</TableHead>
          <TableHead>{t('table.investments')}</TableHead>
          <TableHead className="w-20 text-center">{t('table.actions')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {collections.length === 0 ? (
          <TableEmptyRow
            colSpan={5}
            kind={emptyKind}
            icon={FolderOpen}
            title={t('table.emptyTitle')}
            description={t('table.emptyDescription')}
          />
        ) : (
          collections.map((collection) => (
            <CollectionRow
              key={collection.id}
              collection={collection}
              investmentMap={investmentMap}
              investments={investments}
              otherTargetsTotal={sumCollectionTargets(targetCollections, collection.id)}
              onSuccess={() => router.refresh()}
            />
          ))
        )}
      </TableBody>
    </Table>
  );
}

interface CollectionRowProps {
  collection: InvestmentCollection;
  investmentMap: Map<number, string>;
  investments: { id: number; name: string }[];
  otherTargetsTotal: number;
  onSuccess: () => void;
}

function CollectionRow({
  collection,
  investmentMap,
  investments,
  otherTargetsTotal,
  onSuccess,
}: CollectionRowProps) {
  const fmt = useFormatters();
  const t = useTranslations('collections');
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const investmentNames = fmt.list(
    collection.investmentIds
      .map((id) => investmentMap.get(id))
      .filter((name): name is string => name != null),
  );

  return (
    <>
      <TableRow>
        <TableCell className="text-muted-foreground">{collection.id}</TableCell>
        <TableCell className="text-paragraph-sm-medium">{collection.name}</TableCell>
        <TableCell className="text-paragraph-sm text-muted-foreground">
          {collection.targetPercentage != null
            ? `${fmt.pct(collection.targetPercentage)}%`
            : t('table.noTarget')}
        </TableCell>
        <TableCell className="text-paragraph-sm text-muted-foreground">
          <TruncatingTooltip
            text={investmentNames || t('table.noInvestments')}
            className="block max-w-md"
          />
        </TableCell>
        <TableCell className="text-center">
          <div className="flex items-center justify-center gap-x-1">
            <RowActionButton
              icon={Pencil}
              tooltip={t('form.editTitle')}
              onClick={() => setEditOpen(true)}
            />
            <RowActionButton
              icon={Trash2}
              tooltip={t('delete.title')}
              variant="destructive"
              onClick={() => setDeleteOpen(true)}
            />
          </div>
        </TableCell>
      </TableRow>

      <CollectionFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        collection={collection}
        investments={investments}
        otherTargetsTotal={otherTargetsTotal}
        onSuccess={onSuccess}
      />
      <CollectionDeleteFormDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        collection={collection}
        onSuccess={onSuccess}
      />
    </>
  );
}
