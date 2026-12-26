'use client';

import { useTranslations } from 'next-intl';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';

import { Card, CardContent, CardHeader, CardTitle } from '@repo/ui/components';
import { DonutLegend, DonutLegendLayout } from '@/components/donut-legend';
import { DesignSlot } from '@/designs/design-slot';
import type { ProvenanceSummary } from '@/designs/provenance';
import type { CompositionItem } from '@/lib/api/dashboard';
import {
  CHART_ANIMATION_DURATION,
  CHART_ANIMATION_EASING,
  CHART_COLOR_NEGATIVE,
  CHART_COLOR_POSITIVE,
  CHART_COLOR_POSITIVE_SOFT,
  DONUT_COLORS,
  DONUT_HEIGHT,
  DONUT_INNER_RADIUS,
  DONUT_OUTER_RADIUS,
  DONUT_PADDING_ANGLE,
  DONUT_STROKE_WIDTH,
  TOOLTIP_ANIMATION_DURATION,
  TOOLTIP_BG,
  TOOLTIP_BORDER,
  TOOLTIP_BORDER_RADIUS,
  TOOLTIP_FONT_SIZE,
  TOOLTIP_TEXT,
} from '@/lib/constants/charts';
import { useFormatters } from '@/lib/i18n/formatters';

const LIABILITIES_COLOR = CHART_COLOR_NEGATIVE;
const CASH_COLOR = CHART_COLOR_POSITIVE;
// A receivable is an asset that belongs with cash rather than beside it, so it takes the same hue at
// another lightness — see CHART_COLOR_POSITIVE_SOFT for which, and why it is not the blue one.
const RECEIVABLE_COLOR = CHART_COLOR_POSITIVE_SOFT;

// The labels that are not an investment category.
function segmentKind(label: string) {
  return label === 'cash' || label === 'receivable' || label === 'liabilities'
    ? label
    : 'investment';
}

interface DashboardCompositionProps {
  composition: CompositionItem[];
  // How much of the cash is checked; null when no design asks for it.
  cashProvenance: ProvenanceSummary | null;
}

export function DashboardComposition({ composition, cashProvenance }: DashboardCompositionProps) {
  const fmt = useFormatters();
  const t = useTranslations('dashboard');
  const tCommon = useTranslations('common');

  const hasData = composition.length > 0;

  /*
   * Cash, receivables and liabilities get fixed colors; investment categories cycle DONUT_COLORS.
   *
   * A co-owned holding does NOT get a segment of its own: the viewer's share of it is folded into the
   * slice its kind belongs to, because the donut answers "what is my money in" and scope is not an
   * asset class. The Yours/Shared split lives on the headline, where it decomposes the figure it is
   * about.
   */
  function segmentName(label: string): string {
    if (label === 'liabilities') return t('composition.liabilities');
    if (label === 'cash') return t('composition.cash');
    if (label === 'receivable') return t('composition.receivable');
    return tCommon(`categories.${label}`);
  }
  const chartData = composition.map((item) => ({
    name: segmentName(item.label),
    value: item.value,
    percentage: item.percentage,
    isLiability: item.label === 'liabilities',
    isCash: item.label === 'cash',
    isReceivable: item.label === 'receivable',
  }));

  // Picks a segment's color: fixed for cash/receivable/liabilities, cycled DONUT_COLORS for investments.
  function segmentColor(
    entry: { isLiability: boolean; isCash: boolean; isReceivable: boolean },
    investmentIdx: () => number,
  ) {
    if (entry.isLiability) return LIABILITIES_COLOR;
    if (entry.isCash) return CASH_COLOR;
    if (entry.isReceivable) return RECEIVABLE_COLOR;
    return DONUT_COLORS[investmentIdx() % DONUT_COLORS.length];
  }

  let investmentIndex = 0;
  const legendItems = chartData.map((entry) => ({
    key: entry.name,
    name: entry.name,
    color: segmentColor(entry, () => investmentIndex++),
    percentage: entry.percentage,
  }));

  const chart = (
    <Card className="flex-1">
      <CardHeader className="px-6">
        <CardTitle className="text-paragraph-sm text-muted-foreground">
          {t('composition.title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-6">
        {hasData ? (
          <DonutLegendLayout
            legend={<DonutLegend items={legendItems} />}
            chart={
              <div style={{ height: DONUT_HEIGHT }} className="w-full max-w-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={chartData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={DONUT_INNER_RADIUS}
                      outerRadius={DONUT_OUTER_RADIUS}
                      paddingAngle={DONUT_PADDING_ANGLE}
                      strokeWidth={DONUT_STROKE_WIDTH}
                      animationDuration={CHART_ANIMATION_DURATION}
                      animationEasing={CHART_ANIMATION_EASING}
                    >
                      {(() => {
                        let idx = 0;
                        return chartData.map((entry) => (
                          <Cell key={entry.name} fill={segmentColor(entry, () => idx++)} />
                        ));
                      })()}
                    </Pie>
                    <Tooltip
                      animationDuration={TOOLTIP_ANIMATION_DURATION}
                      formatter={(value) => [fmt.value(Number(value), { compact: true })]}
                      contentStyle={{
                        backgroundColor: TOOLTIP_BG,
                        color: TOOLTIP_TEXT,
                        borderRadius: TOOLTIP_BORDER_RADIUS,
                        border: TOOLTIP_BORDER,
                        fontSize: TOOLTIP_FONT_SIZE,
                      }}
                      labelStyle={{ color: TOOLTIP_TEXT }}
                      itemStyle={{ color: TOOLTIP_TEXT }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            }
          />
        ) : (
          <div style={{ height: DONUT_HEIGHT }} className="flex items-center justify-center">
            <p className="text-paragraph-sm text-muted-foreground">{t('noData')}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );

  return (
    <DesignSlot
      name="compositionChart"
      title={t('composition.title')}
      emptyLabel={t('noData')}
      segments={composition.map((item) => ({
        key: item.label,
        label: segmentName(item.label),
        kind: segmentKind(item.label),
        value: item.value,
        percentage: item.percentage,
      }))}
      cashProvenance={cashProvenance}
    >
      {chart}
    </DesignSlot>
  );
}
