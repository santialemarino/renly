'use client';

import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import type { GroupPositionsSlotProps } from '@/designs/types';

/*
 * Who is up and who is down in one currency, on either side of the line where everybody is square. Both
 * sides are to one scale, and weigh the same.
 */
export function GroupPositions({ positions }: GroupPositionsSlotProps) {
  const t = useTranslations('shared');
  const most = Math.max(...positions.map(({ amount }) => Math.abs(amount)), 1e-9);

  return (
    <dl className="tz-positions">
      {positions.map(({ key, name, isSelf, amount, words }) => (
        <div key={key}>
          <dt>
            {name}
            {isSelf && <span className="tz-soft"> {t('members.you')}</span>}
          </dt>
          <dd>
            <MoneyFigure>{words}</MoneyFigure>
          </dd>
          <span aria-hidden className="tz-positions-track">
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
