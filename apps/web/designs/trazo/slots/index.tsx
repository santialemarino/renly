'use client';

import { AppShell } from '@/designs/trazo/slots/app-shell';
import { AuthFrame } from '@/designs/trazo/slots/auth-frame';
import { CalendarSummary } from '@/designs/trazo/slots/calendar-summary';
import { CardCycles } from '@/designs/trazo/slots/card-cycles';
import { CompositionChart } from '@/designs/trazo/slots/composition-chart';
import { DashboardFooter } from '@/designs/trazo/slots/dashboard-footer';
import { DistributionChart } from '@/designs/trazo/slots/distribution-chart';
import { EmptyState } from '@/designs/trazo/slots/empty-state';
import { GroupMark } from '@/designs/trazo/slots/group-mark';
import { GroupPositions } from '@/designs/trazo/slots/group-positions';
import { Landing } from '@/designs/trazo/slots/landing';
import { MonthlyChart } from '@/designs/trazo/slots/monthly-chart';
import { NetWorthChart } from '@/designs/trazo/slots/net-worth-chart';
import { NetWorthHero } from '@/designs/trazo/slots/net-worth-hero';
import { PageHeader } from '@/designs/trazo/slots/page-header';
import { QuickAddLayout } from '@/designs/trazo/slots/quick-add-layout';
import { ReconcileMoment } from '@/designs/trazo/slots/reconcile-moment';
import { TableRowMark } from '@/designs/trazo/slots/table-row-mark';
import { WordmarkSlot } from '@/designs/trazo/slots/wordmark';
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
  wordmark: WordmarkSlot,
};
