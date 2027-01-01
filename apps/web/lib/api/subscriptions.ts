import 'server-only';

import type { SortOrder } from '@/lib/api/types';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

// --- Raw types (API JSON shape, snake_case) ---

interface SubscriptionRaw {
  id: number;
  name: string;
  amount: string;
  currency: string;
  converted_amount: string | null;
  billing_cycle: string;
  next_billing_date: string;
  payment_method: string | null;
  credit_card_id: number | null;
  default_account_id: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

// --- Frontend types (camelCase) ---

export interface Subscription {
  id: number;
  name: string;
  amount: string;
  currency: string;
  convertedAmount: string | null;
  billingCycle: string;
  nextBillingDate: string;
  paymentMethod: string | null;
  creditCardId: number | null;
  defaultAccountId: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// --- Mappers ---

function mapSubscription(raw: SubscriptionRaw): Subscription {
  return {
    id: raw.id,
    name: raw.name,
    amount: raw.amount,
    currency: raw.currency,
    convertedAmount: raw.converted_amount,
    billingCycle: raw.billing_cycle,
    nextBillingDate: raw.next_billing_date,
    paymentMethod: raw.payment_method,
    creditCardId: raw.credit_card_id,
    defaultAccountId: raw.default_account_id,
    isActive: raw.is_active,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

// --- API functions ---

export type SubscriptionSortField =
  | 'name'
  | 'amount'
  | 'currency'
  | 'billing_cycle'
  | 'next_billing_date';

export interface GetSubscriptionsParams {
  search?: string;
  sortBy?: SubscriptionSortField;
  sortOrder?: SortOrder;
  showArchived?: boolean;
  // Archived subscription ids to include alongside the active set — used by the expense
  // edit dialog so a row linked to a since-archived subscription can still surface in
  // the linked-FK dropdown. Server ignores when showArchived=true.
  includeIds?: number[];
  currency?: string;
}

export async function getSubscriptions(
  params: GetSubscriptionsParams = {},
): Promise<Subscription[]> {
  const qs = new URLSearchParams();
  if (params.search) qs.set('search', params.search);
  if (params.sortBy) qs.set('sort_by', params.sortBy);
  if (params.sortOrder) qs.set('sort_order', params.sortOrder);
  if (params.showArchived) qs.set('show_archived', 'true');
  if (params.includeIds && params.includeIds.length > 0) {
    for (const id of params.includeIds) qs.append('include_ids', String(id));
  }
  if (params.currency) qs.set('currency', params.currency);

  const endpoint = qs.toString() ? `/subscriptions?${qs.toString()}` : '/subscriptions';
  const res = await authenticatedFetch(endpoint, { method: 'GET' });
  if (!res.ok) throw new Error('Failed to fetch subscriptions');
  const raw: SubscriptionRaw[] = await res.json();
  return raw.map(mapSubscription);
}

// One subscription, archived or not. Null when it no longer exists.
export async function getSubscription(id: number): Promise<Subscription | null> {
  const res = await authenticatedFetch(`/subscriptions/${id}`, { method: 'GET' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Failed to fetch subscription');
  const raw: SubscriptionRaw = await res.json();
  return mapSubscription(raw);
}
