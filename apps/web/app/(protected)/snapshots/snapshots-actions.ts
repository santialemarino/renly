'use server';

import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { rateLimitedMessage } from '@/lib/i18n/api-errors-server';

export async function upsertSnapshot(
  investmentId: number,
  data: { date: string; value: string; quantity?: string; currency: string },
): Promise<void> {
  const body: Record<string, unknown> = {
    date: data.date,
    value: data.value,
    currency: data.currency,
  };
  if (data.quantity) {
    body.quantity = data.quantity;
  }
  const res = await authenticatedFetch(`/investments/${investmentId}/snapshots`, {
    method: 'POST',
    body,
  });
  if (!res.ok) throw new Error('Failed to save snapshot');
}

export async function createTransaction(
  investmentId: number,
  data: { date: string; amount: string; quantity?: string; currency: string; type: string },
): Promise<void> {
  const body: Record<string, unknown> = {
    date: data.date,
    amount: data.amount,
    currency: data.currency,
    type: data.type,
  };
  if (data.quantity) {
    body.quantity = data.quantity;
  }
  const res = await authenticatedFetch(`/investments/${investmentId}/transactions`, {
    method: 'POST',
    body,
  });
  if (!res.ok) throw new Error('Failed to create transaction');
}

export async function updateTransaction(
  investmentId: number,
  transactionId: number,
  data: { amount: string; quantity?: string; type: string },
): Promise<void> {
  const body: Record<string, unknown> = {
    amount: data.amount,
    type: data.type,
  };
  if (data.quantity) {
    body.quantity = data.quantity;
  }
  const res = await authenticatedFetch(
    `/investments/${investmentId}/transactions/${transactionId}`,
    {
      method: 'PUT',
      body,
    },
  );
  if (!res.ok) throw new Error('Failed to update transaction');
}

export async function deleteTransaction(
  investmentId: number,
  transactionId: number,
): Promise<void> {
  const res = await authenticatedFetch(
    `/investments/${investmentId}/transactions/${transactionId}`,
    {
      method: 'DELETE',
    },
  );
  if (!res.ok) throw new Error('Failed to delete transaction');
}

// The outcome of a price lookup: the price, or null when there is none to show, with a message worth
// showing when the reason is a rate limit rather than a missing price.
export type PriceLookupResult = {
  price: {
    price: number;
    currency: string;
    convertedPrice: number | null;
    convertedCurrency: string | null;
  } | null;
  message: string | null;
};

// Fetches the price for a ticker on a specific date (get from DB or fetch from provider).
// When convertTo is provided, the backend converts the price to the target currency — at the pot's
// dollar rate when `investmentId` names an investment a pot holds, so the figure every owner's share is
// valued from does not depend on who typed it.
export async function fetchPriceForDate(
  ticker: string,
  date: string,
  category: string,
  convertTo?: string,
  investmentId?: number,
): Promise<PriceLookupResult> {
  const qs = new URLSearchParams({ date, category });
  if (convertTo) qs.append('convert_to', convertTo);
  if (investmentId !== undefined) qs.append('investment_id', String(investmentId));
  const res = await authenticatedFetch(`/asset-prices/${ticker}/lookup?${qs}`, { method: 'GET' });
  if (!res.ok) return { price: null, message: await rateLimitedMessage(res) };
  const raw = await res.json();
  if (!raw) return { price: null, message: null };
  return {
    price: {
      price: Number(raw.price),
      currency: raw.currency,
      convertedPrice: raw.converted_price !== null ? Number(raw.converted_price) : null,
      convertedCurrency: raw.converted_currency,
    },
    message: null,
  };
}

// The outcome of a price refresh: how many prices were stored, or failed with a message worth showing (a
// rate limit) or null for the toolbar's generic error.
export type RefreshPricesResult =
  | { ok: true; pricesStored: number }
  | { ok: false; message: string | null };

// Triggers on-demand price refresh for the caller's ticker-linked investments.
export async function refreshPrices(): Promise<RefreshPricesResult> {
  const res = await authenticatedFetch('/asset-prices/refresh', { method: 'POST' });
  if (!res.ok) return { ok: false, message: await rateLimitedMessage(res) };
  const raw = await res.json();
  return { ok: true, pricesStored: raw.prices_stored };
}
