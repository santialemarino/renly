import { endOfMonth, format, parseISO } from 'date-fns';

import type { ProvenanceSummary } from '@/designs/provenance';

/*
 * The arithmetic of a drawing: where a value or a date goes on the sheet. Nothing here makes up a value;
 * a figure printed anywhere is one the API sent.
 */
export interface Domain {
  min: number;
  max: number;
}

// How much air a line keeps above and below.
const AIR = 0.12;
// A line that lives far from zero is drawn close up. Any lower than this share of its top, from zero.
const NEAR_ZERO = 0.5;
// A stretch this many times longer than the usual one between two points is a gap, not a line.
const GAP_FACTOR = 2.5;

export const lerp = (from: number, to: number, share: number) => from + (to - from) * share;

export const lerpDomain = (from: Domain, to: Domain, share: number): Domain => ({
  min: lerp(from.min, to.min, share),
  max: lerp(from.max, to.max, share),
});

// Where `value` falls in the domain, 0 at its start and 1 at its end.
export const shareOf = ({ min, max }: Domain, value: number) =>
  max === min ? 0.5 : (value - min) / (max - min);

export const timeOf = (date: string) => parseISO(date).getTime();

// The last day of a point's month.
export const monthEnd = (date: string) => format(endOfMonth(parseISO(date)), 'yyyy-MM-dd');

/*
 * How many points of a total over time are firm: those whose month had closed by a day when every balance
 * in it had been checked. Null when nothing is on record, so the line claims nothing either way.
 */
export function firmPoints(dates: string[], provenance: ProvenanceSummary | null): number | null {
  if (provenance === null || provenance.checked + provenance.estimated === 0) return null;
  const { allCheckedUntil } = provenance;
  if (allCheckedUntil === null) return 0;
  return dates.filter((date) => monthEnd(date) <= allCheckedUntil).length;
}

export function timeDomain(dates: string[]): Domain {
  const times = dates.map(timeOf);
  return { min: Math.min(...times), max: Math.max(...times) };
}

// The values a line's axis covers: from zero when the line reaches near it, close up when it does not.
export function lineDomain(values: number[]): Domain {
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (low === high) {
    if (low === 0) return { min: 0, max: 1 };
    const room = Math.abs(low) * AIR;
    return { min: low - room, max: high + room };
  }
  const air = (high - low) * AIR;
  const isPositive = low >= 0;
  const isNegative = high <= 0;
  if (isPositive && low < high * NEAR_ZERO) return { min: 0, max: high + air };
  if (isNegative && high > low * NEAR_ZERO) return { min: low - air, max: 0 };
  return { min: low - air, max: high + air };
}

// Bars stand on zero, whatever they hold.
export function barDomain(values: number[]): Domain {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  return min === max ? { min: 0, max: 1 } : { min, max };
}

// Round values inside the domain, about `count` of them.
export function ticksOf({ min, max }: Domain, count = 4): number[] {
  const span = max - min;
  if (!(span > 0)) return [];
  const rough = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((nice) => nice * magnitude).find((nice) => nice >= rough)!;
  const ticks: number[] = [];
  for (let index = Math.ceil(min / step); index * step <= max; index += 1) {
    ticks.push(index === 0 ? 0 : index * step);
  }
  return ticks;
}

// Which of `count` labels to print so that no two touch: always the first and the last.
export function labelIndexes(xs: number[], room: number): number[] {
  if (xs.length === 0) return [];
  const last = xs.length - 1;
  const kept = [0];
  for (let index = 1; index < last; index += 1) {
    const clearsPrevious = xs[index]! - xs[kept.at(-1)!]! >= room;
    if (clearsPrevious && xs[last]! - xs[index]! >= room) kept.push(index);
  }
  if (last > 0 && xs[last]! - xs[kept.at(-1)!]! >= room * 0.6) kept.push(last);
  return kept;
}

// Runs of consecutive points, broken where the dates between two of them are missing.
export function runsOf(dates: string[]): [number, number][] {
  if (dates.length === 0) return [];
  const times = dates.map(timeOf);
  const steps = times.slice(1).map((time, index) => time - times[index]!);
  const usual = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)] ?? 0;
  const runs: [number, number][] = [];
  let start = 0;
  steps.forEach((step, index) => {
    if (steps.length > 2 && step > usual * GAP_FACTOR) {
      runs.push([start, index]);
      start = index + 1;
    }
  });
  runs.push([start, dates.length - 1]);
  return runs;
}

export function nearestIndex(xs: number[], x: number): number {
  return xs.reduce(
    (best, at, index) => (Math.abs(at - x) < Math.abs(xs[best]! - x) ? index : best),
    0,
  );
}
