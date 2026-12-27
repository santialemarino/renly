'use client';

import { useTranslations } from 'next-intl';

import { useCurrencySelection } from '@/app/(protected)/_components/use-currency-selection';
import type { ShellCurrency } from '@/designs/types';
import { ORIGINAL_CURRENCY } from '@/lib/stores/currency-store';

// The display currency is the zero every figure is measured from, so it is always on screen.
export function ZeroControl({
  displayCurrencies,
  activeCurrency: initialActive,
  supportedCurrencies,
}: ShellCurrency) {
  const t = useTranslations('sidebar.currency');
  const tAforo = useTranslations('designPreview.aforo');
  const { activeCurrency, selectCurrency } = useCurrencySelection({
    activeCurrency: initialActive,
    supportedCurrencies,
  });

  return (
    <div className="af-zero-control">
      <span aria-hidden>{tAforo('zero')}</span>
      <div
        role="group"
        aria-label={t('label')}
        className="af-choice"
        data-testid="currency-switcher"
      >
        {displayCurrencies.map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={code === activeCurrency}
            onClick={() => selectCurrency(code)}
          >
            {code === ORIGINAL_CURRENCY ? tAforo('original') : code}
          </button>
        ))}
      </div>
    </div>
  );
}
