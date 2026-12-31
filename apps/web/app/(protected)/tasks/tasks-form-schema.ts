import { z } from 'zod';

import { TASK_TITLE_MAX } from '@/lib/constants/api-constants';

interface TaskFormMessages {
  required: string;
  tooLong: string;
  needsDay: string;
}

// The length is counted in characters, as the API does: an emoji is one, not the two units it takes here.
// The API would give a repeating task with no day today, which is not what was asked, so it is refused here.
export function buildTaskFormSchema(messages: TaskFormMessages, repeats: boolean) {
  return z.object({
    title: z
      .string()
      .trim()
      .min(1, messages.required)
      .refine((value) => [...value].length <= TASK_TITLE_MAX, messages.tooLong),
    day: z
      .string()
      .nullable()
      .refine((value) => !repeats || value !== null, messages.needsDay),
  });
}

export type TaskFormValues = z.infer<ReturnType<typeof buildTaskFormSchema>>;
