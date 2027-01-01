import 'server-only';

import { getTranslations } from 'next-intl/server';

import { parseApiError, resolveApiError, type ApiError } from '@/lib/i18n/api-errors';

/*
 * Server-side twin of `lib/i18n/api-errors` (the same split as `formatters` / `formatters-server`):
 * that module is deliberately isomorphic and so cannot import `next-intl/server`, while every Server
 * Action needs exactly this — resolve a failed response to a localized reason.
 *
 * Why every action needs it: the Server Action boundary strips prototype chains, so a thrown error
 * arrives client-side as a plain `Error` with its message lost. An action must therefore return the
 * refusal as DATA (`{ ok: false, conflictDetail }`), which means translating it here rather than
 * throwing. `useEntityFormDialog.submitWithLifecycle` understands that shape.
 */

// Resolves a failed response to a localized message (mapped API `code`, else the raw `detail`), or
// null when the body carries neither — the caller then falls back to its own generic error rather
// than surfacing an empty toast. `transform` adapts the parsed error first (dates, say).
export async function localizedApiError(
  res: Response,
  transform?: (error: ApiError) => Promise<ApiError>,
): Promise<string | null> {
  const parsed = await parseApiError(res);
  if (!parsed.code && !parsed.detail) return null;
  const t = await getTranslations('apiErrors');
  return resolveApiError(t, transform ? await transform(parsed) : parsed, '') || null;
}

/*
 * The statuses a mutation can be refused with for a reason worth showing. 400 is the domain-rule
 * refusal (a mismatched funding account, a rejected transfer); 403 is a permission the caller's page
 * thought they had and no longer does (a group admin demoted in another tab); 404 covers a link whose
 * target has been deleted in another tab, which `NotFoundError` answers with and which is otherwise
 * indistinguishable from a crash; 409 is the "conflicts with existing state" family
 * (reconciliation-owned entries, a currency lock, a group's last admin); 429 is a rate limit, which
 * every route has (a global default, tighter on auth, email-sending, import and export routes) and
 * which resolves to "too many attempts, try again in N minutes" from its `Retry-After`. Anything else
 * is a genuine failure and stays a throw.
 *
 * 403 is safe to surface because `localizedApiError` returns null unless the body carries a `code` or
 * `detail`, so an auth-layer 403 with no domain payload still falls through to the caller's own generic
 * message rather than leaking anything.
 */
export const REFUSAL_STATUSES = [400, 403, 404, 409, 429];

// Whether a failed response is a refusal whose reason should be surfaced rather than thrown.
export function isRefusal(res: Response): boolean {
  return REFUSAL_STATUSES.includes(res.status);
}

// What a refused edit answers. `editConflict` marks the one refusal the dialog can offer a way out of: the
// record changed after the edit was opened, so it can load the newer version (`useEntityFormDialog`).
export interface EditRefusal {
  ok: false;
  conflictDetail: string;
  editConflict?: boolean;
}

// The refusal of an edit that said which version it started from, or null for a failure with no reason
// worth showing, which the caller throws on.
export async function editRefusal(res: Response): Promise<EditRefusal | null> {
  if (!isRefusal(res)) return null;
  const { code } = await parseApiError(res.clone());
  const conflictDetail = await localizedApiError(res);
  return conflictDetail
    ? { ok: false, conflictDetail, editConflict: code === 'edit_conflict' }
    : null;
}

// The localized "too many attempts, try again in N minutes" for a rate-limited (429) response, else
// null. For an action whose other failures are a fixed status rather than a reason worth showing.
export async function rateLimitedMessage(res: Response): Promise<string | null> {
  return res.status === 429 ? localizedApiError(res) : null;
}
