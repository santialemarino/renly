import { getTranslations } from 'next-intl/server';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { GroupsTable } from '@/app/(protected)/shared/_components/groups-table';
import { GroupsToolbar } from '@/app/(protected)/shared/_components/groups-toolbar';
import { getGroups } from '@/lib/api/groups';
import { generatePageMetadata } from '@/lib/utils/page-metadata';

export async function generateMetadata() {
  return await generatePageMetadata('shared');
}

export default async function SharedGroupsPage() {
  const t = await getTranslations('shared');

  const groups = await getGroups();

  return (
    <div className="flex flex-col flex-1 p-8 gap-y-4">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <GroupsToolbar />
      <GroupsTable groups={groups} />
    </div>
  );
}
