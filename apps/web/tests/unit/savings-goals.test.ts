import { describe, expect, it } from 'vitest';

import { neededEachTime } from '@/lib/savings-goals';

const TODAY = '2027-01-02';

type Case = [
  target: number,
  saved: number,
  dueOn: string,
  everyMonths: number | null,
  months: number[] | null,
  startsOn: string | null,
  needed: number | null,
];

// The last figure of each is what the API's own `progress_of` answers for that goal on that day.
const SERVER_ANSWERS: Case[] = [
  [1000, 0, '2027-01-31', 1, null, null, 1000],
  [1000, 100.5, '2027-09-15', 1, null, null, 100],
  [1000, 0, '2028-06-30', 3, null, '2026-11-10', 167],
  [1000, 0, '2027-12-31', 4, null, '2027-03-05', 334],
  [999.99, 0, '2027-06-30', 2, null, null, 334],
  [5000, 10, '2028-07-01', null, [6, 12], null, 1664],
  [5000, 0, '2027-05-01', null, [6, 12], null, null],
  [500, 0, '2029-02-01', null, [1, 2, 7], '2027-02-15', 72],
  [500, 0, '2027-01-01', 1, null, null, null],
  [500, 600, '2027-01-01', 1, null, null, 0],
  [700, 0, '2027-02-01', 1, null, '2027-04-01', null],
];

describe('neededEachTime', () => {
  it.each(SERVER_ANSWERS)(
    'agrees with the API: %s with %s by %s, every %s, months %s, from %s',
    (target, saved, dueOn, everyMonths, months, startsOn, needed) => {
      const goal = { target, saved, dueOn, everyMonths, months, startsOn };
      expect(neededEachTime(goal, TODAY)).toBe(needed);
    },
  );
});
