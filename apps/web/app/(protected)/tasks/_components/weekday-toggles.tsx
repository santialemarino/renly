'use client';

import type { ComponentProps } from 'react';

import { OptionToggles } from '@/components/option-toggles';
import { useFormatters } from '@/lib/i18n/formatters';

// From Monday in every language, because that is where the weeks of "every 2 weeks" start.
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

type WeekdayTogglesProps = Omit<
  ComponentProps<typeof OptionToggles>,
  'options' | 'className' | 'data-testid'
>;

// The seven weekdays, any number of them on.
export function WeekdayToggles(props: WeekdayTogglesProps) {
  const fmt = useFormatters();

  return (
    <OptionToggles
      {...props}
      options={WEEKDAYS.map((weekday) => ({
        value: weekday,
        short: fmt.weekday(weekday, 'short'),
        name: fmt.weekday(weekday, 'long'),
      }))}
      data-testid="task-repeat-weekdays"
      className="grid-cols-7"
    />
  );
}
