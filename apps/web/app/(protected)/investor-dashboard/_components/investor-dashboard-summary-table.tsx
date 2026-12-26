'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowDown, ArrowUp, EyeOff, Minus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Pill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { MoneyFigure } from '@/components/money-figure';
import { ROUTES } from '@/config/routes';
import type { InvestmentsSummaryResponse } from '@/lib/api/metrics';
import { usePendingRouter } from '@/lib/hooks/use-pending-router';
import { useFormatters } from '@/lib/i18n/formatters';

interface InvestorDashboardSummaryTableProps {
  summary: InvestmentsSummaryResponse;
}

export function InvestorDashboardSummaryTable({ summary }: InvestorDashboardSummaryTableProps) {
  const fmt = useFormatters();
  const t = useTranslations('investorDashboard');
  const router = usePendingRouter();
  const searchParams = useSearchParams();
  const [hideInactive, setHideInactive] = useState(false);

  const hasInactive = summary.items.some((item) => !item.hasSnapshotsInPeriod);
  const visibleItems = hideInactive
    ? summary.items.filter((item) => item.hasSnapshotsInPeriod)
    : summary.items;
  const hasData = visibleItems.length > 0;

  function handleRowClick(investmentId: number) {
    const qs = new URLSearchParams();
    qs.set('investment_id', String(investmentId));
    const period = searchParams.get('period');
    const startDate = searchParams.get('start_date');
    const endDate = searchParams.get('end_date');
    if (period) qs.set('period', period);
    if (startDate) qs.set('start_date', startDate);
    if (endDate) qs.set('end_date', endDate);
    router.push(`${ROUTES.investorDashboard}?${qs.toString()}`, { scroll: false });
  }

  return (
    <Card className="flex-1">
      <CardHeader className="flex flex-row items-center justify-between px-6">
        <CardTitle className="text-paragraph-sm text-muted-foreground">
          {t('investmentsTable.title')}
        </CardTitle>
        {hasInactive && (
          <Pill
            active={hideInactive}
            aria-pressed={hideInactive}
            onClick={() => setHideInactive((prev) => !prev)}
          >
            <EyeOff className="size-3.5" />
            {t('investmentsTable.hideInactive')}
          </Pill>
        )}
      </CardHeader>
      <CardContent className="px-6 pb-6">
        {hasData ? (
          <Table label={t('investmentsTable.title')} data-list="performance">
            <TableHeader>
              <TableRow>
                <TableHead>{t('investmentsTable.name')}</TableHead>
                <TableHead className="text-right">{t('investmentsTable.value')}</TableHead>
                <TableHead className="text-right">{t('investmentsTable.invested')}</TableHead>
                <TableHead className="text-right">{t('investmentsTable.gain')}</TableHead>
                <TableHead className="text-right">{t('investmentsTable.monthChange')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleItems.map((item) => {
                const isGainZero = item.absoluteGain === null || item.absoluteGain === 0;
                const isChangeZero = item.monthChangePct === null || item.monthChangePct === 0;
                const isInactive = !item.hasSnapshotsInPeriod;

                return (
                  <TableRow
                    key={item.investmentId}
                    className={cn('cursor-pointer hover:bg-muted/50', isInactive && 'opacity-40')}
                    onClick={() => handleRowClick(item.investmentId)}
                  >
                    <TableCell className="text-paragraph-sm-medium">{item.name}</TableCell>
                    <TableCell className="text-right text-paragraph-sm tabular-nums">
                      {item.currentValue !== null ? (
                        <MoneyFigure>{fmt.value(item.currentValue)}</MoneyFigure>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="text-right text-paragraph-sm tabular-nums">
                      <MoneyFigure>{fmt.value(item.investedCapital)}</MoneyFigure>
                    </TableCell>
                    <TableCell
                      className={cn(
                        'text-right text-paragraph-sm tabular-nums',
                        isGainZero
                          ? 'text-muted-foreground'
                          : (item.absoluteGain ?? 0) > 0
                            ? 'text-gain'
                            : 'text-loss',
                      )}
                    >
                      {item.absoluteGain !== null ? (
                        <MoneyFigure>{fmt.signedValue(item.absoluteGain)}</MoneyFigure>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div
                        className={cn(
                          'flex items-center justify-end gap-x-1 text-paragraph-sm tabular-nums',
                          isChangeZero
                            ? 'text-muted-foreground'
                            : (item.monthChangePct ?? 0) > 0
                              ? 'text-gain'
                              : 'text-loss',
                        )}
                      >
                        {item.monthChangePct !== null ? fmt.signedPct(item.monthChangePct) : '—'}
                        {!isChangeZero &&
                          ((item.monthChangePct ?? 0) > 0 ? (
                            <ArrowUp className="size-3.5" />
                          ) : (
                            <ArrowDown className="size-3.5" />
                          ))}
                        {isChangeZero && item.monthChangePct !== null && (
                          <Minus className="size-3.5" />
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <div className="flex h-[200px] items-center justify-center">
            <p className="text-paragraph-sm text-muted-foreground">{t('noData')}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
