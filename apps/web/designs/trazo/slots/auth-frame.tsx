'use client';

import { useTranslations } from 'next-intl';

import { Elevation } from '@/designs/trazo/marks/elevation';
import { Wordmark } from '@/designs/trazo/slots/wordmark';
import type { AuthFrameSlotProps } from '@/designs/types';

// The way in: the drawing board, with the form as a clean sheet laid on it.
export function AuthFrame({ content }: AuthFrameSlotProps) {
  const t = useTranslations('sidebar');
  const tTrazo = useTranslations('designPreview.trazo.auth');

  return (
    <div className="tz-auth">
      <header className="tz-auth-board">
        <Wordmark brandName={t('brand')} size="lg" />
        <p className="tz-auth-line">
          <span className="tz-pen">{tTrazo('pencil')}</span> <span>{tTrazo('ink')}</span>
        </p>
      </header>
      <Elevation fit="tablet" />
      <main className="tz-auth-sheet">{content}</main>
    </div>
  );
}
