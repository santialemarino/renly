'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { ExpenseFormDialog } from '@/app/(protected)/_components/expense-form-dialog';
import { getExpenseById } from '@/app/(protected)/expenses/expenses-actions';
import type { Account } from '@/lib/api/accounts';
import type { CreditCard } from '@/lib/api/credit-cards';
import type { Expense } from '@/lib/api/expenses';
import type { Installment } from '@/lib/api/installments';
import type { PaymentObligation } from '@/lib/api/payment-obligations';
import type { Subscription } from '@/lib/api/subscriptions';

interface LinkedExpenseEditTriggerProps {
  linkedExpenseId: number;
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  creditCards?: CreditCard[];
  accounts?: Account[];
  activeObligations?: PaymentObligation[];
  activeSubscriptions?: Subscription[];
  activeInstallments?: Installment[];
  children: React.ReactNode;
}

// Wraps a Paid-cycle row on the Payments Calendar with a click handler that fetches
// the linked expense by id and opens its edit dialog in-place — no page navigation.
// The expense form is the same dialog used elsewhere; the user can edit (including
// changing or clearing the linked FK per Item 10), delete, or just inspect, then
// close to return to the calendar. Active plans are prop-drilled so the linked-FK
// dropdowns render with the user's current plans. `onLinkedPlanSave` is intentionally
// NOT wired — the amount-mismatch follow-up prompt (Item 6) is scoped to the /expenses
// + Mark-Paid flows; the calendar's inline edit just lets the user fix the row and go.
export function LinkedExpenseEditTrigger({
  linkedExpenseId,
  preferredCurrencies,
  supportedCurrencies,
  creditCards,
  accounts,
  activeObligations,
  activeSubscriptions,
  activeInstallments,
  children,
}: LinkedExpenseEditTriggerProps) {
  const t = useTranslations('paymentsCalendar');
  const router = useRouter();
  const [expense, setExpense] = useState<Expense | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleClick() {
    if (loading || open) return;
    setLoading(true);
    try {
      const fetched = await getExpenseById(linkedExpenseId);
      setExpense(fetched);
      setOpen(true);
    } catch {
      toast.error(t('paidBadge.fetchError'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        disabled={loading}
        className="block w-full rounded-lg outline-none focus-visible:focus-line disabled:opacity-60 text-left"
        aria-label={t('paidBadge.ariaLabel')}
      >
        {children}
      </button>
      <ExpenseFormDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setExpense(null);
        }}
        expense={expense ?? undefined}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        creditCards={creditCards}
        accounts={accounts}
        activeObligations={activeObligations}
        activeSubscriptions={activeSubscriptions}
        activeInstallments={activeInstallments}
        onSuccess={() => router.refresh()}
      />
    </>
  );
}
