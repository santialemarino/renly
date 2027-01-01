'use server';

import type { SubscriptionFormValues } from '@/app/(protected)/subscriptions/subscription-form-schema';
import { getSubscription, type Subscription } from '@/lib/api/subscriptions';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import {
  editRefusal,
  isRefusal,
  localizedApiError,
  type EditRefusal,
} from '@/lib/i18n/api-errors-server';

function toBody(values: SubscriptionFormValues) {
  const { billingCycle, nextBillingDate, paymentMethod, creditCardId, defaultAccountId, ...rest } =
    values;
  return {
    ...rest,
    amount: Number(values.amount),
    billing_cycle: billingCycle,
    next_billing_date: nextBillingDate,
    payment_method: paymentMethod ?? null,
    credit_card_id: paymentMethod === 'credit_card' ? (creditCardId ?? null) : null,
    // A card-paid plan draws cash at the card settlement, never here — so the funding account is
    // dropped when the method is credit_card rather than sent for the API to refuse.
    default_account_id: paymentMethod === 'credit_card' ? null : (defaultAccountId ?? null),
  };
}

export type SaveSubscriptionResult = { ok: true } | EditRefusal;

export async function createSubscription(
  values: SubscriptionFormValues,
): Promise<SaveSubscriptionResult> {
  const res = await authenticatedFetch('/subscriptions', {
    method: 'POST',
    body: toBody(values),
  });
  if (!res.ok) {
    const detail = isRefusal(res) ? await localizedApiError(res) : null;
    if (detail) return { ok: false, conflictDetail: detail };
    throw new Error('Failed to create subscription');
  }
  return { ok: true };
}

// `expectedUpdatedAt` is the `updatedAt` the form was filled from: an edit of an older version is refused
// with `editConflict` instead of overwriting what changed since.
export async function updateSubscription(
  id: number,
  values: SubscriptionFormValues,
  expectedUpdatedAt: string,
): Promise<SaveSubscriptionResult> {
  const res = await authenticatedFetch(`/subscriptions/${id}`, {
    method: 'PUT',
    body: { ...toBody(values), expected_updated_at: expectedUpdatedAt },
  });
  if (!res.ok) {
    const refusal = await editRefusal(res);
    if (refusal) return refusal;
    throw new Error('Failed to update subscription');
  }
  return { ok: true };
}

// The stored version, for an edit dialog whose own has gone out of date. Null when it no longer exists.
export async function loadLatestSubscription(id: number): Promise<Subscription | null> {
  return getSubscription(id);
}

export async function deleteSubscription(id: number): Promise<void> {
  const res = await authenticatedFetch(`/subscriptions/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete subscription');
}

export async function archiveSubscription(id: number): Promise<void> {
  const res = await authenticatedFetch(`/subscriptions/${id}`, {
    method: 'PUT',
    body: { is_active: false },
  });
  if (!res.ok) throw new Error('Failed to archive subscription');
}

export async function unarchiveSubscription(id: number): Promise<void> {
  const res = await authenticatedFetch(`/subscriptions/${id}`, {
    method: 'PUT',
    body: { is_active: true },
  });
  if (!res.ok) throw new Error('Failed to unarchive subscription');
}

// Focused partial update for the amount-mismatch follow-up prompt fired from the expense
// form when a manual entry linked to a subscription is saved with a different amount than
// the plan's current expected amount (Phase 3, follow-up Item 6). Doesn't touch any other
// field — narrows the blast radius vs the full update, matches the obligation precedent.
export async function updateSubscriptionAmount(id: number, amount: string): Promise<void> {
  const res = await authenticatedFetch(`/subscriptions/${id}`, {
    method: 'PUT',
    body: { amount: Number(amount) },
  });
  if (!res.ok) throw new Error('Failed to update subscription amount');
}
