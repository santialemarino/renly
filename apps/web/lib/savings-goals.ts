// The three places a goal can have, in the order money reaches them until the person changes it.
export const GOAL_GROUPS = ['protected', 'important', 'room'] as const;
export type GoalGroup = (typeof GOAL_GROUPS)[number];

// How much a goal asks for each time. `none` asks for nothing.
export const GOAL_RULES = ['fixed', 'income_percent', 'left_percent', 'by_date', 'none'] as const;
export type GoalRule = (typeof GOAL_RULES)[number];

// One with an end (a car), or one that stays (a cushion).
export const GOAL_KINDS = ['ending', 'lasting'] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

// How a group shares its money: one goal before the next, or between them.
export type GoalGroupFill = 'order' | 'even';

export type GoalClosedAs = 'done' | 'cancelled';

export type GoalState = 'on_track' | 'behind' | 'reached' | 'paused' | 'no_target';

export type GoalMovementSource = 'by_hand' | 'monthly' | 'shortfall' | 'closing';

const MONTHS_A_YEAR = 12;
const CENTS = 100;

interface SuggestionInput {
  target: number;
  saved: number;
  // YYYY-MM-DD, like the other days.
  dueOn: string;
  // Exactly one of the two, as in the API.
  everyMonths: number | null;
  // 1 January to 12 December.
  months: number[] | null;
  // The day the goal starts asking; null for from today.
  startsOn: string | null;
}

// A day's month as one number, so the distance between two is a subtraction.
function monthNumber(day: string): number {
  const [year = 0, month = 1] = day.split('-').map(Number);
  return year * MONTHS_A_YEAR + month - 1;
}

/*
 * What a goal still being typed needs each time to get there by its day, in whole units; null when it can't
 * be reached by setting money aside (its day has passed, or it never asks before it). A saved goal's own
 * figure comes from the API. This is the same rule (`goal_progress.py`), for a form with nothing saved yet.
 */
export function neededEachTime(
  { target, saved, dueOn, everyMonths, months, startsOn }: SuggestionInput,
  today: string,
): number | null {
  const missing = Math.max(0, Math.round(target * CENTS) - Math.round(saved * CENTS));
  if (missing === 0) return 0;
  if (dueOn < today) return null;

  const now = monthNumber(today);
  const start = startsOn === null ? now : monthNumber(startsOn);
  const every = everyMonths ?? 1;
  let times = 0;
  for (let month = Math.max(now, start); month <= monthNumber(dueOn); month += 1) {
    const isAsking = months
      ? months.includes((month % MONTHS_A_YEAR) + 1)
      : (month - start) % every === 0;
    if (isAsking) times += 1;
  }
  return times === 0 ? null : Math.ceil(missing / (times * CENTS));
}

// How much of its amount a goal has, from 0 to 100. Only a reached one says 100.
export function goalPercent(saved: number, target: number): number {
  return Math.min(100, Math.floor((saved / target) * 100));
}
