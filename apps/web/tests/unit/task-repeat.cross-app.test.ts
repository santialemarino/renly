import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { TaskRepeatRuleRaw } from '@/lib/api/tasks';
import { nextRepeatDay } from '@/lib/task-repeat';

/*
 * The next day of a repeating task, worked out here for a rule that isn't saved yet, is the day the API
 * will give it: both read one list of cases, whose days were read off a calendar. The API's own test of
 * the same list is `test_task_repeat.py`.
 */

interface Case {
  name: string;
  rule: Pick<TaskRepeatRuleRaw, 'every' | 'unit' | 'from'> & Partial<TaskRepeatRuleRaw>;
  anchor_on: string;
  stands_on: string;
  today: string;
  // The times left, this one included.
  remaining?: number;
  next_on: string | null;
}

const API_TESTS = join(__dirname, '..', '..', '..', 'api', 'tests', 'unit');
const CASES = JSON.parse(
  readFileSync(join(API_TESTS, 'fixtures', 'task_repeat_days.json'), 'utf8'),
) as Case[];

describe('nextRepeatDay', () => {
  it('has cases to read', () => {
    expect(CASES.length).toBeGreaterThan(60);
  });

  it.each(CASES.map((one) => [one.name, one] as const))('%s', (_, one) => {
    const { every, unit, from, weekdays = null, month_by: monthBy = null } = one.rule;
    const { until = null, times = null } = one.rule;
    const rule = { every, unit, from, weekdays, monthBy, until, times };
    const position = times === null ? null : times - (one.remaining ?? times) + 1;
    const place = { anchorOn: one.anchor_on, standsOn: one.stands_on, position };
    expect(nextRepeatDay(rule, place, one.today)).toBe(one.next_on);
  });
});
