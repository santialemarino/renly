'use client';

import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ProgressBar } from '@/components/progress-bar';
import type { SavingsGoal } from '@/lib/api/savings-goals';
import { useFormatters } from '@/lib/i18n/formatters';
import { goalPercent } from '@/lib/savings-goals';

interface GoalProgressProps {
  goal: SavingsGoal;
}

// What a goal has of its amount, in figures and as a bar. Without an amount to get to, only what it has.
export function GoalProgress({ goal }: GoalProgressProps) {
  const fmt = useFormatters();
  const t = useTranslations('goals.progress');
  const { name, currency, progress } = goal;
  const saved = Number(goal.saved);

  if (goal.target === null) {
    return (
      <MoneyFigure className="text-paragraph-sm-medium">{`${fmt.value(saved)} ${currency}`}</MoneyFigure>
    );
  }

  const target = Number(goal.target);
  const percent = goalPercent(saved, target);
  return (
    <div className="flex flex-col w-full gap-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <MoneyFigure className="text-paragraph-sm-medium">
          {t('savedOf', { saved: fmt.value(saved), target: fmt.value(target), currency })}
        </MoneyFigure>
        <span className="text-paragraph-xs text-muted-foreground tabular-nums">{`${fmt.pct(percent)}%`}</span>
      </div>
      <ProgressBar
        percent={percent}
        label={t('label', { name, percent: fmt.pct(percent) })}
        fill={
          progress?.state === 'reached'
            ? 'success'
            : progress?.state === 'paused'
              ? 'muted'
              : 'brand'
        }
      />
    </div>
  );
}
