import { Sun, Wallet, type LucideIcon } from 'lucide-react';

import { DAY_MENU, MONEY_MENU, type NavMenu } from '@/config/nav';

/*
 * The modules the app is made of. Adding one is an entry here, its key in `APP_MODULES` and in the
 * API's `AppModule`, and its `sidebar.modules.names.*` label in both locales. Which of them a person
 * has comes from their settings (`lib/modules.ts` resolves it); with only one, the shell shows no
 * trace of modules at all.
 */

/** Every module's key, as the API stores it. */
export const APP_MODULES = ['money', 'day'] as const;

export interface AppModule {
  key: string;
  icon: LucideIcon;
  menu: NavMenu;
  // The quick-add (income and expenses) and the display-currency switcher, which only make sense
  // beside money.
  hasMoneyTools: boolean;
}

export const MODULES: readonly AppModule[] = [
  { key: 'money', icon: Wallet, menu: MONEY_MENU, hasMoneyTools: true },
  { key: 'day', icon: Sun, menu: DAY_MENU, hasMoneyTools: false },
];
