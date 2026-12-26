import 'server-only';

import { cache } from 'react';

import { accountProvenance, summarizeProvenance, UNKNOWN_PROVENANCE } from '@/designs/provenance';
import { getAccounts } from '@/lib/api/accounts';
import { isDesignActive } from '@/lib/design-preview';
import { todayInTimezone } from '@/lib/utils/dates';

// The most rows the API's unpaginated lists return (`MAX_LIST_ROWS` in `app/utils/pagination.py`).
export const ACCOUNT_LIST_CAP = 500;

/*
 * When the reader's cash was last checked, from its accounts' reconciliations. Every account the cash
 * total counts: archived ones and those of the pots the reader can see, as well as their own. A list cut
 * off at the API's cap adds one `unknown`, for the accounts it left out.
 *
 * Read only while a design is on screen, since today's look shows none of it; null then, and when the
 * read fails.
 */
export const readAccountsProvenance = cache(async (timeZone?: string) => {
  if (!(await isDesignActive())) return null;
  const accounts = await getAccounts({ scope: 'all', showArchived: true }).catch(() => null);
  if (accounts === null) return null;
  const today = todayInTimezone(timeZone);
  const items = accounts.map((account) => accountProvenance(account, today));
  if (accounts.length >= ACCOUNT_LIST_CAP) items.push(UNKNOWN_PROVENANCE);
  return summarizeProvenance(items);
});
