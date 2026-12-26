import 'server-only';

import { cache } from 'react';

import { accountProvenance, summarizeProvenance } from '@/designs/provenance';
import { getAccounts } from '@/lib/api/accounts';
import { isDesignActive } from '@/lib/design-preview';
import { todayInTimezone } from '@/lib/utils/dates';

/*
 * How much of the reader's cash is checked, from the accounts' last reconciliations. Read only while a
 * design is on screen, since today's look shows none of it; null then, and when the read fails.
 */
export const readAccountsProvenance = cache(async (timeZone?: string) => {
  if (!(await isDesignActive())) return null;
  const accounts = await getAccounts().catch(() => null);
  if (accounts === null) return null;
  const today = todayInTimezone(timeZone);
  return summarizeProvenance(accounts.map((account) => accountProvenance(account, today)));
});
