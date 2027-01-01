'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Clock, Eye, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Badge, Button } from '@repo/ui/components';
import { PageHeader } from '@/app/(protected)/_components/page-header';
import { PotFormDialog } from '@/app/(protected)/shared/_components/pot-form-dialog';
import { deletePot } from '@/app/(protected)/shared/pot-actions';
import {
  canDeletePot,
  potFreshnessNotice,
  potValueDisplay,
} from '@/app/(protected)/shared/pot-rules';
import { PotDollarRateSection } from '@/app/(protected)/shared/pots/[id]/_components/pot-dollar-rate-section';
import { useLeaveHiddenPot } from '@/app/(protected)/shared/pots/[id]/_components/use-leave-hidden-pot';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { MoneyFigure } from '@/components/money-figure';
import { StatList } from '@/components/stat-list';
import { sharedGroupPath } from '@/config/routes';
import type { Group } from '@/lib/api/groups';
import type { Pot, PotHoldings } from '@/lib/api/pots';
import { usePendingRouter } from '@/lib/hooks/use-pending-router';
import { useFormatters } from '@/lib/i18n/formatters';
import { potLabel } from '@/lib/pots';

interface PotHeaderProps {
  pot: Pot;
  group: Group;
  holdings: PotHoldings;
}

/*
 * The pot's identity and its three headline figures. Renamed and deleted from here because both are
 * group administration rather than money movement — which is also why they are gated on `myRole` and
 * not on `canWrite`.
 *
 * A viewer with read-only access gets ONE line saying so, rather than a disabled control beside every
 * action further down. The reason is the same for all of them, so stating it once is what makes the
 * absences legible; repeating it per control would be five copies of one sentence.
 */
export function PotHeader({ pot, group, holdings }: PotHeaderProps) {
  const fmt = useFormatters();
  const t = useTranslations('shared');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const { push } = usePendingRouter();
  const { leave } = useLeaveHiddenPot(pot.groupId);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const isAdmin = group.myRole === 'admin';
  const label = potLabel(pot, tCommon('potDefaultLabel'));

  /*
   * The value stat carries its own date, the way the account ledger's opening stat does: a figure and
   * how current it is are one fact, and splitting them across two tiles invites reading the figure as
   * fully up to date.
   *
   * "UPDATED THROUGH", never "as of", and the difference is not pedantry. `valuedAsOf` is the OLDEST
   * of the holdings' latest snapshots, so the figure beside it is today's best estimate whose stalest
   * input dates from then — it is emphatically NOT what the pot was worth on that date. A tile reading
   * "55,000 · as of 28 Feb" above a chart showing 38,000 that February states something false, which
   * is exactly what it did before this wording.
   *
   * The date is appended only when there IS a figure. When the value cannot be stated at all, "not
   * valued" is the whole answer — a date beside it would describe the freshness of numbers the tile is
   * not showing.
   */
  const valueDisplay = potValueDisplay(pot);
  const freshness = potFreshnessNotice(pot);
  const valueStat =
    valueDisplay.kind === 'unvalued' ? (
      t('pots.unvalued')
    ) : (
      <>
        <MoneyFigure>{fmt.amount(valueDisplay.nav, pot.baseCurrency)}</MoneyFigure>
        {valueDisplay.kind === 'value'
          ? null
          : ` · ${t('pots.updatedThrough', { date: fmt.date(valueDisplay.valuedAsOf) })}`}
      </>
    );

  const stats = [
    {
      label: t('pots.card.value'),
      // A null NAV is "not valued", never zero: a pot holding nothing and a pot worth nothing are
      // different answers and only one of them can price a unit.
      value: valueStat,
    },
    { label: t('pots.card.myShare'), value: `${fmt.sharePct(Number(pot.myPercentage))}%` },
    { label: t('pots.card.members'), value: String(pot.shares.length) },
    { label: t('pots.card.created'), value: fmt.timestampDate(pot.createdAt) },
  ];

  async function onDelete() {
    setPending(true);
    try {
      const result = await deletePot(pot.id);
      if (!result.ok) {
        toast.error(result.conflictDetail);
        return;
      }
      toast.success(t('pots.delete.success'));
      // Back to the GROUP HUB, not the groups list: the page we are on no longer exists, and the hub is
      // where the group's remaining shared money is. The comment said hub and the code said list.
      push(sharedGroupPath(pot.groupId));
    } catch {
      toast.error(t('pots.delete.error'));
    } finally {
      setPending(false);
      setDeleteOpen(false);
    }
  }

  return (
    <div className="flex flex-col gap-y-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <PageHeader
          title={label}
          subtitle={t('pots.subtitle', { group: group.name })}
          trailing={
            <span className="flex flex-wrap items-center gap-x-2">
              <Badge variant="secondary">{pot.baseCurrency}</Badge>
              <Badge variant="secondary">{t(`pots.visibility.${pot.visibility}`)}</Badge>
            </span>
          }
        />
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-x-2">
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="size-4" />
              {t('pots.edit')}
            </Button>
            {/*
             * Hidden rather than disabled while the pot still holds something — a Radix tooltip never
             * fires on a disabled trigger, so the explanation would never be readable. The holdings
             * section below is where the "move it out first" affordance lives.
             */}
            {canDeletePot(isAdmin, holdings) && (
              <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="size-4" />
                {t('pots.delete.cta')}
              </Button>
            )}
          </div>
        )}
      </div>

      {/*
       * The cadence's own verdict, stated in words rather than as a colour on the figure above. Two
       * whole sentences on purpose: a pot nobody has ever valued cannot be priced at all, while one
       * that is merely behind still has a usable (if dated) figure — and "overdue" would be the wrong
       * word for the first. Neither names the cadence: interpolating a label into a sentence is what
       * produced "en esta grupo", and a third key per cadence would include one this line can never
       * reach (an ad-hoc pot is never overdue).
       */}
      {freshness.kind !== 'none' && (
        <p className="flex items-center gap-x-2 text-paragraph-sm text-muted-foreground">
          <Clock className="size-4 shrink-0" />
          {freshness.kind === 'neverValued'
            ? t('pots.freshness.neverValued')
            : t('pots.freshness.overdue', { date: fmt.date(freshness.valuedAsOf) })}
        </p>
      )}

      {/* One line for every withheld write control on the page, because they all have this one reason. */}
      {!pot.canWrite && (
        <p className="flex items-center gap-x-2 text-paragraph-sm text-muted-foreground">
          <Eye className="size-4 shrink-0" />
          {t('pots.readOnlyNotice')}
        </p>
      )}

      <StatList
        stats={stats}
        columns={4}
        className="p-4 bg-muted/30 border border-border rounded-1.5xl"
      />

      {/* Under the figures it explains: every member sees the same value because the pot, not the
          reader, decides which dollar rate converts its holdings. */}
      <PotDollarRateSection
        potId={pot.id}
        dollarRate={pot.dollarRate}
        proposal={pot.dollarRateProposal}
        canChange={pot.canChangeDollarRate}
      />

      <PotFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        groupId={pot.groupId}
        pot={pot}
        onSuccess={() => router.refresh()}
        onHidden={leave}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        entity={pot}
        title={t('pots.delete.title')}
        description={() => t('pots.delete.description', { name: label })}
        onConfirm={onDelete}
        loading={pending}
        loadingLabel={t('pots.delete.loading')}
        confirmLabel={t('pots.delete.confirm')}
        cancelLabel={t('form.cancel')}
      />
    </div>
  );
}
