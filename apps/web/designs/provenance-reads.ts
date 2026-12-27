import 'server-only';

import { cache } from 'react';

import {
  accountProvenance,
  summarizeProvenance,
  UNKNOWN_PROVENANCE,
  type ProvenanceByScope,
} from '@/designs/provenance';
import { getAccounts, type Account } from '@/lib/api/accounts';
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
  const accounts = await readCheckedAccounts();
  return accounts && summarize(accounts, timeZone);
});

// The same, apart for the balances in the reader's own name and those of the pots they share.
export const readAccountsProvenanceByScope = cache(
  async (timeZone?: string): Promise<ProvenanceByScope | null> => {
    const accounts = await readCheckedAccounts();
    if (accounts === null) return null;
    const isCut = accounts.length >= ACCOUNT_LIST_CAP;
    const of = (scope: Account['scope']) =>
      summarize(
        accounts.filter((account) => account.scope === scope),
        timeZone,
        isCut,
      );
    return { yours: of('private'), shared: of('shared') };
  },
);

const readCheckedAccounts = cache(async () => {
  if (!(await isDesignActive())) return null;
  return getAccounts({ scope: 'all', showArchived: true }).catch(() => null);
});

function summarize(
  accounts: Account[],
  timeZone: string | undefined,
  isCut = accounts.length >= ACCOUNT_LIST_CAP,
) {
  const today = todayInTimezone(timeZone);
  const items = accounts.map((account) => accountProvenance(account, today));
  if (isCut) items.push(UNKNOWN_PROVENANCE);
  return summarizeProvenance(items);
}
