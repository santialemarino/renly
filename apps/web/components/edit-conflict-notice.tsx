'use client';

import { RotateCw } from 'lucide-react';
import { motion } from 'motion/react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { StyledHint } from '@/components/styled-hint';
import { ANIMATION_DEFAULT } from '@/lib/constants/animations';
import type { EditConflict } from '@/lib/hooks/use-entity-form-dialog';
import { useKeepFocusNear } from '@/lib/hooks/use-keep-focus-near';

interface EditConflictNoticeProps {
  conflict: EditConflict;
}

/*
 * What an edit dialog shows when the record changed after it was opened (`useEntityFormDialog`): the save
 * was refused, and the way on is the newer version. It sits right above the footer, next to the Save that
 * was just pressed, so it is in view on a phone however long the form is. `role="alert"` announces it, and
 * each further refused save puts the message in again, so it is read again and seen to answer.
 * Render it inside an `AnimatePresence`.
 */
export function EditConflictNotice({ conflict }: EditConflictNoticeProps) {
  const t = useTranslations('common.editConflict');
  const { ref, keepFocus } = useKeepFocusNear<HTMLButtonElement>();

  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: ANIMATION_DEFAULT }}
      className="overflow-hidden"
      data-testid="edit-conflict"
    >
      <div className="flex flex-col items-start gap-y-3">
        <div role="alert" className="w-full">
          <motion.div
            key={conflict.attempt}
            initial={conflict.attempt > 1 ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: ANIMATION_DEFAULT }}
          >
            <StyledHint surface>{`${conflict.message} ${t('replaces')}`}</StyledHint>
          </motion.div>
        </div>
        <Button
          ref={ref}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            keepFocus();
            void conflict.loadLatest();
          }}
          disabled={conflict.isLoading}
          aria-busy={conflict.isLoading}
        >
          <RotateCw
            className={cn(
              'size-3.5',
              conflict.isLoading && 'animate-spin motion-reduce:animate-none',
            )}
          />
          {t('load')}
        </Button>
      </div>
    </motion.div>
  );
}
