import { describe, expect, it } from 'vitest';

import {
  accountProvenance,
  CHECK_WINDOW_DAYS,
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
  const at = (isStale: boolean, checkedOn = '2026-08-24', periodEnd = '2026-08-20') =>
    statementProvenance({ periodEnd, reconciliation: { checkedOn, isStale } }, TODAY);

  it('is dated by the day it was reconciled, not by the end of its period', () => {
    expect(at(false)).toEqual({ status: 'checked', asOf: '2026-08-24', days: 124 });
  });

  it('stays checked however old the period, until something changes it', () => {
    expect(at(false).status).toBe('checked');
    expect(at(true)).toEqual({ status: 'estimated', asOf: '2026-08-24', days: 124 });
  });

  it('is estimated while not reconciled, and nothing on a bad date', () => {
    expect(statementProvenance({ periodEnd: '2026-08-20', reconciliation: null }, TODAY)).toEqual({
      status: 'estimated',
      asOf: null,
      days: null,
    });
    expect(at(false, 'soon')).toEqual(UNKNOWN);
    expect(at(false, '2026-08-24', 'soon')).toEqual(UNKNOWN);
  });
});

describe('a date after today', () => {
  it('is unknown in every helper', () => {
    const date = '2026-12-27';
    expect(accountProvenance({ lastReconciledDate: date }, TODAY)).toEqual(UNKNOWN);
    for (const isStale of [false, true]) {
      const reconciliation = { checkedOn: TODAY, isStale };
      expect(statementProvenance({ periodEnd: date, reconciliation }, TODAY)).toEqual(UNKNOWN);
      const later = { periodEnd: TODAY, reconciliation: { checkedOn: date, isStale } };
      expect(statementProvenance(later, TODAY)).toEqual(UNKNOWN);
    }
    expect(statementProvenance({ periodEnd: date, reconciliation: null }, TODAY)).toEqual(UNKNOWN);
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
      neverChecked: 1,
      allCheckedUntil: null,
    });
  });

  it('calls nothing checked when there is nothing', () => {
    expect(summarizeProvenance([])).toEqual({
      checked: 0,
      estimated: 0,
      unknown: 0,
      oldestChecked: null,
      neverChecked: 0,
      allCheckedUntil: null,
    });
  });

  describe('the day by which every balance had been checked', () => {
    const checked = (asOf: string) => accountProvenance({ lastReconciledDate: asOf }, TODAY);
    const never = accountProvenance({ lastReconciledDate: null }, TODAY);

    it('is the oldest of the last checks, whether or not they still count', () => {
      expect(
        summarizeProvenance([checked('2026-12-20'), checked('2026-12-05')]).allCheckedUntil,
      ).toBe('2026-12-05');
      const mixed = summarizeProvenance([
        checked('2026-12-20'),
        checked('2026-08-14'),
        checked('2026-10-02'),
      ]);
      expect(mixed.allCheckedUntil).toBe('2026-08-14');
      expect(mixed.neverChecked).toBe(0);
    });

    it('is no day at all once one of them was never checked', () => {
      const summary = summarizeProvenance([checked('2026-12-20'), never, checked('2026-12-05')]);
      expect(summary.allCheckedUntil).toBeNull();
      expect(summary.neverChecked).toBe(1);
    });

    it('is no day at all with one nobody can speak for', () => {
      const summary = summarizeProvenance([checked('2026-12-20'), { status: 'unknown' }]);
      expect(summary.allCheckedUntil).toBeNull();
      expect(summary.neverChecked).toBe(0);
    });
  });
});
