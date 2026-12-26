'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { ROUTES } from '@/config/routes';
import { Elevation } from '@/designs/trazo/marks/elevation';
import { Tick } from '@/designs/trazo/marks/marks';
import type { LandingSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

/*
 * The sheet a visitor watches being inked. Made up, labelled as such, and it adds up. The holdings carry
 * no check, here as in the app: their price is looked up, not compared with a balance.
 */
const SAMPLE = [
  { key: 'savings', amount: 1_250_000, checkedOn: '2026-12-03' },
  { key: 'wallet', amount: 84_300, checkedOn: '2026-12-01' },
  { key: 'dollars', amount: 1_776_000, checkedOn: '2026-11-28' },
  { key: 'cedears', amount: 3_420_000, checkedOn: null },
  { key: 'card', amount: -612_400, checkedOn: '2026-12-02' },
] as const;
const SAMPLE_CURRENCY = 'ARS';

/*
 * The public page as a drawing being finished: the promise and an elevation on tracing paper, then a
 * sample sheet whose lines go from pencil to ink as they are scrolled past, then the rest in ruled rows.
 */
export function Landing({ isAuthenticated, signupMode, inviteHelp }: LandingSlotProps) {
  const t = useTranslations('landing');
  const tTrazo = useTranslations('designPreview.trazo');
  const tCommon = useTranslations('common');
  const fmt = useFormatters();

  const features = t.raw('features.items') as { title: string; description: string }[];
  const steps = t.raw('howItWorks.steps') as { title: string; description: string }[];
  const total = SAMPLE.reduce((sum, { amount }) => sum + amount, 0);
  const isInviteOnly = signupMode === 'invite';
  const logIn = (variant?: 'outline') => (
    <Button asChild brand={!variant} variant={variant} size="lg">
      <a href={ROUTES.auth.login}>{t('hero.ctaSecondary')}</a>
    </Button>
  );

  return (
    <div className="tz-landing">
      <section className="tz-land-hero">
        <div className="tz-land-promise">
          <h1>
            <span className="tz-pen">{tTrazo('auth.pencil')}</span>{' '}
            <span>{tTrazo('auth.ink')}</span>
          </h1>
          <p>{t('hero.subtitle')}</p>
          <div className="tz-land-actions">
            {isAuthenticated ? (
              <Button asChild brand size="lg">
                <a href={ROUTES.home}>{tCommon('goToDashboard')}</a>
              </Button>
            ) : isInviteOnly ? (
              <>
                {logIn()}
                {inviteHelp}
              </>
            ) : (
              <>
                <Button asChild brand size="lg">
                  <a href={ROUTES.auth.signup}>{t('hero.ctaPrimary')}</a>
                </Button>
                {logIn('outline')}
              </>
            )}
          </div>
        </div>
        <Elevation fit="page" />
      </section>

      <section className="tz-land-account">
        <div className="tz-land-aside">
          <h2>{tTrazo('landing.title')}</h2>
          <p>{tTrazo('landing.body')}</p>
          <ul>
            <li>
              <span className="tz-land-pencil">{tTrazo('landing.pencil')}</span>
              {tTrazo('landing.pencilMeans')}
            </li>
            <li>
              <span className="tz-land-ink">
                {tTrazo('landing.ink')} <Tick /> <small>{fmt.dayMonth(SAMPLE[0].checkedOn)}</small>
              </span>
              {tTrazo('landing.inkMeans')}
            </li>
          </ul>
        </div>
        <figure className="tz-land-sheet">
          <figcaption>{tTrazo('landing.sample')}</figcaption>
          <dl>
            {SAMPLE.map(({ key, amount, checkedOn }) => (
              <SheetLine
                key={key}
                name={tTrazo(`landing.rows.${key}`)}
                figure={`${amount < 0 ? '−' : ''}${fmt.value(Math.abs(amount))}`}
                check={checkedOn && tTrazo('mark.checkedOn', { date: fmt.dayMonth(checkedOn) })}
                isOwed={amount < 0}
              />
            ))}
            <SheetLine
              isTotal
              name={tTrazo('landing.total')}
              figure={
                <>
                  {fmt.value(total)} <small>{SAMPLE_CURRENCY}</small>
                </>
              }
            />
          </dl>
        </figure>
      </section>

      <section className="tz-land-rows">
        <h2>{t('features.title')}</h2>
        <dl>
          {features.map(({ title, description }) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="tz-land-steps">
        <h2>{t('howItWorks.title')}</h2>
        <ol>
          {steps.map(({ title, description }, index) => (
            <li key={title}>
              <span aria-hidden>{index + 1}</span>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
      </section>

      {!isAuthenticated && (
        <section className="tz-land-close">
          <h2>{t('cta.title')}</h2>
          <p>{isInviteOnly ? t('cta.inviteSubtitle') : t('cta.subtitle')}</p>
          <div className="tz-land-actions">
            {isInviteOnly ? (
              <>
                {logIn()}
                {inviteHelp}
              </>
            ) : (
              <Button asChild brand size="lg">
                <a href={ROUTES.auth.signup}>{t('cta.button')}</a>
              </Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

interface SheetLineProps {
  name: string;
  figure: ReactNode;
  // When it was compared with the real balance, in words. The mark never goes without it.
  check?: string | null;
  isOwed?: boolean;
  isTotal?: boolean;
}

function SheetLine({
  name,
  figure,
  check = null,
  isOwed = false,
  isTotal = false,
}: SheetLineProps) {
  return (
    <div data-owed={isOwed || undefined} data-total={isTotal || undefined}>
      <dt>
        {name}
        {check && (
          <span>
            <Tick />
            {check}
          </span>
        )}
      </dt>
      <dd>{figure}</dd>
    </div>
  );
}
