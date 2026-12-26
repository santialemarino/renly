import { describe, expect, it } from 'vitest';

import {
  accountProvenance,
  CONFIRMATION_WINDOW_DAYS,
  movementProvenance,
  snapshotProvenance,
  statementProvenance,
  summarizeProvenance,
} from '@/designs/provenance';

const TODAY = '2026-12-26';
const UNKNOWN = { status: 'unknown' };

describe('accountProvenance', () => {
  const at = (lastReconciledDate: string | null, today = TODAY) =>
    accountProvenance({ lastReconciledDate }, today);

  it('is confirmed by a recent reconciliation, with its date', () => {
    expect(at('2026-12-26')).toEqual({ status: 'confirmed', asOf: '2026-12-26', days: 0 });
    expect(at('2026-12-03')).toEqual({ status: 'confirmed', asOf: '2026-12-03', days: 23 });
  });

  it('turns estimated the day after the window ends', () => {
    expect(CONFIRMATION_WINDOW_DAYS).toBe(30);
    expect(at('2026-11-26')).toEqual({ status: 'confirmed', asOf: '2026-11-26', days: 30 });
    expect(at('2026-11-25')).toEqual({ status: 'estimated', asOf: '2026-11-25', days: 31 });
  });

  it('is estimated, since the start, when it was never reconciled', () => {
    expect(at(null)).toEqual({ status: 'estimated', asOf: null, days: null });
  });

  it('says nothing for a check it cannot place', () => {
    expect(at('2026-12-27')).toEqual(UNKNOWN);
    expect(at('')).toEqual(UNKNOWN);
    expect(at('2026-02-31')).toEqual(UNKNOWN);
    expect(at('2026-12-20', 'today')).toEqual(UNKNOWN);
  });
});

describe('statementProvenance', () => {
  const at = (reconciliation: { isStale: boolean } | null, periodEnd = '2026-08-20') =>
    statementProvenance({ periodEnd, reconciliation }, TODAY);

  it('stays confirmed however old the period, until something changes it', () => {
    expect(at({ isStale: false })).toEqual({ status: 'confirmed', asOf: '2026-08-20', days: 128 });
    expect(at({ isStale: true })).toEqual({ status: 'estimated', asOf: '2026-08-20', days: 128 });
  });

  it('is estimated while not reconciled, and nothing on a bad date', () => {
    expect(at(null)).toEqual({ status: 'estimated', asOf: null, days: null });
    expect(at({ isStale: false }, 'soon')).toEqual(UNKNOWN);
  });
});

describe('snapshotProvenance and movementProvenance', () => {
  it('says nothing for a holding with no snapshot', () => {
    expect(snapshotProvenance(null, TODAY)).toEqual(UNKNOWN);
    expect(snapshotProvenance('2026-12-25', TODAY).status).toBe('confirmed');
    expect(snapshotProvenance('2026-10-01', TODAY).status).toBe('estimated');
  });

  it('confirms only the adjustment a reconciliation posted', () => {
    const entry = { date: '2026-12-20', reconciliationId: null, accountReconciliationId: null };
    expect(movementProvenance(entry, TODAY)).toEqual(UNKNOWN);
    const confirmed = { status: 'confirmed', asOf: '2026-12-20', days: 6 };
    expect(movementProvenance({ ...entry, reconciliationId: 1 }, TODAY)).toEqual(confirmed);
    expect(movementProvenance({ ...entry, accountReconciliationId: 1 }, TODAY)).toEqual(confirmed);
  });
});

describe('summarizeProvenance', () => {
  it('counts each status and finds the dates', () => {
    expect(
      summarizeProvenance([
        { status: 'confirmed', asOf: '2026-12-20', days: 6 },
        { status: 'confirmed', asOf: '2026-12-10', days: 16 },
        { status: 'estimated', asOf: '2026-09-01', days: 116 },
        { status: 'estimated', asOf: null, days: null },
        { status: 'unknown' },
      ]),
    ).toEqual({
      confirmed: 2,
      estimated: 2,
      unknown: 1,
      oldestConfirmed: '2026-12-10',
      latestCheck: '2026-12-20',
    });
  });

  it('confirms nothing when there is nothing', () => {
    expect(summarizeProvenance([])).toEqual({
      confirmed: 0,
      estimated: 0,
      unknown: 0,
      oldestConfirmed: null,
      latestCheck: null,
    });
  });
});
