'use client';

import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import type { GroupPositionsSlotProps } from '@/designs/types';

// Each person measured from the zero where everybody is square: owed to the right, owing to the left.
export function GroupPositions({ positions }: GroupPositionsSlotProps) {
  const t = useTranslations('shared');
  const most = Math.max(...positions.map(({ amount }) => Math.abs(amount)), 1e-9);

  return (
    <dl className="af-positions">
      {positions.map(({ key, name, isSelf, amount, words }) => (
        <div key={key}>
          <dt>
            {name}
            {isSelf && <span className="af-soft"> {t('members.you')}</span>}
          </dt>
          <dd>
            <MoneyFigure>{words}</MoneyFigure>
          </dd>
          <span aria-hidden className="af-positions-track">
            <i
              data-side={amount < 0 ? 'owes' : 'owed'}
              style={{ width: `${(Math.abs(amount) / most) * 50}%` }}
            />
          </span>
        </div>
      ))}
    </dl>
  );
}
