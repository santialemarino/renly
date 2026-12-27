'use client';

import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { ROUTES } from '@/config/routes';
import type { PageHeaderSlotProps } from '@/designs/types';

// The pages the bar calls by another name than the app's own title for them.
const NAMES = {
  [ROUTES.dashboard]: 'pages.overview',
  [ROUTES.financeDashboard]: 'pages.month',
  [ROUTES.investorDashboard]: 'pages.performance',
  [ROUTES.shared]: 'places.shared',
} as const;

export function PageHeader({ title, subtitle, trailing }: PageHeaderSlotProps) {
  const t = useTranslations('designPreview.aforo');
  const pathname = usePathname();
  const name = NAMES[pathname as keyof typeof NAMES];

  return (
    <header className="af-page-header">
      <h1>{name ? t(name) : title}</h1>
      {trailing}
      <h2>{subtitle}</h2>
    </header>
  );
}
