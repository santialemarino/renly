'use server';

import {
  getGoalMovements,
  getSavingsGoal,
  type GoalMovement,
  type SavingsGoal,
} from '@/lib/api/savings-goals';
import type { Page } from '@/lib/api/types';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { editRefusal, type EditRefusal } from '@/lib/i18n/api-errors-server';
import type { GoalClosedAs, GoalGroup, GoalGroupFill } from '@/lib/savings-goals';

// Everything a save replaces about a goal: all but its place in its group and what it has.
export type GoalPlan = Pick<
  SavingsGoal,
  | 'name'
  | 'target'
  | 'currency'
  | 'dueOn'
  | 'group'
  | 'kind'
  | 'rule'
  | 'ruleAmount'
  | 'rulePercent'
  | 'everyMonths'
  | 'months'
  | 'startsOn'
>;

export type GoalWriteResult = { ok: true } | EditRefusal;

function toBody(plan: GoalPlan) {
  const { dueOn, ruleAmount, rulePercent, everyMonths, startsOn, ...rest } = plan;
  return {
    ...rest,
    due_on: dueOn,
    rule_amount: ruleAmount,
    rule_percent: rulePercent,
    every_months: everyMonths,
    starts_on: startsOn,
  };
}

// The reason when the API says no, and an error for anything else.
async function refusalOf(res: Response): Promise<EditRefusal> {
  const refusal = await editRefusal(res);
  if (!refusal) throw new Error('Failed to save savings goal');
  return refusal;
}

async function writeResult(res: Response): Promise<GoalWriteResult> {
  return res.ok ? { ok: true } : refusalOf(res);
}

// Sent again under the same `clientId`, it is stored once and answers with the same goal.
export async function createGoal(
  clientId: string,
  plan: GoalPlan,
): Promise<{ ok: true; id: number } | EditRefusal> {
  const res = await authenticatedFetch('/savings-goals', {
    method: 'POST',
    body: { client_id: clientId, ...toBody(plan) },
  });
  if (!res.ok) return refusalOf(res);
  const { id } = (await res.json()) as { id: number };
  return { ok: true, id };
}

// `expectedUpdatedAt` is the `updatedAt` the form was filled from: an edit of an older version is refused
// with `editConflict` instead of overwriting what changed since.
export async function updateGoal(
  id: number,
  plan: GoalPlan,
  expectedUpdatedAt: string,
): Promise<GoalWriteResult> {
  return writeResult(
    await authenticatedFetch(`/savings-goals/${id}`, {
      method: 'PUT',
      body: { ...toBody(plan), expected_updated_at: expectedUpdatedAt },
    }),
  );
}

// The stored version, for an edit dialog whose own has gone out of date. Null when it no longer exists.
export async function loadLatestGoal(id: number): Promise<SavingsGoal | null> {
  return getSavingsGoal(id);
}

export async function moveGoal(
  id: number,
  group: GoalGroup,
  position: number,
): Promise<GoalWriteResult> {
  return writeResult(
    await authenticatedFetch(`/savings-goals/${id}/place`, {
      method: 'PUT',
      body: { group, position },
    }),
  );
}

export async function deleteGoal(id: number): Promise<GoalWriteResult> {
  return writeResult(await authenticatedFetch(`/savings-goals/${id}`, { method: 'DELETE' }));
}

export async function pauseGoal(id: number): Promise<GoalWriteResult> {
  return writeResult(await authenticatedFetch(`/savings-goals/${id}/pause`, { method: 'POST' }));
}

export async function resumeGoal(id: number): Promise<GoalWriteResult> {
  return writeResult(await authenticatedFetch(`/savings-goals/${id}/resume`, { method: 'POST' }));
}

export async function closeGoal(id: number, closedAs: GoalClosedAs): Promise<GoalWriteResult> {
  return writeResult(
    await authenticatedFetch(`/savings-goals/${id}/close`, {
      method: 'POST',
      body: { closed_as: closedAs },
    }),
  );
}

export async function reopenGoal(id: number): Promise<GoalWriteResult> {
  return writeResult(await authenticatedFetch(`/savings-goals/${id}/reopen`, { method: 'POST' }));
}

// Sets money aside for a goal or takes it out. Sent again under the same `clientId`, it is stored once.
export async function moveGoalMoney(
  id: number,
  direction: 'set-aside' | 'take-out',
  { clientId, amount, movedOn }: { clientId: string; amount: string; movedOn: string },
): Promise<GoalWriteResult> {
  return writeResult(
    await authenticatedFetch(`/savings-goals/${id}/${direction}`, {
      method: 'POST',
      body: { client_id: clientId, amount, moved_on: movedOn },
    }),
  );
}

export async function loadGoalMovements(id: number, page: number): Promise<Page<GoalMovement>> {
  return getGoalMovements(id, page);
}

export async function reorderGoalGroups(groups: GoalGroup[]): Promise<GoalWriteResult> {
  return writeResult(
    await authenticatedFetch('/savings-goals/groups/order', { method: 'PUT', body: { groups } }),
  );
}

// Null gives the group its translated name back.
export async function renameGoalGroup(
  group: GoalGroup,
  name: string | null,
): Promise<GoalWriteResult> {
  return writeResult(
    await authenticatedFetch(`/savings-goals/groups/${group}/name`, {
      method: 'PUT',
      body: { name },
    }),
  );
}

export async function setGoalGroupFill(
  group: GoalGroup,
  fill: GoalGroupFill,
): Promise<GoalWriteResult> {
  return writeResult(
    await authenticatedFetch(`/savings-goals/groups/${group}/fill`, {
      method: 'PUT',
      body: { fill },
    }),
  );
}
