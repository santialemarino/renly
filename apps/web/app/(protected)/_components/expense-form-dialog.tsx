'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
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
  Textarea,
} from '@repo/ui/components';
import { CurrencyCombobox } from '@/app/(protected)/_components/currency-combobox';
import { EntryFormLead } from '@/app/(protected)/_components/entry-form-lead';
import { EntryScopeField, PRIVATE_SCOPE } from '@/app/(protected)/_components/entry-scope-field';
import { EntryTypeField } from '@/app/(protected)/_components/entry-type-field';
import { resolveCursorToast } from '@/app/(protected)/expenses/_components/cursor-toast';
import {
  LinkedObligationSelect,
  obligationMatchStatus,
} from '@/app/(protected)/expenses/_components/linked-obligation-select';
import {
  LinkedSubInstallmentSelect,
  subInstallmentMatchStatus,
  type LinkedSubInstallmentValue,
} from '@/app/(protected)/expenses/_components/linked-sub-installment-select';
import {
  createExpense,
  getAutoChargeMatch,
  getCycleAdvancePreview,
  updateExpense,
  type AutoChargeMatch,
  type CycleAdvancePreview,
  type ExpenseMutationOutcome,
} from '@/app/(protected)/expenses/expenses-actions';
import {
  buildExpenseFormSchema,
  MAX_CYCLES_TO_ADVANCE,
  type ExpenseFormValues,
} from '@/app/(protected)/expenses/expenses-form-schema';
import { AccountField } from '@/components/account-field';
import { DatePickerInput } from '@/components/date-picker-input';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/form';
import { FormCombobox } from '@/components/form-combobox';
import { IntegerInput } from '@/components/integer-input';
import { LocaleAmountInput } from '@/components/locale-amount-input';
import { PaymentMethodFields } from '@/components/payment-method-fields';
import { StyledHint } from '@/components/styled-hint';
import type { Account } from '@/lib/api/accounts';
import type { CreditCard } from '@/lib/api/credit-cards';
import type { Expense } from '@/lib/api/expenses';
import type { Group } from '@/lib/api/groups';
import type { Installment } from '@/lib/api/installments';
import type { PaymentObligation } from '@/lib/api/payment-obligations';
import type { Subscription } from '@/lib/api/subscriptions';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import type { EntryType } from '@/lib/constants/entries';
import { toHandover, type ExpenseHandover } from '@/lib/entry-handover';
import { useFormatters } from '@/lib/i18n/formatters';
import { methodMatchedAccountId } from '@/lib/quick-add';
import { sortExpenseCategoriesByLabel } from '@/lib/utils/categories';

// Pre-fill payload passed by the obligations table "Mark paid" action (Phase 3, Step E).
// When supplied (and `expense` is absent), the form opens in CREATE mode with values
// copied from the obligation and the FK set so the server auto-advances on save.
// `recurrence` mirrors the source obligation's recurrence string (null for one-off);
// the form surfaces the "Cycles to pre-pay" input only when this is non-null (Phase 3,
// follow-up Item 2) — one-off obligations don't have multiple cycles to pre-pay.
export interface PrefillFromObligation {
  amount: string;
  currency: string;
  paymentMethod?: ExpenseFormValues['paymentMethod'];
  creditCardId?: number;
  // The obligation's default funding account, pre-filled as "Paid from". Obligations are never
  // auto-emitted, so this is where their default is honoured — overridable like every other prefill.
  accountId?: number;
  category?: ExpenseFormValues['category'];
  paymentObligationId: number;
  recurrence: string | null;
}

interface ExpenseFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expense?: Expense;
  prefillFromObligation?: PrefillFromObligation;
  /*
   * The groups the user belongs to, which turns on the scope control. Supplied only by the expenses
   * toolbar, because it is the only caller with a shared-expense form to swap to — the calendar and
   * the obligations table both open this dialog for one specific private entry.
   */
  scopeGroups?: Group[];
  // Fires when the user picks a group, handing back what they have typed so far so the swap loses
  // nothing. The CALLER swaps the form: a private expense and a shared one are different records in
  // different tables, so no single form could submit either.
  onScopeChange?: (scope: string, values: ExpenseHandover) => void;
  /*
   * The global quick-add's entry-type control, on the same terms as the scope control above: supplied
   * only by the caller that has another form to swap TO, and rendered only while recording a new
   * entry. Every other door into this dialog opens it for one specific kind of entry, so they leave it
   * unset and the control does not render.
   */
  onEntryTypeChange?: (type: EntryType, values: ExpenseHandover) => void;
  // Values carried in from a scope swap the other way, so switching back from the shared form loses
  // nothing either. Ignored in edit mode and on the Mark-Paid path, which both seed themselves.
  prefill?: ExpenseHandover;
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  creditCards?: CreditCard[];
  accounts?: Account[];
  activeObligations?: PaymentObligation[];
  activeSubscriptions?: Subscription[];
  activeInstallments?: Installment[];
  onSuccess: () => void;
  // Optional post-save hook for the amount-mismatch follow-up prompt (Phase 3, follow-up
  // Item 6). Fires AFTER a successful save and BEFORE the form closes — the parent's
  // dialog can mount as a sibling and survive the form's close animation. The dialog
  // computes the mismatch internally and only fires the callback when (a) the saved
  // amount differs from the linked plan's current amount by more than AMOUNT_TOLERANCE
  // AND (b) the entry's currency matches the plan's currency (cross-currency comparison
  // would be semantically muddled — the prompt is about updating the plan's expected
  // amount, which only makes sense in the plan's own currency). Installments are
  // deliberately excluded: their per-installment drift is taxes/fees/FX rather than
  // plan changes, and LOCKED_FIELDS in installment_service forbids amount edits
  // after current_installment > 1.
  onLinkedPlanSave?: (
    savedValues: ExpenseFormValues,
    plan: {
      type: 'obligation' | 'subscription';
      id: number;
      name: string;
      amount: string;
      currency: string;
    },
  ) => void;
}

// Tolerance for the amount-mismatch prompt — anything within 0.01 currency unit is
// treated as equal (avoids prompting on rounding noise from string-to-number conversion).
const AMOUNT_TOLERANCE = 0.01;

// Resolves the linked plan (obligation or subscription) from the saved form values,
// looking it up in the active plans the parent prop-drilled. Returns null when no FK
// is set or the looked-up plan can't be found (e.g. user picked a plan that's since been
// archived — should be rare since active lists are server-fetched fresh per render).
function detectLinkedPlan(
  values: ExpenseFormValues,
  activeObligations: PaymentObligation[] | undefined,
  activeSubscriptions: Subscription[] | undefined,
): {
  type: 'obligation' | 'subscription';
  id: number;
  name: string;
  amount: string;
  currency: string;
} | null {
  if (values.paymentObligationId) {
    const o = activeObligations?.find((x) => x.id === values.paymentObligationId);
    if (o)
      return { type: 'obligation', id: o.id, name: o.name, amount: o.amount, currency: o.currency };
  }
  if (values.subscriptionId) {
    const s = activeSubscriptions?.find((x) => x.id === values.subscriptionId);
    if (s)
      return {
        type: 'subscription',
        id: s.id,
        name: s.name,
        amount: s.amount,
        currency: s.currency,
      };
  }
  return null;
}

// Compares two amount strings with the standard tolerance. Returns true when the saved
// amount differs from the plan's expected amount by more than AMOUNT_TOLERANCE. Non-finite
// inputs are treated as "no mismatch" — invalid form state shouldn't trigger the prompt.
function amountsDiffer(savedAmount: string, planAmount: string): boolean {
  const entered = Number(savedAmount);
  const current = Number(planAmount);
  if (!Number.isFinite(entered) || !Number.isFinite(current)) return false;
  return Math.abs(entered - current) > AMOUNT_TOLERANCE;
}

export function ExpenseFormDialog({
  open,
  onOpenChange,
  expense,
  prefillFromObligation,
  scopeGroups,
  onScopeChange,
  onEntryTypeChange,
  prefill,
  preferredCurrencies,
  supportedCurrencies,
  creditCards,
  accounts,
  activeObligations,
  activeSubscriptions,
  activeInstallments,
  onSuccess,
  onLinkedPlanSave,
}: ExpenseFormDialogProps) {
  const fmt = useFormatters();
  const t = useTranslations('expenses');
  const tCommon = useTranslations('common');
  const reduceMotion = useReducedMotion();

  const schema = useMemo(
    () =>
      buildExpenseFormSchema({
        requiredMsg: tCommon('form.errors.required'),
        invalidCyclesMsg: t('form.cyclesToAdvance.errors.invalid', { max: MAX_CYCLES_TO_ADVANCE }),
      }),
    [tCommon, t],
  );

  const form = useForm<ExpenseFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      date: '',
      amount: '',
      currency: '',
      category: undefined,
      notes: '',
      paymentMethod: undefined,
      creditCardId: undefined,
      accountId: undefined,
      paymentObligationId: undefined,
      subscriptionId: undefined,
      installmentId: undefined,
      cyclesToAdvance: undefined,
    },
  });

  const isEdit = !!expense;
  const watchedPaymentMethod = useWatch({ control: form.control, name: 'paymentMethod' });
  const watchedCurrency = useWatch({ control: form.control, name: 'currency' });
  const watchedCreditCardId = useWatch({ control: form.control, name: 'creditCardId' });
  const watchedPaymentObligationId = useWatch({
    control: form.control,
    name: 'paymentObligationId',
  });
  const watchedSubscriptionId = useWatch({ control: form.control, name: 'subscriptionId' });
  const watchedInstallmentId = useWatch({ control: form.control, name: 'installmentId' });
  const watchedCyclesToAdvance = useWatch({ control: form.control, name: 'cyclesToAdvance' });
  const watchedAmount = useWatch({ control: form.control, name: 'amount' });
  const activeCards = creditCards?.filter((c) => c.isActive) ?? [];
  // When pre-paying multiple cycles the amount is per-cycle and the API inserts cycles × amount rows.
  const cyclesToAdvanceNum = Number(watchedCyclesToAdvance ?? '1') || 1;
  const amountNum = Number(watchedAmount ?? '');
  // Multi-cycle Mark Paid input is visible only for recurring obligations on the prefill
  // path (Phase 3, follow-up Item 2). One-off obligations / regular create flows hide it.
  // State-latched at open-time rather than derived live: when the dialog is closing,
  // `prefillFromObligation` is already cleared by the parent (setMarkPaidPrefill(null)),
  // so a live derivation would flip `showCyclesToAdvance` to false mid-close and trigger
  // a visible layout shift inside the closing dialog (cycles shrinks, category grows).
  // Holding the value across close keeps the visible content stable until the dialog
  // unmounts; it gets re-evaluated on the next open.
  const [showCyclesToAdvance, setShowCyclesToAdvance] = useState(false);
  useEffect(() => {
    if (open) {
      // Loose nullish check (`!= null`) — defensive against a future API mapper or alternate
      // caller passing `undefined` instead of the documented `null` for one-off obligations.
      // Both must hide the Cycles input.
      setShowCyclesToAdvance(!!prefillFromObligation && prefillFromObligation.recurrence != null);
    }
  }, [open, prefillFromObligation]);

  // Linked-obligation dropdown is offered on CREATE and EDIT (Phase 3, follow-up Item 10).
  // The update endpoint now accepts the FK as a JSON-Merge-Patch field; selecting "None"
  // clears the link and the server reverses the obligation's cursor when this row was the
  // most-recent linked expense.
  const showLinkedObligation = (activeObligations?.length ?? 0) > 0;
  const selectedObligation = activeObligations?.find((o) => o.id === watchedPaymentObligationId);
  // Linked-sub/installment dropdown is offered on CREATE and EDIT (Phase 3, follow-up Item 10),
  // and hidden when the form is opened via Mark Paid — the obligation FK is locked in that
  // flow and the sub/installment dropdown would be mutually exclusive noise.
  const showLinkedSubInstallment =
    !prefillFromObligation &&
    ((activeSubscriptions?.length ?? 0) > 0 || (activeInstallments?.length ?? 0) > 0);
  const selectedSubInstallment: LinkedSubInstallmentValue | null =
    watchedSubscriptionId !== undefined
      ? { kind: 'subscription', id: watchedSubscriptionId }
      : watchedInstallmentId !== undefined
        ? { kind: 'installment', id: watchedInstallmentId }
        : null;
  const selectedSubInstallmentPlan: Subscription | Installment | undefined =
    selectedSubInstallment?.kind === 'subscription'
      ? activeSubscriptions?.find((s) => s.id === selectedSubInstallment.id)
      : selectedSubInstallment?.kind === 'installment'
        ? activeInstallments?.find((i) => i.id === selectedSubInstallment.id)
        : undefined;
  const subInstallmentMismatch =
    selectedSubInstallmentPlan !== undefined &&
    subInstallmentMatchStatus(
      selectedSubInstallmentPlan,
      watchedCurrency || undefined,
      watchedPaymentMethod,
      watchedCreditCardId,
    ) === 'mismatch';
  // Mismatch warning fires only on a confirmed conflict ('mismatch' status). 'unknown' (form
  // not fully filled yet) suppresses both the dot and the warning. Shows in both enabled
  // and disabled (Mark Paid) states so the user sees when their edits diverge from the
  // pre-filled obligation's expectations.
  const obligationMismatch =
    selectedObligation !== undefined &&
    obligationMatchStatus(
      selectedObligation,
      watchedCurrency || undefined,
      watchedPaymentMethod,
      watchedCreditCardId,
    ) === 'mismatch';

  const sortedCategories = sortExpenseCategoriesByLabel((key) => tCommon(key), fmt.locale);

  // The "Paid from" account the method-matching effect below filled in, if it is still the one shown,
  // and whether the user has picked one themselves (None included) since the form opened.
  const autoAccountId = useRef<number | null>(null);
  const accountPicked = useRef(false);

  // Reset form when dialog opens. Priority: edit expense > obligation pre-fill > empty.
  // cyclesToAdvance defaults to '1' only on a recurring-obligation prefill (Phase 3,
  // follow-up Item 2); stays undefined elsewhere so the action sends 1 implicitly.
  useEffect(() => {
    if (open) {
      if (expense) {
        form.reset({
          date: expense.date,
          amount: expense.amount ? String(Number(expense.amount)) : '',
          currency: expense.currency ?? '',
          category: (expense.category ?? undefined) as ExpenseFormValues['category'],
          notes: expense.notes ?? '',
          paymentMethod: (expense.paymentMethod ?? undefined) as ExpenseFormValues['paymentMethod'],
          creditCardId: expense.creditCardId ?? undefined,
          accountId: expense.accountId ?? undefined,
          paymentObligationId: expense.paymentObligationId ?? undefined,
          subscriptionId: expense.subscriptionId ?? undefined,
          installmentId: expense.installmentId ?? undefined,
          cyclesToAdvance: undefined,
        });
      } else if (prefillFromObligation) {
        form.reset({
          date: '',
          amount: String(Number(prefillFromObligation.amount)),
          currency: prefillFromObligation.currency,
          category: prefillFromObligation.category,
          notes: '',
          paymentMethod: prefillFromObligation.paymentMethod,
          creditCardId: prefillFromObligation.creditCardId,
          accountId: prefillFromObligation.accountId ?? null,
          paymentObligationId: prefillFromObligation.paymentObligationId,
          subscriptionId: undefined,
          installmentId: undefined,
          cyclesToAdvance: prefillFromObligation.recurrence != null ? '1' : undefined,
        });
      } else {
        /*
         * A blank create, or one seeded by a scope swap. `prefill` carries only what the two forms
         * genuinely share — a shared expense has no obligation, subscription or installment link,
         * and its funding is a different question with different rules — so everything else starts
         * empty rather than being guessed from a form that never asked.
         */
        form.reset({
          date: prefill?.date ?? '',
          amount: prefill?.amount ?? '',
          currency: prefill?.currency ?? '',
          category: prefill?.category,
          notes: prefill?.notes ?? '',
          paymentMethod: undefined,
          creditCardId: undefined,
          accountId: undefined,
          paymentObligationId: undefined,
          subscriptionId: undefined,
          installmentId: undefined,
          cyclesToAdvance: undefined,
        });
      }
    }
    autoAccountId.current = null;
    accountPicked.current = false;
  }, [open, expense, prefillFromObligation, prefill, form]);

  // A change event is the user's own pick; setValue (the pre-fills, a currency clearing the field) is not.
  useEffect(() => {
    const subscription = form.watch((_, { name, type }) => {
      if (name === 'accountId' && type === 'change') accountPicked.current = true;
    });
    return () => subscription.unsubscribe();
  }, [form]);

  /*
   * "Paid from" on a NEW entry follows the payment method: the one active account of the type the method
   * draws from, in the entry's currency (methodMatchedAccountId) — cash from a cash account, debit and
   * transfer from a bank account, a card from none. Re-derived as the method and currency change, but
   * only over a value this effect put there itself: once the user picks (None included), or a plan's
   * funding account is copied in (prefillFundingAccount), the field is left alone. Edits and the Mark-Paid path keep what they
   * were opened with. Every door that opens a blank expense — the quick-add and the /expenses Add
   * button — gets this from the form itself, so they cannot drift apart.
   */
  useEffect(() => {
    if (!open || expense || prefillFromObligation || accountPicked.current) return;
    const current = form.getValues('accountId') ?? null;
    if (current !== null && current !== autoAccountId.current) return;
    const next = methodMatchedAccountId(
      accounts ?? [],
      watchedCurrency ?? '',
      watchedPaymentMethod,
    );
    autoAccountId.current = next;
    if (next !== current) form.setValue('accountId', next ?? undefined);
  }, [open, expense, prefillFromObligation, accounts, watchedCurrency, watchedPaymentMethod, form]);

  // Soft confirmation when a credit-card expense uses a currency the card
  // hasn't seen before. Catches typos that would otherwise create a phantom
  // bucket. Edits skip the check — the bucket already exists by definition.
  const [novelCurrencyPending, setNovelCurrencyPending] = useState<ExpenseFormValues | null>(null);

  // Soft confirmation when the candidate entry matches a scheduler-generated expense
  // on card / currency / exact amount within the API's match window (Phase 3, Step D).
  // Fires on BOTH create and edit (edit excludes the row being modified so it can't
  // match itself).
  const [autoChargeMatch, setAutoChargeMatch] = useState<{
    values: ExpenseFormValues;
    match: AutoChargeMatch;
  } | null>(null);

  // Soft confirmation when a manual entry linked to a subscription / installment is far
  // enough from the closest expected cycle that the cursor will NOT advance (Phase 3,
  // follow-up 3b). Fires only on CREATE — edit doesn't trigger advance per Item 10
  // (only delete / unlink reverses the cursor), so the preview is unnecessary there.
  const [cycleAdvancePending, setCycleAdvancePending] = useState<{
    values: ExpenseFormValues;
    preview: CycleAdvancePreview;
    planName: string;
  } | null>(null);

  // Clear pending soft-confirmations when the form dialog closes. Otherwise a
  // dupe-match lookup that resolves AFTER the user cancels the form would surface
  // a confirmation dialog with no form behind it (race condition on async submit).
  useEffect(() => {
    if (!open) {
      setNovelCurrencyPending(null);
      setAutoChargeMatch(null);
      setCycleAdvancePending(null);
    }
  }, [open]);

  // Preserve the pending values during the close animation so the description
  // text doesn't blank out and shift the modal mid-exit.
  const lastNovelCurrencyPending = useRef(novelCurrencyPending);
  if (novelCurrencyPending) lastNovelCurrencyPending.current = novelCurrencyPending;
  const novelCurrencyDisplay = novelCurrencyPending ?? lastNovelCurrencyPending.current;

  const lastAutoChargeMatch = useRef(autoChargeMatch);
  if (autoChargeMatch) lastAutoChargeMatch.current = autoChargeMatch;
  const autoChargeMatchDisplay = autoChargeMatch ?? lastAutoChargeMatch.current;

  const lastCycleAdvancePending = useRef(cycleAdvancePending);
  if (cycleAdvancePending) lastCycleAdvancePending.current = cycleAdvancePending;
  const cycleAdvanceDisplay = cycleAdvancePending ?? lastCycleAdvancePending.current;

  function selectedNovelCurrencyCardName(values: ExpenseFormValues): string | null {
    if (values.paymentMethod !== 'credit_card') return null;
    if (!values.creditCardId || !values.currency) return null;
    const card = activeCards.find((c) => c.id === values.creditCardId);
    if (!card) return null;
    if (card.balances.some((b) => b.currency === values.currency)) return null;
    return card.name;
  }

  async function doSubmit(values: ExpenseFormValues) {
    try {
      const result = isEdit ? await updateExpense(expense.id, values) : await createExpense(values);
      // 409 conflict (Phase 3, follow-up Item 8.2) is returned as data rather than thrown:
      // Next.js Server Actions strip prototype chains across the boundary, so a thrown
      // class instance can't be identified with `instanceof` on the client. Surfacing
      // the backend's detail message keeps the partial-UNIQUE-INDEX hit ("A charge is
      // already recorded for this subscription on that date.") actionable.
      if (!result.ok) {
        toast.error(result.conflictDetail);
        return;
      }
      announceSave(t(isEdit ? 'form.updateSuccess' : 'form.createSuccess'), result.outcome);
      // Amount-mismatch hook (Phase 3, follow-up Item 6). Fires for both create and
      // edit flows whenever the saved amount differs from the linked plan's current
      // expected amount by more than AMOUNT_TOLERANCE. Installments are excluded —
      // see onLinkedPlanSave's prop doc. Fires BEFORE close so the parent can mount
      // a follow-up dialog as a sibling that survives this dialog's close animation.
      if (onLinkedPlanSave) {
        const linkedPlan = detectLinkedPlan(values, activeObligations, activeSubscriptions);
        if (
          linkedPlan &&
          linkedPlan.currency === values.currency &&
          amountsDiffer(values.amount, linkedPlan.amount)
        ) {
          onLinkedPlanSave(values, linkedPlan);
        }
      }
      onSuccess();
      onOpenChange(false);
      setNovelCurrencyPending(null);
      setAutoChargeMatch(null);
      setCycleAdvancePending(null);
    } catch {
      toast.error(t('form.saveError'));
    }
  }

  // Composes the success toast with optional cursor-change lines (Phase 3, follow-up
  // Item 7). The symmetric edit model can fire both a reverse (on the OLD plan losing
  // this expense) and an advance (on the NEW plan gaining it) — e.g. a FK swap. We
  // announce reverse first, then advance, so the toast reads in temporal order:
  // "Expense updated. ABL's next due date moved back to Jun 5. ARBA's next due date
  // moved to Jul 10."
  function announceSave(baseMessage: string, outcome: ExpenseMutationOutcome) {
    const lines: string[] = [baseMessage];
    if (outcome.reverse) {
      const r = resolveCursorToast(outcome.reverse, 'reverse', fmt.date);
      if (r) lines.push(t(`form.${r.key}`, r.params));
    }
    if (outcome.advance) {
      const a = resolveCursorToast(outcome.advance, 'advance', fmt.date);
      if (a) lines.push(t(`form.${a.key}`, a.params));
    }
    toast.success(lines.join(' '));
  }

  /*
   * Copies a linked plan's funding account onto the entry, the way Mark Paid already does — picking
   * the plan from this form is the other documented way to pay it, and leaving "Paid from" empty here
   * left the cash leg unattributed on exactly the plans configured to avoid that.
   *
   * Only when the field is still empty (never overwrites an explicit pick) and only when the picker
   * would offer the account: an archived or currency-mismatched default must not be attached to a new
   * entry behind the user's back.
   */
  function prefillFundingAccount(defaultAccountId: number | null | undefined) {
    if (defaultAccountId == null || form.getValues('accountId') != null) return;
    const account = accounts?.find((a) => a.id === defaultAccountId);
    if (account?.isActive && account.currency === form.getValues('currency')) {
      form.setValue('accountId', defaultAccountId);
    }
  }

  async function onSubmit(values: ExpenseFormValues) {
    if (!isEdit && selectedNovelCurrencyCardName(values)) {
      setNovelCurrencyPending(values);
      return;
    }
    // Run the dupe-warning on BOTH create and edit (Phase 3, Step D + 6.ii):
    // edit case excludes the row being modified so an auto-tagged expense doesn't
    // match itself. Only fires when the four match-key fields are present and the
    // payment method is credit card. Errors are non-blocking — fall through to save.
    if (
      values.paymentMethod === 'credit_card' &&
      values.creditCardId &&
      values.currency &&
      values.amount &&
      values.date
    ) {
      try {
        const match = await getAutoChargeMatch({
          creditCardId: values.creditCardId,
          currency: values.currency,
          amount: values.amount,
          date: values.date,
          excludeExpenseId: isEdit ? expense.id : undefined,
        });
        if (match) {
          setAutoChargeMatch({ values, match });
          return;
        }
      } catch {
        // Silent fail — better to allow save than block the user on a lookup error.
      }
    }
    // Cycle-advance preview (Phase 3, follow-up 3b). When the user has linked a
    // subscription / installment AND set a date, ask the backend whether saving will
    // advance the plan's cursor. If not, surface a soft-confirm dialog so the user
    // understands the FK is still saved but the schedule stays put. CREATE only — the
    // symmetric edit model (audit round 2) can also fire an advance on edit-add / swap,
    // but the cursor delta surfaces in the response toast either way; we keep the
    // preview to the create flow because that's where the user is actively choosing
    // a date for the first time.
    if (!isEdit && values.date && (values.subscriptionId || values.installmentId)) {
      try {
        const preview = await getCycleAdvancePreview({
          entryDate: values.date,
          subscriptionId: values.subscriptionId,
          installmentId: values.installmentId,
        });
        if (!preview.wouldAdvance) {
          const planName = values.subscriptionId
            ? (activeSubscriptions?.find((s) => s.id === values.subscriptionId)?.name ?? '')
            : (activeInstallments?.find((i) => i.id === values.installmentId)?.name ?? '');
          setCycleAdvancePending({ values, preview, planName });
          return;
        }
      } catch {
        // Silent fail — better to allow save than block the user on a lookup error.
      }
    }
    await doSubmit(values);
  }

  return (
    <>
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
              id="expense-form"
              className="flex flex-col min-w-0 gap-y-4"
              onSubmit={form.handleSubmit(onSubmit)}
              noValidate
            >
              <EntryFormLead
                entryType="expense"
                controls={
                  <>
                    {/* Which KIND of entry — the quick-add's other swap, on the same create-only terms. */}
                    {onEntryTypeChange && !isEdit && !prefillFromObligation && (
                      <EntryTypeField
                        value="expense"
                        onValueChange={(type) =>
                          onEntryTypeChange(type, toHandover(form.getValues()))
                        }
                        disabled={form.formState.isSubmitting}
                      />
                    )}

                    {/*
                     * Who the expense is for. Create-only: turning an existing private entry into a shared
                     * one would delete a record of the user's own and write a different one a whole group
                     * can see, which is its own act rather than a side effect of editing an amount. Absent
                     * for a Mark-Paid prefill too — that entry pays a private obligation.
                     */}
                    {scopeGroups && !isEdit && !prefillFromObligation && onScopeChange && (
                      <EntryScopeField
                        groups={scopeGroups}
                        value={PRIVATE_SCOPE}
                        hint={tCommon('entryScope.expenseHint')}
                        onValueChange={(scope) =>
                          onScopeChange(scope, toHandover(form.getValues()))
                        }
                        disabled={form.formState.isSubmitting}
                      />
                    )}
                  </>
                }
                date={
                  <FormField
                    control={form.control}
                    name="date"
                    render={({ field }) => (
                      <FormItem required>
                        <FormLabel>{t('form.date.label')}</FormLabel>
                        <FormControl>
                          <DatePickerInput
                            value={field.value || undefined}
                            onChange={field.onChange}
                            placeholder={t('form.date.placeholder')}
                            data-testid="expense-form-date"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                }
                currency={
                  <FormField
                    control={form.control}
                    name="currency"
                    render={({ field }) => (
                      <FormItem required className="flex-1 min-w-0">
                        <FormLabel>{t('form.currency.label')}</FormLabel>
                        <FormControl>
                          <CurrencyCombobox
                            data-testid="expense-form-currency"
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
                }
                amount={
                  <FormField
                    control={form.control}
                    name="amount"
                    render={({ field }) => (
                      <FormItem required className="flex-1">
                        <FormLabel>
                          {cyclesToAdvanceNum > 1
                            ? t('form.amount.perCycleLabel')
                            : t('form.amount.label')}
                        </FormLabel>
                        <FormControl>
                          <LocaleAmountInput
                            {...field}
                            currency={watchedCurrency || undefined}
                            placeholder={t('form.amount.placeholder')}
                            data-testid="expense-form-amount"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                }
                getAmount={() => form.getValues('amount')}
                setAmount={(amount) =>
                  form.setValue('amount', amount, { shouldDirty: true, shouldValidate: true })
                }
              />

              {/* Cycles to pre-pay slides in horizontally next to Category on the Mark Paid */}
              {/* recurring path (Phase 3, follow-up Item 2). Category expands to full width */}
              {/* otherwise. Same LayoutGroup + popLayout pattern as the investments form's */}
              {/* ticker + broker row, mirrored for the conditional-left-field case. */}
              <LayoutGroup>
                <div className="flex min-w-0 items-start gap-x-3">
                  <AnimatePresence initial={false} mode="popLayout">
                    {showCyclesToAdvance && (
                      <motion.div
                        key="cycles-to-advance"
                        layout
                        initial={{ opacity: 0, width: 0, marginRight: -12, overflow: 'hidden' }}
                        animate={{ opacity: 1, width: 'auto', marginRight: 0, overflow: 'visible' }}
                        exit={{ opacity: 0, width: 0, marginRight: -12, overflow: 'hidden' }}
                        // Under reduced motion the root MotionConfig makes `width` jump, but margin is
                        // not a positional value it skips — so the margin is made instant here too,
                        // or the field would still slide 12px sideways while only the fade should run.
                        transition={{
                          duration: ANIMATION_DEFAULT,
                          ...(reduceMotion && { marginRight: { duration: 0 } }),
                        }}
                        className="flex-1 min-w-0"
                      >
                        <FormField
                          control={form.control}
                          name="cyclesToAdvance"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('form.cyclesToAdvance.label')}</FormLabel>
                              <FormControl>
                                <IntegerInput
                                  value={field.value ?? ''}
                                  onChange={field.onChange}
                                  onBlur={field.onBlur}
                                  name={field.name}
                                  placeholder="1"
                                />
                              </FormControl>
                              <FormMessage />
                              {cyclesToAdvanceNum > 1 && amountNum > 0 && (
                                <p className="text-paragraph-sm text-muted-foreground">
                                  {t('form.cyclesToAdvance.totalPreview', {
                                    total: fmt.amount(
                                      String(cyclesToAdvanceNum * amountNum),
                                      watchedCurrency || undefined,
                                    ),
                                  })}
                                </p>
                              )}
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
                      name="category"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('form.category.label')}</FormLabel>
                          <FormControl>
                            <FormCombobox
                              value={field.value ?? ''}
                              onValueChange={field.onChange}
                              placeholder={t('form.category.placeholder')}
                              options={sortedCategories.map((cat) => ({
                                value: cat,
                                label: tCommon(`categories.${cat}`),
                              }))}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </motion.div>
                </div>
              </LayoutGroup>

              <PaymentMethodFields
                control={form.control}
                setValue={form.setValue}
                creditCards={creditCards}
                preferredCurrencies={preferredCurrencies}
                supportedCurrencies={supportedCurrencies}
              />

              {/* A card expense hits the card and only draws cash later at settlement, so it never
                  links an account. AccountField itself suppresses the field when the user has no
                  account to offer and none stored. */}
              {watchedPaymentMethod !== 'credit_card' && (
                <AccountField
                  control={form.control}
                  setValue={form.setValue}
                  accounts={accounts ?? []}
                  currency={watchedCurrency || undefined}
                  label={t('form.account.label')}
                  name="accountId"
                />
              )}

              {showLinkedObligation && activeObligations && (
                <FormField
                  control={form.control}
                  name="paymentObligationId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('form.linkedObligation.label')}</FormLabel>
                      <FormControl>
                        <LinkedObligationSelect
                          obligations={activeObligations}
                          value={field.value ?? null}
                          disabled={!!prefillFromObligation}
                          formCurrency={watchedCurrency || undefined}
                          formPaymentMethod={watchedPaymentMethod}
                          formCreditCardId={watchedCreditCardId}
                          onChange={(id) => {
                            field.onChange(id ?? undefined);
                            // Mutual exclusivity (Phase 3, follow-up 3a): an expense pays at
                            // most one commitment-type. Picking an obligation clears the
                            // sub/installment selection.
                            if (id !== null) {
                              form.setValue('subscriptionId', undefined);
                              form.setValue('installmentId', undefined);
                            }
                            // Auto-fill expense category from the obligation when the user
                            // hasn't picked one. Doesn't overwrite an explicit choice.
                            if (id !== null) {
                              const o = activeObligations.find((x) => x.id === id);
                              if (o?.expenseCategory && !form.getValues('category')) {
                                form.setValue(
                                  'category',
                                  o.expenseCategory as ExpenseFormValues['category'],
                                );
                              }
                              prefillFundingAccount(o?.defaultAccountId);
                            }
                          }}
                        />
                      </FormControl>
                      {prefillFromObligation && (
                        <p className="text-paragraph-xs text-muted-foreground">
                          {t('form.linkedObligation.lockedFromMarkPaid')}
                        </p>
                      )}
                      <StyledHint variant="warning" show={obligationMismatch} parentGap={8}>
                        {t('form.linkedObligation.mismatch')}
                      </StyledHint>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {showLinkedSubInstallment && (
                <FormItem>
                  <FormLabel>{t('form.linkedSubInstallment.label')}</FormLabel>
                  <FormControl>
                    <LinkedSubInstallmentSelect
                      subscriptions={activeSubscriptions ?? []}
                      installments={activeInstallments ?? []}
                      value={selectedSubInstallment}
                      formCurrency={watchedCurrency || undefined}
                      formPaymentMethod={watchedPaymentMethod}
                      formCreditCardId={watchedCreditCardId}
                      onChange={(next) => {
                        // Mutual exclusivity: picking a sub/installment clears the obligation
                        // and the sibling FK on the same row.
                        if (next === null) {
                          form.setValue('subscriptionId', undefined);
                          form.setValue('installmentId', undefined);
                          return;
                        }
                        form.setValue('paymentObligationId', undefined);
                        if (next.kind === 'subscription') {
                          form.setValue('subscriptionId', next.id);
                          form.setValue('installmentId', undefined);
                        } else {
                          form.setValue('installmentId', next.id);
                          form.setValue('subscriptionId', undefined);
                        }
                        const plan =
                          next.kind === 'subscription'
                            ? activeSubscriptions?.find((x) => x.id === next.id)
                            : activeInstallments?.find((x) => x.id === next.id);
                        prefillFundingAccount(plan?.defaultAccountId);
                      }}
                    />
                  </FormControl>
                  <StyledHint variant="warning" show={subInstallmentMismatch} parentGap={8}>
                    {t('form.linkedSubInstallment.mismatch')}
                  </StyledHint>
                </FormItem>
              )}

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('form.notes.label')}</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        placeholder={t('form.notes.placeholder')}
                        rows={2}
                        data-testid="expense-form-notes"
                      />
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
            <Button
              brand
              type="submit"
              form="expense-form"
              disabled={form.formState.isSubmitting}
              data-testid="expense-form-submit"
            >
              {form.formState.isSubmitting ? t('form.cta.loading') : t('form.cta.label')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sibling of the expense-form Dialog (not nested) so each gets its own
          Radix overlay. The confirm dialog mounts on top with its own backdrop,
          dimming the expense form behind it the same way other modals do. */}
      <Dialog
        open={!!novelCurrencyPending}
        onOpenChange={(open) => !open && setNovelCurrencyPending(null)}
      >
        {/* Narrower than the form (sm:max-w-md vs sm:max-w-xl) so the dimmed
            form peeks out around the edges, giving the stack a depth feel. */}
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('form.novelCurrency.title')}</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            {t('form.novelCurrency.description', {
              currency: novelCurrencyDisplay?.currency ?? '',
              cardName: novelCurrencyDisplay
                ? (selectedNovelCurrencyCardName(novelCurrencyDisplay) ?? '')
                : '',
            })}
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNovelCurrencyPending(null)}>
              {t('form.cancel')}
            </Button>
            <Button
              brand
              onClick={() => novelCurrencyPending && doSubmit(novelCurrencyPending)}
              disabled={form.formState.isSubmitting}
            >
              {t('form.novelCurrency.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Auto-charge match confirmation (Phase 3, Step D). Same sibling pattern
          as novel-currency — fires when the candidate entry matches an existing
          scheduler-generated expense within the API's match window. */}
      <Dialog open={!!autoChargeMatch} onOpenChange={(open) => !open && setAutoChargeMatch(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('form.autoChargeMatch.title')}</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            {t('form.autoChargeMatch.description', {
              planName: autoChargeMatchDisplay?.match.sourcePlan.name ?? '',
              existingDate: autoChargeMatchDisplay?.match.date ?? '',
            })}
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAutoChargeMatch(null)}>
              {t('form.cancel')}
            </Button>
            <Button
              brand
              onClick={() => autoChargeMatch && doSubmit(autoChargeMatch.values)}
              disabled={form.formState.isSubmitting}
            >
              {t('form.autoChargeMatch.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cycle-advance soft-confirm (Phase 3, follow-up 3b). Same sibling pattern as
          novel-currency / auto-charge — fires when the user has linked a subscription
          or installment but the entry's matched cycle isn't the plan's current cursor,
          so the schedule won't advance on save. Copy branches on `multi_jump`: the
          future-cycle case (matched cycle ahead of cursor — pre-pay / mis-click) reads
          differently from the back-dated case (matched cycle behind cursor — already
          emitted by the scheduler). */}
      <Dialog
        open={!!cycleAdvancePending}
        onOpenChange={(open) => !open && setCycleAdvancePending(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('form.cycleAdvance.title')}</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            {cycleAdvanceDisplay &&
              (cycleAdvanceDisplay.preview.multiJump
                ? t('form.cycleAdvance.descriptionMultiJump', {
                    planName: cycleAdvanceDisplay.planName,
                    nextExpectedDate: fmt.date(cycleAdvanceDisplay.preview.nextExpectedDate),
                  })
                : t('form.cycleAdvance.descriptionBackDated', {
                    planName: cycleAdvanceDisplay.planName,
                    nextExpectedDate: fmt.date(cycleAdvanceDisplay.preview.nextExpectedDate),
                  }))}
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCycleAdvancePending(null)}>
              {t('form.cancel')}
            </Button>
            <Button
              brand
              onClick={() => cycleAdvancePending && doSubmit(cycleAdvancePending.values)}
              disabled={form.formState.isSubmitting}
            >
              {t('form.cycleAdvance.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
