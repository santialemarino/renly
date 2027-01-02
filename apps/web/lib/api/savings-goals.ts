import 'server-only';

import type { Page, PageRaw } from '@/lib/api/types';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import type {
  GoalClosedAs,
  GoalGroup,
  GoalGroupFill,
  GoalKind,
  GoalMovementSource,
  GoalRule,
  GoalState,
} from '@/lib/savings-goals';

// --- Raw types (API JSON shape, snake_case) ---

interface GoalProgressRaw {
  state: GoalState;
  gives: string | null;
  needed: string | null;
  times_left: number | null;
  date_passed: boolean;
  ways_out: { each_time: string | null; due_on: string | null; target: string | null } | null;
  skipped_currencies: string[];
}

interface SavingsGoalRaw {
  id: number;
  name: string;
  target: string | null;
  currency: string;
  due_on: string | null;
  group: GoalGroup;
  position: number | null;
  kind: GoalKind;
  rule: GoalRule;
  rule_amount: string | null;
  rule_percent: string | null;
  every_months: number | null;
  months: number[] | null;
  starts_on: string | null;
  closed_at: string | null;
  closed_as: GoalClosedAs | null;
  updated_at: string;
  saved: string;
  saved_at_close: string | null;
  progress: GoalProgressRaw | null;
}

interface FreeMoneyRaw {
  currency: string;
  free: string;
}

interface FreeMoneyListRaw {
  items: FreeMoneyRaw[];
  converted_free: string | null;
  skipped_currencies: string[];
}

interface GoalMovementRaw {
  id: number;
  amount: string;
  moved_on: string;
  source: GoalMovementSource;
}

// --- Frontend types (camelCase) ---

// Ways a goal that is behind can still be reached; each is null when it can't work.
export interface GoalWaysOut {
  eachTime: string | null;
  dueOn: string | null;
  target: string | null;
}

export interface GoalProgress {
  state: GoalState;
  // What its rule gives each time, and what it would take to get there by its day.
  gives: string | null;
  needed: string | null;
  timesLeft: number | null;
  datePassed: boolean;
  waysOut: GoalWaysOut | null;
  // Left out of `gives` because they have no rate.
  skippedCurrencies: string[];
}

export interface SavingsGoal {
  id: number;
  name: string;
  target: string | null;
  currency: string;
  dueOn: string | null;
  group: GoalGroup;
  // Null once it is closed.
  position: number | null;
  kind: GoalKind;
  rule: GoalRule;
  ruleAmount: string | null;
  rulePercent: string | null;
  everyMonths: number | null;
  months: number[] | null;
  startsOn: string | null;
  closedAt: string | null;
  closedAs: GoalClosedAs | null;
  updatedAt: string;
  saved: string;
  savedAtClose: string | null;
  // Null once it is closed.
  progress: GoalProgress | null;
}

export interface GoalGroupSettings {
  group: GoalGroup;
  // Null for the translated name.
  name: string | null;
  fill: GoalGroupFill;
}

// The money no goal has in one currency. Below 0, more than that was spent.
export interface FreeMoney {
  currency: string;
  free: string;
}

export interface FreeMoneyList {
  items: FreeMoney[];
  // All of it in the display currency, only to show.
  convertedFree: string | null;
  // Left out of `convertedFree` because they have no rate.
  skippedCurrencies: string[];
}

export interface GoalMovement {
  id: number;
  // Below 0 when it was taken out.
  amount: string;
  movedOn: string;
  source: GoalMovementSource;
}

// --- Mappers ---

function mapProgress(raw: GoalProgressRaw): GoalProgress {
  const ways = raw.ways_out;
  return {
    state: raw.state,
    gives: raw.gives,
    needed: raw.needed,
    timesLeft: raw.times_left,
    datePassed: raw.date_passed,
    waysOut: ways && { eachTime: ways.each_time, dueOn: ways.due_on, target: ways.target },
    skippedCurrencies: raw.skipped_currencies,
  };
}

function mapSavingsGoal(raw: SavingsGoalRaw): SavingsGoal {
  return {
    id: raw.id,
    name: raw.name,
    target: raw.target,
    currency: raw.currency,
    dueOn: raw.due_on,
    group: raw.group,
    position: raw.position,
    kind: raw.kind,
    rule: raw.rule,
    ruleAmount: raw.rule_amount,
    rulePercent: raw.rule_percent,
    everyMonths: raw.every_months,
    months: raw.months,
    startsOn: raw.starts_on,
    closedAt: raw.closed_at,
    closedAs: raw.closed_as,
    updatedAt: raw.updated_at,
    saved: raw.saved,
    savedAtClose: raw.saved_at_close,
    progress: raw.progress && mapProgress(raw.progress),
  };
}

// --- API functions ---

// The open goals, by group and then by place, or the closed ones, last closed first.
export async function getSavingsGoals({ closed }: { closed: boolean }): Promise<SavingsGoal[]> {
  const res = await authenticatedFetch(`/savings-goals?closed=${closed}`, { method: 'GET' });
  if (!res.ok) throw new Error('Failed to fetch savings goals');
  const { items }: { items: SavingsGoalRaw[] } = await res.json();
  return items.map(mapSavingsGoal);
}

// One goal; null when it no longer exists.
export async function getSavingsGoal(id: number): Promise<SavingsGoal | null> {
  const res = await authenticatedFetch(`/savings-goals/${id}`, { method: 'GET' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Failed to fetch savings goal');
  return mapSavingsGoal(await res.json());
}

// The three groups, in the person's order.
export async function getGoalGroups(): Promise<GoalGroupSettings[]> {
  const res = await authenticatedFetch('/savings-goals/groups', { method: 'GET' });
  if (!res.ok) throw new Error('Failed to fetch goal groups');
  const { items }: { items: GoalGroupSettings[] } = await res.json();
  return items.map(({ group, name, fill }) => ({ group, name, fill }));
}

// The free money, a row per currency.
export async function getFreeMoney(): Promise<FreeMoneyList> {
  const res = await authenticatedFetch('/savings-goals/free-money', { method: 'GET' });
  if (!res.ok) throw new Error('Failed to fetch free money');
  const raw: FreeMoneyListRaw = await res.json();
  return {
    items: raw.items.map(({ currency, free }) => ({ currency, free })),
    convertedFree: raw.converted_free,
    skippedCurrencies: raw.skipped_currencies,
  };
}

// One page of a goal's movements, newest first.
export async function getGoalMovements(id: number, page: number): Promise<Page<GoalMovement>> {
  const res = await authenticatedFetch(`/savings-goals/${id}/movements?page=${page}`, {
    method: 'GET',
  });
  if (!res.ok) throw new Error('Failed to fetch goal movements');
  const raw: PageRaw<GoalMovementRaw> = await res.json();
  return {
    items: raw.items.map(({ id: movementId, amount, moved_on, source }) => ({
      id: movementId,
      amount,
      movedOn: moved_on,
      source,
    })),
    total: raw.total,
    pageSize: raw.page_size,
  };
}
