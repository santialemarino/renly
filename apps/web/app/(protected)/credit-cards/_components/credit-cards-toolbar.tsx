'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { CreditCardFormDialog } from '@/app/(protected)/_components/credit-card-form-dialog';
import { EntityListToolbar } from '@/components/entity-list-toolbar';
import { ROUTES } from '@/config/routes';
import type { Account } from '@/lib/api/accounts';

interface CreditCardsToolbarProps {
  // The list holds nothing at all, so there is nothing to search or filter.
  blank: boolean;
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  // Accounts the card's optional default funding account can be picked from.
  accounts?: Account[];
}

export function CreditCardsToolbar({
  blank,
  preferredCurrencies,
  supportedCurrencies,
  accounts,
}: CreditCardsToolbarProps) {
  const t = useTranslations('creditCards');
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <EntityListToolbar
      route={ROUTES.creditCards}
      blank={blank}
      searchPlaceholder={t('toolbar.searchPlaceholder')}
      showArchivedLabel={t('toolbar.showArchived')}
      addLabel={t('toolbar.addCard')}
      onAdd={() => setCreateOpen(true)}
    >
      <CreditCardFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        accounts={accounts}
        onSuccess={() => router.refresh()}
      />
    </EntityListToolbar>
  );
}
