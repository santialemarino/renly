'use client';

import { Fragment, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Landmark,
  Lock,
  Pencil,
  Scale,
  ScrollText,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { AccountDeleteDialog } from '@/app/(protected)/accounts/_components/account-delete-dialog';
import { AccountFormDialog } from '@/app/(protected)/accounts/_components/account-form-dialog';
import { AccountReconcileDialog } from '@/app/(protected)/accounts/_components/account-reconcile-dialog';
import { AccountReconciliationsSection } from '@/app/(protected)/accounts/_components/account-reconciliations-section';
import { AccountTransfersSection } from '@/app/(protected)/accounts/_components/account-transfers-section';
import { TransferFormDialog } from '@/app/(protected)/accounts/_components/transfer-form-dialog';
import { archiveAccount, unarchiveAccount } from '@/app/(protected)/accounts/account-actions';
import { MoneyFigure } from '@/components/money-figure';
import { RowActionButton } from '@/components/row-action-button';
import { RowLockedIndicator } from '@/components/row-locked-indicator';
import { SortableTableHead } from '@/components/sortable-table-head';
import { TableEmptyRow } from '@/components/table-empty-row';
import { TableSectionRow } from '@/components/table-section-row';
import { accountLedgerPath, ROUTES } from '@/config/routes';
import { DesignSlot } from '@/designs/design-slot';
import { accountProvenance } from '@/designs/provenance';
import type { Account, AccountSortField } from '@/lib/api/accounts';
import type { ListSection } from '@/lib/api/types';
import { useTableSort } from '@/lib/hooks/use-table-sort';
import { useFormatters } from '@/lib/i18n/formatters';
import { bySectionPot, sectionedRows } from '@/lib/list-scope';
import { todayInTimezone } from '@/lib/utils/dates';

const COLUMN_COUNT = 8;
/*
 * Columns shown from `md` up. Below it — a phone — a row is a small card: the name with the BALANCE
 * right under it (then the type and currency), and the actions beside it; the two dates wait for a
 * wider screen. Otherwise the table scrolled sideways at 390px with the balance and every action
 * off-screen. The balance goes under the name rather than in its own column because a nine-digit
 * balance beside a name and five actions does not fit a phone, and the name wraps — breaking a long
 * word if it must — rather than pushing the row wider.
 */
const WIDE_ONLY = 'hidden md:table-cell';

interface AccountsTableProps {
  accounts: Account[];
  // The list's scope sections, in row order. Empty when nothing is shared, which draws a flat table.
  sections: ListSection[];
  // Unfiltered, for the transfer dialog's pickers — the page's `accounts` is search/archive filtered.
  allAccounts: Account[];
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  firstRun?: boolean;
  // The user's settings timezone, so "today" in the reconcile dialog matches the API's date guards.
  timeZone?: string;
}

export function AccountsTable({
  accounts,
  sections,
  allAccounts,
  preferredCurrencies,
  supportedCurrencies,
  firstRun,
  timeZone,
}: AccountsTableProps) {
  const fmt = useFormatters();
  const t = useTranslations('accounts');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const { sortBy, sortOrder, handleSortChange, isPending } = useTableSort<AccountSortField>(
    ROUTES.accounts,
  );
  const [editAccount, setEditAccount] = useState<Account | null>(null);
  const [deleteState, setDeleteState] = useState<Account | null>(null);
  const [reconcileAccount, setReconcileAccount] = useState<Account | null>(null);
  const [transferAccount, setTransferAccount] = useState<Account | null>(null);
  const [archivingId, setArchivingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  // Bumped after a reconciliation lands so an already-open row re-reads its history.
  const [reloadToken, setReloadToken] = useState(0);

  async function handleArchive(account: Account) {
    setArchivingId(account.id);
    try {
      await archiveAccount(account.id);
      toast.success(t('actions.archiveSuccess'));
      router.refresh();
    } catch {
      toast.error(t('actions.archiveError'));
    } finally {
      setArchivingId(null);
    }
  }

  async function handleUnarchive(account: Account) {
    setArchivingId(account.id);
    try {
      await unarchiveAccount(account.id);
      toast.success(t('actions.unarchiveSuccess'));
      router.refresh();
    } catch {
      toast.error(t('actions.unarchiveError'));
    } finally {
      setArchivingId(null);
    }
  }

  const today = todayInTimezone(timeZone);
  const rendered = sectionedRows(accounts, sections, {
    rowKey: (account) => String(account.id),
    scopeKey: (account) => account.potId,
    sectionKey: bySectionPot,
  });
  // Write access is a property of the section, so a row reads it from there rather than carrying a
  // copy. A row with no section is the caller's own, which they may always change.
  const writableByPot = new Map(sections.map((section) => [section.potId, section.canWrite]));

  return (
    <div className="flex flex-col gap-y-4">
      <div className={isPending ? 'opacity-60 pointer-events-none transition-opacity' : ''}>
        <Table label={t('title')}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <span className="sr-only">{tCommon('expandRow.details')}</span>
              </TableHead>
              <SortableTableHead
                label={t('table.name')}
                column="name"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
              />
              <SortableTableHead
                label={t('table.type')}
                column="type"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
                className={WIDE_ONLY}
              />
              <SortableTableHead
                label={t('table.currency')}
                column="currency"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
                className={WIDE_ONLY}
              />
              <TableHead className={cn(WIDE_ONLY, 'text-right')}>{t('table.balance')}</TableHead>
              <SortableTableHead
                label={t('table.openingDate')}
                column="opening_date"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
                className={WIDE_ONLY}
              />
              <TableHead className={WIDE_ONLY}>{t('table.lastReconciled')}</TableHead>
              <TableHead className="md:w-44 text-center">{t('table.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.length === 0 ? (
              <TableEmptyRow
                colSpan={COLUMN_COUNT}
                firstRun={firstRun}
                icon={Landmark}
                title={t('table.emptyTitle')}
                description={t('table.emptyDescription')}
                plain={t('table.empty')}
              />
            ) : (
              rendered.map((entry) => {
                if (entry.kind === 'header') {
                  return (
                    <TableSectionRow
                      key={entry.key}
                      section={entry.section}
                      colSpan={COLUMN_COUNT}
                      countLabel={t('table.sectionCount', { count: entry.section.count })}
                    />
                  );
                }
                const a = entry.row;
                /*
                 * Every row expands now, shared ones included: a pot's account has a reconciliation
                 * history its co-owners are meant to read, and the panel below is that history.
                 *
                 * It opens ONE panel rather than two. The transfers panel is withheld from a shared
                 * row because `list_transfers` is still a private-only read — a transfer between two
                 * accounts of the same pot is legal and would not appear in it — so showing it would
                 * be an empty list asserting there are none. That gap is pre-existing and not this
                 * unit's to close; what matters here is not opening a panel that lies.
                 */
                const isShared = a.scope === 'shared';
                const canWrite = writableByPot.get(a.potId) ?? true;
                const isExpanded = expandedId === a.id;
                return (
                  <Fragment key={entry.key}>
                    <TableRow
                      className={cn('cursor-pointer', !a.isActive && 'opacity-60')}
                      onClick={() => setExpandedId(isExpanded ? null : a.id)}
                    >
                      <TableCell>
                        {/* The row still toggles on a click anywhere, but that is a mouse-only
                            affordance; this is the control a keyboard and a screen reader reach. */}
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-label={tCommon('expandRow.toggle', { name: a.name })}
                          onClick={(event) => {
                            event.stopPropagation();
                            setExpandedId(isExpanded ? null : a.id);
                          }}
                          className="group/row-expand flex size-6 items-center justify-center cursor-pointer outline-none"
                        >
                          <span className="grid group-focus-visible/row-expand:animate-focus-bump">
                            <ChevronRight
                              className={cn(
                                'size-4 transition-transform duration-200',
                                isExpanded && 'rotate-90',
                              )}
                            />
                          </span>
                        </button>
                      </TableCell>
                      <TableCell className="whitespace-normal wrap-anywhere md:whitespace-nowrap md:wrap-normal text-paragraph-sm-medium">
                        <DesignSlot
                          name="tableRowMark"
                          kind="account"
                          provenance={accountProvenance(a, today)}
                        />
                        {a.name}
                        {/* Below `md` the balance, type and currency columns are hidden; they ride
                            here, the balance first. */}
                        <span className="flex flex-col md:hidden">
                          <span className="text-paragraph-sm tabular-nums">
                            <MoneyFigure>{fmt.amount(a.balance, a.currency)}</MoneyFigure>
                          </span>
                          <span className="text-paragraph-xs text-muted-foreground">
                            {t(`types.${a.type}`)} · {a.currency}
                          </span>
                        </span>
                      </TableCell>
                      <TableCell className={cn(WIDE_ONLY, 'text-muted-foreground')}>
                        {t(`types.${a.type}`)}
                      </TableCell>
                      <TableCell className={cn(WIDE_ONLY, 'text-muted-foreground')}>
                        {a.currency}
                      </TableCell>
                      <TableCell
                        className={cn(WIDE_ONLY, 'text-right text-paragraph-sm tabular-nums')}
                      >
                        <MoneyFigure>{fmt.amount(a.balance, a.currency)}</MoneyFigure>
                      </TableCell>
                      <TableCell className={WIDE_ONLY}>{fmt.date(a.openingDate)}</TableCell>
                      <TableCell
                        className={cn(WIDE_ONLY, 'text-paragraph-sm text-muted-foreground')}
                      >
                        {a.lastReconciledDate
                          ? fmt.date(a.lastReconciledDate)
                          : t('table.neverReconciled')}
                      </TableCell>
                      <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                        {/* Below `md` the actions wrap into rows of three, so the column stays narrow
                            enough for the balance beside it to stay on screen. */}
                        <div className="grid grid-cols-3 md:flex items-center justify-items-center md:justify-center gap-1 md:gap-x-1">
                          {/* Shared by both states — an archived account's history is still worth
                              reading, and either state can be deleted. Only the middle differs. */}
                          <RowActionButton
                            icon={ScrollText}
                            tooltip={t('actions.viewLedger')}
                            href={accountLedgerPath(a.id)}
                          />
                          {/*
                           * Reconciling is offered in BOTH scopes and gated on its own predicate, not
                           * on write access: whoever may see a pot may correct drift on the money it
                           * holds, which is the same gate the equivalent manual act already carries.
                           * `canReconcile` is the API's own answer, so the row cannot offer something
                           * the endpoint would refuse — false on a pot nobody has divided, because the
                           * difference is split across owners and there are none on record.
                           *
                           * `isActive` stays a separate condition and stays client-side: the API has
                           * always accepted a reconciliation of an archived account and the row has
                           * always withheld it, in every scope.
                           *
                           * A shared account's editable half is gated on POT WRITE access instead,
                           * which is granted per (pot, member) and stated on the section. Deleting
                           * stays withheld from everyone: removing an account a pot holds changes the
                           * pot's value, so it belongs on the pot's page, beside the ownership it moves.
                           *
                           * The write gate wraps the ARCHIVE PAIR, active and archived alike. Nesting
                           * it inside the active branch alone is the shape this started as, and it left
                           * an archived shared account offering Unarchive to anybody with the lock that
                           * explains the absence nowhere on the row — a write, ungated.
                           */}
                          {a.canReconcile && a.isActive && (
                            <RowActionButton
                              icon={Scale}
                              tooltip={t('actions.reconcile')}
                              testId="account-reconcile"
                              onClick={() => setReconcileAccount(a)}
                            />
                          )}
                          {(!isShared || canWrite) && (
                            <>
                              {a.isActive ? (
                                <>
                                  <RowActionButton
                                    icon={Pencil}
                                    tooltip={t('actions.edit')}
                                    onClick={() => setEditAccount(a)}
                                  />
                                  <RowActionButton
                                    icon={Archive}
                                    tooltip={t('actions.archive')}
                                    variant="muted"
                                    onClick={() => handleArchive(a)}
                                    disabled={archivingId === a.id}
                                  />
                                </>
                              ) : (
                                <RowActionButton
                                  icon={ArchiveRestore}
                                  tooltip={t('actions.unarchive')}
                                  onClick={() => handleUnarchive(a)}
                                  disabled={archivingId === a.id}
                                />
                              )}
                            </>
                          )}
                          {isShared ? (
                            <RowLockedIndicator
                              icon={Lock}
                              tooltip={tCommon(
                                canWrite
                                  ? 'lockedRow.sharedAccount'
                                  : 'lockedRow.sharedAccountReadOnly',
                              )}
                              label={tCommon(
                                canWrite
                                  ? 'lockedRow.sharedAccountLabel'
                                  : 'lockedRow.sharedAccountReadOnlyLabel',
                              )}
                            />
                          ) : (
                            <RowActionButton
                              icon={Trash2}
                              tooltip={t('actions.delete')}
                              variant="destructive"
                              testId="account-delete"
                              onClick={() => setDeleteState(a)}
                            />
                          )}
                        </div>
                      </TableCell>
                    </TableRow>

                    <AccountReconciliationsSection
                      key={`reconciliations-${a.id}`}
                      account={a}
                      expanded={isExpanded}
                      colSpan={COLUMN_COUNT}
                      reloadToken={reloadToken}
                      onReconcile={() => setReconcileAccount(a)}
                      onChanged={() => router.refresh()}
                    />

                    <AccountTransfersSection
                      key={`transfers-${a.id}`}
                      account={a}
                      expanded={isExpanded && !isShared}
                      colSpan={COLUMN_COUNT}
                      reloadToken={reloadToken}
                      onTransfer={() => setTransferAccount(a)}
                      onChanged={() => {
                        setReloadToken((token) => token + 1);
                        router.refresh();
                      }}
                    />
                  </Fragment>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <AccountFormDialog
        open={!!editAccount}
        onOpenChange={(open) => {
          if (!open) setEditAccount(null);
        }}
        account={editAccount ?? undefined}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        onSuccess={() => router.refresh()}
      />

      <AccountReconcileDialog
        open={!!reconcileAccount}
        onOpenChange={(open) => {
          if (!open) setReconcileAccount(null);
        }}
        account={reconcileAccount}
        timeZone={timeZone}
        onSuccess={() => {
          setReloadToken((token) => token + 1);
          router.refresh();
        }}
      />

      <TransferFormDialog
        open={!!transferAccount}
        onOpenChange={(open) => {
          if (!open) setTransferAccount(null);
        }}
        accounts={allAccounts}
        defaultFromAccountId={transferAccount?.id}
        timeZone={timeZone}
        onSuccess={() => {
          setReloadToken((token) => token + 1);
          router.refresh();
        }}
      />

      <AccountDeleteDialog
        open={!!deleteState}
        onOpenChange={(open) => {
          if (!open) setDeleteState(null);
        }}
        account={deleteState}
        onSuccess={() => router.refresh()}
      />
    </div>
  );
}
