'use client';

import Link from 'next/link';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useQuickAddControls } from '@/app/(protected)/_components/quick-add-context';
import { CHECK_WINDOW_DAYS } from '@/designs/provenance';
import { ShellMenu } from '@/designs/shell-menu';
import { Approx } from '@/designs/trazo/marks/marks';
import { MenuList } from '@/designs/trazo/slots/menu-list';
import type { Sheet } from '@/designs/trazo/slots/sheets';
import { useIsPhone } from '@/designs/trazo/slots/use-is-phone';
import type { AppShellSlotProps, ShellNavItem } from '@/designs/types';

interface SheetTabsProps {
  sheets: Sheet[];
  disclosure: AppShellSlotProps['disclosure'];
  // How many balances are still worked out, shown on the accounts tab.
  estimatedCount: number;
  labelFor: (item: ShellNavItem) => string;
}

/*
 * The row of tabs along the bottom edge, and quick add at its end. The row never scrolls: a tab with no
 * room leaves it and "more sheets" takes its place, with the whole index behind it.
 */
export function SheetTabs({ sheets, disclosure, estimatedCount, labelFor }: SheetTabsProps) {
  const t = useTranslations('designPreview.trazo');
  const tSidebar = useTranslations('sidebar');
  const { open, loading } = useQuickAddControls();
  const isPhone = useIsPhone();
  const activeSheet = sheets.find((sheet) => sheet.active);
  // On a phone only the first rank is in the row: which of those stand between two others, off the page's.
  const phoneRow = sheets.filter(({ rank }) => rank === 1);
  const phoneActive = phoneRow.findIndex(({ active }) => active);
  const isElsewhere = activeSheet !== undefined && activeSheet.rank > 1;
  const isParted = (at: number) =>
    at > 0 &&
    at !== phoneActive &&
    at - 1 !== phoneActive &&
    !(at === phoneRow.length && isElsewhere);
  const named = (item: ShellNavItem) => ({ ...item, label: labelFor(item) });

  return (
    <div className="tz-dock" data-tz="dock">
      <nav aria-label={t('sheets')} data-testid="sheet-tabs">
        {sheets.map(({ key, rank, items, active }) => (
          <Link
            key={key}
            href={items[0]!.href}
            aria-current={active ? (items.length === 1 ? 'page' : 'true') : undefined}
            className="tz-tab"
            data-rank={rank}
            data-parted={
              (rank === 1 && isParted(phoneRow.findIndex((sheet) => sheet.key === key))) ||
              undefined
            }
          >
            <span className="tz-tab-full">{t(`tabs.${key}`)}</span>
            <span aria-hidden className="tz-tab-short">
              {t(`tabsShort.${key}`)}
            </span>
            {key === 'accounts' && estimatedCount > 0 && (
              <span className="tz-tab-badge">
                <Approx />
                <span aria-hidden>{estimatedCount}</span>
                <span className="sr-only">
                  {t('balances.estimated', { count: estimatedCount, days: CHECK_WINDOW_DAYS })}
                </span>
              </span>
            )}
          </Link>
        ))}
        {disclosure && !disclosure.expanded && (
          <button
            type="button"
            className="tz-tab tz-tab-reveal"
            data-rank={3}
            onClick={disclosure.onToggle}
          >
            {tSidebar('showMore')}
          </button>
        )}
        <ShellMenu
          title={t('moreSheets')}
          trigger={
            <>
              <span className="tz-tab-full">{t('moreSheets')}</span>
              <span className="tz-tab-short">{t('more')}</span>
            </>
          }
          triggerClassName="tz-tab tz-tab-more"
          side="top"
          panelClassName="tz-menu"
          testId="more-sheets"
          active={activeSheet !== undefined}
          activeRank={activeSheet?.rank}
          isParted={isParted(phoneRow.length)}
          isPhone={isPhone}
        >
          {() => (
            <>
              <div className="tz-menu-index">
                <MenuList
                  items={sheets
                    .flatMap(({ items }) => (items.length === 1 ? items : []))
                    .map(named)}
                />
                {sheets.map(
                  ({ key, items }) =>
                    items.length > 1 && (
                      <MenuList key={key} label={t(`tabs.${key}`)} items={items.map(named)} />
                    ),
                )}
              </div>
              {disclosure && (
                <button
                  type="button"
                  aria-expanded={disclosure.expanded}
                  className="tz-menu-row"
                  onClick={disclosure.onToggle}
                >
                  {tSidebar(disclosure.expanded ? 'showLess' : 'showMore')}
                </button>
              )}
            </>
          )}
        </ShellMenu>
      </nav>
      <button
        type="button"
        className="tz-quick-add"
        onClick={open}
        disabled={loading}
        aria-haspopup="dialog"
        data-testid="quick-add-trigger"
      >
        {loading ? <Loader2 aria-hidden className="animate-spin" /> : <Plus aria-hidden />}
        <span>{tSidebar('nav.quickAdd')}</span>
      </button>
    </div>
  );
}
