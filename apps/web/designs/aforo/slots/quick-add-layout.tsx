'use client';

import { useEffect, useReducer, useRef } from 'react';
import { Delete } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { LyingStaff } from '@/designs/aforo/staff/lying-staff';
import { niceStep } from '@/designs/aforo/staff/scale';
import type { QuickAddLayoutSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';
import { getDecimalSeparator } from '@/lib/i18n/numeric-input';

// The figure is set as large as its field lets it, but no larger than one this long would be.
const LEAST_CHARS = 7;
// What the ruler reaches before anything is typed.
const LEAST_END = 1000;
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
// Where the pad is on screen (`screens.css`), it is the keyboard.
const HAS_PAD = '(max-width: 767px) and (pointer: coarse)';

/*
 * How much, first and large, on a ruler that follows it. The pad types into that same field, for a thumb;
 * then what kind of entry and when, and the rest of the form as it is.
 */
export function QuickAddLayout({
  controls,
  date,
  currency,
  amount,
  category,
  getAmount,
}: QuickAddLayoutSlotProps) {
  const t = useTranslations('designPreview.aforo.quick');
  const fmt = useFormatters();
  const figure = useRef<HTMLDivElement>(null);
  const [, refresh] = useReducer((count: number) => count + 1, 0);

  const typed = getAmount();
  const value = Math.abs(Number(typed)) || 0;
  const end = Math.max(LEAST_END, niceStep(Math.max(1, value)));
  const decimal = getDecimalSeparator(fmt.locale);
  // The groups of three the field writes between the digits.
  const length = typed.length + Math.floor((typed.split('.')[0]!.length - 1) / 3);

  useEffect(() => {
    if (window.matchMedia(HAS_PAD).matches) {
      figure.current?.querySelector('input')?.setAttribute('inputmode', 'none');
    }
  }, []);

  // Typed into the field itself, so its own rules hold: one separator, and the decimals of the currency.
  function press(change: (text: string) => string) {
    const input = figure.current?.querySelector('input');
    if (!input) return;
    const text = change(input.value);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.setSelectionRange(text.length, text.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  return (
    <div
      className="af-quick"
      style={{ '--af-chars': Math.max(LEAST_CHARS, length) } as React.CSSProperties}
    >
      <div className="af-quick-amount">
        <div ref={figure} className="af-quick-figure" onInput={refresh}>
          {amount}
        </div>
        <div className="af-quick-currency">{currency}</div>
      </div>
      <div aria-hidden className="af-quick-ruler">
        <i style={{ transform: `scaleX(${Math.min(1, value / end)})` }} />
        <LyingStaff start={0} end={end} format={fmt.axisValue} />
      </div>
      <div className="af-quick-pad" role="group" aria-label={t('pad')}>
        {[...DIGITS, decimal, '0'].map((key) => (
          <button
            key={key}
            type="button"
            aria-label={key === decimal ? t('decimal') : undefined}
            onClick={() => press((text) => text + key)}
          >
            {key}
          </button>
        ))}
        <button
          type="button"
          aria-label={t('erase')}
          onClick={() => press((text) => text.slice(0, -1))}
        >
          <Delete aria-hidden />
        </button>
      </div>
      <div className="af-quick-controls">{controls}</div>
      <div className="af-quick-row">
        {date}
        {category}
      </div>
    </div>
  );
}
