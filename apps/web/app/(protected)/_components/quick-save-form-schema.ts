import { z } from 'zod';

import { buildNoteFormSchema } from '@/app/(protected)/notes/notes-form-schema';
import { TASK_TITLE_MAX } from '@/lib/constants/api-constants';
import { asTaskTitle, type QuickSaveKind } from '@/lib/quick-save-draft';

/*
 * The quick save box's form: a note's rules, or a task's. A task's text is counted as it will be saved, on
 * one line, and in characters as the API does.
 */
export function buildQuickSaveSchema(
  kind: QuickSaveKind,
  requiredMessage: string,
  tooLongMessage: string,
) {
  const day = z.string().nullable();
  if (kind === 'note') return buildNoteFormSchema(requiredMessage, tooLongMessage).extend({ day });
  return z.object({
    body: z
      .string()
      .trim()
      .min(1, requiredMessage)
      .refine((value) => [...asTaskTitle(value)].length <= TASK_TITLE_MAX, tooLongMessage),
    day,
  });
}

export type QuickSaveFormValues = z.infer<ReturnType<typeof buildQuickSaveSchema>>;
