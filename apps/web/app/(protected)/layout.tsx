import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { SidebarInset, SidebarProvider } from '@repo/ui/components';
import { EnabledModulesContext } from '@/app/(protected)/_components/enabled-modules';
import { LanguageAutoSync } from '@/app/(protected)/_components/language-auto-sync';
import { MobileNavBar } from '@/app/(protected)/_components/mobile-nav-bar';
import {
  NavigationPendingProvider,
  NavigationProgressBar,
  PendingMain,
} from '@/app/(protected)/_components/navigation-pending';
import { QuickAddProvider } from '@/app/(protected)/_components/quick-add';
import { QuickSaveProvider } from '@/app/(protected)/_components/quick-save';
import { AppSidebar } from '@/app/(protected)/_components/sidebar';
import { TimezoneAutoSync } from '@/app/(protected)/_components/timezone-auto-sync';
import { SkipLink } from '@/components/skip-link';
import { ACTIVE_MODULE_COOKIE, SIDEBAR_EXPANDED_COOKIE } from '@/config/constants';
import { LOGIN_ROUTE } from '@/config/routes';
import { getSupportedCurrencies } from '@/lib/api/exchange-rates';
import { getNotifications } from '@/lib/api/notifications';
import { getOnboardingStatus } from '@/lib/api/onboarding';
import { getSettings } from '@/lib/api/settings';
import { getSignupContext } from '@/lib/api/signup-context';
import { getSession } from '@/lib/auth';
import { FALLBACK_PRIMARY_CURRENCY, FALLBACK_SECONDARY_CURRENCY } from '@/lib/constants/currency';
import { NOTIFICATION_POPOVER_SIZE } from '@/lib/constants/notifications';
import { TIMEZONE_COOKIE } from '@/lib/constants/timezones';
import { LOCALE_COOKIE } from '@/lib/i18n/locales';
import { hasModule } from '@/lib/modules';
import { hasNoCoreData } from '@/lib/onboarding';
import {
  ACTIVE_CURRENCY_COOKIE,
  CURRENCY_COLLAPSED_COOKIE,
  ORIGINAL_CURRENCY,
  resolveCurrencySelection,
} from '@/lib/stores/currency-store';

interface ProtectedLayoutProps {
  children: React.ReactNode;
}

export default async function ProtectedLayout({ children }: ProtectedLayoutProps) {
  const session = await getSession();

  if (!session?.user || (session.user as { error?: string }).error) {
    redirect(LOGIN_ROUTE);
  }

  // Signup mode gates the admin "Invite people" item in the sidebar (only relevant in invite mode).
  // supportedCurrencies feeds the currency switcher's "not convertible" warning from the same
  // backend registry the entry pickers use (single source of truth); undefined on fetch error
  // fails open (no spurious warning).
  // The bell's rows come from here rather than from a client fetch, so the unread state is correct on
  // every navigation with nothing polling. It fails soft to an empty bell: a feed that cannot load must
  // not take the whole app's shell down with it.
  // All at once, so the shell (and with it a full load's first byte) waits on the slowest read
  // only: the newcomer probe below starts the moment the settings say it is needed.
  const settingsRead = getSettings().catch(() => null);
  const [settings, { mode: signupMode }, supportedCurrencies, notifications, status] =
    await Promise.all([
      settingsRead,
      getSignupContext(),
      getSupportedCurrencies().catch(() => undefined),
      getNotifications(1, NOTIFICATION_POPOVER_SIZE).catch(() => null),
      settingsRead.then((read) =>
        read && read.onboardingCompleted !== true ? getOnboardingStatus().catch(() => null) : null,
      ),
    ]);
  const cookieStore = await cookies();

  const primary = settings?.primaryCurrency ?? FALLBACK_PRIMARY_CURRENCY;
  const secondary = settings?.secondaryCurrency ?? FALLBACK_SECONDARY_CURRENCY;
  const displayCurrencies = secondary
    ? [primary, secondary, ORIGINAL_CURRENCY]
    : [primary, ORIGINAL_CURRENCY];

  const activeCurrency = resolveCurrencySelection(
    cookieStore.get(ACTIVE_CURRENCY_COOKIE)?.value,
    displayCurrencies,
    primary,
  );
  const currencyCollapsed = cookieStore.get(CURRENCY_COLLAPSED_COOKIE)?.value === 'true';

  /*
   * Progressive disclosure (UX-7): a confirmed first-run newcomer (settings loaded, onboarding not
   * done, no data yet) gets a reduced sidebar + a "Show more" toggle; anyone with data or who
   * finished onboarding sees every module. Fail closed on a settings-load error (full sidebar) so an
   * established user is never flashed the newcomer nav. The status probe runs only for that case.
   */
  const onboarded = settings?.onboardingCompleted === true;
  const sidebarExpanded = cookieStore.get(SIDEBAR_EXPANDED_COOKIE)?.value === 'true';
  let initialExpanded = true;
  let showDisclosureToggle = false;
  if (settings && !onboarded && hasNoCoreData(status)) {
    showDisclosureToggle = true;
    initialExpanded = sidebarExpanded;
  }

  return (
    <SidebarProvider>
      {/* First in the DOM so it is the first Tab stop, ahead of the whole sidebar. */}
      <SkipLink />
      {/*
       * The navigation feedback (no route loading state: the old page stays until the new one is
       * ready). Around the sidebar, whose items turn active on the click, and the main column, which
       * shows the progress bar and the dimmed page once a navigation runs long.
       */}
      <NavigationPendingProvider>
        {settings && (
          <>
            <TimezoneAutoSync
              storedTimezone={settings.timezone}
              storedMode={settings.timezoneMode}
              timezoneCookie={cookieStore.get(TIMEZONE_COOKIE)?.value ?? null}
            />
            <LanguageAutoSync
              storedLanguage={settings.language}
              storedMode={settings.languageMode}
              localeCookie={cookieStore.get(LOCALE_COOKIE)?.value ?? null}
            />
          </>
        )}
        {/*
         * The quick save box, for someone with Your day. Around the whole shell, because its buttons are in the
         * sidebar, the phone's top bar and the Notes page.
         */}
        <QuickSaveProvider
          userId={hasModule(settings?.modules ?? [], 'day') ? session.user.id : null}
          timeZone={settings?.timezone ?? undefined}
        >
          {/*
           * The quick-add's forms are owned HERE, beside the sidebar rather than inside it: below `md` the
           * sidebar is a Sheet that unmounts when it closes, and opening a form closes it. The sidebar
           * keeps only the trigger, which reaches this owner through context. Its pre-fill inputs cost
           * nothing extra — they are fields of the settings read above.
           */}
          <QuickAddProvider
            primaryCurrency={primary}
            preferredCurrencies={settings?.preferredCurrencies ?? undefined}
            supportedCurrencies={supportedCurrencies}
            timeZone={settings?.timezone ?? undefined}
          >
            <AppSidebar
              notifications={notifications?.items ?? []}
              unreadNotifications={notifications?.unread ?? 0}
              displayCurrencies={displayCurrencies}
              activeCurrency={activeCurrency}
              supportedCurrencies={supportedCurrencies}
              currencyCollapsed={currencyCollapsed}
              isAdmin={session.user.isAdmin}
              signupMode={signupMode}
              initialExpanded={initialExpanded}
              showDisclosureToggle={showDisclosureToggle}
              moduleKeys={settings?.modules ?? []}
              lastModuleKey={cookieStore.get(ACTIVE_MODULE_COOKIE)?.value ?? null}
            />
          </QuickAddProvider>
          {/*
           * `SidebarInset` is a plain column (see its definition) and this `<main>` is the page's only
           * one — it used to be nested inside a second `<main>` that `SidebarInset` rendered itself,
           * which is what `landmark-no-duplicate-main` and `landmark-main-is-top-level` fire on. The
           * mobile header is its SIBLING rather than its child, because a `header` inside `main` maps to
           * generic and would not be a banner at all.
           */}
          <SidebarInset className="min-w-0">
            <NavigationProgressBar />
            <MobileNavBar />
            <EnabledModulesContext value={settings?.modules ?? null}>
              <PendingMain>{children}</PendingMain>
            </EnabledModulesContext>
          </SidebarInset>
        </QuickSaveProvider>
      </NavigationPendingProvider>
    </SidebarProvider>
  );
}
