'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { FeedbackDialog } from '@/app/(protected)/_components/feedback-dialog';
import { NotificationBell } from '@/app/(protected)/_components/notification-bell';
import { useQuickAddControls } from '@/app/(protected)/_components/quick-add-context';
import { ROUTES } from '@/config/routes';
import { Dot } from '@/designs/aforo/marks/dot';
import { readingOf } from '@/designs/aforo/reading';
import { AccountMenu } from '@/designs/aforo/slots/account-menu';
import { PagesStrip } from '@/designs/aforo/slots/pages-strip';
import { toPlaces } from '@/designs/aforo/slots/places';
import { MomentReplay } from '@/designs/aforo/slots/reconcile-moment';
import { Wordmark } from '@/designs/aforo/slots/wordmark';
import { ZeroControl } from '@/designs/aforo/slots/zero-control';
import { CHECK_WINDOW_DAYS, type ProvenanceSummary } from '@/designs/provenance';
import type { AppShellSlotProps, ShellNavItem } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

/*
 * One bar holds the places, the zero everything is measured against and the one action. Under 1000 px the
 * places and the action move to the bottom edge, and the zero stays on top.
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
  const tAforo = useTranslations('designPreview.aforo');
  const { open, loading } = useQuickAddControls();

  const { settings, admin } = navigation;
  const places = toPlaces(navigation);
  const place = places.find(({ active }) => active);
  const section = settings.active ? settings : admin?.active ? admin : null;
  const pages = place ? { label: tAforo(`places.${place.key}`), items: place.items } : section;

  // Three destinations share the name of the first one in the app's menu, where their group tells them
  // apart; the strip has no group beside them.
  const labelFor = ({ key, label }: ShellNavItem) => {
    if (key === 'dashboard') return tAforo('pages.overview');
    if (key === 'financeDashboard') return tAforo('pages.month');
    if (key === 'investorDashboard') return tAforo('pages.performance');
    return label;
  };

  return (
    <div className="af-shell">
      {progress}
      <header className="af-bar">
        <Wordmark brandName={t('brand')} href={ROUTES.dashboard} size="md" />
        <nav aria-label={tAforo('placesLabel')} className="af-places" data-testid="places">
          {places.map(({ key, items, active }) => (
            <Link
              key={key}
              href={items[0]!.href}
              aria-current={active ? (items.length === 1 ? 'page' : 'true') : undefined}
            >
              {tAforo(`places.${key}`)}
            </Link>
          ))}
        </nav>
        <BalancesReading provenance={provenance} />
        <ZeroControl key={currency.displayCurrencies.join()} {...currency} />
        <button
          type="button"
          className="af-add"
          onClick={open}
          disabled={loading}
          aria-haspopup="dialog"
          data-testid="quick-add-trigger"
        >
          {loading ? <Loader2 aria-hidden className="animate-spin" /> : <Plus aria-hidden />}
          <span>{t('nav.quickAdd')}</span>
        </button>
        <NotificationBell notifications={notifications.items} unread={notifications.unread} />
        <AccountMenu
          navigation={navigation}
          disclosure={disclosure}
          feedback={feedback}
          logout={logout}
        />
      </header>
      {pages && (pages.items.length > 1 || disclosure) && (
        <PagesStrip
          label={pages.label}
          items={pages.items}
          labelFor={labelFor}
          disclosure={place ? disclosure : null}
        />
      )}
      {main}
      <MomentReplay />
      <FeedbackDialog open={feedback.open} onOpenChange={feedback.onOpenChange} />
    </div>
  );
}

interface BalancesReadingProps {
  provenance: ProvenanceSummary | null;
}

// How many balances nobody has read lately, or the oldest reading of them all.
function BalancesReading({ provenance }: BalancesReadingProps): ReactNode {
  const t = useTranslations('designPreview.aforo.readings');
  const fmt = useFormatters();
  const reading = readingOf(provenance);
  if (provenance === null || reading === null) return null;

  const isRead = reading === 'read';
  return (
    <Link
      href={ROUTES.accounts}
      className="af-balances"
      title={isRead ? undefined : t('pendingLong', { days: CHECK_WINDOW_DAYS })}
    >
      <Dot reading={reading} />
      {isRead
        ? t('allRead', { date: fmt.dayMonth(provenance.oldestChecked ?? '') })
        : t('pending', { count: provenance.estimated })}
    </Link>
  );
}
