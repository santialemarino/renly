import { isReconciliationOwned } from '@/lib/reconciliation';
import { isIsoDate } from '@/lib/utils/dates';

/*
 * Whether a figure was checked against reality ("confirmed") or is what Renly worked out since the last
 * check ("estimated"), derived only from dates and statuses the web already reads.
 *
 * `unknown` is its own answer and the default: a figure nobody can vouch for is never called confirmed,
 * and a design shows nothing for it.
 */

// A check older than this no longer vouches for today's figure.
export const CONFIRMATION_WINDOW_DAYS = 30;

const MS_PER_DAY = 86_400_000;

export type Provenance =
  // Checked on `asOf`, `days` ago. The date is part of the fact: say it with the word.
  | { status: 'confirmed'; asOf: string; days: number }
  // Worked out since `asOf`, or since the start (`asOf` null) when it was never checked.
  | { status: 'estimated'; asOf: string | null; days: number | null }
  | { status: 'unknown' };

export interface ProvenanceSummary {
  confirmed: number;
  estimated: number;
  unknown: number;
  // The oldest check behind the confirmed figures, and the newest check of any.
  oldestConfirmed: string | null;
  latestCheck: string | null;
}

// A figure with nothing on record to judge it by.
export const UNKNOWN_PROVENANCE: Provenance = { status: 'unknown' };

// Whole days between two date-only values, on UTC so a clock change never adds or drops one.
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / MS_PER_DAY);
}

// A figure last checked on a date. A check dated after `today`, or a malformed date, proves nothing.
function fromCheck(checkedOn: string, today: string): Provenance {
  if (!isIsoDate(checkedOn) || !isIsoDate(today)) return UNKNOWN_PROVENANCE;
  const days = daysBetween(checkedOn, today);
  if (days < 0) return UNKNOWN_PROVENANCE;
  return {
    status: days <= CONFIRMATION_WINDOW_DAYS ? 'confirmed' : 'estimated',
    asOf: checkedOn,
    days,
  };
}

// An account's balance: confirmed by its last reconciliation, estimated when it never had one.
export function accountProvenance(
  account: { lastReconciledDate: string | null },
  today: string,
): Provenance {
  if (account.lastReconciledDate === null) return { status: 'estimated', asOf: null, days: null };
  return fromCheck(account.lastReconciledDate, today);
}

// A card statement: confirmed once reconciled, until something changes the period underneath it.
export function statementProvenance(
  statement: { periodEnd: string; reconciliation: { isStale: boolean } | null },
  today: string,
): Provenance {
  if (!isIsoDate(statement.periodEnd) || !isIsoDate(today)) return UNKNOWN_PROVENANCE;
  // Of a closed period, so its age does not make it any less checked.
  const days = Math.max(0, daysBetween(statement.periodEnd, today));
  if (statement.reconciliation === null) return { status: 'estimated', asOf: null, days: null };
  return {
    status: statement.reconciliation.isStale ? 'estimated' : 'confirmed',
    asOf: statement.periodEnd,
    days,
  };
}

/*
 * A movement: only the adjustment a reconciliation posted is backed by a check. The rest are what the user
 * typed, which nothing on the row confirms or denies.
 */
export function movementProvenance(
  entry: { date: string; reconciliationId: number | null; accountReconciliationId: number | null },
  today: string,
): Provenance {
  if (!isReconciliationOwned(entry) || !isIsoDate(entry.date) || !isIsoDate(today)) {
    return UNKNOWN_PROVENANCE;
  }
  return {
    status: 'confirmed',
    asOf: entry.date,
    days: Math.max(0, daysBetween(entry.date, today)),
  };
}

// A holding's value: as good as its last snapshot. None on record says nothing either way.
export function snapshotProvenance(lastSnapshotDate: string | null, today: string): Provenance {
  return lastSnapshotDate === null ? UNKNOWN_PROVENANCE : fromCheck(lastSnapshotDate, today);
}

export function summarizeProvenance(items: Provenance[]): ProvenanceSummary {
  const count = (status: Provenance['status']) =>
    items.filter((item) => item.status === status).length;
  const checks = items.flatMap((item) =>
    item.status !== 'unknown' && item.asOf !== null ? [item.asOf] : [],
  );
  const confirmed = items.flatMap((item) => (item.status === 'confirmed' ? [item.asOf] : []));
  return {
    confirmed: count('confirmed'),
    estimated: count('estimated'),
    unknown: count('unknown'),
    oldestConfirmed: confirmed.sort()[0] ?? null,
    latestCheck: checks.sort().at(-1) ?? null,
  };
}
