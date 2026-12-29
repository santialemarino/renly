'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { PaymentObligationFormDialog } from '@/app/(protected)/payment-obligations/_components/payment-obligation-form-dialog';
import { EntityListToolbar } from '@/components/entity-list-toolbar';
import { ROUTES } from '@/config/routes';
import type { Account } from '@/lib/api/accounts';
import type { CreditCard } from '@/lib/api/credit-cards';

interface PaymentObligationsToolbarProps {
  // The list holds nothing at all, so there is nothing to search or filter.
  blank: boolean;
  preferredCurrencies?: string[];
  supportedCurrencies?: string[];
  creditCards?: CreditCard[];
  // Accounts the optional default funding account can be picked from.
  accounts?: Account[];
}

export function PaymentObligationsToolbar({
  blank,
  preferredCurrencies,
  supportedCurrencies,
  creditCards,
  accounts,
}: PaymentObligationsToolbarProps) {
  const t = useTranslations('paymentObligations');
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <EntityListToolbar
      route={ROUTES.paymentObligations}
      blank={blank}
      searchPlaceholder={t('toolbar.searchPlaceholder')}
      showArchivedLabel={t('toolbar.showArchived')}
      addLabel={t('toolbar.add')}
      onAdd={() => setCreateOpen(true)}
    >
      <PaymentObligationFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        creditCards={creditCards}
        accounts={accounts}
        onSuccess={() => router.refresh()}
      />
    </EntityListToolbar>
  );
}
