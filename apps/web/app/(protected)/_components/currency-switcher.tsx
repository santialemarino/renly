'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { cn } from '@repo/ui/lib';
import { PillToggleGroup } from '@/components/pill-toggle-group';
import { COOKIE_MAX_AGE_1_YEAR } from '@/config/constants';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import {
  CURRENCY_COLLAPSED_COOKIE,
  ORIGINAL_CURRENCY,
  useCurrencyStore,
} from '@/lib/stores/currency-store';

interface CurrencySwitcherProps {
  displayCurrencies: string[];
  activeCurrency: string;
  supportedCurrencies: string[] | undefined;
  initialCollapsed: boolean;
}

export function CurrencySwitcher({
  displayCurrencies,
  activeCurrency: initialActive,
  supportedCurrencies,
  initialCollapsed,
}: CurrencySwitcherProps) {
  const t = useTranslations('sidebar');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const setActiveCurrency = useCurrencyStore((s) => s.setActiveCurrency);
  const [activeCurrency, setActive] = useState(initialActive);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const contentId = useId();

  // Measure content height for smooth container resize.
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    useCurrencyStore.setState({ activeCurrency: initialActive });
  }, [initialActive]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    setContentHeight(el.scrollHeight);
    const observer = new ResizeObserver(() => setContentHeight(el.scrollHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [collapsed]);

  function handleChange(v: string) {
    setActive(v);
    setActiveCurrency(v);

    // Fail open when the supported set is unavailable (fetch error) — no spurious warning.
    if (v !== ORIGINAL_CURRENCY && supportedCurrencies && !supportedCurrencies.includes(v)) {
      toast.warning(tCommon('currency.unsupportedSwitch', { currency: v }));
    }

    router.refresh();
  }

  function handleToggleCollapse() {
    setCollapsed((prev) => {
      const next = !prev;
      document.cookie = `${CURRENCY_COLLAPSED_COOKIE}=${next}; path=/; max-age=${COOKIE_MAX_AGE_1_YEAR}`;
      return next;
    });
  }

  const activeLabel =
    activeCurrency === ORIGINAL_CURRENCY ? t('currency.original') : activeCurrency;

  const pillToggle = (
    <PillToggleGroup
      items={displayCurrencies.map((code) => ({
        value: code,
        label: code === ORIGINAL_CURRENCY ? t('currency.original') : code,
      }))}
      value={activeCurrency}
      onValueChange={handleChange}
      itemClassName="flex-1 px-1.5 text-paragraph-xs font-mono"
      className="w-full border-brand-border-subtle shadow-none"
    />
  );

  /*
   * A disclosure: the name says what it discloses and `aria-expanded` which way it is, so the name is
   * the same in both states. It controls the switcher's own panel, the one element present in both
   * states (the collapsed and expanded bodies swap). The icon is `brand-muted`, which clears 3:1 on the
   * panel's `brand-subtle` (WCAG 1.4.11); the `brand-faint` it had measured 2.4:1.
   */
  const chevron = (
    <button
      type="button"
      aria-label={t('currency.label')}
      aria-expanded={!collapsed}
      aria-controls={contentId}
      onClick={handleToggleCollapse}
      className="group/currency-collapse shrink-0 rounded-sm cursor-pointer outline-none focus-visible:focus-line"
    >
      <ChevronRight
        className={cn(
          'size-4 text-brand-muted transition-transform duration-200',
          'group-focus-visible/currency-collapse:animate-focus-bump',
          !collapsed && 'rotate-90',
        )}
      />
    </button>
  );

  return (
    <div
      data-testid="currency-switcher"
      className="overflow-hidden bg-brand-subtle rounded-lg transition-[height] duration-200 ease-in-out"
      style={{ height: contentHeight }}
    >
      <div ref={contentRef} id={contentId} className="p-3">
        <AnimatePresence mode="wait" initial={false}>
          {collapsed ? (
            <motion.div
              key="collapsed"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: ANIMATION_DEFAULT }}
            >
              <LayoutGroup>
                <div className="flex items-center gap-x-2">
                  <motion.span
                    layout
                    transition={{ duration: ANIMATION_DEFAULT }}
                    className="shrink-0 font-mono text-paragraph-sm-semibold text-brand"
                  >
                    {activeLabel}
                  </motion.span>
                  <motion.div
                    layout
                    transition={{ duration: ANIMATION_DEFAULT }}
                    className="min-w-0 flex-1"
                  >
                    {pillToggle}
                  </motion.div>
                  {chevron}
                </div>
              </LayoutGroup>
            </motion.div>
          ) : (
            <motion.div
              key="expanded"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: ANIMATION_DEFAULT }}
              className="flex flex-col gap-y-2"
            >
              <div className="flex items-center">
                <span className="text-paragraph-sm-medium text-brand">{t('currency.label')}</span>
                <div className="ml-auto">{chevron}</div>
              </div>
              {pillToggle}
              {/* `brand-muted` on `brand-subtle` is 4.8:1, past the 4.5:1 this 12px text needs. */}
              <span className="text-paragraph-xs text-brand-muted">* {t('currency.note')}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
