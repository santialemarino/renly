'use client';

import { useTranslations } from 'next-intl';

import { Wordmark } from '@/designs/aforo/slots/wordmark';
import { staffNumbers } from '@/designs/aforo/staff/numbers';
import { staffScale } from '@/designs/aforo/staff/scale';
import { Staff } from '@/designs/aforo/staff/staff';
import type { AuthFrameSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

const HEIGHT = 1000;
const REACH = 900_000;
const BELOW = 90;
const SCALE = staffScale({ height: HEIGHT, top: 0, above: REACH, owed: 0, minBelow: BELOW });

// The way in: an unread staff along the edge, its zero under the form, and the form as a plate beside it.
export function AuthFrame({ content }: AuthFrameSlotProps) {
  const t = useTranslations('sidebar');
  const tAforo = useTranslations('designPreview.aforo.auth');
  const fmt = useFormatters();

  return (
    <div className="af-auth">
      <div aria-hidden className="af-auth-staff">
        <Staff scale={SCALE} level={0} numbers={staffNumbers(SCALE, 0, fmt.value).numbers} />
      </div>
      <header className="af-auth-lead">
        <Wordmark brandName={t('brand')} size="lg" />
        <p>{tAforo('line')}</p>
      </header>
      <main className="af-auth-plate">{content}</main>
    </div>
  );
}
