'use client';

import { Fragment, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  CreditCard as CreditCardIcon,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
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
import { cn } from '@repo/ui/lib';
import { CreditCardFormDialog } from '@/app/(protected)/_components/credit-card-form-dialog';
import { CreditCardArchiveDialog } from '@/app/(protected)/credit-cards/_components/credit-card-archive-dialog';
import { CreditCardDeleteDialog } from '@/app/(protected)/credit-cards/_components/credit-card-delete-dialog';
import { CreditCardReconciliationsSection } from '@/app/(protected)/credit-cards/_components/credit-card-reconciliations-section';
import { SettlementDeleteDialog } from '@/app/(protected)/credit-cards/_components/settlement-delete-dialog';
import { SettlementFormDialog } from '@/app/(protected)/credit-cards/_components/settlement-form-dialog';
import {
  fetchSettlements,
  unarchiveCreditCard,
} from '@/app/(protected)/credit-cards/credit-card-actions';
import { MoneyFigure } from '@/components/money-figure';
import { PagedListLoadError } from '@/components/paged-list-load-error';
import { RowActionButton } from '@/components/row-action-button';
import { SortableTableHead } from '@/components/sortable-table-head';
import { TableEmptyRow } from '@/components/table-empty-row';
import { TablePagination } from '@/components/table-pagination';
import { TruncatingTooltip } from '@/components/truncating-tooltip';
import { ROUTES } from '@/config/routes';
import { DesignSlot } from '@/designs/design-slot';
import { UNKNOWN_PROVENANCE } from '@/designs/provenance';
import type { Account } from '@/lib/api/accounts';
import type { CardSettlement, CreditCard, CreditCardSortField } from '@/lib/api/credit-cards';
import { ANIMATION_DEFAULT, ANIMATION_FAST } from '@/lib/constants/animations';
import { EXPANDED_PANEL_CLASS } from '@/lib/constants/tables';
import { useExpandablePagedList } from '@/lib/hooks/use-expandable-paged-list';
import { useTableSort } from '@/lib/hooks/use-table-sort';
import { useFormatters } from '@/lib/i18n/formatters';

/*
 * Columns shown from `md` up. Below it — a phone — the row keeps the name and the actions, with the
 * BALANCE under the name and the days and the currency under that: the accounts table's shape at that
 * width, so the two money lists read alike. The name wraps (breaking a long word if it must) rather
 * than pushing the row wider. Otherwise the table scrolled sideways at 390px with the balance off-screen.
 */
const WIDE_ONLY = 'hidden md:table-cell';

interface CardBalancesProps {
  card: CreditCard;
}

// A card's balance, one line per currency bucket: in its own column from `md` up, under the name below.
function CardBalances({ card }: CardBalancesProps) {
  const fmt = useFormatters();
  return (
    <div className="flex flex-col gap-y-0.5 text-paragraph-sm tabular-nums">
      {card.balances.map((bucket) => (
        <span key={bucket.currency} className="flex items-baseline gap-x-1.5">
          <MoneyFigure className="flex items-baseline gap-x-1.5">
            {fmt.amount(bucket.balance, bucket.currency)}
            <span className="text-paragraph-xs text-muted-foreground">{bucket.currency}</span>
          </MoneyFigure>
        </span>
      ))}
    </div>
  );
}

interface SettlementsSectionProps {
  cardId: number;
  bucketCurrencies: string[];
  accounts?: Account[];
  // The card's optional funding account, pre-filled as the settlement's "Paid from".
  defaultAccountId: number | null;
  // The latest stored USD_ARS_OFICIAL rate and its date, for the settlement dialog's estimate only.
  oficialRate: number | null;
  oficialRateDate: string | null;
  expanded: boolean;
}

function SettlementsSection({
  cardId,
  bucketCurrencies,
  accounts,
  defaultAccountId,
  oficialRate,
  oficialRateDate,
  expanded,
}: SettlementsSectionProps) {
  const fmt = useFormatters();
  const t = useTranslations('creditCards');
  const router = useRouter();
  const {
    items: settlements,
    total,
    pageSize,
    page,
    setPage,
    loading,
    failed,
    invalidate,
    retry,
    goToPage,
    listRef,
  } = useExpandablePagedList({
    expanded,
    fetchPage: (requestedPage: number) => fetchSettlements(cardId, requestedPage),
  });
  const [addOpen, setAddOpen] = useState(false);
  const [deleteSettlementState, setDeleteSettlementState] = useState<CardSettlement | null>(null);

  return (
    <AnimatePresence>
      {expanded && (
        <TableRow>
          <TableCell colSpan={7} className="p-0 whitespace-normal">
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: ANIMATION_DEFAULT, ease: 'easeInOut' }}
              className={EXPANDED_PANEL_CLASS}
            >
              <div className="px-4 md:px-8 py-4 bg-muted/30">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-paragraph-sm-medium">{t('settlements.title')}</span>
                  <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
                    <Plus className="size-3.5" />
                    {t('settlements.add')}
                  </Button>
                </div>

                {/* Where focus waits while a retry or a page change swaps these lines (see the hook). */}
                <div
                  ref={listRef}
                  role="group"
                  aria-label={t('settlements.title')}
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
                        className="text-paragraph-sm text-muted-foreground"
                      >
                        {t('settlements.loading')}
                      </motion.p>
                    ) : failed ? (
                      <PagedListLoadError key="error" onRetry={retry} />
                    ) : total === 0 ? (
                      <motion.p
                        key="empty"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: ANIMATION_FAST }}
                        className="text-paragraph-sm text-muted-foreground"
                      >
                        {t('settlements.empty')}
                      </motion.p>
                    ) : (
                      <motion.div
                        key="table"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: ANIMATION_FAST }}
                      >
                        <Table label={t('settlements.title')}>
                          <TableHeader>
                            <TableRow>
                              <TableHead>{t('settlements.table.date')}</TableHead>
                              <TableHead>{t('settlements.table.amount')}</TableHead>
                              <TableHead>{t('settlements.table.currency')}</TableHead>
                              <TableHead>{t('settlements.table.account')}</TableHead>
                              <TableHead>{t('settlements.table.notes')}</TableHead>
                              <TableHead className="w-12 text-center">
                                {t('table.actions')}
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {settlements.map((s) => (
                              <TableRow key={s.id}>
                                <TableCell>{fmt.date(s.date)}</TableCell>
                                {/* The CARD leg — what this payment cleared off the bucket — stays the
                                  headline, because that is what this table is about. When the funding
                                  account was in another currency, what actually left it rides
                                  underneath: the two amounts together ARE the rate record, and neither
                                  alone says what happened. Deliberately not SignedAmountCell: every row
                                  here is a payment, so a sign would carry no information and would
                                  restyle a shipped column. */}
                                <TableCell className="text-paragraph-sm tabular-nums">
                                  {/* The headline carries its own code ONLY when a second, differently
                                    denominated figure sits under it. Uncoded (the Currency column names
                                    it) the two lines read as one currency — "100" over "130.000 ARS" —
                                    which is exactly the misreading the two-leg model exists to prevent. */}
                                  {s.accountAmount && s.accountCurrency ? (
                                    <MoneyFigure>{`${fmt.amount(s.amount, s.currency)} ${s.currency}`}</MoneyFigure>
                                  ) : (
                                    <MoneyFigure>{fmt.amount(s.amount, s.currency)}</MoneyFigure>
                                  )}
                                  {s.accountAmount && s.accountCurrency && (
                                    <span className="block text-paragraph-xs text-muted-foreground">
                                      {t('settlements.table.paidWith', {
                                        amount: `${fmt.amount(s.accountAmount, s.accountCurrency)} ${s.accountCurrency}`,
                                      })}
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell>{s.currency}</TableCell>
                                {/* Names the account the bill was paid from, so a mis-picked link is
                                  visible instead of write-only. An em dash means the settlement was
                                  recorded without one: the card debt dropped and no cash was
                                  recorded leaving. */}
                                <TableCell className="text-muted-foreground">
                                  <TruncatingTooltip
                                    text={s.accountName ?? '—'}
                                    className="block max-w-40"
                                  />
                                </TableCell>
                                <TableCell className="text-muted-foreground">
                                  <TruncatingTooltip
                                    text={s.notes ?? '—'}
                                    className="block max-w-48"
                                  />
                                </TableCell>
                                <TableCell>
                                  <RowActionButton
                                    icon={Trash2}
                                    tooltip={t('settlements.deleteTooltip')}
                                    variant="destructive"
                                    className="size-7"
                                    iconClassName="size-3.5"
                                    onClick={() => setDeleteSettlementState(s)}
                                  />
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                        <TablePagination
                          page={page}
                          totalPages={Math.max(1, Math.ceil(total / pageSize))}
                          totalLabel={t('settlements.table.total', { total })}
                          onPageChange={goToPage}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <SettlementFormDialog
                  open={addOpen}
                  onOpenChange={setAddOpen}
                  cardId={cardId}
                  bucketCurrencies={bucketCurrencies}
                  accounts={accounts}
                  defaultAccountId={defaultAccountId}
                  oficialRate={oficialRate}
                  oficialRateDate={oficialRateDate}
                  onSuccess={() => {
                    // Back to page 1: the list is newest-first, so the row just recorded is there and
                    // nowhere else. Staying put redraws the current page identically and the user is
                    // told it saved while seeing no sign of it.
                    //
                    // The cache is invalidated rather than a load started here, so the panel's own
                    // effect fetches page 1 once — not the page being left, which could land after it.
                    setPage(1);
                    invalidate();
                    router.refresh();
                  }}
                />

                <SettlementDeleteDialog
                  open={!!deleteSettlementState}
                  onOpenChange={(open) => {
                    if (!open) setDeleteSettlementState(null);
                  }}
                  cardId={cardId}
                  settlement={deleteSettlementState}
                  onSuccess={() => {
                    // A delete stays on the page the reader is looking at; only the rows change.
                    invalidate();
                    router.refresh();
                  }}
                />

                <div className="mt-6 pt-6 border-t border-border">
                  <CreditCardReconciliationsSection
                    cardId={cardId}
                    bucketCurrencies={bucketCurrencies}
                    expanded={expanded}
                  />
                </div>
              </div>
            </motion.div>
          </TableCell>
        </TableRow>
      )}
    </AnimatePresence>
  );
}

interface CreditCardsTableProps {
  cards: CreditCard[];
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  accounts?: Account[];
  // The latest stored USD_ARS_OFICIAL rate and the date it is for, passed down to the settlement
  // dialog's cross-currency estimate. The date is what stops the estimate claiming to be "today's".
  oficialRate: number | null;
  oficialRateDate: string | null;
  firstRun?: boolean;
}

export function CreditCardsTable({
  cards,
  preferredCurrencies,
  supportedCurrencies,
  accounts,
  oficialRate,
  oficialRateDate,
  firstRun,
}: CreditCardsTableProps) {
  const t = useTranslations('creditCards');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const { sortBy, sortOrder, handleSortChange, isPending } = useTableSort<CreditCardSortField>(
    ROUTES.creditCards,
  );
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [editCard, setEditCard] = useState<CreditCard | null>(null);
  const [archiveCard, setArchiveCard] = useState<CreditCard | null>(null);
  const [deleteCardState, setDeleteCardState] = useState<CreditCard | null>(null);
  const [unarchiving, setUnarchiving] = useState<number | null>(null);

  async function handleUnarchive(card: CreditCard) {
    setUnarchiving(card.id);
    try {
      await unarchiveCreditCard(card.id);
      toast.success(t('actions.unarchiveSuccess'));
      router.refresh();
    } catch {
      toast.error(t('actions.unarchiveError'));
    } finally {
      setUnarchiving(null);
    }
  }

  return (
    <div className="flex flex-col gap-y-4">
      <div className={isPending ? 'opacity-60 pointer-events-none transition-opacity' : ''}>
        <Table label={t('title')}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-6">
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
                label={t('table.closingDay')}
                column="closing_day"
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSort={handleSortChange}
                className={WIDE_ONLY}
              />
              <SortableTableHead
                label={t('table.dueDay')}
                column="due_day"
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
              <TableHead className={WIDE_ONLY}>{t('table.balance')}</TableHead>
              <TableHead className="w-20 text-center">{t('table.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cards.length === 0 ? (
              <TableEmptyRow
                colSpan={7}
                firstRun={firstRun}
                icon={CreditCardIcon}
                title={t('table.emptyTitle')}
                description={t('table.emptyDescription')}
                plain={t('table.empty')}
              />
            ) : (
              cards.map((card) => {
                const isExpanded = expandedId === card.id;
                return (
                  <Fragment key={card.id}>
                    {/* Archived rows dim, matching the accounts table — archiving is presentational
                        (the row keeps its balance and stays in net worth), so it reads as de-emphasis
                        rather than absence. */}
                    <TableRow
                      className={cn('cursor-pointer', !card.isActive && 'opacity-60')}
                      onClick={() => setExpandedId(isExpanded ? null : card.id)}
                    >
                      <TableCell>
                        {/* The row still toggles on a click anywhere, but that is a mouse-only
                            affordance; this is the control a keyboard and a screen reader reach. */}
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-label={tCommon('expandRow.toggle', { name: card.name })}
                          onClick={(event) => {
                            event.stopPropagation();
                            setExpandedId(isExpanded ? null : card.id);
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
                          kind="card"
                          provenance={UNKNOWN_PROVENANCE}
                        />
                        {card.name}
                        {/* Below `md` the balance, day and currency columns are hidden; they ride
                            here, the balance first, as on the accounts table. */}
                        <span className="flex flex-col md:hidden">
                          <CardBalances card={card} />
                          <span className="text-paragraph-xs text-muted-foreground">
                            {t('table.closingDay')} {card.closingDay} · {t('table.dueDay')}{' '}
                            {card.dueDay} · {card.currency}
                          </span>
                        </span>
                      </TableCell>
                      <TableCell className={WIDE_ONLY}>{card.closingDay}</TableCell>
                      <TableCell className={WIDE_ONLY}>{card.dueDay}</TableCell>
                      <TableCell className={WIDE_ONLY}>{card.currency}</TableCell>
                      <TableCell className={WIDE_ONLY}>
                        <CardBalances card={card} />
                      </TableCell>
                      <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                        {!card.isActive ? (
                          <div className="flex items-center justify-center">
                            <RowActionButton
                              icon={ArchiveRestore}
                              tooltip={t('actions.unarchive')}
                              onClick={() => handleUnarchive(card)}
                              disabled={unarchiving === card.id}
                            />
                          </div>
                        ) : (
                          <div className="flex items-center justify-center gap-x-1">
                            <RowActionButton
                              icon={Pencil}
                              tooltip={t('actions.edit')}
                              onClick={() => setEditCard(card)}
                            />
                            {card.hasExpenses ? (
                              <RowActionButton
                                icon={Archive}
                                tooltip={t('actions.archive')}
                                variant="muted"
                                onClick={() => setArchiveCard(card)}
                              />
                            ) : (
                              <RowActionButton
                                icon={Trash2}
                                tooltip={t('actions.delete')}
                                variant="destructive"
                                onClick={() => setDeleteCardState(card)}
                              />
                            )}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                    <SettlementsSection
                      key={`settlements-${card.id}`}
                      cardId={card.id}
                      bucketCurrencies={card.balances.map((b) => b.currency)}
                      accounts={accounts}
                      defaultAccountId={card.defaultAccountId}
                      oficialRate={oficialRate}
                      oficialRateDate={oficialRateDate}
                      expanded={isExpanded}
                    />
                  </Fragment>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <CreditCardFormDialog
        open={!!editCard}
        onOpenChange={(open) => {
          if (!open) setEditCard(null);
        }}
        card={editCard ?? undefined}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        accounts={accounts}
        onSuccess={() => router.refresh()}
      />

      <CreditCardArchiveDialog
        open={!!archiveCard}
        onOpenChange={(open) => {
          if (!open) setArchiveCard(null);
        }}
        card={archiveCard}
        onSuccess={() => router.refresh()}
      />

      <CreditCardDeleteDialog
        open={!!deleteCardState}
        onOpenChange={(open) => {
          if (!open) setDeleteCardState(null);
        }}
        card={deleteCardState}
        onSuccess={() => router.refresh()}
      />
    </div>
  );
}
