'use client';

import { useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@repo/ui/components';
import {
  fetchAccountComputedBalance,
  reconcileAccount,
} from '@/app/(protected)/accounts/account-actions';
import {
  buildAccountReconcileFormSchema,
  type AccountReconcileFormValues,
} from '@/app/(protected)/accounts/account-reconcile-form-schema';
import { DatePickerInput } from '@/components/date-picker-input';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import { LocaleAmountInput } from '@/components/locale-amount-input';
import { MoneyFigure } from '@/components/money-figure';
import { StyledHint } from '@/components/styled-hint';
import { DesignSlot } from '@/designs/design-slot';
import { useReconcileMoment } from '@/designs/use-reconcile-moment';
import type { ReconciliationBearer } from '@/lib/api/account-reconciliations';
import type { Account } from '@/lib/api/accounts';
import { useFormatters } from '@/lib/i18n/formatters';
import { todayInTimezone } from '@/lib/utils/dates';

interface AccountReconcileDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: Account | null;
  // The user's settings timezone — the same zone the API's future-date guard resolves "today" in, so
  // the pre-filled default can never be a date the API rejects.
  timeZone?: string;
  onSuccess: () => void;
}

export function AccountReconcileDialog({
  open,
  onOpenChange,
  account,
  timeZone,
  onSuccess,
}: AccountReconcileDialogProps) {
  const fmt = useFormatters();
  const t = useTranslations('accounts.reconciliations');
  const tForm = useTranslations('accounts.form');
  const tCommon = useTranslations('common');

  const schema = useMemo(
    () => buildAccountReconcileFormSchema(tCommon('form.errors.required')),
    [tCommon],
  );

  const form = useForm<AccountReconcileFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { asOfDate: '', statementBalance: '' },
  });

  const [computedBalance, setComputedBalance] = useState<string | null>(null);
  // Who the difference would divide between on a pot's account, largest share first. Always empty on a
  // private one, which is what keeps a solo user's dialog exactly as it was.
  const [bearers, setBearers] = useState<ReconciliationBearer[]>([]);
  // Whether the picked date already carries a reconciliation. Saving replaces it, adjustment included,
  // so the dialog says so before the user overwrites a figure they entered earlier. It travels with the
  // balance rather than being derived from the history list: the balance above ALREADY excludes that
  // row's adjustment, and the two coming from one response is what stops the warning and the figure it
  // warns about from describing different states.
  const [replacesExisting, setReplacesExisting] = useState(false);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const moment = useReconcileMoment(open, onOpenChange);

  const asOfDate = useWatch({ control: form.control, name: 'asOfDate' });
  const statementBalanceRaw = useWatch({ control: form.control, name: 'statementBalance' });

  const today = todayInTimezone(timeZone);
  /*
   * The picker offers exactly the range the API accepts, so a rejected date is unreachable rather
   * than reported after the fact: not in the future, not before the account opened, and not before
   * its latest reconciliation (an older one would post underneath the newer, skewing it). ISO
   * date strings compare lexicographically, so `>` is a real date comparison here.
   */
  const earliestDate =
    account?.lastReconciledDate && account.lastReconciledDate > account.openingDate
      ? account.lastReconciledDate
      : account?.openingDate;

  /*
   * Re-seed on open: the date defaults to today, which is the overwhelmingly common case. The
   * previously-loaded balance is cleared too — without that, reopening for a different account
   * would render the previous account's balance until the refetch resolves.
   */
  useEffect(() => {
    if (open) {
      form.reset({ asOfDate: today, statementBalance: '' });
      setComputedBalance(null);
      setBearers([]);
      setReplacesExisting(false);
      setSubmitError(null);
    }
    // `today` is intentionally not a dep: it changes identity on every render but only matters at open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form]);

  // Drop a server-side date rejection as soon as either field moves, so it can't linger against a
  // value the user has already corrected.
  useEffect(() => {
    setSubmitError(null);
  }, [asOfDate, statementBalanceRaw]);

  // The balance being trued up depends on the chosen date, so re-read it whenever that date moves.
  useEffect(() => {
    if (!open || !account || !asOfDate) return;
    let cancelled = false;
    setLoadingBalance(true);
    fetchAccountComputedBalance(account.id, asOfDate)
      .then((preview) => {
        if (cancelled) return;
        setComputedBalance(preview.balance);
        setBearers(preview.bearers);
        setReplacesExisting(preview.replacesExisting);
      })
      .catch(() => {
        if (cancelled) return;
        setComputedBalance(null);
        setBearers([]);
        setReplacesExisting(false);
      })
      .finally(() => {
        if (!cancelled) setLoadingBalance(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, account, asOfDate]);

  // Live preview: the gap and which side it lands on. Positive means the account really holds more
  // than Renly knew, so the adjustment is an income (the mirror of the card side's convention).
  const computed = computedBalance !== null ? Number(computedBalance) : 0;
  const entered = Number(statementBalanceRaw || '0');
  const diff = Number.isFinite(entered) ? entered - computed : 0;
  const diffSide: 'income' | 'expense' | 'zero' =
    diff > 0 ? 'income' : diff < 0 ? 'expense' : 'zero';
  const showPreview =
    computedBalance !== null &&
    !loadingBalance &&
    statementBalanceRaw !== '' &&
    Number.isFinite(entered);

  async function onSubmit(values: AccountReconcileFormValues) {
    if (!account) return;
    setSubmitError(null);
    const result = await reconcileAccount(account.id, values);
    if (!result.ok) {
      setSubmitError(result.error || t('form.saveError'));
      return;
    }
    const { saved } = result;
    // The moment says it itself.
    if (!moment.isDrawn || !saved) {
      toast.success(replacesExisting ? t('form.replaceSuccess') : t('form.success'));
    }
    onSuccess();
    moment.finish(
      saved && {
        kind: 'account',
        accountName: account.name,
        currencyCode: account.currency,
        asOf: saved.asOfDate,
        before: saved.computedBalance,
        after: saved.statementBalance,
        difference: saved.difference,
      },
    );
  }

  if (!account) return null;

  if (moment.figures) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('form.title', { name: account.name })}</DialogTitle>
            <DialogDescription className="sr-only">{t('form.description')}</DialogDescription>
          </DialogHeader>
          <DesignSlot
            name="reconcileMoment"
            {...moment.figures}
            onDone={() => onOpenChange(false)}
          />
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('form.title', { name: account.name })}</DialogTitle>
          {/* The semantic description (not a bare <p>) so Radix wires aria-describedby. */}
          <DialogDescription className="text-paragraph-sm">
            {t('form.description')}
          </DialogDescription>
          {submitError && <StyledHint variant="warning">{submitError}</StyledHint>}
          {replacesExisting && !loadingBalance && (
            <StyledHint variant="info" testId="account-reconcile-replace-banner">
              {t('form.replaceBanner')}
            </StyledHint>
          )}
        </DialogHeader>

        <Form {...form}>
          <form
            id="account-reconcile-form"
            className="flex flex-col min-w-0 gap-y-4"
            onSubmit={form.handleSubmit(onSubmit)}
            noValidate
          >
            <FormField
              control={form.control}
              name="asOfDate"
              render={({ field }) => (
                <FormItem required>
                  <FormLabel>{t('form.asOfDate.label')}</FormLabel>
                  <FormControl>
                    <DatePickerInput
                      value={field.value || undefined}
                      onChange={field.onChange}
                      placeholder={t('form.asOfDate.placeholder')}
                      minDate={earliestDate}
                      maxDate={today}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="flex flex-col gap-y-1">
              <span className="text-paragraph-sm-medium">{t('form.computedBalance')}</span>
              <span
                className="text-paragraph tabular-nums"
                data-testid="account-reconcile-computed"
              >
                {loadingBalance || computedBalance === null ? (
                  <span className="text-muted-foreground">{t('form.computedBalanceLoading')}</span>
                ) : (
                  <>
                    <MoneyFigure>
                      {fmt.amount(computedBalance, account.currency)}{' '}
                      <span className="text-paragraph-xs text-muted-foreground">
                        {account.currency}
                      </span>
                    </MoneyFigure>
                  </>
                )}
              </span>
              <span className="text-paragraph-xs text-muted-foreground">
                {t('form.computedBalanceHint')}
              </span>
            </div>

            <FormField
              control={form.control}
              name="statementBalance"
              render={({ field }) => (
                <FormItem required>
                  <FormLabel>{t('form.realBalance.label')}</FormLabel>
                  <FormControl>
                    <LocaleAmountInput
                      {...field}
                      currency={account.currency}
                      placeholder={t('form.realBalance.placeholder')}
                      // A statement balance is a signed figure, not an amount — an overdrawn
                      // account really does read negative.
                      allowNegative
                      data-testid="account-reconcile-balance"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {showPreview && (
              <div className="flex flex-col gap-y-1 p-3 bg-muted/40 rounded-md">
                <span className="text-paragraph-xs-medium text-muted-foreground">
                  {t('form.difference')}
                </span>
                <MoneyFigure className="text-paragraph">
                  {diff === 0 ? '0' : fmt.amount(String(diff), account.currency)}{' '}
                  <span className="text-paragraph-xs text-muted-foreground">
                    {account.currency}
                  </span>
                </MoneyFigure>
                <span className="text-paragraph-xs text-muted-foreground">
                  {diffSide === 'income' &&
                    t('form.differenceIncomePreview', {
                      amount: fmt.amount(String(Math.abs(diff)), account.currency),
                      currency: account.currency,
                    })}
                  {diffSide === 'expense' &&
                    t('form.differenceExpensePreview', {
                      amount: fmt.amount(String(Math.abs(diff)), account.currency),
                      currency: account.currency,
                    })}
                  {diffSide === 'zero' && t('form.differenceZeroPreview')}
                </span>
                {/*
                 * Whose money this moves, stated before it moves. A shared account's difference is
                 * divided between the pot's owners in their ownership proportions, so the act reaches
                 * people who are not in the room — and a percentage is what can honestly be shown
                 * here, because the split's rounding remainder goes to the largest holder and a
                 * per-person figure computed in the browser would not match the row that gets written.
                 */}
                {bearers.length > 0 && diffSide !== 'zero' && (
                  <span className="text-paragraph-xs text-muted-foreground">
                    {t('form.differenceBearers', {
                      members: fmt.list(
                        bearers.map(
                          (bearer) =>
                            `${bearer.displayName} (${fmt.sharePct(Number(bearer.percentage))}%)`,
                        ),
                      ),
                    })}
                  </span>
                )}
              </div>
            )}
          </form>
        </Form>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tForm('cancel')}
          </Button>
          <Button
            brand
            type="submit"
            form="account-reconcile-form"
            disabled={form.formState.isSubmitting || loadingBalance}
            data-testid="account-reconcile-submit"
          >
            {form.formState.isSubmitting
              ? t('form.saveLoading')
              : replacesExisting
                ? t('form.replaceLabel')
                : t('form.saveLabel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
