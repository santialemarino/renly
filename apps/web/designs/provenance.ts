import { isIsoDate } from '@/lib/utils/dates';

/*
 * What Renly can say about when a figure was last compared with reality, derived only from dates and
 * statuses the web already reads.
 *
 * `checked` claims one thing: somebody compared this with the real balance on `asOf`. It does not say
 * the figure is right today: a movement added or backdated since then changes the figure and nothing
 * marks the check. So a design never shows the mark without its date.
 *
 * `estimated` is a figure whose last check is too old, was undone by a later edit, or never happened.
 * `unknown` is the default: there is nothing on record to say either, and a design shows nothing for it.
 */

// How many days after a check a balance still counts as `checked` rather than `estimated`.
export const CHECK_WINDOW_DAYS = 30;

const MS_PER_DAY = 86_400_000;

export type Provenance =
  // Compared with reality on `asOf`, `days` ago.
  | { status: 'checked'; asOf: string; days: number }
  // Last compared on `asOf`, or never (`asOf` null).
  | { status: 'estimated'; asOf: string | null; days: number | null }
  | { status: 'unknown' };

export interface ProvenanceSummary {
  checked: number;
  estimated: number;
  // Counted, so a total with a part nobody can speak for never looks fully checked.
  unknown: number;
  // The oldest date among the `checked` figures, the one to print beside a mark for all of them.
  oldestChecked: string | null;
  // The `estimated` ones that never had a check at all.
  neverChecked: number;
  // The oldest of the figures' last checks, `estimated` ones included: up to then every one of them had
  // been compared. Null when any was never checked or is `unknown`, since then no date holds for them all.
  allCheckedUntil: string | null;
}

// Apart for what is in the reader's own name and what they share in a pot.
export interface ProvenanceByScope {
  yours: ProvenanceSummary;
  shared: ProvenanceSummary;
}

export const UNKNOWN_PROVENANCE: Provenance = { status: 'unknown' };

// Whole days since a date, on UTC so a clock change never adds or drops one. Null for a malformed date
// or one after `today`: neither can be the date of a check that happened.
function daysSince(date: string, today: string): number | null {
  if (!isIsoDate(date) || !isIsoDate(today)) return null;
  const days = Math.round((Date.parse(today) - Date.parse(date)) / MS_PER_DAY);
  return days < 0 ? null : days;
}

function fromCheck(checkedOn: string, today: string): Provenance {
  const days = daysSince(checkedOn, today);
  if (days === null) return UNKNOWN_PROVENANCE;
  return { status: days <= CHECK_WINDOW_DAYS ? 'checked' : 'estimated', asOf: checkedOn, days };
}

// An account's balance, by the date of its last reconciliation.
export function accountProvenance(
  account: { lastReconciledDate: string | null },
  today: string,
): Provenance {
  if (account.lastReconciledDate === null) return { status: 'estimated', asOf: null, days: null };
  return fromCheck(account.lastReconciledDate, today);
}

/*
 * A card statement, by its reconciliation, on the day it was saved: `checkedOn`, never the period's end,
 * which is the date of the figure and not of the check. The API marks it stale when the period changes
 * under it, and the period is closed, so the edit is what ends the check and not its age.
 */
export function statementProvenance(
  statement: {
    periodEnd: string;
    reconciliation: { checkedOn: string; isStale: boolean } | null;
  },
  today: string,
): Provenance {
  if (daysSince(statement.periodEnd, today) === null) return UNKNOWN_PROVENANCE;
  if (statement.reconciliation === null) return { status: 'estimated', asOf: null, days: null };
  const { checkedOn, isStale } = statement.reconciliation;
  const days = daysSince(checkedOn, today);
  if (days === null) return UNKNOWN_PROVENANCE;
  return { status: isStale ? 'estimated' : 'checked', asOf: checkedOn, days };
}

export function summarizeProvenance(items: Provenance[]): ProvenanceSummary {
  const count = (status: Provenance['status']) =>
    items.filter((item) => item.status === status).length;
  const lastChecks = items.flatMap((item) =>
    item.status !== 'unknown' && item.asOf !== null ? [item.asOf] : [],
  );
  const checked = items.flatMap((item) => (item.status === 'checked' ? [item.asOf] : []));
  return {
    checked: count('checked'),
    estimated: count('estimated'),
    unknown: count('unknown'),
    oldestChecked: checked.sort()[0] ?? null,
    neverChecked: items.filter((item) => item.status === 'estimated' && item.asOf === null).length,
    allCheckedUntil: lastChecks.length === items.length ? (lastChecks.sort()[0] ?? null) : null,
  };
}
