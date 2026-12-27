'use client';

import { AppShell } from '@/designs/aforo/slots/app-shell';
import { AuthFrame } from '@/designs/aforo/slots/auth-frame';
import { CalendarSummary } from '@/designs/aforo/slots/calendar-summary';
import { CardCycles } from '@/designs/aforo/slots/card-cycles';
import { CompositionChart } from '@/designs/aforo/slots/composition-chart';
import { DashboardFooter } from '@/designs/aforo/slots/dashboard-footer';
import { DistributionChart } from '@/designs/aforo/slots/distribution-chart';
import { EmptyState } from '@/designs/aforo/slots/empty-state';
import { GroupMark } from '@/designs/aforo/slots/group-mark';
import { GroupPositions } from '@/designs/aforo/slots/group-positions';
import { Landing } from '@/designs/aforo/slots/landing';
import { MonthlyChart } from '@/designs/aforo/slots/monthly-chart';
import { NetWorthChart } from '@/designs/aforo/slots/net-worth-chart';
import { NetWorthHero } from '@/designs/aforo/slots/net-worth-hero';
import { PageHeader } from '@/designs/aforo/slots/page-header';
import { QuickAddLayout } from '@/designs/aforo/slots/quick-add-layout';
import { ReconcileMoment } from '@/designs/aforo/slots/reconcile-moment';
import { TableRowMark } from '@/designs/aforo/slots/table-row-mark';
import { Wordmark } from '@/designs/aforo/slots/wordmark';
import type { DesignSlots } from '@/designs/types';

export const slots: DesignSlots = {
  appShell: AppShell,
  authFrame: AuthFrame,
  calendarSummary: CalendarSummary,
  cardCycles: CardCycles,
  compositionChart: CompositionChart,
  dashboardFooter: DashboardFooter,
  distributionChart: DistributionChart,
  emptyState: EmptyState,
  groupMark: GroupMark,
  groupPositions: GroupPositions,
  landing: Landing,
  monthlyChart: MonthlyChart,
  netWorthChart: NetWorthChart,
  netWorthHero: NetWorthHero,
  pageHeader: PageHeader,
  quickAddLayout: QuickAddLayout,
  reconcileMoment: ReconcileMoment,
  tableRowMark: TableRowMark,
  wordmark: Wordmark,
};
