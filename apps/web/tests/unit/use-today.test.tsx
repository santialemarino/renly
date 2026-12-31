import { act, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useToday } from '@/lib/hooks/use-today';

const ZONE = 'America/Argentina/Buenos_Aires';

beforeEach(() => {
  vi.useFakeTimers();
  // A minute to midnight in Buenos Aires.
  vi.setSystemTime(new Date('2027-01-01T02:59:00Z'));
});
afterEach(() => void vi.useRealTimers());

describe('useToday', () => {
  it('draws the day the server had first, so both draw the same page', () => {
    const Day = () => <p>{useToday('2020-01-01', ZONE)}</p>;
    expect(renderToString(<Day />)).toBe('<p>2020-01-01</p>');
  });

  it("moves on at the person's midnight with the page left open", () => {
    const { result } = renderHook(() => useToday('2026-12-31', ZONE));
    expect(result.current).toBe('2026-12-31');
    act(() => void vi.advanceTimersByTime(60_000));
    expect(result.current).toBe('2027-01-01');
  });

  it('is right at once on coming back to the page', () => {
    const { result } = renderHook(() => useToday('2026-12-31', ZONE));
    vi.setSystemTime(new Date('2027-01-03T12:00:00Z'));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(result.current).toBe('2027-01-03');
  });
});
