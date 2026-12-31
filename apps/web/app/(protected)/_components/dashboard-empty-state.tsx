'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { CalendarClock, Coins, SearchX, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { EmptyState } from '@/components/empty-state';
import type { DashboardEmptyKind } from '@/lib/dashboard-empty';
import { useKeepFocusNear } from '@/lib/hooks/use-keep-focus-near';
import { usePendingRouter } from '@/lib/hooks/use-pending-router';

// What "Show all" drops from the URL, per cause.
const CLEARED_PARAMS = {
  period: ['period', 'start_date', 'end_date'],
  filtered: ['investment_id', 'collection_id', 'category'],
} as const;

interface DashboardEmptyStateProps {
  // From `resolveDashboardEmptyKind`.
  kind: DashboardEmptyKind;
  // The height the chart would have taken, so the card keeps its size. The text may still outgrow it.
  minHeight: number;
  // The panel's own card, shown for `none`. The other kinds read the same on every panel.
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  // Replaces the URL change for a panel whose own control hides the rows.
  onShowAll?: () => void;
}

// The empty state of a dashboard panel: the panel's own card when there is nothing yet, or a shared one
// for a period, a filter or a missing rate, with the button that brings the figures back.
export function DashboardEmptyState({
  kind,
  minHeight,
  icon,
  title,
  description,
  action,
  onShowAll,
}: DashboardEmptyStateProps) {
  const t = useTranslations('common.dashboardEmpty');
  const router = usePendingRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { ref, keepFocus } = useKeepFocusNear<HTMLButtonElement>();

  function clearParams(keys: readonly string[]) {
    const qs = new URLSearchParams(searchParams.toString());
    keys.forEach((key) => qs.delete(key));
    const query = qs.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  let content = (
    <EmptyState
      icon={icon}
      title={title}
      description={description}
      action={action}
      className="py-6"
    />
  );
  if (kind === 'unconverted') {
    content = (
      <EmptyState
        icon={Coins}
        title={t('unconverted.title')}
        description={t('unconverted.description')}
        className="py-6"
      />
    );
  } else if (kind !== 'none') {
    content = (
      <EmptyState
        icon={kind === 'period' ? CalendarClock : SearchX}
        title={t(`${kind}.title`)}
        description={t(`${kind}.description`)}
        action={
          <Button
            ref={ref}
            variant="outline"
            onClick={() => {
              keepFocus();
              if (onShowAll) onShowAll();
              else clearParams(CLEARED_PARAMS[kind]);
            }}
            data-testid="dashboard-empty-show-all"
          >
            {t(`${kind}.action`)}
          </Button>
        }
        className="py-6"
      />
    );
  }

  return (
    <div style={{ minHeight }} className="flex items-center justify-center">
      {content}
    </div>
  );
}
