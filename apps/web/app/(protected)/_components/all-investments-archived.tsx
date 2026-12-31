import Link from 'next/link';
import { Archive } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { EmptyState } from '@/components/empty-state';
import { ROUTES } from '@/config/routes';

interface AllInvestmentsArchivedProps {
  className?: string;
}

// The empty state of a place that leaves archived investments out, for a reader who has no others.
export function AllInvestmentsArchived({ className }: AllInvestmentsArchivedProps) {
  const t = useTranslations('common.allInvestmentsArchived');

  return (
    <EmptyState
      icon={Archive}
      title={t('title')}
      description={t('description')}
      action={
        <Button asChild variant="outline">
          <Link href={`${ROUTES.investments}?show_archived=true`}>{t('action')}</Link>
        </Button>
      }
      className={className}
    />
  );
}
