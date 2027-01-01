'use client';

import { FileText } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';

import {
  Button,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { EmptyState } from '@/components/empty-state';
import type { ImportPreview, ImportRowStatus } from '@/lib/api/imports';
import { ANIMATION_DEFAULT, ANIMATION_FAST } from '@/lib/constants/animations';

// motion-wrapped Button so `layout` animates the button's width when its label (count) changes.
const MotionButton = motion.create(Button);

const STATUS_STYLES: Record<ImportRowStatus, string> = {
  valid: 'text-success',
  duplicate: 'text-warning',
  invalid: 'text-destructive',
};

interface PreviewStepProps {
  preview: ImportPreview;
  entity: string;
  importDuplicates: boolean;
  onToggleDuplicates: (value: boolean) => void;
  onConfirm: () => void;
  confirming: boolean;
  onReset: () => void;
}

export function PreviewStep({
  preview,
  entity,
  importDuplicates,
  onToggleDuplicates,
  onConfirm,
  confirming,
  onReset,
}: PreviewStepProps) {
  const t = useTranslations('data');
  const { summary, fields, rows } = preview;
  const importable = summary.valid + (importDuplicates ? summary.duplicate : 0);
  const confirmLabel = confirming
    ? t('import.preview.importing')
    : t('import.preview.confirm', { count: importable, entity });

  return (
    <div className="flex flex-col gap-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-paragraph-sm">
        <span>{t('import.preview.summary', { total: summary.total })}</span>
        <span className="text-success">{t('import.preview.valid', { count: summary.valid })}</span>
        {summary.duplicate > 0 && (
          <span className="text-warning">
            {t('import.preview.duplicate', { count: summary.duplicate })}
          </span>
        )}
        {summary.invalid > 0 && (
          <span className="text-destructive">
            {t('import.preview.invalid', { count: summary.invalid })}
          </span>
        )}
      </div>

      {summary.duplicate > 0 && (
        <label className="flex items-center gap-x-2 text-paragraph-sm">
          <Switch brand surface checked={importDuplicates} onCheckedChange={onToggleDuplicates} />
          {t('import.preview.importDuplicates')}
        </label>
      )}

      {rows.length === 0 ? (
        <div className="border border-dashed rounded-lg">
          <EmptyState icon={FileText} title={t('import.preview.empty')} />
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <Table label={t('import.preview.title')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('import.preview.row')}</TableHead>
                {fields.map((field) => (
                  <TableHead key={field.key}>{t(`import.fields.${field.key}`)}</TableHead>
                ))}
                <TableHead>{t('import.preview.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.rowNumber}>
                  <TableCell className="text-muted-foreground">{row.rowNumber}</TableCell>
                  {fields.map((field) => (
                    <TableCell key={field.key}>{row.values[field.key] ?? ''}</TableCell>
                  ))}
                  <TableCell>
                    <span className={cn('text-paragraph-xs-semibold', STATUS_STYLES[row.status])}>
                      {t(`import.status.${row.status}`)}
                    </span>
                    {row.errors.length > 0 && (
                      <span className="block text-paragraph-xs text-muted-foreground">
                        {row.errors.join(' ')}
                      </span>
                    )}
                    {row.warnings.length > 0 && (
                      <span className="block text-paragraph-xs text-warning">
                        {row.warnings.join(' ')}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <div className="flex items-center justify-end gap-x-3">
        <Button variant="outline" onClick={onReset} pending={confirming}>
          {t('import.preview.back')}
        </Button>
        <MotionButton
          brand
          layout
          transition={{ duration: ANIMATION_DEFAULT }}
          onClick={onConfirm}
          pending={confirming}
          disabled={importable === 0}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={confirmLabel}
              layout="position"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: ANIMATION_FAST }}
            >
              {confirmLabel}
            </motion.span>
          </AnimatePresence>
        </MotionButton>
      </div>
    </div>
  );
}
