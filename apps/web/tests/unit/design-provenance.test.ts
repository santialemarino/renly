import { describe, expect, it } from 'vitest';

import {
  accountProvenance,
  CHECK_WINDOW_DAYS,
  movementProvenance,
  statementProvenance,
  summarizeProvenance,
} from '@/designs/provenance';

const TODAY = '2026-12-26';
const UNKNOWN = { status: 'unknown' };

describe('accountProvenance', () => {
  const at = (lastReconciledDate: string | null, today = TODAY) =>
    accountProvenance({ lastReconciledDate }, today);

  it('is checked by a recent reconciliation, with its date', () => {
    expect(at('2026-12-26')).toEqual({ status: 'checked', asOf: '2026-12-26', days: 0 });
    expect(at('2026-12-03')).toEqual({ status: 'checked', asOf: '2026-12-03', days: 23 });
  });

  it('turns estimated the day after the window ends', () => {
    expect(CHECK_WINDOW_DAYS).toBe(30);
    expect(at('2026-11-26')).toEqual({ status: 'checked', asOf: '2026-11-26', days: 30 });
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

  it('stays checked however old the period, until something changes it', () => {
    expect(at({ isStale: false })).toEqual({ status: 'checked', asOf: '2026-08-20', days: 128 });
    expect(at({ isStale: true })).toEqual({ status: 'estimated', asOf: '2026-08-20', days: 128 });
  });

  it('is estimated while not reconciled, and nothing on a bad date', () => {
    expect(at(null)).toEqual({ status: 'estimated', asOf: null, days: null });
    expect(at({ isStale: false }, 'soon')).toEqual(UNKNOWN);
  });
});

describe('movementProvenance', () => {
  const at = (date: string, accountReconciliationId: number | null = 1) =>
    movementProvenance({ date, accountReconciliationId }, TODAY);

  it('is checked only for the adjustment an account reconciliation posted, within the window', () => {
    expect(at('2026-12-20')).toEqual({ status: 'checked', asOf: '2026-12-20', days: 6 });
    expect(at('2026-10-01').status).toBe('estimated');
  });

  it('says nothing for a card’s adjustment, whose statement may be stale, nor for what was typed', () => {
    const card = { date: '2026-12-20', reconciliationId: 1, accountReconciliationId: null };
    expect(movementProvenance(card, TODAY)).toEqual(UNKNOWN);
    expect(at('2026-12-20', null)).toEqual(UNKNOWN);
  });
});

describe('a date after today', () => {
  it('is unknown in every helper', () => {
    const date = '2026-12-27';
    expect(accountProvenance({ lastReconciledDate: date }, TODAY)).toEqual(UNKNOWN);
    expect(movementProvenance({ date, accountReconciliationId: 1 }, TODAY)).toEqual(UNKNOWN);
    for (const reconciliation of [null, { isStale: false }, { isStale: true }]) {
      expect(statementProvenance({ periodEnd: date, reconciliation }, TODAY)).toEqual(UNKNOWN);
    }
  });
});

describe('summarizeProvenance', () => {
  it('counts each status and finds the dates', () => {
    expect(
      summarizeProvenance([
        { status: 'checked', asOf: '2026-12-20', days: 6 },
        { status: 'checked', asOf: '2026-12-10', days: 16 },
        { status: 'estimated', asOf: '2026-09-01', days: 116 },
        { status: 'estimated', asOf: null, days: null },
        { status: 'unknown' },
      ]),
    ).toEqual({
      checked: 2,
      estimated: 2,
      unknown: 1,
      oldestChecked: '2026-12-10',
      latestCheck: '2026-12-20',
    });
  });

  it('calls nothing checked when there is nothing', () => {
    expect(summarizeProvenance([])).toEqual({
      checked: 0,
      estimated: 0,
      unknown: 0,
      oldestChecked: null,
      latestCheck: null,
    });
  });
});
