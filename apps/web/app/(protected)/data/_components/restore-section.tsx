'use client';

import { useRef, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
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
} from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { confirmRestore, previewRestore } from '@/app/(protected)/data/data-actions';
import { SectionHeader } from '@/components/section-header';
import type { RestorePreview } from '@/lib/api/restore';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import { MAX_RESTORE_FILE_BYTES, MAX_RESTORE_FILE_MIB } from '@/lib/constants/restore';
import { useFormatters } from '@/lib/i18n/formatters';

export function RestoreSection() {
  const fmt = useFormatters();
  const t = useTranslations('data');
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);

  function reset() {
    setFile(null);
    setPreview(null);
  }

  async function runPreview(selected: File) {
    // Checked before sending: past its own body limit Next refuses the action with an error that says
    // nothing about size, after the whole file has been uploaded.
    if (selected.size > MAX_RESTORE_FILE_BYTES) {
      toast.error(t('restore.tooLarge', { max: MAX_RESTORE_FILE_MIB }));
      return;
    }
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append('file', selected);
      const result = await previewRestore(formData);
      if ('error' in result) {
        toast.error(result.error ?? t('restore.previewError'));
        return;
      }
      setFile(selected);
      setPreview(result.data);
    } catch {
      toast.error(t('restore.previewError'));
    } finally {
      setLoading(false);
    }
  }

  function handleFiles(files: FileList | null) {
    const selected = files?.[0];
    if (selected) runPreview(selected);
  }

  async function handleConfirm() {
    if (!file) return;
    setConfirming(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const result = await confirmRestore(formData);
      if ('error' in result) {
        toast.error(result.error ?? t('restore.confirmError'));
        return;
      }
      toast.success(t('restore.success', { count: result.data.restored }));
      reset();
    } catch {
      toast.error(t('restore.confirmError'));
    } finally {
      setConfirming(false);
    }
  }

  // Rows worth showing: an entity that has something to restore or something skipped.
  const shownEntities =
    preview?.entities.filter((entity) => entity.restore + entity.skippedUnresolved > 0) ?? [];
  const totalToRestore = preview?.entities.reduce((sum, entity) => sum + entity.restore, 0) ?? 0;

  return (
    <section className="flex flex-col gap-y-4">
      <SectionHeader title={t('restore.title')} description={t('restore.description')} />

      <AnimatePresence mode="wait" initial={false}>
        {preview ? (
          <motion.div
            key="review"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: ANIMATION_DEFAULT }}
            className="flex flex-col gap-y-4"
          >
            <span className="text-paragraph-sm">
              {t('restore.summary', { count: totalToRestore })}
            </span>

            <div className="w-full overflow-x-auto">
              <Table label={t('restore.title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('restore.table.entity')}</TableHead>
                    <TableHead>{t('restore.table.toRestore')}</TableHead>
                    <TableHead>{t('restore.table.skipped')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownEntities.map((entity) => (
                    <TableRow key={entity.entity}>
                      <TableCell>{t(`restore.entities.${entity.entity}`)}</TableCell>
                      <TableCell className={cn(entity.restore > 0 && 'text-success')}>
                        {entity.restore}
                      </TableCell>
                      <TableCell className={cn(entity.skippedUnresolved > 0 && 'text-warning')}>
                        {entity.skippedUnresolved}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {preview.skippedEntities.length > 0 && (
              <span className="text-paragraph-xs text-muted-foreground">
                {t('restore.notRestored', {
                  entities: fmt.list(
                    preview.skippedEntities.map((entity) => t(`restore.entities.${entity}`)),
                  ),
                })}
              </span>
            )}

            <div className="flex items-center justify-end gap-x-3">
              <Button variant="outline" onClick={reset} disabled={confirming}>
                {t('restore.back')}
              </Button>
              <Button brand onClick={handleConfirm} disabled={totalToRestore === 0 || confirming}>
                {confirming
                  ? t('restore.restoring')
                  : t('restore.confirm', { count: totalToRestore })}
              </Button>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="upload"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: ANIMATION_DEFAULT }}
            className="flex flex-col items-start gap-y-3"
          >
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleFiles(e.dataTransfer.files);
              }}
              disabled={loading}
              className={cn(
                'group/dropzone flex flex-col items-center justify-center w-full p-10 gap-y-3 border-2 border-dashed rounded-xl outline-none transition-colors duration-200',
                // Focus-visible mirrors hover's brand border but without the bg tint (and no ring), so the
                // keyboard cue is clearly present yet distinct from the hover state.
                'hover:border-brand-interactive hover:bg-brand-subtle/40 focus-visible:border-brand-interactive disabled:opacity-50 disabled:pointer-events-none',
                dragging ? 'border-brand-interactive bg-brand-subtle/40' : 'border-border',
              )}
            >
              {loading ? (
                <Loader2 className="size-8 text-muted-foreground animate-spin" />
              ) : (
                <RotateCcw className="size-8 text-muted-foreground transition-colors duration-200 group-hover/dropzone:text-brand" />
              )}
              <span className="text-paragraph-sm-medium">
                {loading ? t('restore.upload.loading') : t('restore.upload.cta')}
              </span>
              <span className="text-paragraph-xs text-muted-foreground">
                {t('restore.upload.hint')}
              </span>
              <input
                ref={inputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  handleFiles(e.target.files);
                  // Without this, choosing the same file again after an error fires no change event.
                  e.target.value = '';
                }}
              />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
