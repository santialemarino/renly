import { z } from 'zod';

import { NOTE_BODY_MAX } from '@/lib/constants/api-constants';

// The length is counted in characters, as the API does: an emoji is one, not the two units it takes here.
export function buildNoteFormSchema(requiredMessage: string, tooLongMessage: string) {
  return z.object({
    body: z
      .string()
      .trim()
      .min(1, requiredMessage)
      .refine((value) => [...value].length <= NOTE_BODY_MAX, tooLongMessage),
  });
}

export type NoteFormValues = z.infer<ReturnType<typeof buildNoteFormSchema>>;
