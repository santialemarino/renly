'use client';

import { useTranslations } from 'next-intl';

import { FeedbackDialog } from '@/app/(protected)/_components/feedback-dialog';
import { NotificationBell } from '@/app/(protected)/_components/notification-bell';
import { ROUTES } from '@/config/routes';
import { AccountMenu } from '@/designs/trazo/slots/account-menu';
import { BalancesNote, strokeFor } from '@/designs/trazo/slots/balances-note';
import { CurrencyControl } from '@/designs/trazo/slots/currency-control';
import { PageTabs } from '@/designs/trazo/slots/page-tabs';
import { MomentReplay } from '@/designs/trazo/slots/reconcile-moment';
import { SheetTabs } from '@/designs/trazo/slots/sheet-tabs';
import { toSheets } from '@/designs/trazo/slots/sheets';
import { Wordmark } from '@/designs/trazo/slots/wordmark';
import type { AppShellSlotProps, ShellNavItem } from '@/designs/types';

/*
 * The app as a workbook: a ruled strip on top, the sheet in the middle and the tabs along the bottom edge,
 * on every width. The tabs come before the page in the document, so the keyboard reaches them first.
 */
export function AppShell({
  navigation,
  disclosure,
  currency,
  notifications,
  feedback,
  logout,
  provenance,
  progress,
  main,
}: AppShellSlotProps) {
  const t = useTranslations('sidebar');
  const tTrazo = useTranslations('designPreview.trazo');

  const { settings, admin } = navigation;
  const sheets = toSheets(navigation);
  const activeSheet = sheets.find((sheet) => sheet.active);
  const section = settings.active ? settings : admin?.active ? admin : null;
  const pages = activeSheet
    ? { label: tTrazo(`tabs.${activeSheet.key}`), items: activeSheet.items }
    : section;

  // Three destinations share the name of the first one in the app's menu, where their group tells them
  // apart; a tab has no group beside it.
  const labelFor = ({ key, label }: ShellNavItem) => {
    if (key === 'dashboard') return tTrazo('tabs.overview');
    if (key === 'financeDashboard') return tTrazo('tabs.month');
    if (key === 'investorDashboard') return tTrazo('performance');
    return label;
  };

  return (
    <div className="tz-shell">
      {progress}
      <header className="tz-top">
        <Wordmark
          brandName={t('brand')}
          href={ROUTES.dashboard}
          size="md"
          stroke={strokeFor(provenance)}
        />
        <BalancesNote provenance={provenance} />
        <CurrencyControl key={currency.displayCurrencies.join()} {...currency} />
        <NotificationBell notifications={notifications.items} unread={notifications.unread} />
        <AccountMenu
          navigation={navigation}
          disclosure={disclosure}
          feedback={feedback}
          logout={logout}
        />
      </header>
      <SheetTabs
        sheets={sheets}
        disclosure={disclosure}
        estimatedCount={provenance?.estimated ?? 0}
        labelFor={labelFor}
      />
      {pages && pages.items.length > 1 && (
        <PageTabs label={pages.label} items={pages.items} labelFor={labelFor} />
      )}
      {main}
      <MomentReplay />
      <FeedbackDialog open={feedback.open} onOpenChange={feedback.onOpenChange} />
    </div>
  );
}
