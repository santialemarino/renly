import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seriesOf, useSeries } from '@/designs/trazo/charts/use-series';
import type { NetWorthChartPoint } from '@/designs/types';

/*
 * A period changed again while the axis is still moving. The animation is driven by hand: what matters is
 * where the axis is left, never how it gets there.
 */
interface Run {
  onUpdate: (share: number) => void;
  onComplete: () => void;
  stopped: boolean;
}
const runs = vi.hoisted(() => [] as Run[]);
vi.mock('motion/react', () => ({
  useReducedMotion: () => false,
  animate: (_from: number, _to: number, options: Omit<Run, 'stopped'>) => {
    const run = { ...options, stopped: false };
    runs.push(run);
    return { stop: () => (run.stopped = true) };
  },
}));

const point = (date: string, value: number): NetWorthChartPoint => ({
  date,
  value,
  ownValue: null,
});
const YEAR = [point('2026-01-01', 10), point('2026-06-01', 50), point('2026-12-01', 200)];
const HALF = [point('2026-06-01', 50), point('2026-12-01', 200)];

describe('useSeries', () => {
  beforeEach(() => {
    runs.length = 0;
  });

  it('takes the axis back when the period returns before the axis got there', () => {
    const { result, rerender } = renderHook(({ points }) => useSeries(points, 'ARS'), {
      initialProps: { points: YEAR },
    });
    rerender({ points: HALF });
    act(() => runs[0]!.onUpdate(0.5));
    expect(result.current.shown.x).not.toEqual(seriesOf(YEAR, 'ARS').x);

    rerender({ points: YEAR });
    expect(runs[0]!.stopped).toBe(true);
    act(() => runs[1]!.onUpdate(1));
    act(() => runs[1]!.onComplete());
    expect(result.current.shown).toEqual(seriesOf(YEAR, 'ARS'));
    // The line never left, so it is not drawn again.
    expect(result.current.generation).toBe(0);
  });

  it('moves nothing for the same period, and draws a new one once', () => {
    const { result, rerender } = renderHook(({ points }) => useSeries(points, 'ARS'), {
      initialProps: { points: YEAR },
    });
    rerender({ points: [...YEAR] });
    expect(runs).toHaveLength(0);
    rerender({ points: HALF });
    act(() => runs[0]!.onComplete());
    expect(result.current.shown).toEqual(seriesOf(HALF, 'ARS'));
    expect(result.current.generation).toBe(1);
  });
});
