import { describe, expect, it } from 'vitest';

import { barOf } from '@/designs/aforo/charts/bar';
import { stepBounds, stepPath } from '@/designs/aforo/charts/steps';
import { staffNumbers, windowNumbers } from '@/designs/aforo/staff/numbers';
import {
  baseOf,
  lyingMarks,
  niceStep,
  placeLabels,
  stackParts,
  staffMarks,
  staffScale,
  staffY,
} from '@/designs/aforo/staff/scale';
import { staffWindow, windowMarks, windowY } from '@/designs/aforo/staff/window';
import { createFormatters } from '@/lib/i18n/create-formatters';

const ROOM = { height: 560, top: 128, minBelow: 96 };

describe('aforo: the staff', () => {
  it('starts at its zero and stands the highest value at the top of its room', () => {
    const scale = staffScale({ ...ROOM, above: 8_000_000, owed: 0 });
    expect(staffY(scale, 0)).toBe(464);
    expect(staffY(scale, 8_000_000)).toBeCloseTo(128);
    expect(scale.factor).toBe(1);
  });

  it('enlarges a debt too small to see by a whole factor, and keeps it in its room', () => {
    const scale = staffScale({ ...ROOM, above: 80_000_000, owed: 1_900_000 });
    expect(scale.factor).toBe(5);
    expect(staffY(scale, -1_900_000)).toBeLessThanOrEqual(560 - 44);
    // The side over the zero keeps the scale it would have had.
    expect(staffY(scale, 80_000_000)).toBeCloseTo(128);
  });

  it('draws a large debt to the same scale as what is owned', () => {
    const scale = staffScale({ ...ROOM, above: 2_000_000, owed: 3_000_000 });
    const over = scale.zero - staffY(scale, 2_000_000);
    const under = staffY(scale, -3_000_000) - scale.zero;
    expect(scale.factor).toBe(1);
    expect(under / over).toBeCloseTo(1.5);
    expect(staffY(scale, -3_000_000)).toBeLessThanOrEqual(560);
  });

  it('measures debt alone, and nothing at all', () => {
    const owing = staffScale({ ...ROOM, above: 0, owed: 500_000 });
    expect(staffY(owing, -500_000)).toBeLessThanOrEqual(560);
    expect(staffY(owing, -500_000)).toBeGreaterThan(owing.zero + 100);
    const empty = staffScale({ ...ROOM, above: 0, owed: 0 });
    expect(empty.unit).toBe(0);
    expect(staffMarks(empty, 0).numbers).toEqual([]);
  });

  it('numbers itself in round steps with room between them', () => {
    const scale = staffScale({ ...ROOM, above: 206_801_887.72, owed: 883_583 });
    const { numbers } = staffMarks(scale, 206_801_887.72);
    expect(numbers.map(({ value }) => value)).toEqual([5e7, 1e8, 1.5e8, 2e8, 2.5e8]);
    for (const [index, { y }] of numbers.slice(1).entries()) {
      expect(numbers[index]!.y - y).toBeGreaterThanOrEqual(34);
    }
  });

  it('rounds a step to 1, 2 or 5, and counts in thousands or millions', () => {
    expect([1, 1.1, 3, 7, 0.03].map(niceStep)).toEqual([1, 2, 5, 10, 0.05]);
    expect([900, 45_000, 3_000_000].map(baseOf)).toEqual([1, 1e3, 1e6]);
  });
});

describe('aforo: the numbers on the staff', () => {
  const { value: format } = createFormatters('en');
  const printed = (total: number, owed = 0) => {
    const scale = staffScale({ ...ROOM, above: Math.max(0, total), owed });
    const { base, numbers } = staffNumbers(scale, total, format);
    return [base, numbers.map(({ text }) => text)];
  };

  it.each([
    [900, 1, ['200', '400', '600', '800', '1,000']],
    [12_000, 1e3, ['2', '4', '6', '8', '10', '14']],
    [999_000, 1e3, ['200', '400', '600', '800', '1,200']],
    [1_200_000, 1e3, ['200', '400', '600', '800', '1,000', '1,400']],
    [206_801_887.72, 1e6, ['50', '100', '150', '250']],
    [1_500_000_000, 1e6, ['200', '400', '600', '800', '1,000', '1,200', '1,600', '1,800']],
  ])('counts %d in one unit, written whole', (total, base, texts) => {
    expect(printed(total)).toEqual([base, texts]);
  });

  it('prints none, and so names no unit, at zero', () => {
    expect(printed(0)).toEqual([1, []]);
  });

  it('counts what is left over the zero when the level falls under it', () => {
    expect(printed(-750_000, 750_000)).toEqual([1e3, ['100']]);
  });

  it('leaves out a number another line crosses', () => {
    const scale = staffScale({ ...ROOM, above: 12_000, owed: 0 });
    const { numbers } = staffNumbers(scale, 12_000, format, [staffY(scale, 4_000) - 13]);
    expect(numbers.map(({ text }) => text)).not.toContain('4');
  });

  it.each([
    [900, 850, 1],
    [12_000, 11_400, 1e3],
    [999_000, 950_000, 1e3],
    [1_200_000, 1_100_000, 1e3],
    [206_000_000, 205_950_000, 1e3],
    [1_500_000_000, 1_430_000_000, 1e6],
    [0, -300, 1],
    [-1_200_000, -1_100_000, 1e3],
  ])('reads %d against %d in one unit', (before, after, base) => {
    const marks = windowMarks(staffWindow(300, before, after), () => true);
    const read = windowNumbers(marks, format);
    expect(read.base).toBe(base);
    expect(read.numbers.length).toBeGreaterThan(2);
    for (const { value, text } of read.numbers) {
      expect(Number(text.replaceAll(',', '')) * base).toBeCloseTo(value, 1);
    }
  });
});

describe('aforo: the column', () => {
  const scale = staffScale({ ...ROOM, above: 7_000_000, owed: 3_000_000 });

  it('ends at the net level, with what only covers the debt left out', () => {
    const parts = stackParts(scale, [6_000_000, 4_000_000], 3_000_000);
    expect(parts[0]!.bottom).toBe(scale.zero);
    expect(parts[0]!.bottom - parts[0]!.top).toBeCloseTo(3_000_000 * scale.unit);
    expect(parts[1]!.top).toBeCloseTo(staffY(scale, 7_000_000));
  });

  it('gives a part too small to see the least height, says so, and still ends there', () => {
    const parts = stackParts(scale, [6_990_000, 10_000], 0);
    expect(parts.map(({ isEnlarged }) => isEnlarged)).toEqual([false, true]);
    expect(parts[1]!.bottom - parts[1]!.top).toBeCloseTo(7);
    expect(parts[1]!.top).toBeCloseTo(staffY(scale, 7_000_000));
  });

  it('keeps its labels apart and inside their room', () => {
    const heights = [52, 36, 36];
    const labels = heights.map((height, index) => ({ center: 140 + index * 4, height }));
    const tops = placeLabels(labels, 130, 460, 6);
    expect(tops[0]).toBe(130);
    expect(tops[1]! - tops[0]!).toBeGreaterThanOrEqual(58);
    expect(tops[2]! - tops[1]!).toBeGreaterThanOrEqual(42);
    const low = placeLabels([{ center: 455, height: 36 }], 130, 460, 6);
    expect(low).toEqual([424]);
  });
});

describe('aforo: the staff on its side', () => {
  it('starts on a plain zero, with taller marks on the round ones', () => {
    const marks = lyingMarks(0, 50, 25);
    expect(Object.is(marks[0]!.value, 0)).toBe(true);
    expect(marks[0]).toEqual({ value: 0, at: 0, size: 'major' });
    expect(marks.at(-1)).toMatchObject({ value: 50, at: 100 });
    expect(lyingMarks(3, 3)).toEqual([]);
  });

  it('keeps its zero inside when it goes below', () => {
    const zero = lyingMarks(-50, 50, 25).find(({ value }) => value === 0);
    expect(zero).toMatchObject({ at: 50, size: 'major' });
  });
});

describe('aforo: the window on two readings', () => {
  it('stands them the same distance apart whatever the gap', () => {
    for (const [before, after] of [
      [729_699.9, 718_430],
      [1000, 1250],
      [200_000, -45_000],
    ] as const) {
      const view = staffWindow(300, before, after);
      expect(Math.abs(windowY(view, before) - windowY(view, after))).toBeCloseTo(102);
    }
  });

  it('centres one reading that matched', () => {
    const view = staffWindow(300, 4_850_120, 4_850_120);
    expect(windowY(view, 4_850_120)).toBeCloseTo(150);
    expect(Number.isFinite(staffWindow(300, 0, 0).unit)).toBe(true);
  });

  it('writes a number only where nothing crosses it, and in a base that tells them apart', () => {
    const view = staffWindow(300, 729_699.9, 718_430);
    const all = windowMarks(view, () => true);
    expect(all.base).toBe(1000);
    expect(all.numbers.length).toBeGreaterThan(3);
    expect(windowMarks(view, () => false).numbers).toEqual([]);
    expect(windowMarks(staffWindow(300, 184_350_920, 184_350_820), () => true).base).toBe(1);
  });
});

describe('aforo: the record', () => {
  const xs = [10, 30, 50, 110];
  const runs: [number, number][] = [
    [0, 2],
    [3, 3],
  ];

  it('holds a level halfway to the next point, and stops at a gap in the dates', () => {
    expect(stepBounds(xs, runs, 10)).toEqual([
      [0, 20],
      [20, 40],
      [40, 60],
      [100, 120],
    ]);
  });

  it('draws the treads asked for, and risers only inside a run', () => {
    const bounds = stepBounds(xs, runs, 10);
    const ys = [90, 80, 70, 60];
    expect(stepPath(bounds, ys, runs, (index) => index === 0, false)).toBe('M0.0 90.0H20.0');
    expect(stepPath(bounds, ys, runs, () => false, true)).toBe('M20.0 90.0V80.0M40.0 80.0V70.0');
  });
});

describe('aforo: a bar along its track', () => {
  it('is drawn as long as it is while it can be seen', () => {
    expect(barOf(20, 45)).toEqual({ left: 20, width: 25, isEnlarged: false });
  });

  it('is lengthened to the least that shows, says so, and stays on the track', () => {
    expect(barOf(20, 20.1)).toEqual({ left: 20, width: 1, isEnlarged: true });
    expect(barOf(99.9, 100)).toEqual({ left: 99, width: 1, isEnlarged: true });
  });

  it('is nothing when there is nothing to draw', () => {
    expect(barOf(20, 20)).toEqual({ left: 20, width: 0, isEnlarged: false });
  });
});
