'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';

import { DistributionDonut } from '@/app/(protected)/_components/distribution-donut';
import { PillToggleGroup } from '@/components/pill-toggle-group';
import type { AllocationResponse, CollectionAllocationResponse } from '@/lib/api/metrics';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import { UNASSIGNED_LABEL } from '@/lib/constants/api-constants';
import type { DashboardEmptyKind } from '@/lib/dashboard-empty';
import { useFormatters } from '@/lib/i18n/formatters';

type Mode = 'category' | 'collection';

interface InvestorDashboardDistributionProps {
  categoryAllocation: AllocationResponse;
  collectionAllocation: CollectionAllocationResponse;
  forcedMode?: Mode;
  // Why there are no slices, when there are none.
  emptyKind: DashboardEmptyKind;
}

export function InvestorDashboardDistribution({
  categoryAllocation,
  collectionAllocation,
  forcedMode,
  emptyKind,
}: InvestorDashboardDistributionProps) {
  const fmt = useFormatters();
  const t = useTranslations('investorDashboard');
  const tCommon = useTranslations('common');
  const [mode, setMode] = useState<Mode>(forcedMode ?? 'category');

  // When forcedMode is set, it overrides the user's toggle selection.
  const activeMode = forcedMode ?? mode;
  const isCategoryMode = activeMode === 'category';

  const chartData = isCategoryMode
    ? categoryAllocation.items.map((item) => ({
        name: tCommon(`categories.${item.category}`),
        value: item.value,
        percentage: item.percentage,
        targetPercentage: null as number | null,
        difference: null as number | null,
      }))
    : collectionAllocation.items.map((item) => ({
        name:
          item.collectionName === UNASSIGNED_LABEL
            ? t('distribution.unassigned')
            : item.collectionName,
        value: item.value,
        percentage: item.percentage,
        targetPercentage: item.targetPercentage,
        difference: item.difference,
      }));

  const hasTargets = !isCategoryMode && chartData.some((e) => e.targetPercentage != null);

  /*
   * A collection with a target shows it after its share, marked by which side of it the share is. The
   * arrow carries that as well as the colour (red and amber are one colour under protanopia), and the
   * legend below names both arrows; a screen reader hears the side in words.
   */
  const slices = chartData.map((entry) => {
    const side =
      entry.difference != null && entry.difference > 0
        ? 'over'
        : entry.difference != null && entry.difference < 0
          ? 'under'
          : null;
    return {
      name: entry.name,
      value: entry.value,
      percentage: entry.percentage,
      extra: entry.targetPercentage != null && (
        <span
          className={`inline-flex shrink-0 items-center gap-x-0.5 text-paragraph-mini ${
            side === 'over'
              ? 'text-danger'
              : side === 'under'
                ? 'text-warning'
                : 'text-muted-foreground'
          }`}
        >
          {side === 'over' && <ArrowUp aria-hidden className="size-3" />}
          {side === 'under' && <ArrowDown aria-hidden className="size-3" />}
          {side && (
            <span className="sr-only">
              {side === 'over' ? t('distribution.overAllocated') : t('distribution.underAllocated')}
            </span>
          )}
          ({fmt.pct(entry.targetPercentage)}%)
        </span>
      ),
    };
  });

  return (
    <DistributionDonut
      title={t('distribution.title')}
      slices={slices}
      dataKey={activeMode}
      emptyTitle={t('distribution.emptyTitle')}
      emptyKind={emptyKind}
      toggle={
        !forcedMode && (
          <PillToggleGroup
            items={[
              { value: 'category', label: t('distribution.byCategory') },
              { value: 'collection', label: t('distribution.byCollection') },
            ]}
            value={mode}
            onValueChange={(v) => setMode(v as Mode)}
          />
        )
      }
      footer={
        /*
         * By collection only: the target legend (when any collection has a target) and a note that the
         * collections can overlap — an investment can sit in several, so their slices are not a split
         * of the portfolio the way the categories are.
         */
        <AnimatePresence initial={false}>
          {!isCategoryMode && (
            <motion.div
              key="collection-footer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: ANIMATION_DEFAULT }}
              className="flex flex-col items-center gap-y-1 text-paragraph-xs text-muted-foreground"
            >
              {hasTargets && (
                <div className="flex items-center justify-center gap-x-4">
                  <span className="inline-flex items-center gap-x-1">
                    <ArrowUp aria-hidden className="size-3 text-danger" />
                    {t('distribution.overAllocated')}
                  </span>
                  <span className="inline-flex items-center gap-x-1">
                    <ArrowDown aria-hidden className="size-3 text-warning" />
                    {t('distribution.underAllocated')}
                  </span>
                </div>
              )}
              <p className="text-center" data-testid="collection-overlap-note">
                {t('distribution.overlapNote')}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      }
    />
  );
}
