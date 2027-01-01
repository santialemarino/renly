# Asset Price Handling in Renly

## User-facing behaviour

Investments with a `ticker` field get automatic price fetching. The ticker determines the data source based on the investment's category:

| Category           | Source    | Fallback (INFRA-9)    | Ticker format                     | Price currency |
| ------------------ | --------- | --------------------- | --------------------------------- | -------------- |
| `stocks`           | yfinance  | Finnhub (needs a key) | US symbols (AAPL, MSFT)           | USD            |
| `cedears`          | yfinance  | data912               | .BA suffix (AAPL.BA)              | ARS            |
| `crypto`           | CoinGecko | Coinbase              | coin id or symbol (bitcoin, BTC)  | USD            |
| `fci`              | CAFCI     | ArgentinaDatos        | fund code (CAFCI code, e.g. 2409) | ARS            |
| `government_bonds` | data912   | —                     | .BA suffix (AL30.BA, AL30D.BA)    | ARS or USD     |
| `corporate_bonds`  | Manual    | —                     | —                                 | —              |

A fallback is reached only when the provider before it could not **answer** — not when it answered that
the ticker has no price. See [external-providers.md](external-providers.md) for that distinction, the
per-provider notes, and why a crypto ticker works in either spelling.

Investments without a ticker function as manual-entry — the user enters snapshot values directly.

## Architecture

### 1. Provider pattern

See [external-providers.md](external-providers.md) for the standardized provider pattern used across all external data fetching.

Price providers live in `services/price_providers.py`. The category-to-provider mapping is in `services/asset_price_service.py`. To swap or add a price provider, see the "Adding a new provider" section in the external providers doc.

### 2. Price provider implementations

The primaries most investments use are below. Every provider in the table above — the fallbacks included — has its notes in [external-providers.md](external-providers.md).

**yfinance** (stocks, CEDEARs):

- Python library that wraps Yahoo Finance data.
- Supports `.BA` tickers for Argentine CEDEARs (returns ARS prices). It lists the Argentine government bonds too but returns no rows for them, so it is not in their chain.
- Fetches daily closing prices. Default period: last 5 days; supports custom date ranges.
- Runs in a thread pool (`asyncio.to_thread`) since yfinance is synchronous.
- No API key required. Rate limits are informal (Yahoo can throttle aggressive scraping).

**data912** (government bonds):

- Free, keyless REST API; one call per board returns every BYMA symbol, cached per refresh cycle.
- BYMA quotes bonds per 100 of face value. Renly stores the price of one unit of face value (the quote ÷ 100), so a holding's quantity is its face value (nominales) and value = quantity × price, as everywhere else.
- The bond board has no currency field. A symbol ending in `D` or `C` with a quote under 1,000 is a dollar listing (`AL30D`, `AL30C`) and is stored in USD; the rest are ARS, including peso listings whose name ends in `D` (`BA37D`). `CO2D7`, a dollar listing that does not end in `D`, is named in the code.
- The board has no date either: a reading is stored under the Argentine calendar day, and a weekend reading under the Friday it still shows. On a holiday, or before the market opens, the previous close is stored under the current date; the evening refresh replaces it on a trading day.
- A dated request reads `historical/bonds/{symbol}`, one call per bond with its daily closes, and the live board for the current trading day. The history covers about 40 of the 200 listings on the board (measured 2026-12-28): the Globales and the Bonares `AL29`, `AL30`, `AL35`, `AE38` and `AL41` since 2021, and some others. For the rest (`AO27`, `T15E7`, `TZX28`, and every `C` listing but `AL30C` and `GD30C`) a past price has to be entered by hand.
- The history has wrong closes. One that is 1.5 times above both of its neighbours, or below both, is skipped, and so are all of 2023-08-03, which is wrong for most listings, and `GD30D` on 2023-11-22, which repeats an old price.
- No fallback: a data912 outage is logged as an unpriced ticker.

**CoinGecko** (crypto):

- REST API at `api.coingecko.com/api/v3`.
- Uses coin ids (e.g. `bitcoin`, `ethereum`), not ticker symbols.
- `/coins/{id}/market_chart` for last 7 days of daily prices.
- Accepts `start_date`/`end_date` for signature uniformity but ignores them.
- No API key required (Demo plan: ~30 req/min).

### 3. CEDEAR ratios

CEDEAR ratios define how many CEDEARs equal one underlying share (e.g. 10 AAPL.BA = 1 AAPL). They are separate from prices — a CEDEAR has both a price (in ARS) and a ratio (structural conversion factor).

**Primary source:** Banco Comafi Excel file at `comafi.com.ar/Multimedios/otros/7279.xlsx`. Comafi is the principal issuing entity (entidad emisora) for stock CEDEARs in Argentina (90%+ of programs, authorized by CNV). They define the ratios in the prospectuses they file — this is the authoritative source.

**Fallback source:** BYMA PDF from `byma.com.ar/productos/productos-financieros/cedears`. The PDF URL is dynamic (date in filename), so the fetch first scrapes the BYMA page to discover the current link, then parses the PDF with pdfplumber. BYMA is the exchange where CEDEARs trade.

**Fetching flow:** The service fetches both Comafi and BYMA in parallel (`asyncio.gather`). When both answer, the one whose file is dated later wins; when the dates are equal or unknown, the one with more entries wins (a stale source misses newly listed CEDEARs); still tied, Comafi is preferred (authoritative issuer). If one fails or returns nothing, the other is used. The `source` column in `cedear_ratios` tracks which provider was used (`"comafi"` or `"byma"`).

**Parsing:** Comafi Excel: headers located dynamically, ratio formats `"10:1"`, `"10"`, `"10.0"`. BYMA PDF: text extraction with pdfplumber, regex-based ratio parsing (`"N:N"` at end of each line), ticker identification by walking tokens backwards past exchange names.

**Storage:** Each ratio is stored in `cedear_ratios` keyed by `(ticker, effective_date)`. Multiple rows per ticker allow tracking historical ratio changes (e.g. after a stock split).

### 4. Scheduled jobs

| Job            | Frequency                                          | Trigger    | What it does                                                                      |
| -------------- | -------------------------------------------------- | ---------- | --------------------------------------------------------------------------------- |
| Exchange rates | Every 6 hours + startup                            | `interval` | DolarApi + Frankfurter → `exchange_rates`                                         |
| Asset prices   | Daily at 22:00 UTC (after market close)            | `cron`     | each category's provider chain → `asset_prices` for all ticker-linked investments |
| Auto-snapshots | Last day of month at 23:00 UTC (after price fetch) | `cron`     | Latest quantity × price → `investment_snapshots` with `source: 'auto'`            |
| CEDEAR ratios  | Monthly (1st 00:00 UTC) + startup                  | `cron`     | Comafi Excel (primary) or BYMA PDF (fallback) → `cedear_ratios`                   |

All schedule constants are defined at the top of `scheduler.py`. Both the scheduled job and the on-demand `/asset-prices/refresh` endpoint call `_refresh_prices_for_investments`, which **deduplicates to unique `(ticker, category)` pairs** before fetching — N investments holding the same ticker cost one provider fetch, not N (prices are stored per ticker in `asset_prices`, so one upsert covers every holder). Fetches run in bounded parallel behind an `asyncio.Semaphore(MAX_CONCURRENT_PRICE_FETCHES)` (= 8) so a large investment count can't trip provider rate limits. If a provider fails for one ticker, that pair is skipped (not the entire job).

### 5. API endpoints

| Endpoint                        | Method | Description                                                                                          |
| ------------------------------- | ------ | ---------------------------------------------------------------------------------------------------- |
| `/asset-prices/{ticker}/latest` | GET    | Latest stored price for a ticker                                                                     |
| `/asset-prices/{ticker}`        | GET    | Price history with optional `start_date`/`end_date` query params                                     |
| `/asset-prices/refresh`         | POST   | Triggers on-demand price fetch for the caller's ticker-linked investments (202), 10 an hour per user |

All endpoints require authentication.

## Data model

```sql
-- One row per ticker per date. Source tracks the provider.
asset_prices (ticker, date, price, currency, source)
  UNIQUE (ticker, date)

-- One row per CEDEAR per effective_date. Tracks ratio changes over time.
cedear_ratios (ticker, underlying, ratio, effective_date, source)
  UNIQUE (ticker, effective_date)
```

`asset_prices.source` names the provider that actually served the row: `yfinance`, `finnhub`, `data912`, `coingecko`, `coinbase`, `cafci` or `argentinadatos`. `cedear_ratios.source` is `comafi` or `byma`. Both columns default to `manual`, which no fetch writes.

## Failure handling

- **A provider cannot answer** (HTTP error, rate limit, unparseable payload, missing credential): the next provider in the category's chain is tried. See [external-providers.md](external-providers.md).
- **Every provider in the chain fails:** an error naming the ticker is logged, and the refresh logs one line listing every ticker left unpriced. That ticker is skipped, not the whole job; the app keeps showing its last stored price.
- **A provider answers with no price** (a weekend, a delisting, a symbol it does not carry): nothing is stored and the chain stops there — an answer is not an outage.
- **Both CEDEAR ratio sources fail:** ratios are not updated. Existing ratios in the DB remain valid (ratios change only on stock splits, which are rare).

### 6. Auto-snapshots

On the last day of each month (at 23:00 UTC, after the daily price fetch), the scheduler generates auto-snapshots for ticker-linked investments:

1. For each investment with a ticker: get the latest price from `asset_prices`.
2. Get the last known `quantity` from the most recent snapshot.
3. Compute `value = quantity × price` (or just the price if no quantity).
4. Create a snapshot with `source: 'auto'` for today's date.
5. Skip if a snapshot already exists for today (manual or auto).
6. Skip if no price data is available for the ticker.

The "Refresh prices" button in the snapshots toolbar triggers a price-only refresh on demand (`POST /asset-prices/refresh`), scoped to the calling user's own ticker-linked investments — it does not create auto-snapshots (those only come from the monthly scheduled job, which refreshes every user's tickers system-wide). Auto-generated snapshots can be edited like any other snapshot. The `source` field is stored but not displayed in the grid.

### 7. Historical price lookup

When the user picks a date in the snapshot form, the frontend calls `GET /asset-prices/{ticker}/lookup?date=DATE&category=CATEGORY`. The backend checks the DB first; if the price isn't stored, it fetches from the category's provider and stores it before returning, where that provider can answer for a date (FCIs cannot, so only a stored price is found). A price converted to the holding's currency keeps six decimals, because the form multiplies it by the quantity. This is a get-or-fetch pattern — the `asset_prices` table acts as a cache.

The form shows a loading state while fetching ("Fetching price..."), then displays the result ("Price: 195.5 USD") or "No price available." A price too small for two decimals shows up to six. The price enables value ↔ quantity derivation.

### 8. Value ↔ quantity derivation

When the investment has a ticker and a price is available, a Switch toggle appears: "Enter as quantity." When enabled, the user types quantity (shares) and value auto-derives (`quantity × price`). When disabled (default), the user types value and quantity auto-derives (`value ÷ price`). The derived field is read-only with a formula hint.

For CEDEAR investments with a ratio, the form also shows the equivalent underlying shares (`quantity ÷ ratio`).

### 9. FCI pricing

FCI (mutual funds) prices are fetched daily from the CAFCI public Excel file at `api.pub.cafci.org.ar/pb_get`. The ticker format is the CAFCI code (e.g., `2409`).

**Primary source:** CAFCI Excel (~3993 fund classes, direct row lookup by CAFCI code). Downloaded once per refresh cycle and cached in memory — subsequent lookups are instant dict reads. An `asyncio.Lock` prevents concurrent downloads when multiple FCI investments are refreshed in parallel.

**Fallback source:** ArgentinaDatos JSON API (`api.argentinadatos.com/v1/finanzas/fci/*` — 5 type endpoints fetched in parallel). Searches by fund name using a code → name registry built from the Excel.

**Storage:** Prices stored in `asset_prices` keyed by `(ticker, date)`, same as stocks/CEDEARs/crypto.
