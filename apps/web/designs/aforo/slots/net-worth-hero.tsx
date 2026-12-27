'use client';

import type { CSSProperties, ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ROUTES, sharedPotPath } from '@/config/routes';
import { ChangeMark } from '@/designs/aforo/marks/change';
import { Dot } from '@/designs/aforo/marks/dot';
import { readingOf } from '@/designs/aforo/reading';
import { staffNumbers } from '@/designs/aforo/staff/numbers';
import {
  owedBar,
  placeLabels,
  stackParts,
  staffScale,
  staffY,
  type StaffScale,
} from '@/designs/aforo/staff/scale';
import { Staff } from '@/designs/aforo/staff/staff';
import { StaffUnit } from '@/designs/aforo/staff/staff-unit';
import { CHECK_WINDOW_DAYS, type ProvenanceSummary } from '@/designs/provenance';
import type { NetWorthHeroSlotProps } from '@/designs/types';
import { useDrawing } from '@/designs/use-drawing';
import { useFormatters } from '@/lib/i18n/formatters';
import { potLabel } from '@/lib/pots';

// The instrument's height, the same on every width so the server can draw it whole.
const HEIGHT = 560;
// What the name and the figure take over the level line.
const TOP = 128;
const LABEL = 36;
const NOTE = 16;
const LABEL_GAP = 6;
// The least room under the zero, and what each label there takes.
const BELOW = 96;
// How far under the level the mark of the month before may push it before it is left out.
const MOST_BEFORE = 1.6;
const MARK_CLEAR = 12;
// Over this the unit of the staff is written.
const LEAST_MARK = 28;
// The furthest the level travels when it arrives.
const TRAVEL = 64;
// How far under the zero the level has to be for its name to clear the zero's.
const NAME_CLEAR = 45;

interface Part {
  key: string;
  name: string;
  value: number;
}

const toneOf = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : undefined);
const present = ({ value }: Part) => value > 0;

/*
 * What one is worth, read on a staff. The figure sits on its own level line; what is owned stands on the
 * zero beside it and what is owed hangs under it, so the subtraction is seen. The opening state follows
 * the figures: with debts large enough to hide the level, everything owned is drawn and the level line
 * crosses it, or falls under the zero.
 */
export function NetWorthHero({
  overview,
  netCashFlow,
  provenance,
  provenanceByScope,
  warnings,
  notes,
}: NetWorthHeroSlotProps) {
  const t = useTranslations('dashboard');
  const tHero = useTranslations('designPreview.aforo.hero');
  const tChart = useTranslations('designPreview.aforo.chart');
  const tCommon = useTranslations('common');
  const fmt = useFormatters();
  const { ref, isFirst } = useDrawing('hero');

  const { netWorth, netWorthChange, netWorthChangePct, investmentGain, investmentGainPct } =
    overview;
  const { cashTotal, creditCardBalance } = overview;
  const reading = readingOf(provenance);
  // Which half the doubt about the total comes from.
  const calculatedNote = (half: ProvenanceSummary | undefined) =>
    readingOf(half ?? null) === 'calculated' && (
      <>
        <Dot reading="calculated" /> {tChart('calculatedPoint')}
      </>
    );

  // Bottom to top. A balance on the wrong side of zero changes side with its own name.
  const owned: Part[] = [
    { key: 'cash', name: t('cards.cash'), value: cashTotal },
    { key: 'investment', name: t('cards.investmentValue'), value: overview.investmentTotal },
    { key: 'receivable', name: t('shared.owedToYou'), value: overview.sharedReceivable },
    { key: 'credit', name: t('cards.creditCardBalance'), value: -creditCardBalance },
  ].filter(present);
  const owed: Part[] = [
    { key: 'cards', name: t('cards.creditCardBalance'), value: creditCardBalance },
    { key: 'payable', name: t('shared.youOwe'), value: overview.sharedPayable },
    { key: 'overdrawn', name: t('cards.cash'), value: -cashTotal },
  ].filter(present);
  const total = (parts: Part[]) => parts.reduce((sum, { value }) => sum + value, 0);
  const hanging = total(owed);

  const before = netWorthChange === null ? null : netWorth - netWorthChange;
  const { scale, isGross } = scaleFor(netWorth, before, owned, owed);
  const level = staffY(scale, netWorth);
  const hasLevelName = isGross && (level <= scale.zero || level >= scale.zero + NAME_CLEAR);
  const parts = stackParts(
    scale,
    owned.map(({ value }) => value),
    isGross ? 0 : hanging,
  );

  // Names from the top of the column down, then the debts under the zero.
  const heights = parts.map(({ isEnlarged }) => LABEL + (isEnlarged ? NOTE : 0));
  const placed = placeLabels(
    parts
      .map(({ top, bottom }, index) => ({
        center: (Math.max(top, isGross ? 0 : level) + bottom) / 2,
        height: heights[index]!,
      }))
      .reverse(),
    isGross ? TOP + LABEL_GAP : level + 10,
    scale.zero - 8,
    LABEL_GAP,
  ).reverse();
  const owedPart = owedBar(scale, hanging);
  const owedNote = owedPart.isLeast
    ? tHero('notToScale')
    : scale.factor > 1
      ? tHero('enlarged', { times: scale.factor })
      : null;

  const figure = fmt.value(netWorth);
  const mark = before === null ? null : staffY(scale, before);
  const hasMark =
    mark !== null &&
    scale.unit > 0 &&
    before! > 0 &&
    mark > LEAST_MARK &&
    Math.abs(mark - level) > MARK_CLEAR;
  const { base, numbers } = staffNumbers(scale, netWorth, fmt.value, hasMark ? [mark] : []);
  const travel = mark === null ? 24 : Math.max(-TRAVEL, Math.min(TRAVEL, mark - level));

  return (
    <section className="af-hero" data-testid="dashboard-metrics">
      {warnings}
      <div className="af-hero-board">
        <div
          ref={ref}
          className="af-instrument"
          data-draw={isFirst || undefined}
          data-gross={isGross || undefined}
          style={
            {
              height: HEIGHT,
              '--af-chars': figure.length,
              '--af-travel': `${travel.toFixed(1)}px`,
            } as CSSProperties
          }
        >
          <Staff scale={scale} level={netWorth} numbers={numbers} />
          <StaffUnit base={base} currency={overview.currency} />
          {hasMark && (
            <span aria-hidden className="af-gutter-mark" style={{ top: mark }}>
              {tHero('before')}
            </span>
          )}

          <div className="af-column" aria-hidden>
            {parts.map(({ top, bottom }, index) => (
              <i
                key={owned[index]!.key}
                data-part={owned[index]!.key}
                style={{ top, height: Math.max(1, bottom - top - 1.5) }}
              />
            ))}
            {hanging > 0 && (
              <i data-part="owed" style={{ top: owedPart.top, height: owedPart.height }} />
            )}
          </div>
          <svg aria-hidden className="af-leads" width="16" height={HEIGHT}>
            {parts.map(({ top, bottom }, index) => {
              const to = placed[index]! + 9;
              const from = Math.max(top + 2, Math.min(bottom - 3, to));
              return <path key={owned[index]!.key} d={`M1 ${from}h3L12 ${to}`} />;
            })}
          </svg>

          <div className="af-hero-reading" style={{ height: isGross ? TOP - 8 : level }}>
            <h3>
              <span>{t('cards.netWorth')}</span>
              {netWorthChange !== null && (
                <span className="af-hero-change" data-tone={toneOf(netWorthChange)}>
                  <ChangeMark value={netWorthChange} />
                  <MoneyFigure>{fmt.signedValue(netWorthChange)}</MoneyFigure>
                  {netWorthChangePct !== null && netWorthChangePct !== 0 && (
                    <span> ({fmt.signedPct(netWorthChangePct)})</span>
                  )}{' '}
                  <span className="af-soft">{t('cards.vsLastMonth')}</span>
                </span>
              )}
            </h3>
            <p className="af-hero-figure" data-testid="aforo-hero-figure">
              <MoneyFigure>
                {overview.currency && <small>{overview.currency} </small>}
                {figure}
              </MoneyFigure>
            </p>
          </div>
          <i
            aria-hidden
            className="af-level"
            data-reading={reading ?? undefined}
            style={{ top: level }}
          />
          {hasLevelName && (
            <span aria-hidden className="af-level-name" style={{ top: level }}>
              {tHero('level')}
            </span>
          )}
          <i aria-hidden className="af-zero" style={{ top: scale.zero }} />
          <span className="af-zero-name" style={{ top: scale.zero }}>
            {overview.currency ? tHero('zeroIn', { currency: overview.currency }) : tHero('zero')}
          </span>

          <dl className="af-parts">
            {owned
              .map((part, index) => (
                <PartLabel
                  key={part.key}
                  name={part.name}
                  top={placed[index]!}
                  note={parts[index]!.isEnlarged ? tHero('notToScale') : null}
                >
                  {fmt.value(part.value)}
                </PartLabel>
              ))
              .reverse()}
            {owed.map((part, index) => (
              <PartLabel
                key={part.key}
                name={part.name}
                top={scale.zero + 10 + index * (LABEL + NOTE)}
                note={owedNote}
                isOwed
              >
                −{fmt.value(part.value)}
              </PartLabel>
            ))}
          </dl>
        </div>

        <div className="af-hero-side">
          <Doubt provenance={provenance} />
          <dl className="af-rows">
            {overview.hasShared && (
              <>
                <Row name={t('shared.yours')} note={calculatedNote(provenanceByScope?.yours)}>
                  {fmt.value(overview.privateNetWorth)}
                </Row>
                <Row
                  name={<Link href={ROUTES.shared}>{t('shared.shared')}</Link>}
                  note={calculatedNote(provenanceByScope?.shared)}
                >
                  {fmt.value(overview.sharedNetWorth)}
                </Row>
              </>
            )}
            {investmentGain !== 0 && (
              <Row
                name={tHero('gain')}
                note={overview.hasShared && t('cards.investmentGainScope')}
                tone={toneOf(investmentGain)}
                extra={
                  investmentGainPct !== null &&
                  investmentGainPct !== 0 &&
                  `(${fmt.signedPct(investmentGainPct)})`
                }
              >
                <ChangeMark value={investmentGain} />
                {fmt.signedValue(investmentGain)}
              </Row>
            )}
            <Row name={t('cards.netCashFlow')} note={tHero('flowNote')}>
              {fmt.signedValue(netCashFlow)}
            </Row>
          </dl>
          {overview.undividedPots.map((pot) => (
            <Link key={pot.potId} href={sharedPotPath(pot.potId)} className="af-hero-pot">
              {t('shared.undividedPot', {
                pot: potLabel(pot, tCommon('potDefaultLabel')),
                group: pot.groupName,
              })}
            </Link>
          ))}
          <ul className="af-hero-hints">
            <Hint name={t('cards.netWorth')}>{t('cards.netWorthHint')}</Hint>
            <Hint name={t('cards.cash')}>
              {t(overview.hasShared ? 'cards.cashHintShared' : 'cards.cashHint')}
            </Hint>
            {creditCardBalance !== 0 && (
              <Hint name={t('cards.creditCardBalance')}>{t('cards.creditCardBalanceHint')}</Hint>
            )}
          </ul>
          <div className="af-hero-notes">{notes}</div>
        </div>
      </div>
    </section>
  );
}

/*
 * The scale the figures ask for. As a rule the staff reaches the net worth and the debt hangs from it; when
 * that leaves no room to name what is owned, it reaches all of it instead.
 */
function scaleFor(
  netWorth: number,
  before: number | null,
  owned: Part[],
  owed: Part[],
): { scale: StaffScale; isGross: boolean } {
  const total = (parts: Part[]) => parts.reduce((sum, { value }) => sum + value, 0);
  const shared = {
    height: HEIGHT,
    top: TOP,
    owed: total(owed),
    minBelow: Math.max(BELOW, 14 + owed.length * (LABEL + NOTE)),
  };
  const naming = owned.length * (LABEL + LABEL_GAP) + 24;
  const net = staffScale({
    ...shared,
    above: Math.max(0, netWorth, Math.min(before ?? 0, netWorth * MOST_BEFORE)),
  });
  const isEmpty = owned.length === 0 && owed.length === 0;
  if (isEmpty || (netWorth > 0 && netWorth * net.unit >= naming)) {
    return { scale: net, isGross: false };
  }
  return {
    scale: staffScale({ ...shared, above: total(owned), minAbove: naming }),
    isGross: true,
  };
}

interface PartLabelProps {
  name: string;
  top: number;
  note: string | null;
  isOwed?: boolean;
  children: ReactNode;
}

function PartLabel({ name, top, note, isOwed = false, children }: PartLabelProps) {
  return (
    <div style={{ top }} data-owed={isOwed || undefined}>
      <dt>{name}</dt>
      <dd>
        <MoneyFigure>{children}</MoneyFigure>
        {note && <small>{note}</small>}
      </dd>
    </div>
  );
}

interface RowProps {
  name: ReactNode;
  note?: ReactNode;
  tone?: 'up' | 'down';
  extra?: ReactNode;
  children: ReactNode;
}

function Row({ name, note, tone, extra, children }: RowProps) {
  return (
    <div>
      <dt>
        {name}
        {note && <span>{note}</span>}
      </dt>
      <dd data-tone={tone}>
        <MoneyFigure>{children}</MoneyFigure>
        {extra && <span className="af-row-extra">{extra}</span>}
      </dd>
    </div>
  );
}

interface HintProps {
  name: string;
  children: ReactNode;
}

function Hint({ name, children }: HintProps) {
  return (
    <li>
      <b>{name}</b> {children}
    </li>
  );
}

interface DoubtProps {
  provenance: ProvenanceSummary | null;
}

// Why the level is calculated, or since when it is read. Nothing on record, nothing said.
function Doubt({ provenance }: DoubtProps) {
  const t = useTranslations('designPreview.aforo');
  const fmt = useFormatters();
  const reading = readingOf(provenance);
  if (provenance === null || reading === null) return null;

  return (
    <p className="af-hero-doubt">
      <Dot reading={reading} />
      {reading === 'calculated' ? (
        <span>
          {t.rich('hero.doubt', {
            count: provenance.estimated,
            days: CHECK_WINDOW_DAYS,
            link: (chunks) => <Link href={ROUTES.accounts}>{chunks}</Link>,
          })}
        </span>
      ) : (
        <Link href={ROUTES.accounts}>
          {t('readings.read', { date: fmt.date(provenance.oldestChecked ?? '') })}
        </Link>
      )}
    </p>
  );
}
