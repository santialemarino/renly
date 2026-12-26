'use client';

import { useLayoutEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { ORIGINAL_CURRENCY, useCurrencyStore } from '@/lib/stores/currency-store';

interface UseCurrencySelectionOptions {
  activeCurrency: string;
  supportedCurrencies: string[] | undefined;
}

/*
 * The display currency's choice, for whatever control offers it. Key that control by the list of display
 * currencies, so a change of settings starts it over on the new active one.
 */
export function useCurrencySelection({
  activeCurrency: initialActive,
  supportedCurrencies,
}: UseCurrencySelectionOptions) {
  const tCommon = useTranslations('common');
  const router = useRouter();
  const setActiveCurrency = useCurrencyStore((s) => s.setActiveCurrency);
  const [activeCurrency, setActive] = useState(initialActive);

  useLayoutEffect(() => {
    useCurrencyStore.setState({ activeCurrency: initialActive });
  }, [initialActive]);

  function selectCurrency(v: string) {
    setActive(v);
    setActiveCurrency(v);

    // Fail open when the supported set is unavailable (fetch error) — no spurious warning.
    if (v !== ORIGINAL_CURRENCY && supportedCurrencies && !supportedCurrencies.includes(v)) {
      toast.warning(tCommon('currency.unsupportedSwitch', { currency: v }));
    }

    router.refresh();
  }

  return { activeCurrency, selectCurrency };
}
