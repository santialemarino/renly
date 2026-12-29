'use client';

import { useState } from 'react';
import { Eye, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@repo/ui/components';
import { dismissSample, type SampleEntity } from '@/components/sample/sample-actions';
import { SampleDetailDialog, type SampleDetail } from '@/components/sample/sample-detail-dialog';

export interface SampleColumn<T> {
  header: string;
  cell: (row: T) => React.ReactNode;
  className?: string;
}

interface SampleDataTableProps<T extends { id: number }> {
  // The table's name — the section's, as the real table it stands in for carries.
  label: string;
  entity: SampleEntity;
  columns: SampleColumn<T>[];
  rows: T[];
  getDetail: (row: T) => SampleDetail;
}

// Renders one section's first-run sample rows in place of its empty state: a banner marking them as
// examples (with a Clear that retires just this section's sample) plus a table mirroring the real
// one's columns. The rows are the client fixture — "View" opens a read-only detail, nothing hits the API.
export function SampleDataTable<T extends { id: number }>({
  label,
  entity,
  columns,
  rows,
  getDetail,
}: SampleDataTableProps<T>) {
  const t = useTranslations('common.sampleData');
  // `detail` is kept populated while the dialog animates closed (only `detailOpen` toggles), so the
  // content doesn't blank out mid-exit — the same stable-prop pattern the real row dialogs use.
  const [detail, setDetail] = useState<SampleDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  async function handleClear() {
    if (clearing) return; // guard against a double-click while the dismiss is in flight
    setClearing(true);
    try {
      await dismissSample(entity);
    } catch {
      setClearing(false); // restore so the user can retry; the revalidate unmounts this on success
      toast.error(t('clearError'));
    }
  }

  return (
    <div className="flex flex-col gap-y-3">
      <div
        data-testid="sample-banner"
        className="flex items-center justify-between p-3 gap-x-3 bg-brand/5 border border-brand/15 rounded-xl"
      >
        {/* mid-alt, not muted-foreground: on the banner's brand tint muted measured 4.2:1. */}
        <span className="flex items-center gap-x-2 text-paragraph-sm text-mid-alt">
          <Sparkles className="size-4 shrink-0 text-brand" />
          {t('banner')}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={handleClear}
          disabled={clearing}
          className="shrink-0"
        >
          {t('clear')}
        </Button>
      </div>

      <Table label={label}>
        <TableHeader>
          <TableRow>
            {columns.map((col) => (
              <TableHead key={col.header} className={col.className}>
                {col.header}
              </TableHead>
            ))}
            <TableHead className="w-20 text-center">{t('actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              {columns.map((col) => (
                <TableCell key={col.header} className={col.className}>
                  {col.cell(row)}
                </TableCell>
              ))}
              <TableCell className="text-center">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      onClick={() => {
                        setDetail(getDetail(row));
                        setDetailOpen(true);
                      }}
                      aria-label={t('view')}
                    >
                      <Eye className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('view')}</TooltipContent>
                </Tooltip>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <SampleDetailDialog open={detailOpen} detail={detail} onOpenChange={setDetailOpen} />
    </div>
  );
}
