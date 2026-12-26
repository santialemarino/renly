'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

import { MoneyFigure } from '@/components/money-figure';
import { ROUTES, sharedPotPath } from '@/config/routes';
import { CHECK_WINDOW_DAYS, type ProvenanceSummary } from '@/designs/provenance';
import { Approx, Tick } from '@/designs/trazo/marks/marks';
import { strokeFor } from '@/designs/trazo/slots/balances-note';
import type { NetWorthHeroSlotProps } from '@/designs/types';
import { useFormatters } from '@/lib/i18n/formatters';
import { potLabel } from '@/lib/pots';

// Half a cent for every term of the sum: what rounding alone can put between it and its total.
const ROUNDING = 0.05;

const toneOf = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : undefined);

/*
 * What one is worth, first and in ink, and how it adds up beside it. The part of it nobody has compared
 * with reality stays in pencil: a mark before the figure and the reason in words under it.
 */
export function NetWorthHero({
  overview,
  netCashFlow,
  provenance,
  warnings,
  notes,
}: NetWorthHeroSlotProps) {
  const t = useTranslations('dashboard');
  const tHero = useTranslations('designPreview.trazo.hero');
  const tCommon = useTranslations('common');
  const fmt = useFormatters();

  const figure = fmt.value(overview.netWorth);
  const isEstimated = provenance !== null && provenance.estimated > 0;
  const { netWorthChange, netWorthChangePct, investmentGain, investmentGainPct } = overview;

  // The ledger closes on the figure above only when it does: a sum that does not match is not ruled off.
  const sum =
    overview.investmentTotal +
    overview.cashTotal +
    overview.sharedReceivable -
    overview.sharedPayable -
    overview.creditCardBalance;
  const addsUp = Math.abs(sum - overview.netWorth) <= ROUNDING;

  return (
    <section className="tz-hero" data-testid="dashboard-metrics">
      {warnings}
      <div className="tz-hero-sheet">
        <div className="tz-hero-lead">
          <h3 className="tz-hero-name">{t('cards.netWorth')}</h3>
          <p
            className="tz-hero-figure"
            data-testid="trazo-hero-figure"
            style={{ '--tz-chars': figure.length } as React.CSSProperties}
          >
            {isEstimated && (
              <>
                <Approx />
                <span className="sr-only">{tHero('about')} </span>
              </>
            )}
            <MoneyFigure>
              {figure}
              {overview.currency && <small> {overview.currency}</small>}
            </MoneyFigure>
          </p>
          <Doubt provenance={provenance} />

          {netWorthChange !== null && (
            <p className="tz-hero-change" data-tone={toneOf(netWorthChange)}>
              <MoneyFigure>{fmt.signedValue(netWorthChange)}</MoneyFigure>
              {netWorthChangePct !== null && netWorthChangePct !== 0 && (
                <span> ({fmt.signedPct(netWorthChangePct)})</span>
              )}{' '}
              <span className="tz-soft">{t('cards.vsLastMonth')}</span>
            </p>
          )}

          {overview.hasShared && (
            <dl className="tz-hero-split">
              <div>
                <dt>{t('shared.yours')}</dt>
                <dd>
                  <MoneyFigure>{fmt.value(overview.privateNetWorth)}</MoneyFigure>
                </dd>
              </div>
              <div>
                <dt>
                  <Link href={ROUTES.shared}>{t('shared.shared')}</Link>
                </dt>
                <dd>
                  <MoneyFigure>{fmt.value(overview.sharedNetWorth)}</MoneyFigure>
                </dd>
              </div>
            </dl>
          )}
          {overview.undividedPots.map((pot) => (
            <Link key={pot.potId} href={sharedPotPath(pot.potId)} className="tz-hero-pot">
              {t('shared.undividedPot', {
                pot: potLabel(pot, tCommon('potDefaultLabel')),
                group: pot.groupName,
              })}
            </Link>
          ))}
        </div>

        <div className="tz-ledger">
          <h3>{tHero('ledger')}</h3>
          <dl>
            <LedgerRow
              name={t('cards.investmentValue')}
              amount={overview.investmentTotal}
              note={
                investmentGain !== 0 && (
                  <>
                    <span data-tone={toneOf(investmentGain)}>
                      <MoneyFigure>{fmt.signedValue(investmentGain)}</MoneyFigure>
                      {investmentGainPct !== null && investmentGainPct !== 0 && (
                        <> ({fmt.signedPct(investmentGainPct)})</>
                      )}
                    </span>
                    {overview.hasShared && <span>{t('cards.investmentGainScope')}</span>}
                  </>
                )
              }
            />
            <LedgerRow
              name={t('cards.cash')}
              amount={overview.cashTotal}
              isPencil={isEstimated}
              note={
                <span>{t(overview.hasShared ? 'cards.cashHintShared' : 'cards.cashHint')}</span>
              }
            />
            {overview.sharedReceivable !== 0 && (
              <LedgerRow name={t('shared.owedToYou')} amount={overview.sharedReceivable} />
            )}
            {overview.sharedPayable !== 0 && (
              <LedgerRow name={t('shared.youOwe')} amount={overview.sharedPayable} isOwed />
            )}
            <LedgerRow
              name={t('cards.creditCardBalance')}
              amount={overview.creditCardBalance}
              isOwed
              note={<span>{t('cards.creditCardBalanceHint')}</span>}
            />
            <div className="tz-ledger-total" data-adds-up={addsUp || undefined}>
              <dt>
                {t('cards.netWorth')}
                <span className="tz-ledger-note">{t('cards.netWorthHint')}</span>
              </dt>
              <dd>
                <MoneyFigure>{figure}</MoneyFigure>
              </dd>
            </div>
          </dl>
          <p className="tz-ledger-flow">
            <span>
              {t('cards.netCashFlow')}
              <span className="tz-ledger-note">{tHero('flowNote')}</span>
            </span>
            <MoneyFigure className="tz-ledger-flow-figure">
              {fmt.signedValue(netCashFlow)}
            </MoneyFigure>
          </p>
        </div>
        <div className="tz-hero-notes">{notes}</div>
      </div>
    </section>
  );
}

interface DoubtProps {
  provenance: ProvenanceSummary | null;
}

// Why the figure is in doubt, or since when it is not. Nothing on record, nothing said.
function Doubt({ provenance }: DoubtProps) {
  const t = useTranslations('designPreview.trazo');
  const fmt = useFormatters();
  const stroke = strokeFor(provenance);
  if (provenance === null || stroke === 'line') return null;

  return (
    <p className="tz-hero-doubt" data-voice={stroke}>
      {stroke === 'ruled' && <Tick />}
      <Link href={ROUTES.accounts}>
        {stroke === 'pencil'
          ? t('balances.estimated', { count: provenance.estimated, days: CHECK_WINDOW_DAYS })
          : t('balances.checked', { date: fmt.date(provenance.oldestChecked ?? '') })}
      </Link>
      {stroke === 'pencil' && <span> {t('hero.why')}</span>}
    </p>
  );
}

interface LedgerRowProps {
  name: string;
  amount: number;
  note?: ReactNode;
  isPencil?: boolean;
  // Taken away from the sum.
  isOwed?: boolean;
}

function LedgerRow({ name, amount, note, isPencil = false, isOwed = false }: LedgerRowProps) {
  const fmt = useFormatters();
  return (
    <div data-voice={isPencil ? 'pencil' : undefined} data-owed={isOwed || undefined}>
      <dt>
        {name}
        {note && <span className="tz-ledger-note">{note}</span>}
      </dt>
      <dd>
        {isPencil && <Approx />}
        <MoneyFigure>
          {isOwed && amount > 0 && '−'}
          {fmt.value(amount)}
        </MoneyFigure>
      </dd>
    </div>
  );
}
