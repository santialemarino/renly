'use server';

import type { AccountFormValues } from '@/app/(protected)/accounts/account-form-schema';
import type { AccountReconcileFormValues } from '@/app/(protected)/accounts/account-reconcile-form-schema';
import type { TransferFormValues } from '@/app/(protected)/accounts/transfer-form-schema';
import {
  mapAccountComputedBalance,
  mapAccountReconciliation,
  type AccountComputedBalance,
  type AccountReconciliation,
} from '@/lib/api/account-reconciliations';
import { mapTransferList, type Transfer } from '@/lib/api/transfers';
import type { Page } from '@/lib/api/types';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import type { ApiError } from '@/lib/i18n/api-errors';
import { isRefusal, localizedApiError } from '@/lib/i18n/api-errors-server';
import { getFormatters } from '@/lib/i18n/formatters-server';

function toBody(values: AccountFormValues) {
  const { openingBalance, openingDate, notes, ...rest } = values;
  return {
    ...rest,
    opening_balance: Number(openingBalance || 0),
    opening_date: openingDate,
    notes: notes || null,
  };
}

// The account form's refusals are all coded and all actionable — the currency and opening-date locks,
// and the standing-default lock — so they are returned as data for submitWithLifecycle to surface
// rather than thrown, which the Server Action boundary would reduce to a generic toast.
export type SaveAccountResult = { ok: true } | { ok: false; conflictDetail: string };

export async function createAccount(values: AccountFormValues): Promise<SaveAccountResult> {
  const res = await authenticatedFetch('/accounts', { method: 'POST', body: toBody(values) });
  if (!res.ok) {
    const detail = isRefusal(res) ? await localizedApiError(res) : null;
    if (detail) return { ok: false, conflictDetail: detail };
    throw new Error('Failed to create account');
  }
  return { ok: true };
}

export async function updateAccount(
  id: number,
  values: AccountFormValues,
): Promise<SaveAccountResult> {
  const res = await authenticatedFetch(`/accounts/${id}`, { method: 'PUT', body: toBody(values) });
  if (!res.ok) {
    const detail = isRefusal(res) ? await localizedApiError(res) : null;
    if (detail) return { ok: false, conflictDetail: detail };
    throw new Error('Failed to update account');
  }
  return { ok: true };
}

export async function deleteAccount(id: number): Promise<void> {
  const res = await authenticatedFetch(`/accounts/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete account');
}

export async function archiveAccount(id: number): Promise<void> {
  const res = await authenticatedFetch(`/accounts/${id}/archive`, { method: 'POST' });
  if (!res.ok) throw new Error('Failed to archive account');
}

export async function unarchiveAccount(id: number): Promise<void> {
  const res = await authenticatedFetch(`/accounts/${id}/unarchive`, { method: 'POST' });
  if (!res.ok) throw new Error('Failed to unarchive account');
}

// Drives the Reconciliations sub-section in the expandable account row.
/*
 * One page of an account's reconciliations, newest first.
 *
 * `latestAsOfDate` travels with the page because only the account's MOST RECENT reconciliation may be
 * deleted, and that is a property of the whole history rather than of a page: read off the first row
 * on screen it would offer page 2's newest row as deletable and the API would then refuse it. The API
 * sends the same date its own guard checks.
 */
export async function fetchAccountReconciliations(
  accountId: number,
  page = 1,
): Promise<Page<AccountReconciliation> & { latestAsOfDate: string | null }> {
  const res = await authenticatedFetch(`/accounts/${accountId}/reconciliations?page=${page}`, {
    method: 'GET',
  });
  if (!res.ok) throw new Error('Failed to fetch reconciliations');
  const raw = await res.json();
  return {
    items: raw.items.map(mapAccountReconciliation),
    total: raw.total,
    pageSize: raw.page_size,
    latestAsOfDate: raw.latest_as_of_date,
  };
}

// The account's derived balance at a date, plus who a difference would divide between — the two halves
// of the reconcile dialog's preview. The whole object rather than the bare balance, because on a pot's
// account the dialog also has to say whose money the act is about to move.
export async function fetchAccountComputedBalance(
  accountId: number,
  asOfDate: string,
): Promise<AccountComputedBalance> {
  const res = await authenticatedFetch(
    `/accounts/${accountId}/computed-balance?as_of_date=${encodeURIComponent(asOfDate)}`,
    { method: 'GET' },
  );
  if (!res.ok) throw new Error('Failed to fetch computed balance');
  return mapAccountComputedBalance(await res.json());
}

/*
 * The reconciliation errors carry dates as ISO strings (the API is locale-agnostic by contract), so
 * format them before interpolation — otherwise the message reads "…up to 2026-07-20" next to a page
 * that renders every other date as "Jul 20, 2026". Scoped here because these are the only mapped
 * `apiErrors` codes with a date param; if others gain one, move this into `lib/i18n/api-errors`.
 */
async function localizeDateParams(error: ApiError): Promise<ApiError> {
  const fmt = await getFormatters();
  const params = Object.fromEntries(
    Object.entries(error.params).map(([key, value]) =>
      key.endsWith('_date') && typeof value === 'string' ? [key, fmt.date(value)] : [key, value],
    ),
  );
  return { ...error, params };
}

// Resolves a failed reconciliation response to a localized message for the dialog / toast, with the
// ISO dates in its params formatted first.
async function reconciliationError(res: Response): Promise<string> {
  return (await localizedApiError(res, localizeDateParams)) ?? '';
}

// Resolves a refused transfer to its localized reason (same account, mismatched single-currency
// amounts, or a missing cross-currency amount).
async function transferError(res: Response): Promise<string> {
  return (await localizedApiError(res)) ?? '';
}

// `saved` is the reconciliation as recorded; null when the answer could not be read, the write being done
// either way.
export type ReconcileAccountResult =
  | { ok: true; saved: AccountReconciliation | null }
  | { ok: false; error: string };

// Reconcile an account against its real balance. Returns the localized message on a rejected date
// (in the future, before the account opened, or older than the account's latest reconciliation) so
// the dialog can surface it inline.
export async function reconcileAccount(
  accountId: number,
  values: AccountReconcileFormValues,
): Promise<ReconcileAccountResult> {
  const res = await authenticatedFetch(`/accounts/${accountId}/reconciliations`, {
    method: 'POST',
    body: {
      as_of_date: values.asOfDate,
      statement_balance: Number(values.statementBalance),
    },
  });
  if (!res.ok) return { ok: false, error: await reconciliationError(res) };
  return {
    ok: true,
    saved: await res
      .json()
      .then(mapAccountReconciliation)
      .catch(() => null),
  };
}

// Delete a reconciliation. Returns the localized message when the API refuses (only the account's
// most recent reconciliation may be deleted), so the dialog can report the reason.
export async function deleteAccountReconciliation(
  accountId: number,
  reconciliationId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await authenticatedFetch(
    `/accounts/${accountId}/reconciliations/${reconciliationId}`,
    { method: 'DELETE' },
  );
  if (!res.ok) return { ok: false, error: await reconciliationError(res) };
  return { ok: true };
}

// --- Transfers ---

// Transfers touching one account, on either leg — an account's history must show money arriving as
// well as leaving.
export async function fetchAccountTransfers(accountId: number, page = 1): Promise<Page<Transfer>> {
  const res = await authenticatedFetch(`/transfers?account_id=${accountId}&page=${page}`, {
    method: 'GET',
  });
  if (!res.ok) throw new Error('Failed to fetch transfers');
  const raw = await res.json();
  return { items: mapTransferList(raw), total: raw.total, pageSize: raw.page_size };
}

/*
 * Create a transfer between two of the user's accounts. Returns the localized message when the API
 * refuses — the two accounts are the same, a single-currency transfer credits a different amount than
 * it debits, or a cross-currency transfer omits the credited amount — so the dialog can surface it
 * inline rather than as a generic failure. toAmount is sent only when the user supplied it; the API
 * mirrors fromAmount within one currency and requires it across two.
 */
export async function createTransfer(
  values: TransferFormValues,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await authenticatedFetch('/transfers', {
    method: 'POST',
    body: {
      from_account_id: values.fromAccountId,
      to_account_id: values.toAccountId,
      date: values.date,
      from_amount: Number(values.fromAmount),
      to_amount: values.toAmount ? Number(values.toAmount) : null,
      notes: values.notes || null,
    },
  });
  if (!res.ok) return { ok: false, error: await transferError(res) };
  return { ok: true };
}

// Delete a transfer. Both accounts' balances recompute from the remaining rows.
export async function deleteTransfer(
  transferId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await authenticatedFetch(`/transfers/${transferId}`, { method: 'DELETE' });
  if (!res.ok) return { ok: false, error: await transferError(res) };
  return { ok: true };
}
