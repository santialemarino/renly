'use server';

import type { InstallmentFormValues } from '@/app/(protected)/installments/installment-form-schema';
import { getInstallment, type Installment } from '@/lib/api/installments';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import {
  editRefusal,
  isRefusal,
  localizedApiError,
  type EditRefusal,
} from '@/lib/i18n/api-errors-server';

function toBody(values: InstallmentFormValues) {
  const installmentNum = Number(values.installmentAmount);
  const countNum = Number(values.installmentsCount);
  // Cents math: 5.85 × 3 is 17.549999999999997 in binary floats → the API's
  // decimal_places=2 rejects it with a 422. Rounding the per-installment amount to integer
  // cents first keeps the product exact (count is a validated positive integer).
  const totalAmount = values.hasInterest
    ? Number(values.originalPrice ?? '0')
    : (Math.round(installmentNum * 100) * countNum) / 100;
  return {
    name: values.name,
    total_amount: totalAmount,
    installment_amount: installmentNum,
    installments_count: countNum,
    current_installment: Number(values.currentInstallment),
    currency: values.currency,
    start_date: values.startDate,
    payment_method: values.paymentMethod ?? null,
    credit_card_id: values.paymentMethod === 'credit_card' ? (values.creditCardId ?? null) : null,
    // A card-paid plan draws cash at the card settlement, never here — so the funding account is
    // dropped when the method is credit_card rather than sent for the API to refuse.
    default_account_id:
      values.paymentMethod === 'credit_card' ? null : (values.defaultAccountId ?? null),
  };
}

export type SaveInstallmentResult = { ok: true } | EditRefusal;

export async function createInstallment(
  values: InstallmentFormValues,
): Promise<SaveInstallmentResult> {
  const res = await authenticatedFetch('/installments', {
    method: 'POST',
    body: toBody(values),
  });
  if (!res.ok) {
    const detail = isRefusal(res) ? await localizedApiError(res) : null;
    if (detail) return { ok: false, conflictDetail: detail };
    throw new Error('Failed to create installment plan');
  }
  return { ok: true };
}

// `expectedUpdatedAt` is the `updatedAt` the form was filled from: an edit of an older version is refused
// with `editConflict` instead of overwriting what changed since.
export async function updateInstallment(
  id: number,
  values: InstallmentFormValues,
  expectedUpdatedAt: string,
): Promise<SaveInstallmentResult> {
  const res = await authenticatedFetch(`/installments/${id}`, {
    method: 'PUT',
    body: { ...toBody(values), expected_updated_at: expectedUpdatedAt },
  });
  if (!res.ok) {
    const refusal = await editRefusal(res);
    if (refusal) return refusal;
    throw new Error('Failed to update installment plan');
  }
  return { ok: true };
}

// The stored version, for an edit dialog whose own has gone out of date. Null when it no longer exists.
export async function loadLatestInstallment(id: number): Promise<Installment | null> {
  return getInstallment(id);
}

export async function deleteInstallment(id: number): Promise<void> {
  const res = await authenticatedFetch(`/installments/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete installment plan');
}

export async function archiveInstallment(id: number): Promise<void> {
  const res = await authenticatedFetch(`/installments/${id}`, {
    method: 'PUT',
    body: { is_active: false },
  });
  if (!res.ok) throw new Error('Failed to archive installment plan');
}

export async function unarchiveInstallment(id: number): Promise<void> {
  const res = await authenticatedFetch(`/installments/${id}`, {
    method: 'PUT',
    body: { is_active: true },
  });
  if (!res.ok) throw new Error('Failed to unarchive installment plan');
}
