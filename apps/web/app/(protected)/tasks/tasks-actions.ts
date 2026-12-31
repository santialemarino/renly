'use server';

import type { TaskFormValues } from '@/app/(protected)/tasks/tasks-form-schema';
import type { TaskRepeat } from '@/lib/api/tasks';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

// 'gone' = the task was deleted meanwhile, from another tab or device.
export type TaskWriteResult = 'ok' | 'gone' | 'failed';

function writeResult(res: Response): TaskWriteResult {
  if (res.ok) return 'ok';
  return res.status === 404 ? 'gone' : 'failed';
}

// Sent again under the same `clientId`, it is stored once.
export async function createTask(
  clientId: string,
  { title, day }: TaskFormValues,
): Promise<TaskWriteResult> {
  return writeResult(
    await authenticatedFetch('/tasks', {
      method: 'POST',
      body: { client_id: clientId, title, due_on: day },
    }),
  );
}

export async function updateTask(
  id: number,
  { title, day }: TaskFormValues,
  rule: TaskRepeat['rule'] | null,
): Promise<TaskWriteResult> {
  return writeResult(
    await authenticatedFetch(`/tasks/${id}`, {
      method: 'PUT',
      body: { title, due_on: day, repeat: rule },
    }),
  );
}

export async function moveTask(id: number, day: string): Promise<TaskWriteResult> {
  return writeResult(
    await authenticatedFetch(`/tasks/${id}/day`, { method: 'PUT', body: { due_on: day } }),
  );
}

export async function deleteTask(id: number): Promise<TaskWriteResult> {
  return writeResult(await authenticatedFetch(`/tasks/${id}`, { method: 'DELETE' }));
}

export async function markTaskDone(id: number): Promise<TaskWriteResult> {
  return writeResult(await authenticatedFetch(`/tasks/${id}/done`, { method: 'POST' }));
}

// 'once' = it is back, as a task that doesn't repeat.
export async function putTaskBack(id: number): Promise<TaskWriteResult | 'once'> {
  const res = await authenticatedFetch(`/tasks/${id}/put-back`, { method: 'POST' });
  if (!res.ok) return writeResult(res);
  const { repeat } = (await res.json()) as { repeat: unknown };
  return repeat === null ? 'once' : 'ok';
}
