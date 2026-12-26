import { describe, expect, it } from 'vitest';

import { accountProvenance, summarizeProvenance, type Provenance } from '@/designs/provenance';
import {
  barDomain,
  firmPoints,
  labelIndexes,
  lineDomain,
  nearestIndex,
  runsOf,
  shareOf,
  ticksOf,
} from '@/designs/trazo/charts/scale';

describe('lineDomain', () => {
  it('starts at zero when the line comes near it, and closes in when it does not', () => {
    expect(lineDomain([10, 100]).min).toBe(0);
    const close = lineDomain([200, 210]);
    expect(close.min).toBeGreaterThan(190);
    expect(close.max).toBeGreaterThan(210);
  });

  it('keeps zero inside when the line crosses it, and on top when all is below', () => {
    const { min, max } = lineDomain([-50, 80]);
    expect(min).toBeLessThan(-50);
    expect(max).toBeGreaterThan(80);
    expect(lineDomain([-100, -10]).max).toBe(0);
  });

  it('gives a flat line room, at any level', () => {
    for (const value of [0, 7, -7]) {
      const { min, max } = lineDomain([value, value]);
      expect(max).toBeGreaterThan(min);
      expect(shareOf({ min, max }, value)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('barDomain', () => {
  it('always holds zero', () => {
    expect(barDomain([5, 9])).toEqual({ min: 0, max: 9 });
    expect(barDomain([-3, 9])).toEqual({ min: -3, max: 9 });
    expect(barDomain([0, 0])).toEqual({ min: 0, max: 1 });
  });
});

describe('ticksOf', () => {
  it('are round and inside', () => {
    expect(ticksOf({ min: 0, max: 100 })).toEqual([0, 25, 50, 75, 100]);
    expect(ticksOf({ min: -40, max: 60 })).toEqual([-25, 0, 25, 50]);
    expect(ticksOf({ min: 3, max: 3 })).toEqual([]);
  });
});

describe('runsOf', () => {
  it('is one run when the dates are even', () => {
    expect(runsOf(['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01'])).toEqual([[0, 3]]);
  });

  it('breaks where months are missing', () => {
    const dates = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-08-01', '2026-09-01'];
    expect(runsOf(dates)).toEqual([
      [0, 2],
      [3, 4],
    ]);
  });

  it('holds for one point and for none', () => {
    expect(runsOf(['2026-01-01'])).toEqual([[0, 0]]);
    expect(runsOf([])).toEqual([]);
  });
});

describe('labelIndexes', () => {
  it('keeps the latest and drops what would touch', () => {
    expect(labelIndexes([0, 10, 20, 30, 40], 20)).toEqual([0, 2, 4]);
    expect(labelIndexes([0], 20)).toEqual([0]);
    expect(labelIndexes([0, 5], 20)).toEqual([1]);
    expect(labelIndexes([], 20)).toEqual([]);
    // An even step, never a short one at the end.
    expect(labelIndexes([0, 10, 20, 30, 40, 50], 20)).toEqual([1, 3, 5]);
  });
});

describe('nearestIndex', () => {
  it('finds the closest point', () => {
    expect(nearestIndex([0, 50, 100], 70)).toBe(1);
    expect(nearestIndex([0, 50, 100], 900)).toBe(2);
  });
});

describe('firmPoints', () => {
  const MONTHS = ['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'];
  const on = (lastReconciledDate: string | null) =>
    accountProvenance({ lastReconciledDate }, '2026-12-26');
  const firm = (items: Provenance[], dates = MONTHS) =>
    firmPoints(dates, summarizeProvenance(items));

  it('ends with the last month closed by the oldest of the last checks', () => {
    expect(firm([on('2026-12-26'), on('2026-11-30')])).toBe(3);
    expect(firm([on('2026-12-26'), on('2026-11-29')])).toBe(2);
    // Every balance checked these days: the month still running is not closed for anybody.
    expect(firm([on('2026-12-26'), on('2026-12-20')])).toBe(3);
  });

  it('has none when a balance was never checked, or nobody can say', () => {
    expect(firm([on('2026-12-26'), on(null)])).toBe(0);
    expect(firm([on('2026-12-26'), { status: 'unknown' }])).toBe(0);
  });

  it('has none when the period starts after the check, however short it is', () => {
    expect(firm([on('2026-08-31')])).toBe(0);
    expect(firm([on('2026-12-20')], ['2026-12-01'])).toBe(0);
  });

  it('claims nothing with nothing on record', () => {
    expect(firmPoints(MONTHS, null)).toBeNull();
    expect(firm([])).toBeNull();
    expect(firm([{ status: 'unknown' }])).toBeNull();
  });
});
