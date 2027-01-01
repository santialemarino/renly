'use client';

import { useMemo, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@repo/ui/components';
import { CurrencyCombobox } from '@/app/(protected)/_components/currency-combobox';
import { createPot, updatePot } from '@/app/(protected)/shared/pot-actions';
import { buildPotFormSchema, type PotFormValues } from '@/app/(protected)/shared/pot-form-schema';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import { FormCombobox } from '@/components/form-combobox';
import type { Pot } from '@/lib/api/pots';
import {
  DEFAULT_SHARED_DOLLAR_RATE,
  SHARED_DOLLAR_RATES,
  type SharedDollarRate,
} from '@/lib/constants/dollar-rates';
import { DEFAULT_POT_CADENCE, POT_CADENCES, POT_VISIBILITIES } from '@/lib/constants/pots';
import { useEntityFormDialog } from '@/lib/hooks/use-entity-form-dialog';

interface PotFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: number;
  pot?: Pot;
  // The rate the group settles at: a new pot starts on it, so what the pot is worth and what the
  // members owe each other convert alike until somebody chooses otherwise.
  groupDollarRate?: SharedDollarRate;
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  onSuccess: () => void;
  // Called instead of onSuccess when the edit was saved and hid the pot from the person who made it.
  onHidden?: () => void;
}

/*
 * Creating or renaming the container co-ownership attaches to. Admin-only at the API, so the callers
 * render it only for an admin.
 *
 * The base currency is asked for on create and absent on edit, because it is the unit of every figure
 * already recorded in the ledger — the API's update body has no such field, so offering it would be a
 * control whose value is silently discarded. The dollar rate is asked for on create only too: changing
 * it later takes every owner's agreement, which the pot page proposes and collects.
 */
export function PotFormDialog({
  open,
  onOpenChange,
  groupId,
  pot,
  groupDollarRate,
  preferredCurrencies,
  supportedCurrencies,
  onSuccess,
  onHidden,
}: PotFormDialogProps) {
  const t = useTranslations('shared');
  const tCommon = useTranslations('common');

  const schema = useMemo(() => buildPotFormSchema(tCommon('form.errors.required')), [tCommon]);

  const form = useForm<PotFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      baseCurrency: '',
      snapshotCadence: DEFAULT_POT_CADENCE,
      visibility: 'members',
      dollarRate: groupDollarRate ?? DEFAULT_SHARED_DOLLAR_RATE,
    },
  });

  const isEdit = !!pot;
  // Whether the save just made hid the pot, for the success below to choose where to go.
  const hidden = useRef(false);

  const { submitWithLifecycle } = useEntityFormDialog({
    open,
    onOpenChange,
    form,
    entity: pot,
    toValues: (p) => ({
      name: p?.name ?? '',
      baseCurrency: p?.baseCurrency ?? '',
      snapshotCadence: p?.snapshotCadence ?? DEFAULT_POT_CADENCE,
      visibility: p?.visibility ?? 'members',
      dollarRate: p?.dollarRate ?? groupDollarRate ?? DEFAULT_SHARED_DOLLAR_RATE,
    }),
    onSuccess: () => (hidden.current && onHidden ? onHidden() : onSuccess()),
  });

  // The cadence labels live in `common` because the snapshots grid names them too, and a page must
  // never reach into another page's namespace.
  const cadenceOptions = POT_CADENCES.map((cadence) => ({
    value: cadence,
    label: tCommon(`cadence.${cadence}`),
  }));

  const visibilityOptions = POT_VISIBILITIES.map((visibility) => ({
    value: visibility,
    label: t(`pots.visibility.${visibility}`),
  }));

  const dollarRateOptions = SHARED_DOLLAR_RATES.map((rate) => ({
    value: rate,
    label: t(`pots.dollarRate.options.${rate}`),
  }));

  async function save(values: PotFormValues) {
    if (!isEdit) return createPot(groupId, values);
    const result = await updatePot(pot.id, values);
    hidden.current = result.ok && result.hidden;
    return result;
  }

  async function onSubmit(values: PotFormValues) {
    await submitWithLifecycle(
      () => save(values),
      t(isEdit ? 'pots.form.updateSuccess' : 'pots.form.createSuccess'),
      t('pots.form.saveError'),
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t('pots.form.titleEdit') : t('pots.form.titleCreate')}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription>
          {isEdit ? t('pots.form.descriptionEdit') : t('pots.form.descriptionCreate')}
        </DialogDescription>

        <Form {...form}>
          <form
            id="pot-form"
            className="flex flex-col min-w-0 gap-y-4"
            onSubmit={form.handleSubmit(onSubmit)}
            noValidate
          >
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('pots.form.name.label')}</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder={t('pots.form.name.placeholder')} />
                  </FormControl>
                  <p className="text-paragraph-xs text-muted-foreground">
                    {t('pots.form.name.hint')}
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Create only: changing it afterwards would restate every figure already in the ledger at
                a rate nobody chose, so the API's update body does not carry it. */}
            {!isEdit && (
              <FormField
                control={form.control}
                name="baseCurrency"
                render={({ field }) => (
                  <FormItem required>
                    <FormLabel>{t('pots.form.baseCurrency.label')}</FormLabel>
                    <FormControl>
                      <CurrencyCombobox
                        value={field.value || null}
                        exclude={[]}
                        preferredCurrencies={preferredCurrencies}
                        codes={supportedCurrencies}
                        placeholder={t('pots.form.baseCurrency.placeholder')}
                        searchPlaceholder={t('pots.form.baseCurrency.searchPlaceholder')}
                        noResults={t('pots.form.baseCurrency.noResults')}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <p className="text-paragraph-xs text-muted-foreground">
                      {t('pots.form.baseCurrency.hint')}
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            {/* Create only: afterwards it changes by the owners' agreement, on the pot page. */}
            {!isEdit && (
              <FormField
                control={form.control}
                name="dollarRate"
                render={({ field }) => (
                  <FormItem required>
                    <FormLabel>{t('pots.form.dollarRate.label')}</FormLabel>
                    <FormControl>
                      <FormCombobox
                        value={field.value ?? ''}
                        onValueChange={field.onChange}
                        options={dollarRateOptions}
                        placeholder={t('pots.form.dollarRate.placeholder')}
                        className="w-full"
                      />
                    </FormControl>
                    <p className="text-paragraph-xs text-muted-foreground">
                      {t('pots.form.dollarRate.hint')}
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="snapshotCadence"
              render={({ field }) => (
                <FormItem required>
                  <FormLabel>{t('pots.form.cadence.label')}</FormLabel>
                  <FormControl>
                    <FormCombobox
                      value={field.value ?? ''}
                      onValueChange={field.onChange}
                      options={cadenceOptions}
                      placeholder={t('pots.form.cadence.placeholder')}
                      className="w-full"
                    />
                  </FormControl>
                  <p className="text-paragraph-xs text-muted-foreground">
                    {t('pots.form.cadence.hint')}
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="visibility"
              render={({ field }) => (
                <FormItem required>
                  <FormLabel>{t('pots.form.visibility.label')}</FormLabel>
                  <FormControl>
                    <FormCombobox
                      value={field.value ?? ''}
                      onValueChange={field.onChange}
                      options={visibilityOptions}
                      placeholder={t('pots.form.visibility.placeholder')}
                      className="w-full"
                    />
                  </FormControl>
                  <p className="text-paragraph-xs text-muted-foreground">
                    {t('pots.form.visibility.hint')}
                  </p>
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
          <Button brand type="submit" form="pot-form" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? t('form.cta.loading') : t('form.cta.label')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
