'use client';

import { useTranslations } from 'next-intl';

import { Approx } from '@/designs/trazo/marks/marks';

// The waves before a figure Renly worked out, and the word for it to whoever does not see them.
export function EstimateMark() {
  const t = useTranslations('designPreview.trazo.hero');
  return (
    <>
      <Approx />
      <span className="sr-only">{t('about')} </span>
    </>
  );
}
