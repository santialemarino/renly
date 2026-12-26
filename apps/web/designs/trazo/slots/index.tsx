'use client';

import { AppShell } from '@/designs/trazo/slots/app-shell';
import { AuthFrame } from '@/designs/trazo/slots/auth-frame';
import { EmptyState } from '@/designs/trazo/slots/empty-state';
import { PageHeader } from '@/designs/trazo/slots/page-header';
import { TableRowMark } from '@/designs/trazo/slots/table-row-mark';
import { WordmarkSlot } from '@/designs/trazo/slots/wordmark';
import type { DesignSlots } from '@/designs/types';

export const slots: DesignSlots = {
  appShell: AppShell,
  authFrame: AuthFrame,
  emptyState: EmptyState,
  pageHeader: PageHeader,
  tableRowMark: TableRowMark,
  wordmark: WordmarkSlot,
};
