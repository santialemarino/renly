'use client';

import { Repeat } from 'lucide-react';

import { Reveal } from '@/app/(protected)/tasks/_components/reveal';
import { useRepeatWords } from '@/app/(protected)/tasks/_components/use-repeat-words';
import type { TaskRepeat } from '@/lib/api/tasks';
import { nextRepeatDay, placeOnceSaved, readDraft, type RepeatDraft } from '@/lib/task-repeat';

interface RepeatSummaryProps {
  draft: RepeatDraft;
  // The day in the form, and the person's today.
  day: string | null;
  today: string;
  // How the task being edited repeats now.
  current: TaskRepeat | null;
}

// What was chosen, in words, and the day it brings next. Nothing while a part of it is missing.
export function RepeatSummary({ draft, day, today, current }: RepeatSummaryProps) {
  const words = useRepeatWords();

  const rule = day === null ? null : readDraft(draft, day, current).rule;
  const place = rule && day !== null ? placeOnceSaved(rule, day, current) : null;

  return (
    <div aria-live="polite" className="contents">
      <Reveal show={rule !== null}>
        {rule && place && (
          <p
            data-testid="task-repeat-summary"
            className="flex items-start p-3 gap-x-2 bg-muted/50 rounded-lg text-paragraph-sm text-muted-foreground"
          >
            <Repeat aria-hidden className="size-4 shrink-0 mt-0.5" />
            <span>
              <span className="text-foreground">{words.ruleWithTimes(rule, place.anchorOn)}.</span>{' '}
              {words.next(rule, nextRepeatDay(rule, place, today))}.
            </span>
          </p>
        )}
      </Reveal>
    </div>
  );
}
