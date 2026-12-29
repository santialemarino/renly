'use client';

import { useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@repo/ui/components';
import { deleteTransfer, fetchAccountTransfers } from '@/app/(protected)/accounts/account-actions';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { PagedListLoadError } from '@/components/paged-list-load-error';
import { RowActionButton } from '@/components/row-action-button';
import { SignedAmountCell } from '@/components/signed-amount-cell';
import { TablePagination } from '@/components/table-pagination';
import { TruncatingTooltip } from '@/components/truncating-tooltip';
import type { Account } from '@/lib/api/accounts';
import type { Transfer } from '@/lib/api/transfers';
import { ANIMATION_DEFAULT, ANIMATION_FAST } from '@/lib/constants/animations';
import { EXPANDED_PANEL_CLASS } from '@/lib/constants/tables';
import { useExpandablePagedList } from '@/lib/hooks/use-expandable-paged-list';
import { useFormatters } from '@/lib/i18n/formatters';

interface AccountTransfersSectionProps {
  account: Account;
  expanded: boolean;
  colSpan: number;
  // Bumped by the parent after a transfer lands, so an already-loaded row re-reads its list.
  reloadToken: number;
  onTransfer: () => void;
  onChanged: () => void;
}

export function AccountTransfersSection({
  account,
  expanded,
  colSpan,
  reloadToken,
  onTransfer,
  onChanged,
}: AccountTransfersSectionProps) {
  const fmt = useFormatters();
  const t = useTranslations('accounts.transfers');

  const {
    items: transfers,
    total,
    pageSize,
    page,
    loading,
    failed,
    retry,
    goToPage,
    listRef,
  } = useExpandablePagedList({
    expanded,
    reloadToken,
    fetchPage: (requestedPage: number) => fetchAccountTransfers(account.id, requestedPage),
  });
  const [deleteTarget, setDeleteTarget] = useState<Transfer | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const result = await deleteTransfer(deleteTarget.id);
      if (!result.ok) {
        toast.error(result.error || t('delete.error'));
        return;
      }
      toast.success(t('delete.success'));
      setDeleteTarget(null);
      onChanged();
    } catch {
      toast.error(t('delete.error'));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <AnimatePresence>
      {expanded && (
        <TableRow>
          <TableCell colSpan={colSpan} className="p-0 whitespace-normal">
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: ANIMATION_DEFAULT, ease: 'easeInOut' }}
              className={EXPANDED_PANEL_CLASS}
            >
              <div className="px-4 md:px-8 py-4 bg-muted/30">
                <div className="flex items-start justify-between gap-x-4">
                  <div className="flex flex-col gap-y-0.5">
                    <span className="text-paragraph-sm-medium">{t('title')}</span>
                    <span className="text-paragraph-xs text-muted-foreground">{t('subtitle')}</span>
                  </div>
                  {/* Archived accounts are read-only here, matching their hidden row action. */}
                  {account.isActive && (
                    <Button variant="outline" size="sm" onClick={onTransfer}>
                      {t('transferButton')}
                    </Button>
                  )}
                </div>

                {/* Where focus waits while a retry or a page change swaps these lines (see the hook). */}
                <div
                  ref={listRef}
                  role="group"
                  aria-label={t('title')}
                  tabIndex={-1}
                  className="outline-none"
                >
                  <AnimatePresence mode="wait">
                    {loading ? (
                      <motion.p
                        key="loading"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: ANIMATION_FAST }}
                        className="mt-3 text-paragraph-sm text-muted-foreground"
                      >
                        {t('loading')}
                      </motion.p>
                    ) : failed ? (
                      <PagedListLoadError key="error" onRetry={retry} className="mt-3" />
                    ) : total === 0 ? (
                      <motion.div
                        key="empty"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: ANIMATION_FAST }}
                        className="mt-3"
                      >
                        <EmptyState size="inline" icon={ArrowLeftRight} title={t('empty')} />
                      </motion.div>
                    ) : (
                      <motion.div
                        key="table"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: ANIMATION_FAST }}
                        className="mt-3"
                      >
                        <Table label={t('title')}>
                          <TableHeader>
                            <TableRow>
                              <TableHead>{t('table.date')}</TableHead>
                              <TableHead>{t('table.direction')}</TableHead>
                              <TableHead className="text-right">{t('table.amount')}</TableHead>
                              <TableHead>{t('table.notes')}</TableHead>
                              <TableHead className="w-16 text-center">
                                {t('table.actions')}
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {transfers.map((transfer) => {
                              const outgoing = transfer.fromAccountId === account.id;
                              // The counterpart is whichever leg isn't this account — the row is read
                              // from this account's point of view, so it shows where money went or
                              // came from, not both names.
                              const counterpart = outgoing
                                ? transfer.toAccountName
                                : transfer.fromAccountName;
                              const amount = outgoing ? transfer.fromAmount : transfer.toAmount;
                              const currency = outgoing
                                ? transfer.fromCurrency
                                : transfer.toCurrency;
                              const crossCurrency = transfer.fromCurrency !== transfer.toCurrency;
                              return (
                                <TableRow key={transfer.id}>
                                  <TableCell className="text-paragraph-sm-medium">
                                    {fmt.date(transfer.date)}
                                  </TableCell>
                                  <TableCell>
                                    <span className="flex items-center gap-x-1.5 text-paragraph-sm">
                                      {outgoing ? (
                                        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
                                      ) : (
                                        <ArrowDownLeft className="size-4 shrink-0 text-muted-foreground" />
                                      )}
                                      {outgoing
                                        ? t('table.sentTo', { account: counterpart })
                                        : t('table.receivedFrom', { account: counterpart })}
                                    </span>
                                  </TableCell>
                                  <TableCell className="text-right">
                                    <SignedAmountCell
                                      amount={amount}
                                      currency={currency}
                                      outgoing={outgoing}
                                      /* Both sides are shown only when they differ — that pair IS the
                                       record of the rate, and one derived number can't read
                                       correctly for both buying and selling. */
                                      subLine={
                                        crossCurrency &&
                                        t('table.crossCurrency', {
                                          from: `${fmt.amount(transfer.fromAmount, transfer.fromCurrency)} ${transfer.fromCurrency}`,
                                          to: `${fmt.amount(transfer.toAmount, transfer.toCurrency)} ${transfer.toCurrency}`,
                                        })
                                      }
                                    />
                                  </TableCell>
                                  <TableCell className="text-paragraph-sm text-muted-foreground">
                                    <TruncatingTooltip
                                      text={transfer.notes ?? '—'}
                                      className="block max-w-48"
                                    />
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <RowActionButton
                                      icon={Trash2}
                                      tooltip={t('delete.tooltip')}
                                      variant="destructive"
                                      onClick={() => setDeleteTarget(transfer)}
                                    />
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                        {total > 0 && (
                          <TablePagination
                            page={page}
                            totalPages={Math.max(1, Math.ceil(total / pageSize))}
                            totalLabel={t('table.total', { total })}
                            onPageChange={goToPage}
                          />
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
          </TableCell>
        </TableRow>
      )}

      <ConfirmDialog
        key="transfer-delete"
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        entity={deleteTarget}
        title={t('delete.title')}
        description={(transfer) =>
          t('delete.confirm', {
            amount: `${fmt.amount(transfer.fromAmount, transfer.fromCurrency)} ${transfer.fromCurrency}`,
            from: transfer.fromAccountName,
            to: transfer.toAccountName,
          })
        }
        onConfirm={handleDelete}
        loading={deleting}
        loadingLabel={t('delete.deleting')}
        confirmLabel={t('delete.confirmButton')}
        cancelLabel={t('delete.cancel')}
      />
    </AnimatePresence>
  );
}
