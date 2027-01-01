'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, ArchiveRestore, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@repo/ui/components';
import { SubscriptionDeleteDialog } from '@/app/(protected)/subscriptions/_components/subscription-delete-dialog';
import { SubscriptionFormDialog } from '@/app/(protected)/subscriptions/_components/subscription-form-dialog';
import {
  archiveSubscription,
  unarchiveSubscription,
} from '@/app/(protected)/subscriptions/subscription-actions';
import { MoneyFigure } from '@/components/money-figure';
import { RowActionButton } from '@/components/row-action-button';
import { SortableTableHead } from '@/components/sortable-table-head';
import { TableEmptyRow } from '@/components/table-empty-row';
import { ROUTES } from '@/config/routes';
import type { Account } from '@/lib/api/accounts';
import type { CreditCard } from '@/lib/api/credit-cards';
import type { Subscription, SubscriptionSortField } from '@/lib/api/subscriptions';
import { useTableSort } from '@/lib/hooks/use-table-sort';
import { useFormatters } from '@/lib/i18n/formatters';
import type { ListEmptyKind } from '@/lib/list-empty';

interface SubscriptionsTableProps {
  subscriptions: Subscription[];
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  creditCards?: CreditCard[];
  // Accounts the optional default funding account can be picked from.
  accounts?: Account[];
  activeCurrency?: string;
  // Why there are no rows, when there are none.
  emptyKind: ListEmptyKind;
}

export function SubscriptionsTable({
  subscriptions,
  preferredCurrencies,
  supportedCurrencies,
  creditCards,
  accounts,
  activeCurrency,
  emptyKind,
}: SubscriptionsTableProps) {
  const fmt = useFormatters();
  const t = useTranslations('subscriptions');
  const router = useRouter();
  const { sortBy, sortOrder, handleSortChange, isPending } = useTableSort<SubscriptionSortField>(
    ROUTES.subscriptions,
  );
  const [editSubscription, setEditSubscription] = useState<Subscription | null>(null);
  const [deleteState, setDeleteState] = useState<Subscription | null>(null);
  const [archivingId, setArchivingId] = useState<number | null>(null);

  async function handleArchive(sub: Subscription) {
    setArchivingId(sub.id);
    try {
      await archiveSubscription(sub.id);
      toast.success(t('actions.archiveSuccess'));
      router.refresh();
    } catch {
      toast.error(t('actions.archiveError'));
    } finally {
      setArchivingId(null);
    }
  }

  async function handleUnarchive(sub: Subscription) {
    setArchivingId(sub.id);
    try {
      await unarchiveSubscription(sub.id);
      toast.success(t('actions.unarchiveSuccess'));
      router.refresh();
    } catch {
      toast.error(t('actions.unarchiveError'));
    } finally {
      setArchivingId(null);
    }
  }

  /*
   * The "Paid from X" line under a plan's payment method, or null when the plan draws no account.
   * The funding account qualifies the method rather than standing alone, so it reads as a second line
   * there instead of a mostly-empty column — and without it the link is write-only on the one entity
   * that spends it every month unprompted. Archived accounts resolve too (the page fetches them for
   * exactly this reason), so a plan pointing at one still says which.
   */
  function fundingLine(accountId: number | null) {
    const account = accounts?.find((a) => a.id === accountId);
    if (!account) return null;
    return (
      <span className="block text-paragraph-xs text-muted-foreground">
        {t('table.paidFrom', { account: account.name })}
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-y-4">
      <div className={isPending ? 'opacity-60 pointer-events-none transition-opacity' : ''}>
        <Table label={t('title')}>
          <TableHeader>
            <TableRow>
              <SortableTableHead
                label={t('table.name')}
                column="name"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
              />
              <SortableTableHead
                label={t('table.amount')}
                column="amount"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
              />
              <SortableTableHead
                label={t('table.billingCycle')}
                column="billing_cycle"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
              />
              <SortableTableHead
                label={t('table.nextBillingDate')}
                column="next_billing_date"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
              />
              <TableHead>{t('table.paymentMethod')}</TableHead>
              <TableHead className="w-28 text-center">{t('table.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {subscriptions.length === 0 ? (
              <TableEmptyRow
                colSpan={6}
                kind={emptyKind}
                icon={RefreshCw}
                title={t('table.emptyTitle')}
                description={t('table.emptyDescription')}
              />
            ) : (
              subscriptions.map((sub) => {
                const displayAmount = sub.convertedAmount ?? sub.amount;
                return (
                  <TableRow key={sub.id} className={!sub.isActive ? 'opacity-60' : undefined}>
                    <TableCell className="text-paragraph-sm-medium">{sub.name}</TableCell>
                    <TableCell className="text-paragraph-sm tabular-nums">
                      <MoneyFigure>
                        {fmt.amount(
                          displayAmount,
                          sub.convertedAmount ? activeCurrency : sub.currency,
                        )}
                        {sub.convertedAmount ? '' : ` ${sub.currency}`}
                      </MoneyFigure>
                    </TableCell>
                    <TableCell>{t(`billingCycles.${sub.billingCycle}`)}</TableCell>
                    <TableCell>{fmt.date(sub.nextBillingDate)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {sub.paymentMethod ? t(`paymentMethods.${sub.paymentMethod}`) : '—'}
                      {fundingLine(sub.defaultAccountId)}
                    </TableCell>
                    <TableCell className="text-center">
                      {!sub.isActive ? (
                        <div className="flex items-center justify-center gap-x-1">
                          <RowActionButton
                            key="unarchive"
                            icon={ArchiveRestore}
                            tooltip={t('actions.unarchive')}
                            onClick={() => handleUnarchive(sub)}
                            pending={archivingId === sub.id}
                          />
                          <RowActionButton
                            icon={Trash2}
                            tooltip={t('actions.delete')}
                            variant="destructive"
                            onClick={() => setDeleteState(sub)}
                          />
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-x-1">
                          <RowActionButton
                            icon={Pencil}
                            tooltip={t('actions.edit')}
                            onClick={() => setEditSubscription(sub)}
                          />
                          <RowActionButton
                            icon={Archive}
                            tooltip={t('actions.archive')}
                            variant="muted"
                            onClick={() => handleArchive(sub)}
                            pending={archivingId === sub.id}
                          />
                          <RowActionButton
                            icon={Trash2}
                            tooltip={t('actions.delete')}
                            variant="destructive"
                            onClick={() => setDeleteState(sub)}
                          />
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <SubscriptionFormDialog
        open={!!editSubscription}
        onOpenChange={(open) => {
          if (!open) setEditSubscription(null);
        }}
        subscription={editSubscription ?? undefined}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        creditCards={creditCards}
        accounts={accounts}
        onSuccess={() => router.refresh()}
      />

      <SubscriptionDeleteDialog
        open={!!deleteState}
        onOpenChange={(open) => {
          if (!open) setDeleteState(null);
        }}
        subscription={deleteState}
        onSuccess={() => router.refresh()}
      />
    </div>
  );
}
