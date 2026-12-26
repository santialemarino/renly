'use client';

import { useTranslations } from 'next-intl';

import { useCurrencySelection } from '@/app/(protected)/_components/use-currency-selection';
import type { ShellCurrency } from '@/designs/types';
import { ORIGINAL_CURRENCY } from '@/lib/stores/currency-store';

// The display currency, always on screen: words over a rule that slides under the chosen one.
export function CurrencyControl({
  displayCurrencies,
  activeCurrency: initialActive,
  supportedCurrencies,
}: ShellCurrency) {
  const t = useTranslations('sidebar.currency');
  const tTrazo = useTranslations('designPreview.trazo');
  const { activeCurrency, selectCurrency } = useCurrencySelection({
    activeCurrency: initialActive,
    supportedCurrencies,
  });

  return (
    <div
      role="group"
      aria-label={t('label')}
      className="tz-segments"
      data-testid="currency-switcher"
    >
      {displayCurrencies.map((code) => (
        <button
          key={code}
          type="button"
          aria-pressed={code === activeCurrency}
          onClick={() => selectCurrency(code)}
        >
          {code === ORIGINAL_CURRENCY ? tTrazo('original') : code}
        </button>
      ))}
    </div>
  );
}
