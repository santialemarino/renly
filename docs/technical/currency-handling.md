# Currency Handling in Renly

## User-facing behaviour

The global currency switcher in the sidebar offers three options (configured in Preferences):

| Option                            | What the user sees                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Primary currency** (e.g. ARS)   | All values converted to ARS                                                                                                                                                                |
| **Secondary currency** (e.g. USD) | All values converted to USD                                                                                                                                                                |
| **Original (X)**                  | Per-investment pages show each investment in its `base_currency`. The dashboard falls back to the primary currency (since aggregated metrics can't sum mixed currencies) and shows a hint. |

### Supported currencies

Five currencies have exchange rate support: **USD**, **ARS**, **BRL**, **EUR**, **GBP**. Any pair converts through USD as pivot (see Multi-currency pivot conversion below). The single source of truth is the **`Currency` enum** (`app/models/investment.py`); `app/domain/currency.py` derives `SUPPORTED_CURRENCIES` from it (`frozenset(c.value for c in Currency)`) so the two can never drift, and serves the set via `GET /exchange-rates/currencies`.

**Every form that writes a currency** — the entry forms (expense / income / subscription / installment / payment obligation, and their shared-group counterparts), credit cards, cash/bank accounts, the investment form (`base_currency`) and a new pot (its base currency, from the group page or the share flow) — only OFFERS the supported set: the full-ISO "Other currencies" group is hidden there, and the API rejects an unsupported currency with **422** (all of them share the `validate_supported_currency` field-validator; snapshot/transaction rows are typed by the `Currency` enum). The page fetches the set once (`GET /exchange-rates/currencies`) and hands it to the picker's `codes`; `apps/web/tests/unit/currency-picker-restriction.test.ts` fails on a writing picker without `codes` and on any render that drops the list on its way down. The warning behaviour in §7 applies only to the **display and preference** pickers (which keep the full ISO list): a currency without exchange-rate support can still be selected for display/preferences. Under it, a single ROW falls back to its original amount labelled with its own currency, while a TOTAL leaves every unconvertible row out (reading 0 when none convert) and the page names the skipped currencies — see §7's fallback behaviour.

### Dollar rate preference

The app stores three USD/ARS exchange rates (oficial, MEP, blue). A single user setting — **dollar rate preference** — controls which one is used for all USD↔ARS conversions. Default: MEP (the standard financial market rate in Argentina). This is a background preference, not a visible currency variant — the switcher shows plain `USD`.

| Preference | Rate pair         | Use case                        |
| ---------- | ----------------- | ------------------------------- |
| `oficial`  | `USD_ARS_OFICIAL` | Government/official rate        |
| `mep`      | `USD_ARS_MEP`     | Financial market rate (default) |
| `blue`     | `USD_ARS_BLUE`    | Informal/parallel market rate   |

**A shared pot carries its own dollar rate** (`pots.dollar_rate`, the `dollar_rate` enum, defaulting to the rate its group settles at — see §14), chosen with its base currency at creation. Changing it later takes every owner's agreement, like a change of split: an owner proposes, every other owner (a member holding units who can answer — not a name-only seat or one who has left) agrees, and nothing changes until all have; the proposer may withdraw it. A single owner changes it at once, and while no owner can answer a group admin sets it. An owner hidden from the pot still has that say: the four `/pots/{id}/dollar-rate` routes run on the privileged session and admit a member who may see the pot OR owns part of it, returning the rate surface alone. A pending change follows the ledger (`pot_service.after_ledger_change`, called after every ledger write): it applies once nobody it waits for still owns anything, and a new owner is asked. The pending proposal lives on the pot row (`dollar_rate_proposal`, `dollar_rate_proposed_by`, `dollar_rate_agreed_by`), and `pot_repository.lock` re-reads the pot it locks, so a contribution, buy-out or take-out never prices at a rate loaded before a change committed. A snapshot's price prefill for a pot's investment converts at the pot's rate too. Every shared figure converts at it, whoever is reading: the pot's value (NAV), its unit price, a contribution's valuation and the units it issues, buy-outs and take-outs, the holdings list and the value series. So two members with different personal preferences see the same figures in the pot's base currency, and units are issued at one rate whoever contributes. The mechanism is `pot_service._pot_rates(pot, lookup)`, which derives `lookup.for_dollar_preference(pot.dollar_rate)` — the same loaded rates read under the pot's preference — so the valuation engine applies the pot's rate whatever lookup a caller hands it. Only the last step, converting a member's share out of the base currency into the viewer's display currency (the dashboard's shared half), uses the viewer's own preference. Changing the rate reaches future figures only: every ledger row already stores its `base_amount`, `units` and `unit_price`, and none is recomputed.

## Architecture

### 1. Currency selection (frontend)

```
User clicks switcher → Zustand store updates → Cookie persisted (active-currency, 1yr)
                       → router.refresh() triggers server component re-render
```

- **Store**: `lib/stores/currency-store.ts` — Zustand with `activeCurrency` state.
- **Cookie**: `ACTIVE_CURRENCY_COOKIE = 'active-currency'` — read by server components.
- **Switcher**: `_components/currency-switcher.tsx` — collapsible ToggleGroup of `displayCurrencies`. Expanded: label, pill toggle, note. Collapsed: currency code + inline pill toggle. Collapsed state persisted via cookie (`currency-collapsed`), read server-side to avoid hydration flash.
- **Layout**: `(protected)/layout.tsx` — reads Settings API for primary/secondary, resolves `displayCurrencies` array, reads cookie for active selection.

### 2. Server component data flow

Each page reads the cookie and passes `currency` to API functions:

```
page.tsx → cookies().get('active-currency') → 'USD' | 'ARS' | 'original'
         → if 'original': pass undefined (no conversion) or fall back to primary (dashboard)
         → if currency: pass to API as ?currency=USD
```

The display `currency` query param is **case-insensitive**: every read endpoint takes it through a shared `DisplayCurrency` dependency (`app/deps/currency.py`) that uppercases it before conversion, so a direct or third-party caller sending `?currency=usd` converts identically to `?currency=USD` instead of silently skipping conversion (the rate maps are uppercase-keyed). The asset-price `convert_to` param is normalized the same way. The web always sends uppercase.

- **Snapshots page**: passes `currency` to `getSnapshotGrid({ currency })`.
- **Investor dashboard**: passes `currency` to all metric endpoints. When "Original" is selected, falls back to the user's primary currency from Settings (aggregated metrics require a common currency).
- **Expenses page**: passes `currency` to `getExpenses({ currency })`. Table shows `convertedAmount` when a display currency is active, original `amount` otherwise. Currency column removed — the switcher indicates the display currency.
- **Income page**: same pattern as expenses — passes `currency` to `getIncome({ currency })`.
- **Financial dashboard**: passes `currency` to all finance metric endpoints (`/finance-metrics/overview`, `/monthly`, `/expense-breakdown`, `/income-breakdown`). Multi-currency entries are aggregated into the display currency from ONE set of daily buckets — `sum_by_user_daily` on each side, one bucket per (date, category, currency) — each converted at its own day's rate (`_convert_daily`) through the same `convert_value` + `RateLookup` pipeline the lists use. The overview's totals (and its previous-period comparison), the monthly bars and the category donut all sum those same buckets, so the three agree to the cent, and each equals the sum of the converted rows `/expenses` and `/income` show for the window (up to the cent a bucket of several rows rounds to once rather than per row). Same "Original" → primary fallback as the investor dashboard.

### 3. Backend conversion (date-aware as of Phase 3, Step C)

All conversion happens at query time in the service layer. Stored values are never modified. **One rule decides the date:** a FLOW — anything with a date of its own: an expense or income row, a period total or category breakdown built from them, an investment transaction, every point on a chart — converts at the rate in force on that date, so history stays deterministic across time; a HOLDING — what is held now: cash, card balances, investment current values and the allocation built from them, today's net worth and its change into today — converts at TODAY's rate (the user's own calendar day), so a holding and the same amount of cash read the same. A point on a chart values what was held THEN at that point's rate, a holding carried forward from an older snapshot included.

```
Service builds one rate lookup per request (routers just pass currency through)
  → exchange_rate_service.get_user_rate_lookup(session, user_id)  # reads dollar pref + one DB round-trip
  → lookup pre-loads every stored rate, grouped by pair, sorted by date
  # Dashboard overview/composition/liquidity fold the dollar pref + timezone + liquidity threshold
  # into ONE user_settings read via settings_service.get_request_settings, then build the lookup
  # from the pre-read dollar preference — one settings round-trip instead of two or three.

Per row / per snapshot / per cashflow:
  → rate_map = lookup.get_rate_map_at(row.date)
  → mh.convert_value(value, from_currency, to_currency, rate_map)
     → Converts through USD as pivot:
       from → USD (divide by from_rate) → to (multiply by to_rate)
     → Same currency: return unchanged
     → Unsupported pair: return unchanged
```

The `RateLookup` finds "the latest rate where `rate.date <= as_of_date`" per pair via binary search, so a weekend, a holiday or any other day without a stored rate uses the last earlier one. If `as_of_date` predates every stored rate, it falls back to the earliest available rate so the page never breaks — and that figure is an **estimate**: `lookup.is_estimate_at(as_of_date, *currencies)` says whether the map for that date stands in an earliest rate for any (or the named) currency, and `lookup.used_estimate` turns true once any map a request read did. No response carries the flag yet; a surface that wants to mark such figures reads it from the lookup it already holds. With the history backfilled (§5) the stored rates start in 2011 (MEP in 2018-10-29), so in practice only dates before those use the fallback. One exception: under the MEP preference, a date before MEP's history takes the **blue** rate of that date (the closest market rate that existed then) rather than MEP's first quote years later — still flagged as an estimate, since it is not the MEP rate. Only when blue has no rate that day either does the earliest-MEP fallback apply. A pot's lookup derived for another preference goes through the same path. Per-date rate maps are memoised so repeated lookups for the same date are O(1).

**Grouped-rates cache.** The full grouped-by-pair load that backs every `RateLookup` is served from a process-level TTL cache (`RATES_CACHE_TTL_SECONDS = 600`) in `exchange_rate_service.get_rates_grouped_by_pair_cached`. Rates are global (not per-user) and only change when the 6-hourly scheduler stores fresh quotes, so this stops every converting endpoint from re-reading the whole `exchange_rates` table per request. `exchange_rate_service.invalidate_rates_cache()` is called right after the scheduler stores fresh or gap-filled rates so they serve immediately instead of waiting out the TTL. It holds `(date, rate)` tuples (`RatePoint`), not ORM rows: the full history since 2011 is ~23k rows, about 8 MB that way against ~40 MB as ORM rows. The composite index `idx_exchange_rates_pair_date (pair, date)` serves the per-pair, date-ordered scan (the pre-existing `idx_exchange_rates_date` on `date DESC` alone cannot).

**One rounding rule.** Every money figure in the app rounds **half-up**, through `domain/money.py`'s `quantize`. Half-up rather than Decimal's `ROUND_HALF_EVEN` default (banker's rounding) because these are figures a person reads and checks by hand. Two spellings take banker's rounding silently and are therefore the ways a second rule arrives: `.quantize()` with no `rounding=` (so `convert_value(4.69, ARS→USD)` at 1 USD = 2 ARS would give 2.34 where the rule gives 2.35), and the builtin `round(x, 2)`, which on a Decimal is `ROUND_HALF_EVEN` as well (10 × 0.2345 would store 2.34). A unit-suite guard (`test_one_rounding_rule.py`) walks `app/` and fails both: any `.quantize()` that omits the mode, and any two-argument `round()` to the money scale — the scale derived from `MONEY_PLACES`, with a non-literal `ndigits` failing too because nothing can prove it is not the money scale. A `round()` at another literal scale passes: the six-place rounding of a provider's quoted price and of the IRR solver's rate are not money figures.

The web holds the same rule in `lib/money.ts`. A figure the browser COMPUTES — a snapshot's value from quantity × price, a re-agreement's worth from units × unit price — goes through `moneyProduct`, which multiplies the two decimals exactly and rounds once, half away from zero. `(1 * 1.005).toFixed(2)` is `"1.00"` because it rounds the binary approximation; `moneyProduct(1, 1.005)` is `"1.01"`, the API's answer for the same inputs. A web unit test fails any `.toFixed(2)` outside that file.

**Money is Decimal end to end.** No sum round-trips through `float`. The three card-bucket repository sums return `Decimal` and the service adds them directly; a `float` in that path is harmless at ordinary magnitudes and wrong past roughly 90 trillion, where a cent falls off the end of a float's ~15–16 significant digits — a figure ARS reaches.

**Fail-loud conversion.** `convert_value` returns `Decimal | None` — `None` when either currency's rate is missing from the map. A value is **never** summed unconverted. Callers handle `None` by skipping and reporting:

- **Aggregates** (finance overview / monthly / breakdowns, dashboard overview / evolution / composition, expense & income lists, payments calendar) exclude the row and list its code in an additive `skipped_currencies: string[]` response field.
  - ▸ **Returning the field is half the job; the surface has to RENDER it.** A total that has silently left rows out looks no different from a correct one (two rows worth 1,974.53 read 1,000.00 with one dropped), so every page reading one renders a `WarningHint` naming the skipped codes: `/dashboard`, `/expenses`, `/income`, `/payments-calendar` and `/finance-dashboard` (`/investor-dashboard` names its skipped investments instead — see §8). The two dashboards render it over the **union** of their responses' skip sets, since each computes its own over the rows it reads and a currency can be missing a rate for one and not another. Two web unit tests hold this: `skipped-currencies-contract.cross-app.test.ts` checks that the web declares the field on at least as many responses as each API schema module sends it on, and maps every one; `skipped-currencies-hint.test.tsx` renders every page that reads the field — the set derived from the source — and checks the warning names every code.
- **Liquidity** reuses `skipped_entities` (a new `income` entry type carries the currency code as its name).
- **Metrics & snapshot grid** extend the data-presence-aware `skipped_investments` — an investment whose base or the display currency has no stored rates is excluded and surfaced.
- **Per-row `converted_*` fields** (expense/income/plan/calendar rows, asset-price lookup) stay **null** on a missing rate, never the unconverted number.
- **Single-investment metrics** raise `ExchangeRateUnavailableError` (503) rather than silently drop conversion.
- **A pot's value (NAV)** is `null` unless it can be stated in full. It is a SUM, and a sum missing a term is not a smaller sum — so an unconvertible holding, a holding nobody has valued on or before the date, or no holdings at all all answer `null` rather than a partial figure. That matters beyond display: units are issued against this number, so a partial one moves real value between co-owners. An **archived** holding is excluded from the sum by design and so never makes it unknown.
- **A pot's value SERIES** applies that same rule per point, through the same function (`pot_service._add_holdings`), which is the reason it is one function: a series computed by a second copy of the refusal rule is a second algorithm that has to agree with the first at every date. Each point converts at **its own** date's rate map, so re-opening the page tomorrow shows the same historical figures.

**Which date a value converts at, by use case:**

| Use case                                                | Conversion date                                      | Why                                                                                                                                                                                                                             |
| ------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expense / income list display (private and shared rows) | row's `date`                                         | Past records — historical accuracy. A shared row converts at the group row's own date, so a member's share reads the same as any other entry.                                                                                   |
| Snapshot grid cell / transaction                        | row's own `date`                                     | Historical accuracy.                                                                                                                                                                                                            |
| Asset price lookup                                      | `price.date`                                         | Historical accuracy.                                                                                                                                                                                                            |
| Payments Calendar `card_due` event                      | item's event `date` (could be past or future)        | Past months use historical rates; future dates fall back to latest stored.                                                                                                                                                      |
| Portfolio TWR / IRR                                     | each point at its OWN date; open windows close today | Every point values what was held then at that day's rate, plus money moved in since each holding's last snapshot (at cost); a window still open closes at today's value, so TWR, IRR and the period gain share their endpoints. |
| Investment current value, allocation, per-holding value | today                                                | What is held now. The headline, both allocation donuts, the per-holding table and the detail page all value the latest snapshot at today's rate.                                                                                |
| Investment "vs last month"                              | today vs the previous month end                      | The value now against the holdings at the end of last month, valued at that day's rate — the same two points as the chart's last two months.                                                                                    |
| Invested capital / period flows                         | each transaction's own date                          | Money moved on a day, at that day's rate. Gain = value now − capital in, so it includes the currency's move since, by design.                                                                                                   |
| Per-month evolution chart (net worth and portfolio)     | each month-end (today's for the current month)       | Each point values what was held then at its own rate — a holding carried forward included — so the last point is the headline's own figure.                                                                                     |
| Pot value series point                                  | that point's own date                                | Same rule as the evolution chart, on the pot's cadence grid rather than a month grid.                                                                                                                                           |
| Subscription / installment / payment obligation amount  | today                                                | Forward-looking planning entities — what does this cost me NOW.                                                                                                                                                                 |
| Liquidity-alert fixed commitments (amortised totals)    | today                                                | Same rationale as subscriptions / installments / obligations — the alert evaluates current commitment load against current income.                                                                                              |
| Liquidity-alert monthly income window total             | today (window-end anchor)                            | Single conversion anchor for the multi-currency window sum, set against commitments at today's rate (unlike the finance overview's period totals, which convert each day at its own rate).                                      |
| Card balance display (running total)                    | today                                                | Current state — today's rate is what makes sense for a "what do I owe right now" view.                                                                                                                                          |
| Card liability on the net-worth chart                   | each month-end                                       | The month's OUTSTANDING bucket, restated there — so the last point reconciles with the headline row above rather than carrying old charges' rates.                                                                              |
| Shared balance glance figure (per currency bucket)      | today                                                | A balance is a live position: the expenses behind it are already reduced to one figure per bucket, with no single date to convert at.                                                                                           |
| Overpay waterfall — pricing a bucket the excess reaches | the PAYMENT's `date`                                 | A payment happened on a day, and that is the rate at which the money actually moved. Deliberately unlike the row above, which is a live position.                                                                               |
| Finance-metrics totals, monthly bars, category donuts   | each day's own date                                  | One set of daily (date, category, currency) buckets feeds all three, so they agree exactly and equal the converted rows of the lists they summarise.                                                                            |

- **Helpers**: `utils/metrics.py` (pure, no DB) — `convert_value()`, `convert_optional()`, `can_convert()`, `RateLookup`. Rate loading (`build_rate_lookup()` / `get_user_rate_lookup()`) lives in `exchange_rate_service`; the old `get_rate_map()` shim was removed.
- **Shared utility**: `get_dollar_pref(session, user_id)` and `get_liquidity_threshold(session, user_id)` live in `settings_service` (the former `utils/settings.py` was removed). They are read by services — via `exchange_rate_service.get_user_rate_lookup` — not by routers.
- **Domain**: `domain/currency.py` — `SUPPORTED_CURRENCIES`, `get_ars_pair(preference)` maps dollar preference to `ExchangeRatePair`, `is_supported(code)`.
- **Schema fields**: All monetary API responses include a `currency` field indicating the display currency.

### 4. Original values for editing

The snapshot grid returns both converted and original values:

| Field                         | Purpose                                                    |
| ----------------------------- | ---------------------------------------------------------- |
| `value`                       | Display value (converted if currency requested)            |
| `original_value`              | Base currency value (always unconverted, for form editing) |
| `transaction.amount`          | Display amount (converted)                                 |
| `transaction.original_amount` | Base currency amount (for form editing)                    |

`period_return_pct` is NOT converted: it is computed from the base-currency series, as are `/metrics/investment/{id}`'s `simple_return`, `twr` and `period_returns[].return_pct` (its `irr` and every portfolio-level return use converted cashflows, so they are in the display currency). The grid therefore names the base currency beside a return whose row is shown in another currency, and its tooltip always states it.

The snapshot form always uses `original_value` / `original_amount` to populate fields, ensuring edits are saved in the investment's `base_currency` regardless of the display currency.

**Expenses and income** follow the same principle: the API response includes both `amount` (original) and `converted_amount` (display). The edit form always populates from `amount`, and the delete confirmation shows the original amount. Amount values are formatted with `String(Number())` in forms (strips trailing `.00`) and `formatAmount()` with `Intl.NumberFormat` in tables (adds thousand separators).

### 4.1 Investment currency lock

An investment's `base_currency` cannot be changed once snapshots exist — changing it would silently corrupt all stored values (e.g., 50 USD becomes 50 ARS). The backend rejects currency changes with 409 Conflict when snapshots exist. The frontend disables the currency combobox on the edit form (with a tooltip explaining why). Investments with zero snapshots can freely change currency.

### 4.2 Snapshot / transaction row currency must equal the investment base

A snapshot or transaction valued in a currency other than its investment's `base_currency` would misvalue every downstream metric (~1000× for ARS↔USD). The snapshot-upsert and transaction create/update paths reject a mismatch with **400** (`InvestmentCurrencyMismatchError`, message `Currency <X> does not match the investment's base currency (<Y>).`); there is no auto-convert. The snapshot/transaction **importers** apply the same rule per row — a mismatched row is flagged invalid with the same message (the resolver knows each investment's base currency).

### 5. Exchange rate fetching

Exchange rate providers follow the standardized provider pattern — see [external-providers.md](external-providers.md). Provider-specific logic (URLs, response parsing, field mapping) lives in `services/exchange_rate_providers.py`. The service layer (`services/exchange_rate_service.py`) iterates registered providers and stores results with zero provider knowledge.

**Current providers:**

- **DolarApi** (`dolarapi.com/v1/dolares`) → latest USD/ARS oficial, MEP, blue rates. Average of buy/sell.
- **ArgentinaDatos** (`api.argentinadatos.com/v1/cotizaciones/dolares/{casa}`) → daily USD/ARS history, same midpoint.
- **Frankfurter** (`api.frankfurter.dev/v1`) → USD/BRL, USD/EUR, USD/GBP, latest and ranges. ECB data.

**Implausible quotes:** a USD/ARS quote whose sell price is more than 15% of the midpoint above its buy price is skipped, in the latest and the history fetch alike. No real quote of the three pairs has passed 12%. Lookups carry the earlier rate over the skipped day, and the gap fill asks for it again, so a corrected quote is stored if the source publishes one.

**Dates:** every rate is stored under the date its source quotes it for, never the server's date — see [scheduler.md](scheduler.md) → Exchange rates.

**Schedule:**

- **On startup and every 6 hours**: store the latest quotes, then fill any weekday of the last 90 days that has no rate from the history providers.
- **Older history**: the one-off backfill command, `uv run python -m app.scripts.backfill_exchange_rates --since 2011-01-01` ([deployment.md](deployment.md) → Exchange-rate history).
- **Storage**: `exchange_rates` table with unique constraint on `(date, pair)`. The latest fetch upserts (the last quote of a day wins); the history fill only inserts days with no row, and replaces a stored row only when it is provably a stale quote under a later date.
- **Pairs**: `USD_ARS_OFICIAL`, `USD_ARS_MEP`, `USD_ARS_BLUE`, `USD_BRL`, `USD_EUR`, `USD_GBP` (enum `ExchangeRatePair`).

### 6. Settings form — currency configuration

The Preferences page (`/preferences`) has a two-column layout. The left column handles currency configuration:

- **Primary currency**: required. The default display currency (shown first in the switcher, used as fallback when "Original" is selected on the dashboard).
- **Secondary currency**: optional. Shown as the second option in the sidebar switcher.
- **Dollar rate**: dropdown with Oficial / MEP / Blue. Controls which USD/ARS rate is used for all conversions. Default: MEP (from env var `NEXT_PUBLIC_FALLBACK_DOLLAR_RATE`).
- **Preferred currencies**: comma-separated ISO codes. Shown in their own group at the top of the currency combobox.
- **Shortcut currencies** (Integrations page): configurable list of currencies shown in the iOS Shortcut currency picker. Stored as `shortcut_currencies` in the settings JSONB. Defaults to primary + secondary when not set (backend fallback in `_settings_to_response`).

Both primary/secondary fields use a `CurrencyCombobox` with flag emoji, ranked search, and the full ISO 4217 allowlist. The env fallback currencies (`NEXT_PUBLIC_FALLBACK_PRIMARY_CURRENCY` / `NEXT_PUBLIC_FALLBACK_SECONDARY_CURRENCY`) are pinned at the top in a stable "Common" group. The backend stores the selected codes in `user_settings` via `PUT /settings`.

**How the switcher options are built** (in `(protected)/layout.tsx`):

1. Load settings from API → `primary` and `secondary`.
2. Build `displayCurrencies = [primary, secondary?, 'original']`.
3. Read `active-currency` cookie → if the saved value isn't in `displayCurrencies`, default to `primary`.
4. Pass `displayCurrencies` and `activeCurrency` to the sidebar switcher.

If no settings exist yet (first login), fallback env vars are used: `NEXT_PUBLIC_FALLBACK_PRIMARY_CURRENCY` (default `ARS`) and `NEXT_PUBLIC_FALLBACK_SECONDARY_CURRENCY` (default `USD`).

### 7. Unsupported currency warnings

Only USD, ARS, BRL, EUR, and GBP have exchange rate support. When a user selects any other currency, warnings appear at three points:

**Settings form (passive + on selection):**

- An animated `AlertTriangle` icon (amber, scale animation) appears next to the label of each combobox when its selected currency is unsupported.
- When either currency is unsupported, a `WarningHint` block appears below both comboboxes (separated by a `Separator`) with the text: _"Currencies that don't have exchange rate support yet. Conversion will be available soon."_
- On selection of an unsupported currency, a **warning toast** (amber) is shown: _"Exchange rate conversion for {CURRENCY} is not available yet. Individual amounts will stay in the currency they were recorded in, but totals and charts will leave them out, so they will read as zero."_

**Currency switcher (on switch):**

- When the user switches to an unsupported currency via the sidebar, a **warning toast** (amber) is shown: _"Conversion to {CURRENCY} is not available yet. Individual amounts stay in the currency they were recorded in, but totals and charts leave them out, so they will read as zero."_

**Fallback behaviour:**

- **A ROW falls back; a TOTAL does not.** A per-row `converted_*` field comes back null and the UI renders the original amount labelled with its own currency. An **aggregate cannot fall back**: there is one number and it can only be in one scale, so every unconvertible row is EXCLUDED and the total reads **0**, with each source currency named in `skipped_currencies` (two rows worth 1,974.53 USD total 0 under an unsupported display currency). This is the fail-loud rule above applied to the display currency.
- No error either way — the page renders normally. Which is exactly why every surface showing a total has to render the skip hint: without it the page reports a number that is simply wrong, and looks no different from one that is right.

**Supported check:** the frontend never hardcodes the supported set — it receives it from `GET /exchange-rates/currencies` (derived from the `Currency` enum, the single source of truth) as a `supportedCurrencies: string[]` prop, and each display/preference picker checks membership inline (`supportedCurrencies.includes(code)`; see the `isSupported` helper in `preferences-form.tsx` and the switch guard in `currency-switcher.tsx`). When the set is unavailable it fails open (treats every code as supported).

### 8. Unconvertible investments in metrics

When the dashboard requests metrics in a specific currency (e.g. ARS), investments with a base currency that can't be converted (e.g. CHF) are **excluded** from all aggregated metrics to avoid silently summing mixed currencies.

**Backend flow:**

1. `can_convert(from, to)` in `utils/metrics.py` checks if both currencies are in `SUPPORTED_CURRENCIES`.
2. `_split_by_convertibility()` in `metrics_service.py` splits investments into convertible and skipped lists.
3. Only convertible investments are used for computation. Skipped investments are returned in `skipped_investments` on every response.
4. If conversion is needed but no exchange rates exist in the DB, `ExchangeRateUnavailableError` (503) is raised.

**Frontend handling:**

- The dashboard shows a `WarningHint` listing skipped investments: _"Some investments were excluded because their currency can't be converted: Name (EUR)."_
- A `DismissableCurrencyHint` (`InfoHint` with `surface` background) appears on all six converting pages (both dashboards, the finance dashboard, snapshots, expenses and income) when a non-original currency is selected, stating which rate is used: a figure tied to a past date converts at the rate in force then, a current total at today's. Dismissable permanently via localStorage (`currency-hint-dismissed` key), and reachable in tests as `hint-currency-hint-dismissed` — every `DismissableHint` renders `hint-<storageKey>`.
- If the API returns 503 (no rates at all), the dashboard shows a generic error fallback: _"Unable to load dashboard data."_

### 9. Multi-currency pivot conversion

All rates are stored against USD; any pair converts through USD as pivot.

**Rate sources:**

- **DolarApi** → USD/ARS (oficial, MEP, blue) — fetched on startup + every 6h.
- **Frankfurter** → USD/BRL, USD/EUR, USD/GBP — fetched on the same schedule.

**Pivot example:** BRL → ARS = BRL → USD (divide by USD/BRL rate) → ARS (multiply by USD/ARS rate).

**Rate map:** `RateLookup.get_rate_map_at(as_of_date)` returns a `{currency: Decimal}` dict for the rates in effect on that date, where each value means "1 USD = X currency". USD itself is always 1. The lookup's `dollar_preference` determines which USD/ARS rate pair to use.

**Combobox:** The env fallback currencies are pinned at the top in a stable "Common" group. User-configured preferred currencies appear in a "Preferred" group below. All other currencies appear in an "Other currencies" group.

### 10. Edge cases summary

| Scenario                         | Behaviour                                      |
| -------------------------------- | ---------------------------------------------- |
| All investments USD, display ARS | All converted via the preferred dollar rate    |
| Mixed USD+ARS, display ARS       | Both converted correctly                       |
| EUR investment, display ARS      | Converted via pivot (EUR→USD→ARS)              |
| CHF investment, display ARS      | CHF investment excluded, warning shown         |
| Display currency CHF             | All investments excluded, warning lists all    |
| All investments same as display  | No conversion needed, no rate fetched          |
| No exchange rates in DB          | 503 error, dashboard shows load error fallback |
| "Original" selected on dashboard | Falls back to primary currency, hint shown     |
| "Original" on snapshots page     | No conversion, values in base currency         |

### 11. Credit card balance — per-currency buckets

Credit card balances are computed **per currency bucket**: each card carries one balance entry per currency that has activity on it, plus a primary-currency bucket (always present, zero when no activity). Each bucket's balance is `sum(expenses in this currency) - sum(settlements in this currency)`, with no cross-currency conversion at display time. This matches how Argentine resúmenes structure dual-balance cards (peso bucket + dólar bucket on the same physical card).

Single-currency cards collapse to one bucket — visually identical to the pre-Phase-3 single-balance display, zero overhead for non-Argentine users.

**Backend flow:** `expense_repository.sum_by_credit_card_ids_grouped()` and `card_settlement_repository.sum_by_card_ids_grouped()` both return `{card_id: {currency: amount}}`. `compute_card_balances()` (pure function in `credit_card_service.py`) subtracts settlements from expenses inside each bucket and orders the result primary-first. `get_card_balances()` orchestrates the DB queries — no rate map needed at this layer because buckets are never converted across currencies.

**Dashboard aggregation:** consumers that need a single-currency total (general dashboard, finance metrics) iterate every bucket and convert each one independently via `convert_value()` (USD pivot) using the user's dollar rate preference. The conversion happens at the consuming layer, not on the card-balance API.

**A converted bucket is a mark, not a settlement quote — and the two can diverge in either direction.** That conversion uses the user's **display** preference, while the bill is actually extinguished at the **card** rate (oficial x the perception, §12). So clearing a foreign bucket moves reported net worth by the difference, and the SIGN depends on the rate regime, not on the preference alone: a gain appears only when the chosen rate's premium over oficial exceeds the perception (~30%). Measured on a US$100 bucket — at the 2026-08 regime (oficial 1485, MEP 1515.60, a 2.1% premium) settling REDUCES net worth by 41,490; in a high-gap regime (oficial 800, MEP 1500, an 87.5% premium) it reads as a 46,000 GAIN. The arithmetic is consistent mark-to-market and invents nothing, and reconciliation cannot absorb it (both the cash and bucket figures are already exact). Renly discloses this rather than re-marking: Help's currency section says a foreign-currency card balance is what you owe today, not a quote for clearing it. **Renly keeps the mark-to-market and discloses it rather than re-marking the bucket at the card rate.** Re-marking would make settlement net-worth-neutral in every regime, but it would couple `NEXT_PUBLIC_CARD_PERCEPTION_MULTIPLIER` — a display-only variable — into the net-worth headline, the evolution chart, the composition donut, and the month-over-month delta, and it would apply an Argentine tax rate to users in other countries. The net-worth figures are deliberately country-agnostic: no Argentina-specific tax rate belongs in them. Since there is no misstatement in the current regime, that is a certain cost against a latent one. **The condition under which re-marking becomes worth it: a sustained parallel-dollar premium over oficial above the perception (~30%)**, at which point clearing a foreign bucket starts reading as a gain and either re-marking or itemising the FX/tax gap as its own line earns its keep.

**Front-end UX guards:** the settlement form shows a currency picker only when a card has > 1 bucket (otherwise it locks to primary silently). The expense form intercepts submit when a credit-card expense uses a currency the card hasn't seen before — the soft confirmation catches typos that would create phantom buckets.

### 12. Cross-currency card settlement — two amounts, no stored rate

Paying a bucket from an account in a **different** currency (the Argentine "dólar tarjeta" case: a USD bill paid with pesos) is the one place a single amount cannot describe what happened. The bank converts internally, so the bill is cleared in the **bucket's** currency while a different figure leaves the account.

`card_settlements` therefore carries two amounts: `amount`/`currency` (the **card leg**, what cleared the bucket) and the nullable `account_amount` (the **cash leg**, in the funding account's own currency, set only when the two differ). **No rate is stored** — the same conclusion `transfers` reached with `from_amount`/`to_amount`: no single direction reads correctly both ways, and the division has unbounded precision. The pair _is_ the rate record, and the gap between the two legs is the real FX + tax cost of the payment, and it is never itemised. Note what that does to the reported net-worth DELTA: outstanding card debt is marked at the user's dollar-rate preference, so clearing it reduces net worth when the debt was marked BELOW the card rate (oficial) and can read as a gain when it was marked at or above it (MEP, blue — MEP is the default). Either way the arithmetic is consistent mark-to-market and no figure is invented; the ~30% Ganancias perception is inside the blended rate with nothing separable to record. Reconciliation remains the generic tax/fee catch-all for anything that really is a separate charge.

**Which leg each sum reads is the whole correctness surface.** Three sums are cash-side and read `coalesce(account_amount, amount)` — `card_settlement_repository.sum_by_account_ids` (which serves both the live account balance and reconciliation's point-in-time balance), `sum_by_account_ids_monthly` (the net-worth chart), and `account_movement_repository._settlement_branch` (the per-account ledger). Four are card-side and read `amount` alone — `sum_by_card_ids_grouped`, `sum_by_card_ids_monthly`, and the bucket-balance sums in `card_reconciliation_repository`. Swapping either direction is a silent money bug: a cash sum reading the card leg would add dollars into a peso balance, and a card sum reading the cash leg would clear a USD bucket with a peso figure. `tests/unit/test_cross_currency_settlement.py` pins the split by compiling the real SQL, and the env-gated `tests/integration/test_account_ledger_drift.py` proves it against a real Postgres.

**Display estimate only:** the settlement dialog reads back the rate the two typed amounts imply and compares it with `oficial × NEXT_PUBLIC_CARD_PERCEPTION_MULTIPLIER` (default 1.30), purely so a 10× typo is visible. It reads the `USD_ARS_OFICIAL` pair specifically, **not** the user's dollar-rate preference — dólar tarjeta is built on oficial even for a user viewing MEP. Nothing is prefilled and no stored value depends on the multiplier.

### 13. Shared balances — per-currency buckets that never net

A group's balances are kept in **per-currency buckets**, exactly as a card's are, and for the same reason: owing dollars while being owed pesos is a real state, and merging the two would invent a rate nobody agreed to. Each bucket is its own settle line and its own zero-sum. A member can be a creditor in one and a debtor in another simultaneously, which `GET /groups/{id}/balances` returns as separate entries rather than one netted figure.

The converted figure beside a bucket (`my_converted_balance`) is a **display convenience only** — a mark at the viewer's own dollar-rate preference, never what anybody settles. It is computed at TODAY's rate rather than at each contributing expense's, because a balance is a live position rather than a historical row: the expenses behind it have already been reduced to one figure per bucket, and there is no single date to convert it at. A bucket with no usable rate reports `null` and its currency appears in `skipped_currencies`, matching how the expenses list flags an unconvertible row.

**A settlement carries up to three amounts, and each answers a different question.** `amount`/`currency` is the **bucket leg** — which balance it cleared and by how much. `from_amount` is the **payer's cash leg** in that account's own currency, and `to_amount` the **payee's**, each set only when that side crossed currencies. Same conclusion `card_settlements` and `transfers` reached: **no rate is stored**, because no single direction reads correctly both ways, and the pair of amounts is the record of it.

Three legs rather than two because a settlement moves money between **two different people's** accounts, and the two can cross currencies independently — Nico pays a 40 USD balance out of his peso account into my dollar account, and all three figures differ. It is also why neither side can fill in the other's: the row-level policies hide each member's accounts from the other, so each records their own (`400 group_settlement_foreign_leg`).

**Which leg each sum reads is the whole correctness surface,** the same way it is for card settlements. Both cash-side sums read `coalesce(<leg>_amount, amount)` — `group_settlement_repository._sum_leg` (the live account balance and the point-in-time one) and `_sum_leg_dated` (the balance series) — while the balance derivation reads `amount` alone, because that is what cleared the bucket. A cash sum reading the bucket leg would take pesos out of a dollar account; the balance reading a cash leg would clear a USD bucket with a peso figure. `tests/integration/test_shared_flow_queries.py` drives both against a real Postgres, with one cross-currency settlement whose three figures all differ so a query reading the wrong column shows up as the two accounts moving by each other's amount.

**A shared expense is single-currency by construction, and so is a piece of shared income.** The amount, the splits and the balance bucket are all the same currency, and the account the money left or arrived in must match it (`400 account_currency_mismatch`) — the account sum carries one amount, so a mismatched link would move a foreign figure straight through the balance. Only the **settlement** crosses currencies, which is where the conversion belongs: it is the moment somebody actually agreed a rate.

**Both flows land in the same bucket, and neither is converted to get there.** A member who fronted a dinner in pesos and a member who collected peso rent are owed and owing in the ARS bucket, so the settle-up plan nets them into one payment. The two are read in opposite directions — a shared expense's position is `paid_amount − amount` and shared income's is `amount − received_amount`, because fronting money is a claim on the group while receiving money is a debt to it — and each has its own domain function so neither can be handed the other's columns. Nothing anywhere converts one flow into the other's currency to combine them: a bucket is a bucket.

**Every figure the balances surface renders names its own currency, and that is not decoration.** A bucket's amounts carry no code of their own (the bucket's badge says which), so the converted glance beside them has to state its currency or the two read as one scale — "≈ 32.48" next to "50,000" is two numbers in two currencies with nothing on screen telling them apart. The same rule makes the group's expense and settlement tables append the code to each money cell: both hold every currency the group has ever used, side by side and never converted, so a bare `120` beside a bare `90,000` would leave the reader to guess which is dollars. And where a row's own amount IS converted — a shared row in `/expenses` — the sub-line restates the share _and_ the whole in the row's original currency, so it stays a complete fact rather than inviting a ratio against the converted figure above it. `skipped_currencies` is stated out loud for the same reason: a bucket that carries no glance while its neighbour does deserves the reason rather than a guess.

### 14. Overpay waterfall — one payment, several buckets, no stored rate

A payment larger than the balance it names has an excess, and if the payer owes the payee in other
currencies that excess can clear those too. `POST /groups/{id}/settlements/preview` prices each
reachable bucket in the currency being paid; `POST …/waterfall` records one settlement per bucket.

**Which rate.** The bucket's outstanding amount is converted into the payment's currency at the rate in
force on the **payment's date** — not today's, which is what the glance figure beside a balance uses.
The two are different questions: a displayed balance is a live position with no single date behind it,
whereas a payment happened on a day. A bucket with no usable rate is named in `skipped_currencies` and
left alone rather than converted at a guess.

**Whose dollar rate.** The **group's** (`group_money_settings.dollar_rate`, the `dollar_rate` enum,
default `mep`, chosen when the group is created), never the payer's personal preference: how many pesos a
dollar clears is a figure both sides of the debt must stand behind, so it cannot depend on who records
the payment. The glance figure beside a balance (`get_balances`) reads the same rate, so what a balance
"comes to" in another currency is what a payment in that currency would clear. Both go through
`group_settlement_service._group_rate_lookup`. Only the last step into a member's own display currency —
the dashboard's shared half — follows that member's preference, the same split a pot's rate makes.
Changing the group's rate takes every active member's agreement (an active seat with an account; a
name-only or departed seat is not waited for): a member proposes, the others agree, the proposer may
withdraw, and a group with one active member changes it at once. The rule is shared with pots in
`app/domain/dollar_rate_consent.py`; a pending change is settled when a member leaves, is removed or
deletes their account (`group_money_service.settle_dollar_rate_proposal`). Recorded settlements are
never recomputed. A new pot starts on its group's rate unless its creator picks another.

**No stored rate, and no rate needed twice.** Each candidate carries two figures — what is owed, and
what clearing it costs in the currency being paid — and the allocator works from their ratio, so a
partial allocation cannot round differently from a full one. The invariant it guarantees: **the steps'
costs plus the leftover equal the excess exactly**, in the currency the payment was made in.

**The cash leg.** One real payment has one account movement, stated once and divided across the rows in
proportion to what each consumed of the payment — never re-converted at a market rate, so a payment made
at the rate the payer's bank gave them stays recorded at that rate. A row whose bucket is already in the
account's own currency crosses nothing, so it moves exactly what it clears and only the rows that DID
cross split what is left; each of those still needs at least one minor unit, so a stated total too small
to give every row something is refused (`400 group_settlement_leg_total_too_small`) and a share that
merely rounds below one unit is lifted to one, taken off the largest part.

### 15. The dashboard's shared half, and the two frames its figures live in

The net-worth headline converts every term at TODAY's rate: a pot's NAV from the pot's base currency,
and each balance bucket from its own. The NAV itself is computed at the POT's dollar rate (§ Dollar rate
preference); the conversion out of the base currency is the viewer's, at their own preference. A bucket with no rate is dropped and named in
`skipped_currencies`, which the dashboard renders as a warning — a headline quietly
missing a whole account is the figure a person acts on.

**A pot's share is converted once, then divided.** The member's share of a pot arrives in the POT's base
currency; it is converted to the display currency and only then spread across the composition's
segments, pro rata to what each holding contributed to the NAV. Converting each segment separately and
summing them leaves the parts a cent or two off the whole, and the whole is the figure the headline
shows; this way they sum to it exactly, with the odd cent on the largest segment.

**Every point on the chart converts at its OWN month's rate, and the last one therefore agrees with
the headline.** A foreign-currency account and a foreign-currency card bucket each track their own
currency over time instead of staying frozen at the rate of the month the money arrived. Cash, card
debt and the shared side are all derived AT each month end and converted there. Investments and the card
side forward-fill, and both carry the UNCONVERTED figure — a holding's last snapshot in its base currency,
a card's outstanding bucket — so the month it lands in prices it at that month's rate. The investment
side used to carry an already-converted figure at the rate of its snapshot's date, which froze a holding
in display currency until its next snapshot and left the chart's last point off the headline, which
values the same holding at today's rate.

**The card side reached that frame last, and by construction rather than by addition.** It used to
convert each month's DELTA and accumulate the converted figures, which froze a foreign charge at the
rate of the month it landed. Measured on real data — a `main` API and the fix reading the same database
— 54 USD of old charges on peso cards left the chart's last point **5,346 ARS below** the headline's
card figure, and **20.24 USD above** it when the same account was viewed in dollars: the sign follows
the display currency rather than the debt, so checking one currency sees half the defect. It now takes
the outstanding bucket balance at each month end, one bucket per **(card, currency)**
(`credit_card_service.compute_card_bucket_series`, the over-time sibling of `compute_card_balances`,
reading the same three sources), and converts each at that month's rate.
`tests/unit/test_card_bucket_series.py` pins the two engines to each other the way
`test_account_balance_series.py` pins the cash pair.

**Why the per-(card, currency) key rather than per currency.** Two cards' USD buckets convert at one
rate, so folding them into a single conversion is arithmetically more accurate — and wrong here.
`convert_value` quantizes to the minor unit and the headline converts one bucket at a time, so the fold
put the last point 0.01 USD from the headline. When the deliverable is that two figures agree, the
requirement is to match the other side's granularity, not to improve on it. The cash side has agreed to
the cent all along for the same reason without anyone having had to notice: it converts per ACCOUNT on
both sides.

**When the agreement holds, precisely.** Whenever the requested window ENDS at the current month — no
window at all, or any of the period presets, which all end today — the last grid month's end falls on
or after today, `RateLookup` hands it today's rate, and the two figures match without either being
special-cased. A custom range ending in the PAST is the one case where they differ, and they differ
correctly: the chart was asked about that month and the headline is still about now. Two residuals
worth knowing rather than rediscovering, both pre-existing and both shared with the cash side: that
windowed case, and a row dated in a FUTURE month, which is in the headline (neither the card sums nor
the account sums are bounded above) and not yet in the series. Each is a date bound rather than a
conversion basis.

## Data model

```sql
-- Each investment has a base currency
investments.base_currency  -- e.g. 'USD', 'ARS', 'BRL'

-- Snapshots and transactions store values in the investment's base currency
investment_snapshots.value     -- always in base_currency
investment_snapshots.currency  -- same as investment.base_currency
transactions.amount            -- always in base_currency
transactions.currency          -- same as investment.base_currency

-- A pot's base currency: the unit ALL its ownership maths runs in. Not updatable, because it is
-- the unit of every figure already recorded in its ledger. Changing a DISPLAY currency re-converts
-- what you see and never moves ownership.
pots.base_currency             -- e.g. 'USD'
pots.dollar_rate               -- oficial | mep | blue: the USD/ARS rate every member values it at
pot_ownership_events.amount    -- what left, in the source account's currency
pot_ownership_events.amount_currency  -- NULL when it equals the pot's base currency
pot_ownership_events.base_amount      -- what was credited, in the pot's base currency

-- A shared expense is single-currency: amount, splits and balance bucket all agree, and the funding
-- account must match. Only a SETTLEMENT crosses currencies, which is where a rate is actually agreed.
shared_expenses.currency          -- the expense, its splits, and the bucket it lands in
group_settlements.amount          -- the bucket leg: what balance was cleared, and by how much
group_settlements.currency        -- the bucket's currency, not either account's
group_settlements.from_amount     -- the payer's cash leg; NULL when their account matched the bucket
group_settlements.to_amount       -- the payee's cash leg; NULL when theirs did

-- Exchange rates fetched from DolarApi and Frankfurter
exchange_rates.pair   -- USD_ARS_OFICIAL | USD_ARS_MEP | USD_ARS_BLUE | USD_BRL | USD_EUR | USD_GBP
exchange_rates.rate   -- e.g. 1250.50 (1 USD = 1250.50 ARS)
exchange_rates.date   -- rate date
```
