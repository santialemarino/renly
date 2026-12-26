'use client';

import { useState } from 'react';

import type { QuickAddLayoutSlotProps } from '@/designs/types';

// The figure is set as large as its field lets it, but no larger than one this long would be.
const LEAST_CHARS = 7;

// How much, first and large, then what kind of entry and when. The rest of the form follows as it is.
export function QuickAddLayout({
  controls,
  date,
  currency,
  amount,
  category,
  getAmount,
}: QuickAddLayoutSlotProps) {
  const [length, setLength] = useState(() => getAmount().length);

  function handleInput(event: React.FormEvent) {
    if (event.target instanceof HTMLInputElement) setLength(event.target.value.length);
  }

  return (
    <div
      className="tz-quick"
      style={{ '--tz-chars': Math.max(LEAST_CHARS, length) } as React.CSSProperties}
    >
      <div className="tz-quick-amount">
        <div className="tz-quick-figure" onInput={handleInput}>
          {amount}
        </div>
        <div className="tz-quick-currency">{currency}</div>
      </div>
      <div className="tz-quick-controls">{controls}</div>
      <div className="tz-quick-row">
        {date}
        {category}
      </div>
    </div>
  );
}
