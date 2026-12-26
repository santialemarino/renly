'use client';

import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { ROUTES } from '@/config/routes';
import type { PageHeaderSlotProps } from '@/designs/types';

// The pages whose tab goes by another name than the app's own title for them.
const TAB_NAMES = {
  [ROUTES.dashboard]: 'tabs.overview',
  [ROUTES.financeDashboard]: 'tabs.month',
  [ROUTES.investorDashboard]: 'performance',
  [ROUTES.shared]: 'tabs.shared',
} as const;

export function PageHeader({ title, subtitle, trailing }: PageHeaderSlotProps) {
  const t = useTranslations('designPreview.trazo');
  const pathname = usePathname();
  const tabName = TAB_NAMES[pathname as keyof typeof TAB_NAMES];

  return (
    <header className="tz-page-header">
      <div className="tz-page-title">
        <h1>{tabName ? t(tabName) : title}</h1>
        {trailing}
      </div>
      <h2>{subtitle}</h2>
    </header>
  );
}
