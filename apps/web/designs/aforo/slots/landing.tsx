'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@repo/ui/components';
import { ROUTES } from '@/config/routes';
import { Dot } from '@/designs/aforo/marks/dot';
import type { Reading } from '@/designs/aforo/reading';
import { staffNumbers } from '@/designs/aforo/staff/numbers';
import { niceStep, staffScale, staffY } from '@/designs/aforo/staff/scale';
import { Staff } from '@/designs/aforo/staff/staff';
import type { LandingSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';

/*
 * The figures a visitor sees measured. Made up, labelled as such, and they add up. The holdings carry no
 * reading, here as in the app: their price is looked up, not compared with a balance.
 */
const SAMPLE: { key: SampleKey; amount: number; reading: Reading | null; on: string | null }[] = [
  { key: 'savings', amount: 9_450_000, reading: 'read', on: '2026-12-20' },
  { key: 'wallet', amount: 742_180, reading: 'calculated', on: '2026-11-28' },
  { key: 'dollars', amount: 14_820_000, reading: 'read', on: '2026-12-14' },
  { key: 'cedears', amount: 38_600_000, reading: null, on: null },
  { key: 'card', amount: -1_930_000, reading: null, on: null },
];
type SampleKey = 'savings' | 'wallet' | 'dollars' | 'cedears' | 'card';
const CURRENCY = 'ARS';
const TOTAL = SAMPLE.reduce((sum, { amount }) => sum + amount, 0);
const OWED = -SAMPLE.reduce((sum, { amount }) => sum + Math.min(0, amount), 0);
// The year behind that total, in millions, and the months nobody took a reading.
const YEAR = [37.2, 39.1, 38.4, 41.7, 44.9, 46.2, 45.1, 49.8, 53.6, 55.2, 59.4].map(
  (millions) => millions * 1e6,
);
const LEVELS = [...YEAR, TOTAL];
const CALCULATED = [2, 6, 11];

const HEIGHT = 600;
const SCALE = staffScale({
  height: HEIGHT,
  top: 150,
  above: TOTAL,
  owed: OWED,
  minBelow: 104,
});
const LEVEL = staffY(SCALE, TOTAL);
const DEBT = OWED * SCALE.unit * SCALE.factor;
const STEP = 100 / LEVELS.length;
const GRID = niceStep(60 / SCALE.unit);

/*
 * The public page as one long measurement: the question with a staff beside it, what counts as a reading,
 * the rest as a table and three marks, all standing on the same zero.
 */
export function Landing({ isAuthenticated, signupMode, inviteHelp }: LandingSlotProps) {
  const t = useTranslations('landing');
  const tAforo = useTranslations('designPreview.aforo');
  const tCommon = useTranslations('common');
  const fmt = useFormatters();

  const features = t.raw('features.items') as { title: string; description: string }[];
  const steps = t.raw('howItWorks.steps') as { title: string; description: string }[];
  const isInviteOnly = signupMode === 'invite';
  const logIn = (variant?: 'outline') => (
    <Button asChild brand={!variant} variant={variant} size="lg">
      <a href={ROUTES.auth.login}>{t('hero.ctaSecondary')}</a>
    </Button>
  );

  return (
    <div className="af-landing">
      <section className="af-land-hero">
        <div className="af-land-promise">
          <h1>{tAforo('landing.question')}</h1>
          <p>{t('hero.subtitle')}</p>
          <div className="af-land-actions">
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

        <figure
          className="af-land-gauge"
          aria-label={tAforo('landing.gaugeLabel', { figure: `${CURRENCY} ${fmt.value(TOTAL)}` })}
        >
          <div className="af-land-reading" style={{ height: LEVEL }}>
            <span>{tAforo('landing.sample')}</span>
            <b>
              <small>{CURRENCY}</small> {fmt.value(TOTAL)}
            </b>
          </div>
          <div aria-hidden className="af-land-year" style={{ height: HEIGHT }}>
            <svg viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none">
              <path
                className="af-land-grid"
                d={Array.from({ length: Math.floor(TOTAL / GRID) }, (_, index) => {
                  const y = staffY(SCALE, (index + 1) * GRID);
                  return `M0 ${y.toFixed(1)}H100`;
                }).join('')}
              />
              <path
                className="af-drops"
                d={LEVELS.map(
                  (value, index) =>
                    `M${((index + 0.5) * STEP).toFixed(2)} ${staffY(SCALE, value).toFixed(1)}V${SCALE.zero}`,
                ).join('')}
              />
              {LEVELS.map((value, index) => {
                const y = staffY(SCALE, value).toFixed(1);
                const x = index * STEP;
                const rise =
                  index > 0
                    ? `M${x.toFixed(2)} ${staffY(SCALE, LEVELS[index - 1]!).toFixed(1)}V${y}`
                    : '';
                return (
                  <g key={index}>
                    <path className="af-riser" d={rise} />
                    <path
                      className="af-step"
                      data-line={CALCULATED.includes(index) ? 'calculated' : undefined}
                      d={`M${x.toFixed(2)} ${y}H${(x + STEP).toFixed(2)}`}
                    />
                  </g>
                );
              })}
            </svg>
            {LEVELS.map((value, index) => (
              <span
                key={index}
                style={{ left: `${(index + 0.5) * STEP}%`, top: staffY(SCALE, value) }}
              >
                <Dot reading={CALCULATED.includes(index) ? 'calculated' : 'read'} />
              </span>
            ))}
          </div>
          <div aria-hidden className="af-land-debt" style={{ top: SCALE.zero }}>
            <i style={{ height: DEBT }} />
            <span>
              <b>−{fmt.value(OWED)}</b>
              {SCALE.factor > 1 &&
                tAforo('landing.debt', {
                  name: tAforo('landing.rows.card'),
                  times: SCALE.factor,
                })}
            </span>
          </div>
          <Staff
            scale={SCALE}
            level={TOTAL}
            numbers={staffNumbers(SCALE, TOTAL, fmt.value).numbers}
          />
          <i aria-hidden className="af-level" style={{ top: LEVEL }} />
        </figure>
        <i aria-hidden className="af-zero" style={{ bottom: HEIGHT - SCALE.zero }} />
      </section>

      <section className="af-land-readings">
        <div className="af-land-aside">
          <h2>{tAforo('landing.title')}</h2>
          <p>{tAforo('landing.body')}</p>
          <dl>
            <div>
              <dt>
                <Dot reading="read" />
                {tAforo('landing.read')}
              </dt>
              <dd>{tAforo('landing.readMeans')}</dd>
            </div>
            <div>
              <dt>
                <Dot reading="calculated" />
                {tAforo('landing.calculated')}
              </dt>
              <dd>{tAforo('landing.calculatedMeans')}</dd>
            </div>
          </dl>
        </div>
        <figure className="af-land-plate">
          <figcaption>{tAforo('landing.sampleRows')}</figcaption>
          <dl>
            {SAMPLE.map(({ key, amount, reading, on }) => (
              <PlateLine
                key={key}
                name={tAforo(`landing.rows.${key}`)}
                reading={reading}
                note={reading && on && tAforo(`readings.${reading}`, { date: fmt.dayMonth(on) })}
                isOwed={amount < 0}
              >
                {amount < 0 && '−'}
                {fmt.value(Math.abs(amount))}
              </PlateLine>
            ))}
            <PlateLine isTotal name={tAforo('landing.total')}>
              <small>{CURRENCY}</small> {fmt.value(TOTAL)}
            </PlateLine>
          </dl>
        </figure>
      </section>

      <section className="af-land-features">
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

      <section className="af-land-steps">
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
        <section className="af-land-close">
          <h2>{t('cta.title')}</h2>
          <p>{isInviteOnly ? t('cta.inviteSubtitle') : t('cta.subtitle')}</p>
          <div className="af-land-actions">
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

interface PlateLineProps {
  name: string;
  reading?: Reading | null;
  note?: ReactNode;
  isOwed?: boolean;
  isTotal?: boolean;
  children: ReactNode;
}

function PlateLine({
  name,
  reading = null,
  note = null,
  isOwed = false,
  isTotal = false,
  children,
}: PlateLineProps) {
  return (
    <div
      data-reading={reading ?? undefined}
      data-owed={isOwed || undefined}
      data-total={isTotal || undefined}
    >
      <dt>
        {name}
        {reading && (
          <span>
            <Dot reading={reading} />
            {note}
          </span>
        )}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}
