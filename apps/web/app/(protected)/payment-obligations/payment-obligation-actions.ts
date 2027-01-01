'use server';

import type { PaymentObligationFormValues } from '@/app/(protected)/payment-obligations/payment-obligation-form-schema';
import { getPaymentObligation, type PaymentObligation } from '@/lib/api/payment-obligations';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import {
  editRefusal,
  isRefusal,
  localizedApiError,
  type EditRefusal,
} from '@/lib/i18n/api-errors-server';

function toBody(values: PaymentObligationFormValues) {
  const {
    nextDueDate,
    recurrence,
    category,
    expenseCategory,
    paymentMethod,
    creditCardId,
    defaultAccountId,
    notes,
    ...rest
  } = values;
  return {
    ...rest,
    amount: Number(values.amount),
    next_due_date: nextDueDate,
    recurrence: recurrence ?? null,
    category: category || null,
    expense_category: expenseCategory ?? null,
    payment_method: paymentMethod ?? null,
    credit_card_id: paymentMethod === 'credit_card' ? (creditCardId ?? null) : null,
    // A card-paid plan draws cash at the card settlement, never here — so the funding account is
    // dropped when the method is credit_card rather than sent for the API to refuse.
    default_account_id: paymentMethod === 'credit_card' ? null : (defaultAccountId ?? null),
    notes: notes || null,
  };
}

export type SavePaymentObligationResult = { ok: true } | EditRefusal;

export async function createPaymentObligation(
  values: PaymentObligationFormValues,
): Promise<SavePaymentObligationResult> {
  const res = await authenticatedFetch('/payment-obligations', {
    method: 'POST',
    body: toBody(values),
  });
  if (!res.ok) {
    const detail = isRefusal(res) ? await localizedApiError(res) : null;
    if (detail) return { ok: false, conflictDetail: detail };
    throw new Error('Failed to create payment obligation');
  }
  return { ok: true };
}

// `expectedUpdatedAt` is the `updatedAt` the form was filled from: an edit of an older version is refused
// with `editConflict` instead of overwriting what changed since.
export async function updatePaymentObligation(
  id: number,
  values: PaymentObligationFormValues,
  expectedUpdatedAt: string,
): Promise<SavePaymentObligationResult> {
  const res = await authenticatedFetch(`/payment-obligations/${id}`, {
    method: 'PUT',
    body: { ...toBody(values), expected_updated_at: expectedUpdatedAt },
  });
  if (!res.ok) {
    const refusal = await editRefusal(res);
    if (refusal) return refusal;
    throw new Error('Failed to update payment obligation');
  }
  return { ok: true };
}

// The stored version, for an edit dialog whose own has gone out of date. Null when it no longer exists.
export async function loadLatestPaymentObligation(id: number): Promise<PaymentObligation | null> {
  return getPaymentObligation(id);
}

export async function deletePaymentObligation(id: number): Promise<void> {
  const res = await authenticatedFetch(`/payment-obligations/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete payment obligation');
}

export async function archivePaymentObligation(id: number): Promise<void> {
  const res = await authenticatedFetch(`/payment-obligations/${id}`, {
    method: 'PUT',
    body: { is_active: false },
  });
  if (!res.ok) throw new Error('Failed to archive payment obligation');
}

export async function unarchivePaymentObligation(id: number): Promise<void> {
  const res = await authenticatedFetch(`/payment-obligations/${id}`, {
    method: 'PUT',
    body: { is_active: true },
  });
  if (!res.ok) throw new Error('Failed to unarchive payment obligation');
}

// Focused partial update for the amount-mismatch follow-up prompt after Mark Paid.
// Doesn't touch any other field — narrows the blast radius vs the full update.
export async function updatePaymentObligationAmount(id: number, amount: string): Promise<void> {
  const res = await authenticatedFetch(`/payment-obligations/${id}`, {
    method: 'PUT',
    body: { amount: Number(amount) },
  });
  if (!res.ok) throw new Error('Failed to update payment obligation amount');
}
