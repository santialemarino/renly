import { z } from 'zod';

import type { TaskRepeat } from '@/lib/api/tasks';
import { TASK_TITLE_MAX } from '@/lib/constants/api-constants';
import { TASK_REPEAT_FROM, TASK_REPEAT_MONTH_BY, TASK_REPEAT_UNITS } from '@/lib/constants/tasks';
import { readDraft, REPEAT_CHOICES, REPEAT_ENDS, type RepeatProblem } from '@/lib/task-repeat';

interface TaskFormMessages {
  required: string;
  tooLong: string;
  needsDay: string;
  repeat: (problem: RepeatProblem) => string;
}

/*
 * The form of a task; `current` is how the one being edited repeats now. What it gives back has the rule
 * to save, or null for a task that doesn't repeat.
 *
 * The length is counted in characters, as the API does: an emoji is one, not the two units it takes here.
 * The API would give a repeating task with no day today, which is not what was asked, so it is refused here.
 */
export function buildTaskFormSchema(messages: TaskFormMessages, current: TaskRepeat | null) {
  return z
    .object({
      title: z
        .string()
        .trim()
        .min(1, messages.required)
        .refine((value) => [...value].length <= TASK_TITLE_MAX, messages.tooLong),
      day: z.string().nullable(),
      // Optional, because a field that leaves the screen may take its value with it.
      repeat: z.object({
        choice: z.enum(REPEAT_CHOICES),
        every: z.string().optional(),
        unit: z.enum(TASK_REPEAT_UNITS).optional(),
        weekdays: z.array(z.number()).nullable().optional(),
        monthBy: z.enum(TASK_REPEAT_MONTH_BY).optional(),
        from: z.enum(TASK_REPEAT_FROM).optional(),
        ends: z.enum(REPEAT_ENDS).optional(),
        until: z.string().nullable().optional(),
        times: z.string().optional(),
      }),
    })
    .superRefine(({ day, repeat }, ctx) => {
      if (repeat.choice === 'never') return;
      if (day === null) {
        ctx.addIssue({ code: 'custom', path: ['day'], message: messages.needsDay });
        return;
      }
      for (const problem of readDraft(repeat, day, current).problems) {
        ctx.addIssue({
          code: 'custom',
          path: ['repeat', problem.field],
          message: messages.repeat(problem),
        });
      }
    })
    .transform(({ title, day, repeat }) => ({
      title,
      day,
      repeat: day === null ? null : readDraft(repeat, day, current).rule,
    }));
}

type TaskFormSchema = ReturnType<typeof buildTaskFormSchema>;

// What the fields hold, and what is saved.
export type TaskFormInput = z.input<TaskFormSchema>;
export type TaskFormValues = z.output<TaskFormSchema>;
