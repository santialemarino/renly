import { describe, expect, it } from 'vitest';

import { addDays, isIsoDate } from '@/lib/utils/dates';

/*
 * The date a guided flow is priced at arrives from a URL, which means it arrives from anywhere. It is
 * passed straight to the API as `as_of_date`, so a value that merely LOOKS like a date reaches the
 * backend and comes back a 422 with nothing on screen to act on.
 */
describe('isIsoDate', () => {
  it('accepts a real calendar date', () => {
    expect(isIsoDate('2026-08-28')).toBe(true);
    expect(isIsoDate('2024-02-29')).toBe(true);
  });

  it('rejects a date-shaped string that is not a date', () => {
    // The case a shape check alone lets through: February has no 31st, and JS rolls it forward to
    // 2026-03-03 rather than failing — so the round-trip is what catches it.
    expect(isIsoDate('2026-02-31')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2025-02-29')).toBe(false);
  });

  it('rejects anything not in YYYY-MM-DD form', () => {
    expect(isIsoDate('2026-8-28')).toBe(false);
    expect(isIsoDate('28/08/2026')).toBe(false);
    expect(isIsoDate('2026-08-28T00:00:00Z')).toBe(false);
    expect(isIsoDate('')).toBe(false);
    expect(isIsoDate('nonsense')).toBe(false);
  });
});

describe('addDays', () => {
  it.each([
    ['2026-12-31', 1, '2027-01-01'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2026-03-01', -1, '2026-02-28'],
    // The day the clocks change in New York has 23 hours.
    ['2026-03-07', 2, '2026-03-09'],
  ])('%s and %i days is %s', (from, days, to) => {
    expect(addDays(from, days)).toBe(to);
  });
});
