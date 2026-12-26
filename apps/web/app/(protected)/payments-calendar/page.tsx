import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';

import { PageHeader } from '@/app/(protected)/_components/page-header';
import { PaymentsCalendarHeader } from '@/app/(protected)/payments-calendar/_components/payments-calendar-header';
import { PaymentsCalendarList } from '@/app/(protected)/payments-calendar/_components/payments-calendar-list';
import { WarningHint } from '@/components/styled-hint';
import { DesignSlot } from '@/designs/design-slot';
import { getAccounts } from '@/lib/api/accounts';
import { getSupportedCurrencies } from '@/lib/api/exchange-rates';
import { getInstallments } from '@/lib/api/installments';
import { getPaymentObligations } from '@/lib/api/payment-obligations';
import { getPaymentsCalendar } from '@/lib/api/payments-calendar';
import { getPageSettings, getSettings, type SettingsData } from '@/lib/api/settings';
import { getSubscriptions } from '@/lib/api/subscriptions';
import { getFormatters } from '@/lib/i18n/formatters-server';
import { resolveActiveCurrency } from '@/lib/stores/currency-store';
import { currentYearMonth, todayInTimezone } from '@/lib/utils/dates';
import { generatePageMetadata } from '@/lib/utils/page-metadata';
import { summarizeCalendar } from '@/lib/utils/payments-calendar-summary';

export async function generateMetadata() {
  return await generatePageMetadata('paymentsCalendar');
}

interface PaymentsCalendarPageProps {
  searchParams: Promise<{
    year?: string;
    month?: string;
  }>;
}

export default async function PaymentsCalendarPage({ searchParams }: PaymentsCalendarPageProps) {
  const fmt = await getFormatters();
  const t = await getTranslations('paymentsCalendar');
  const params = await searchParams;
  const cookieStore = await cookies();

  // The month shown: the URL's, else the current one in the user's settings timezone.
  const calendarMonth = (pageSettings: SettingsData | null) => {
    const now = currentYearMonth(pageSettings?.timezone ?? undefined);
    return {
      year: parseYearMonth(params.year) ?? now.year,
      month: parseYearMonth(params.month) ?? now.month,
    };
  };

  /*
   * All at once, bar one: the calendar waits only for the settings its currency and month are
   * resolved from (request-memoized, shared with the layout on a full load); every other read
   * starts at once.
   */
  const settingsRead = getSettings().catch(() => null);
  const [
    { settings, creditCards },
    supportedCurrencies,
    accounts,
    calendar,
    allObligations,
    allSubscriptions,
    allInstallments,
  ] = await Promise.all([
    getPageSettings(),
    // The linked-expense edit dialog restricts its currency picker to the convertible set; on a
    // fetch error the picker degrades to the full list and the API's 422 still guards.
    getSupportedCurrencies().catch(() => undefined),
    /*
     * Accounts for the optional "paid from" link (empty on error → the field hides itself). Archived ones
     * are included so an entry linked to a since-archived account still renders it by name instead of a
     * blank picker; the picker only ever OFFERS active accounts.
     */
    getAccounts({ showArchived: true }).catch(() => []),
    settingsRead.then((pageSettings) => {
      const { year, month } = calendarMonth(pageSettings);
      return getPaymentsCalendar({
        year,
        month,
        currency: resolveActiveCurrency(cookieStore, pageSettings),
      });
    }),
    getPaymentObligations({ showArchived: true }).catch(() => []),
    getSubscriptions({ showArchived: true }).catch(() => []),
    getInstallments({ showArchived: true }).catch(() => []),
  ]);
  const preferredCurrencies = settings?.preferredCurrencies ?? undefined;
  const currency = resolveActiveCurrency(cookieStore, settings);
  const timeZone = settings?.timezone ?? undefined;
  const { year, month } = calendarMonth(settings);

  const today = todayInTimezone(timeZone);
  const isThisMonth = Number(today.slice(0, 4)) === year && Number(today.slice(5, 7)) === month;
  const summary = summarizeCalendar(calendar.items, currency);

  // Collect linked-plan source ids from paid calendar items so the inline-edit dialog can render
  // plan names for since-archived links. Only paid items are clickable → only their linked plans
  // need to be in scope; the filter reproduces the include_ids subset exactly.
  const linkedObligationIds = new Set(
    calendar.items.filter((i) => i.type === 'obligation' && i.isPaid).map((i) => i.sourceId),
  );
  const linkedSubscriptionIds = new Set(
    calendar.items.filter((i) => i.type === 'subscription' && i.isPaid).map((i) => i.sourceId),
  );
  const linkedInstallmentIds = new Set(
    calendar.items.filter((i) => i.type === 'installment' && i.isPaid).map((i) => i.sourceId),
  );

  const activeObligations = allObligations.filter(
    (o) => o.isActive || linkedObligationIds.has(o.id),
  );
  const activeSubscriptions = allSubscriptions.filter(
    (s) => s.isActive || linkedSubscriptionIds.has(s.id),
  );
  const activeInstallments = allInstallments.filter(
    (i) => i.isActive || linkedInstallmentIds.has(i.id),
  );

  return (
    <div className="flex flex-col flex-1 p-8 gap-y-4">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      {/* The same courtesy /expenses and /income render, and the reason it is worth rendering on a
          page that shows no total: a row whose rate is missing falls back to its own currency, so the
          column mixes two scales with nothing saying which cell is in which. */}
      <WarningHint show={calendar.skippedCurrencies.length > 0} parentGap={16}>
        {t('skippedCurrencies', { currencies: fmt.list(calendar.skippedCurrencies) })}
      </WarningHint>
      <PaymentsCalendarHeader year={year} month={month} timeZone={timeZone} />
      <DesignSlot
        name="calendarSummary"
        daysInMonth={new Date(year, month, 0).getDate()}
        today={isThisMonth ? Number(today.slice(8, 10)) : null}
        marks={summary.marks}
        totals={summary.totals}
        hasCardCharges={summary.hasCardCharges}
      />
      <PaymentsCalendarList
        items={calendar.items}
        year={year}
        month={month}
        preferredCurrencies={preferredCurrencies}
        supportedCurrencies={supportedCurrencies}
        creditCards={creditCards}
        accounts={accounts}
        activeObligations={activeObligations}
        activeSubscriptions={activeSubscriptions}
        activeInstallments={activeInstallments}
        activeCurrency={currency}
        timeZone={timeZone}
      />
    </div>
  );
}

// Parses a query-string integer and ignores malformed values so the page falls
// back to "today" instead of crashing on garbage input.
function parseYearMonth(raw: string | undefined): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
