'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { AnimatePresence, motion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import { useForm, useWatch } from 'react-hook-form';

import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
} from '@repo/ui/components';
import { CurrencyCombobox } from '@/app/(protected)/_components/currency-combobox';
import {
  createPaymentObligation,
  loadLatestPaymentObligation,
  updatePaymentObligation,
} from '@/app/(protected)/payment-obligations/payment-obligation-actions';
import {
  buildPaymentObligationFormSchema,
  type PaymentObligationFormValues,
} from '@/app/(protected)/payment-obligations/payment-obligation-form-schema';
import { AccountField } from '@/components/account-field';
import { DatePickerInput } from '@/components/date-picker-input';
import { EditConflictNotice } from '@/components/edit-conflict-notice';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import { FormCombobox } from '@/components/form-combobox';
import { LocaleAmountInput } from '@/components/locale-amount-input';
import { PaymentMethodFields } from '@/components/payment-method-fields';
import type { Account } from '@/lib/api/accounts';
import type { CreditCard } from '@/lib/api/credit-cards';
import type { PaymentObligation } from '@/lib/api/payment-obligations';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import { OBLIGATION_RECURRENCES } from '@/lib/constants/recurrences';
import { useEntityFormDialog } from '@/lib/hooks/use-entity-form-dialog';
import { sortExpenseCategoriesByLabel } from '@/lib/utils/categories';

// Form-internal sentinel for "no recurrence" — the API stores NULL, but a Select
// can't bind to undefined cleanly, so we round-trip through an empty string and
// strip it back to undefined in onSubmit.
const NONE_RECURRENCE = 'none';

interface PaymentObligationFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  obligation?: PaymentObligation;
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  creditCards?: CreditCard[];
  // Accounts the optional default funding account can be picked from.
  accounts?: Account[];
  onSuccess: () => void;
}

export function PaymentObligationFormDialog({
  open,
  onOpenChange,
  obligation,
  preferredCurrencies,
  supportedCurrencies,
  creditCards,
  accounts,
  onSuccess,
}: PaymentObligationFormDialogProps) {
  const locale = useLocale();
  const t = useTranslations('paymentObligations');
  const tCommon = useTranslations('common');
  const router = useRouter();

  const schema = useMemo(
    () => buildPaymentObligationFormSchema(tCommon('form.errors.required')),
    [tCommon],
  );

  const form = useForm<PaymentObligationFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      amount: '',
      currency: '',
      nextDueDate: '',
      recurrence: undefined,
      category: '',
      expenseCategory: undefined,
      paymentMethod: undefined,
      creditCardId: undefined,
      defaultAccountId: null,
      notes: '',
    },
  });

  const isEdit = !!obligation;
  const watchedCurrency = useWatch({ control: form.control, name: 'currency' });
  const watchedPaymentMethod = useWatch({ control: form.control, name: 'paymentMethod' });

  const sortedExpenseCategories = sortExpenseCategoriesByLabel((key) => tCommon(key), locale);

  const { submitWithLifecycle, current, editConflict } = useEntityFormDialog({
    open,
    onOpenChange,
    form,
    entity: obligation,
    toValues: (o) => ({
      name: o?.name ?? '',
      amount: o?.amount ? String(Number(o.amount)) : '',
      currency: o?.currency ?? '',
      nextDueDate: o?.nextDueDate ?? '',
      recurrence: (o?.recurrence ?? undefined) as PaymentObligationFormValues['recurrence'],
      category: o?.category ?? '',
      expenseCategory: (o?.expenseCategory ??
        undefined) as PaymentObligationFormValues['expenseCategory'],
      paymentMethod: (o?.paymentMethod ??
        undefined) as PaymentObligationFormValues['paymentMethod'],
      creditCardId: o?.creditCardId ?? undefined,
      defaultAccountId: o?.defaultAccountId ?? null,
      notes: o?.notes ?? '',
    }),
    onSuccess,
    loadLatest: (o) => loadLatestPaymentObligation(o.id),
    onEditConflict: () => router.refresh(),
  });

  async function onSubmit(values: PaymentObligationFormValues) {
    await submitWithLifecycle(
      () =>
        current
          ? updatePaymentObligation(current.id, values, current.updatedAt)
          : createPaymentObligation(values),
      t(isEdit ? 'form.updateSuccess' : 'form.createSuccess'),
      t('form.saveError'),
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* No DialogDescription: the title names the record and the operation, and every
          field below carries its own label, so a description would only restate the title.
          Saying so explicitly is Radix's own opt-out; omitting it warns in the console. */}
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{isEdit ? t('form.titleEdit') : t('form.titleCreate')}</DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form
            id="payment-obligation-form"
            className="flex flex-col min-w-0 gap-y-4"
            onSubmit={form.handleSubmit(onSubmit)}
            noValidate
          >
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem required>
                  <FormLabel>{t('form.name.label')}</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder={t('form.name.placeholder')} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="flex min-w-0 items-start gap-x-3">
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem required className="flex-1">
                    <FormLabel>{t('form.amount.label')}</FormLabel>
                    <FormControl>
                      <LocaleAmountInput
                        {...field}
                        currency={watchedCurrency || undefined}
                        placeholder={t('form.amount.placeholder')}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="currency"
                render={({ field }) => (
                  <FormItem required className="flex-1 min-w-0">
                    <FormLabel>{t('form.currency.label')}</FormLabel>
                    <FormControl>
                      <CurrencyCombobox
                        compact
                        value={field.value || null}
                        exclude={[]}
                        preferredCurrencies={preferredCurrencies}
                        codes={supportedCurrencies}
                        placeholder={t('form.currency.placeholder')}
                        searchPlaceholder={t('form.currency.searchPlaceholder')}
                        noResults={t('form.currency.noResults')}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="flex min-w-0 items-start gap-x-3">
              <FormField
                control={form.control}
                name="nextDueDate"
                render={({ field }) => (
                  <FormItem required className="flex-1">
                    <FormLabel>{t('form.dueDate.label')}</FormLabel>
                    <FormControl>
                      <DatePickerInput
                        value={field.value || undefined}
                        onChange={field.onChange}
                        placeholder={t('form.dueDate.placeholder')}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="recurrence"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormLabel>{t('form.recurrence.label')}</FormLabel>
                    <FormControl>
                      <FormCombobox
                        value={field.value ?? NONE_RECURRENCE}
                        onValueChange={(v) =>
                          field.onChange(
                            v === NONE_RECURRENCE
                              ? undefined
                              : (v as PaymentObligationFormValues['recurrence']),
                          )
                        }
                        placeholder={t('form.recurrence.placeholder')}
                        options={[
                          { value: NONE_RECURRENCE, label: t('recurrences.oneOff') },
                          ...OBLIGATION_RECURRENCES.map((r) => ({
                            value: r,
                            label: t(`recurrences.${r}`),
                          })),
                        ]}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="flex min-w-0 items-start gap-x-3">
              <FormField
                control={form.control}
                name="category"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormLabel>{t('form.category.label')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder={t('form.category.placeholder')} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="expenseCategory"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormLabel>{t('form.expenseCategory.label')}</FormLabel>
                    <FormControl>
                      <FormCombobox
                        value={field.value ?? ''}
                        onValueChange={(v) =>
                          field.onChange(v as PaymentObligationFormValues['expenseCategory'])
                        }
                        placeholder={t('form.expenseCategory.placeholder')}
                        options={sortedExpenseCategories.map((cat) => ({
                          value: cat,
                          label: tCommon(`categories.${cat}`),
                        }))}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <PaymentMethodFields
              control={form.control}
              setValue={form.setValue}
              creditCards={creditCards}
              preferredCurrencies={preferredCurrencies}
              supportedCurrencies={supportedCurrencies}
            />

            {/* Obligations are not auto-emitted, so this default is honoured by Mark Paid: it pre-fills
                the "Paid from" on the expense that flow creates. */}
            {/* Height-reveal on the same trigger PaymentMethodFields' card row uses, so the two
                conditional rows in this form animate alike instead of one snapping. */}
            <AnimatePresence initial={false}>
              {watchedPaymentMethod !== 'credit_card' && (
                <motion.div
                  key="default-account"
                  initial={{ opacity: 0, height: 0, overflow: 'hidden' }}
                  animate={{ opacity: 1, height: 'auto', overflow: 'visible' }}
                  exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                  transition={{ duration: ANIMATION_DEFAULT }}
                >
                  <AccountField
                    control={form.control}
                    setValue={form.setValue}
                    accounts={accounts ?? []}
                    currency={watchedCurrency || undefined}
                    label={t('form.defaultAccount.label')}
                    hint={t('form.defaultAccount.hint')}
                    name="defaultAccountId"
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('form.notes.label')}</FormLabel>
                  <FormControl>
                    <Textarea {...field} placeholder={t('form.notes.placeholder')} rows={2} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>

        <AnimatePresence initial={false}>
          {editConflict && <EditConflictNotice key="edit-conflict" conflict={editConflict} />}
        </AnimatePresence>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('form.cancel')}
          </Button>
          <Button
            brand
            type="submit"
            form="payment-obligation-form"
            disabled={form.formState.isSubmitting}
          >
            {form.formState.isSubmitting ? t('form.cta.loading') : t('form.cta.label')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
