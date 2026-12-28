'use client';

import { useEffect, useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@repo/ui/components';
import { CurrencyCombobox } from '@/app/(protected)/_components/currency-combobox';
import {
  createInvestment,
  updateInvestment,
} from '@/app/(protected)/investments/investments-actions';
import {
  buildInvestmentFormSchema,
  type InvestmentFormValues,
} from '@/app/(protected)/investments/investments-form-schema';
import { ComboboxMultiSelect } from '@/components/combobox-multi-select';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import { FormCombobox } from '@/components/form-combobox';
import type { InvestmentCollection } from '@/lib/api/collections';
import type { Investment } from '@/lib/api/investments';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import { CATEGORY_CAPABILITIES, type InvestmentCategory } from '@/lib/constants/categories';
import { useEntityFormDialog } from '@/lib/hooks/use-entity-form-dialog';
import { sortCategoriesByLabel } from '@/lib/utils/categories';

interface InvestmentFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  investment?: Investment;
  collections: InvestmentCollection[];
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  onSuccess: () => void;
}

export function InvestmentFormDialog({
  open,
  onOpenChange,
  investment,
  collections,
  preferredCurrencies,
  supportedCurrencies,
  onSuccess,
}: InvestmentFormDialogProps) {
  const locale = useLocale();
  const t = useTranslations('investments');
  const tCommon = useTranslations('common');
  const reduceMotion = useReducedMotion();

  const schema = useMemo(
    () => buildInvestmentFormSchema(tCommon('form.errors.required')),
    [tCommon],
  );

  const form = useForm<InvestmentFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      category: undefined as unknown as InvestmentFormValues['category'],
      baseCurrency: '',
      ticker: '',
      broker: '',
      notes: '',
      collectionIds: [],
    },
  });

  const watchedCategory = useWatch({ control: form.control, name: 'category' }) as
    | InvestmentCategory
    | undefined;

  const isEdit = !!investment;
  const currencyLocked = isEdit && (investment?.hasSnapshots ?? false);
  const capabilities = watchedCategory ? CATEGORY_CAPABILITIES[watchedCategory] : null;
  const showTicker = capabilities?.hasTicker ?? false;
  const tickerHint =
    watchedCategory && showTicker ? t(`form.ticker.hints.${watchedCategory}`) : null;

  const { submitWithLifecycle } = useEntityFormDialog({
    open,
    onOpenChange,
    form,
    entity: investment,
    toValues: (inv) => ({
      name: inv?.name ?? '',
      category: (inv?.category ?? undefined) as unknown as InvestmentFormValues['category'],
      baseCurrency: inv?.baseCurrency ?? '',
      ticker: inv?.ticker ?? '',
      broker: inv?.broker ?? '',
      notes: inv?.notes ?? '',
      collectionIds: inv?.collections.map((c) => c.id) ?? [],
    }),
    onSuccess,
  });

  // Clear ticker when switching to a category that doesn't support it.
  useEffect(() => {
    if (!showTicker && form.getValues('ticker')) {
      form.setValue('ticker', '');
    }
  }, [showTicker, form]);

  async function onSubmit(values: InvestmentFormValues) {
    await submitWithLifecycle(
      () => (isEdit ? updateInvestment(investment.id, values) : createInvestment(values)),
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
            id="investment-form"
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
                name="category"
                render={({ field }) => (
                  <FormItem required className="flex-1">
                    <FormLabel>{t('form.category.label')}</FormLabel>
                    <FormControl>
                      <FormCombobox
                        value={field.value ?? ''}
                        onValueChange={field.onChange}
                        placeholder={t('form.category.placeholder')}
                        options={sortCategoriesByLabel(tCommon, locale).map((cat) => ({
                          value: cat,
                          label: tCommon(`categories.${cat}`),
                        }))}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="baseCurrency"
                render={({ field }) => (
                  <FormItem required className="flex-1 min-w-0">
                    <FormLabel>{t('form.currency.label')}</FormLabel>
                    <FormControl>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <div>
                            <CurrencyCombobox
                              compact
                              value={field.value || null}
                              exclude={[]}
                              preferredCurrencies={preferredCurrencies}
                              codes={supportedCurrencies}
                              disabled={currencyLocked}
                              placeholder={t('form.currency.placeholder')}
                              searchPlaceholder={t('form.currency.searchPlaceholder')}
                              noResults={t('form.currency.noResults')}
                              onChange={field.onChange}
                            />
                          </div>
                        </TooltipTrigger>
                        {currencyLocked && (
                          <TooltipContent>{t('form.currency.locked')}</TooltipContent>
                        )}
                      </Tooltip>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <LayoutGroup>
              <div className="flex min-w-0 items-start gap-x-3">
                <AnimatePresence initial={false} mode="popLayout">
                  {showTicker && (
                    <motion.div
                      key="ticker"
                      data-testid="investment-ticker-reveal"
                      layout
                      initial={{ opacity: 0, width: 0, marginRight: -12 }}
                      animate={{ opacity: 1, width: 'auto', marginRight: 0 }}
                      exit={{ opacity: 0, width: 0, marginRight: -12 }}
                      // Under reduced motion the root MotionConfig makes `width` jump, but margin is
                      // not a positional value it skips — so the margin is made instant here too, or
                      // the field would still slide 12px sideways while only the fade should run.
                      transition={{
                        duration: ANIMATION_DEFAULT,
                        ...(reduceMotion && { marginRight: { duration: 0 } }),
                      }}
                      style={{ overflow: 'hidden' }}
                      className="flex-1 min-w-0"
                    >
                      <FormField
                        control={form.control}
                        name="ticker"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>
                              {watchedCategory && t.has(`form.ticker.label.${watchedCategory}`)
                                ? t(`form.ticker.label.${watchedCategory}`)
                                : t('form.ticker.label.default')}
                            </FormLabel>
                            <FormControl>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Input
                                    {...field}
                                    placeholder={t('form.ticker.placeholder')}
                                    onChange={(e) => field.onChange(e.target.value.toUpperCase())}
                                  />
                                </TooltipTrigger>
                                {tickerHint && <TooltipContent>{tickerHint}</TooltipContent>}
                              </Tooltip>
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>

                <motion.div
                  layout
                  transition={{ duration: ANIMATION_DEFAULT }}
                  className="flex-1 min-w-0"
                >
                  <FormField
                    control={form.control}
                    name="broker"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('form.broker.label')}</FormLabel>
                        <FormControl>
                          <Input {...field} placeholder={t('form.broker.placeholder')} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </motion.div>
              </div>
            </LayoutGroup>

            {collections.length > 0 && (
              <FormField
                control={form.control}
                name="collectionIds"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.collections.label')}</FormLabel>
                    <ComboboxMultiSelect
                      items={collections.map((c) => ({ id: c.id, label: c.name }))}
                      selectedIds={field.value ?? []}
                      onToggle={(id) => {
                        const current = field.value ?? [];
                        field.onChange(
                          current.includes(id) ? current.filter((i) => i !== id) : [...current, id],
                        );
                      }}
                      placeholder={t('form.collections.placeholder')}
                      searchPlaceholder={t('form.collections.placeholder')}
                      emptyMessage={t('form.collections.empty')}
                      showChips
                    />
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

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

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('form.cancel')}
          </Button>
          <Button brand type="submit" form="investment-form" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? t('form.cta.loading') : t('form.cta.label')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
