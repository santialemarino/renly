'use client';

import { Check, Pause } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Badge } from '@repo/ui/components';
import type { GoalState } from '@/lib/savings-goals';

const STATE_CLASS: Record<GoalState, string> = {
  on_track: 'bg-success-subtle border-success-border text-success',
  behind: 'bg-warning-subtle border-warning-border text-warning',
  reached: 'bg-success-subtle border-success-border text-success',
  paused: 'text-muted-foreground',
  no_target: 'text-muted-foreground',
};

interface GoalStateBadgeProps {
  state: GoalState;
}

export function GoalStateBadge({ state }: GoalStateBadgeProps) {
  const t = useTranslations('goals.states');

  return (
    <Badge variant="outline" className={STATE_CLASS[state]}>
      {state === 'reached' && <Check aria-hidden />}
      {state === 'paused' && <Pause aria-hidden />}
      {t(state)}
    </Badge>
  );
}
