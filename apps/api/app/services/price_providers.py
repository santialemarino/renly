# Price provider implementations for fetching asset prices from external APIs.
# Each provider has the same signature: (ticker, start_date?, end_date?) -> PriceResult.
# Providers are stateless — they fetch and return, the service handles storage.
# To swap a provider or change its fallbacks, edit the chain in asset_price_service._CATEGORY_PROVIDERS.
#
# A provider reports the two outcomes SEPARATELY (INFRA-9), and that distinction is the whole basis of
# the fallback chain: an empty list means "this provider is fine and the ticker genuinely has no price
# for that range" (a weekend, a delisting), while PriceProviderUnavailable means "this provider could
# not answer" — and only the second is a reason to try the next provider. Returning [] for both, as
# every provider here used to, made a rate-limited API indistinguishable from a quiet market, so a
# chain built on it would walk every provider on every weekend and still could not report an outage.

import asyncio
import logging
import math
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from datetime import date as date_type
from decimal import Decimal, InvalidOperation
from typing import NamedTuple
from urllib.parse import quote as url_quote

import httpx

from app.utils.dates import ARGENTINA_TZ

logger = logging.getLogger(__name__)

# --- Result types ---

PriceResult = list[tuple[date_type, Decimal, str]]

# CEDEAR ratio result: (ticker, underlying, ratio).
RatioResult = list[tuple[str, str, Decimal]]


# CEDEAR ratio fetch result: ratios + source date (if parseable).
class RatioFetchResult(NamedTuple):
    ratios: RatioResult
    source_date: date_type | None


# --- Provider metadata ---


# Raised by a provider that could not answer at all — an HTTP error, a rate limit, an unparseable
# payload, a missing credential. Distinct from returning [], which asserts the provider DID answer and
# the ticker has no price. The chain advances on this and only this.
class PriceProviderUnavailable(Exception):
    pass


# How an httpx failure is described in a PriceProviderUnavailable message — and therefore in the log
# line the refresh writes, and in Sentry when a DSN is configured.
#
# The exception's own `str()` is deliberately not used: httpx builds it from the FULL request URL, so
# any credential a provider takes as a query parameter is reproduced verbatim in the message. That is
# how the Finnhub key reached the logs. The class name and the status code are what an operator
# actually needs ("the provider answered 401", not "the market is quiet"), and they carry nothing
# that has to be redacted afterwards.
#
# Scope worth being exact about: this sanitises the MESSAGE. `raise ... from exc` still chains the
# original, so a handler that printed a full traceback would surface the URL again. None does today —
# PriceProviderUnavailable is caught in exactly one place and formatted with %s — but that is a
# property of the current callers, not something this helper can enforce.
def _describe_http_failure(exc: Exception) -> str:
    # Only HTTPStatusError builds its message from the request URL — a ConnectError, a ReadTimeout or
    # a KeyError out of a provider's own parsing all stringify to something that carries no URL and
    # therefore no credential. Those keep their message: dropping it would trade a real leak for a
    # real loss, and the yfinance path (a bare `except Exception` around Renly's own row mapping) is
    # the one the chain's own comment calls the failure it most expects. "Exception" alone, with no
    # message and no traceback, is not something anybody can debug from.
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code if exc.response is not None else None
        return f"{type(exc).__name__} (HTTP {status})" if status is not None else type(exc).__name__
    return f"{type(exc).__name__}: {exc}"


# Reads a quote a JSON provider sent as a price, or None when it is not one. A provider may send the
# number as JSON text ("26600.5") as readily as a number, and `math.isfinite` raises TypeError on a
# string — inside a board loop that discarded the whole download. Read through Decimal instead, which
# takes either, and refuse what is not a price: missing, a boolean, unparseable text, NaN or Infinity,
# and zero, which both Finnhub (an unknown symbol) and data912 (no trade yet) send for "no quote".
def _quoted_price(value: object) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        price = Decimal(str(value).strip())
    except InvalidOperation:
        return None
    if not price.is_finite() or price == 0:
        return None
    return price


# Describes a price provider: its source name, fetch function, and capabilities.
# is_configured answers whether the provider can run at all in this deployment — a provider needing a
# credential that is unset is SKIPPED by the chain rather than counted as a failure, so an optional
# provider nobody has provisioned does not log an error on every refresh.
class PriceProviderInfo(NamedTuple):
    source: str
    fetch: Callable[..., Awaitable[PriceResult]]
    supports_history: bool
    is_configured: Callable[[], bool] = lambda: True


# --- Source name constants (stored in the source column of asset_prices/cedear_ratios) ---

SOURCE_YFINANCE = "yfinance"
SOURCE_FINNHUB = "finnhub"
SOURCE_COINGECKO = "coingecko"
SOURCE_COINBASE = "coinbase"
SOURCE_DATA912 = "data912"
SOURCE_CAFCI = "cafci"
COMAFI_SOURCE = "comafi"
BYMA_SOURCE = "byma"


# --- Price providers ---


# Fetches prices from Yahoo Finance via yfinance for stocks, CEDEARs, and government bonds.
# Returns daily closing prices for the given period.
async def fetch_yfinance(
    ticker: str,
    start_date: date_type | None = None,
    end_date: date_type | None = None,
) -> PriceResult:
    import asyncio

    import yfinance as yf

    def _fetch() -> PriceResult:
        t = yf.Ticker(ticker)
        kwargs: dict = {}
        if start_date and end_date:
            kwargs["start"] = start_date.isoformat()
            # yfinance end date is exclusive — add one day to include the target date.
            kwargs["end"] = (end_date + timedelta(days=1)).isoformat()
        else:
            kwargs["period"] = "5d"
        hist = t.history(**kwargs)
        if hist.empty:
            return []
        # Determine currency from ticker info (fallback to USD).
        try:
            currency = t.info.get("currency", "USD").upper()
        except Exception:
            currency = "USD"
        results: PriceResult = []
        for idx, row in hist.iterrows():
            price_date = idx.date() if hasattr(idx, "date") else idx
            close = row.get("Close")
            # Yahoo serves the current, not-yet-closed day as a row with a NaN close. Stored as a price,
            # NaN fails the price endpoints and would freeze into an auto-snapshot's value.
            if close is not None and math.isfinite(close):
                results.append((price_date, Decimal(str(round(close, 6))), currency))
        return results

    try:
        return await asyncio.to_thread(_fetch)
    except Exception as exc:
        # The library breaking is the failure this chain most expects: yfinance scrapes an endpoint it
        # does not own, so it breaks independently of Yahoo being up.
        raise PriceProviderUnavailable(f"yfinance fetch failed for {ticker}: {_describe_http_failure(exc)}") from exc


# Crypto symbol → CoinGecko coin id, for the assets a Renly user is realistically holding.
#
# The two crypto providers disagree about what a ticker IS: CoinGecko addresses a coin by its id
# ("bitcoin") and 404s on a symbol, while Coinbase wants the symbol ("BTC"). Nothing validates the
# ticker on entry, so both spellings exist in real data — a holding stored as "BTC" fetched nothing at
# all, silently, for as long as it had been there. Each provider therefore translates the stored ticker
# into its own vocabulary rather than the user being asked to know either one.
_COINGECKO_IDS_BY_SYMBOL = {
    "ADA": "cardano",
    "AVAX": "avalanche-2",
    "BNB": "binancecoin",
    "BTC": "bitcoin",
    "DOGE": "dogecoin",
    "DOT": "polkadot",
    "ETH": "ethereum",
    "LINK": "chainlink",
    "LTC": "litecoin",
    "SOL": "solana",
    "TRX": "tron",
    "USDC": "usd-coin",
    "USDT": "tether",
    "XRP": "ripple",
}

# The same table read the other way, for providers that address a coin by symbol.
_SYMBOLS_BY_COINGECKO_ID = {coin_id: symbol for symbol, coin_id in _COINGECKO_IDS_BY_SYMBOL.items()}


# The CoinGecko coin id for a stored ticker. An unlisted ticker passes through unchanged, so a coin
# missing from the table still works wherever the stored spelling already matches.
def to_coingecko_id(ticker: str) -> str:
    return _COINGECKO_IDS_BY_SYMBOL.get(ticker.strip().upper(), ticker)


# The exchange symbol for a stored ticker, for providers that address a coin by symbol.
def to_crypto_symbol(ticker: str) -> str:
    cleaned = ticker.strip()
    return _SYMBOLS_BY_COINGECKO_ID.get(cleaned.lower(), cleaned).upper()


# Fetches prices from CoinGecko for crypto assets.
# Accepts either a CoinGecko coin id ("bitcoin") or an exchange symbol ("BTC") — see to_coingecko_id.
# start_date/end_date are accepted for signature uniformity but ignored — CoinGecko
# always returns the last 7 days via the market_chart endpoint.
async def fetch_coingecko(
    ticker: str,
    start_date: date_type | None = None,
    end_date: date_type | None = None,
) -> PriceResult:
    url = f"https://api.coingecko.com/api/v3/coins/{to_coingecko_id(ticker)}/market_chart"
    params = {"vs_currency": "usd", "days": "7", "interval": "daily"}
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.get(url, params=params)
            response.raise_for_status()
            data = response.json()
    except httpx.HTTPError as exc:
        raise PriceProviderUnavailable(f"CoinGecko fetch failed for {ticker}: {_describe_http_failure(exc)}") from exc

    # CoinGecko reports a rate limit as HTTP 200 with the error in the BODY, so raise_for_status()
    # above does not fire and `prices` below is simply absent. Read as an empty answer that is exactly
    # the shape of a coin with no history — which is how a throttled refresh used to look like a quiet
    # market. Verified live: three calls in a row were enough to trip it.
    status = data.get("status")
    if isinstance(status, dict) and status.get("error_code"):
        raise PriceProviderUnavailable(f"CoinGecko rate-limited for {ticker}: {status.get('error_message')}")

    prices = data.get("prices", [])
    results: PriceResult = []
    for timestamp_ms, price in prices:
        # json.loads accepts the NaN and Infinity literals, and neither is a price (see fetch_yfinance).
        if not math.isfinite(price):
            continue
        price_date = date_type.fromtimestamp(timestamp_ms / 1000)
        results.append((price_date, Decimal(str(round(price, 6))), "USD"))
    return results


# --- Fallback price providers (INFRA-9) ---

# Finnhub quote API. Free tier is 60 calls/minute and needs a key; unset means the chain skips it.
FINNHUB_QUOTE_URL = "https://finnhub.io/api/v1/quote"
FINNHUB_TIMEOUT = 15.0
# Finnhub's documented header alternative to the `token` query parameter. See fetch_finnhub for why
# this repo will only ever use the header form.
FINNHUB_TOKEN_HEADER = "X-Finnhub-Token"

# data912: free, keyless Argentine market data — one call returns every symbol on that board.
DATA912_BASE = "https://data912.com/live"
DATA912_BOND_HISTORY_BASE = "https://data912.com/historical/bonds"
DATA912_BOND_BOARD = "arg_bonds"
DATA912_BOARDS = ("arg_stocks", "arg_cedears", DATA912_BOND_BOARD)
DATA912_TIMEOUT = 20.0
DATA912_BYMA_SUFFIX = ".BA"

# BYMA lists one bond several times, once per settlement currency: AL30 in pesos, AL30D in dollars (MEP)
# and AL30C in dollars (cable). The board has no currency field, so the symbol's last letter is the sign —
# but not proof, because some peso listings end in D by name (BA37D is Buenos Aires 2037, at 109,690).
# The price tells the two apart: a dollar quote is per 100 of face value, so it stays near or below 100,
# while those peso listings trade in the tens of thousands. The bound sits far from both.
DATA912_DOLLAR_SUFFIXES = ("D", "C")
DATA912_DOLLAR_QUOTE_MAX = Decimal("1000")
# Dollar listings whose symbol does not end in D or C: CO2D7 is the dollar listing of CO27D.
DATA912_DOLLAR_SYMBOLS = frozenset({"CO2D7"})
# BYMA quotes a bond per 100 of face value, while a holding's quantity is its face value ("nominales").
# asset_prices holds the price of ONE unit, which every quantity x price relies on.
DATA912_BOND_FACE_VALUE = Decimal("100")
# A bond's history has wrong closes. An isolated one jumps away from both neighbours and back (AL30 at 6.45
# between 6,407 and 6,498); no bond has moved this much and returned within a day.
DATA912_MISPRINT_FACTOR = Decimal("1.5")
# Days wrong for most of the listings: on 2023-08-03 pesos read a third low and dollars a sixth (AL30D at 26.45
# between 31.26 and 31.59), too little for the rule above to tell from a real move.
DATA912_BAD_HISTORY_DAYS = frozenset({date_type(2023, 8, 3)})
# Single closes known to be wrong, on days that are right for the other bonds: GD30D repeats 30.01, with no
# trades, between 34.28 and 37.25.
DATA912_BAD_HISTORY_CLOSES = frozenset({("GD30D", date_type(2023, 11, 22))})

# Coinbase's public spot price. No key, and it accepts a date for a historical close.
COINBASE_SPOT_URL = "https://api.coinbase.com/v2/prices"
COINBASE_TIMEOUT = 15.0


# Whether a Finnhub key is configured. Without one the chain skips the provider entirely.
def finnhub_is_configured() -> bool:
    from app.config import settings

    return bool(settings.finnhub_api_key)


# Fetches the current US-equity quote from Finnhub.
#
# Genuinely independent of Yahoo, which is why it is in the chain at all — but it answers only with a
# CURRENT quote, so it carries no history and the chain skips it for a dated request.
async def fetch_finnhub(
    ticker: str,
    start_date: date_type | None = None,
    end_date: date_type | None = None,
) -> PriceResult:
    from app.config import settings

    if not settings.finnhub_api_key:
        raise PriceProviderUnavailable("Finnhub has no API key configured.")

    try:
        async with httpx.AsyncClient(timeout=FINNHUB_TIMEOUT) as client:
            # The key goes in a HEADER, never a query parameter. Finnhub accepts both, but httpx builds
            # an HTTPStatusError's message from the full request URL — so a `?token=` form puts the key
            # into every "provider unavailable" log line the moment Finnhub answers 401 or 429, and from
            # there into Sentry. A header is not part of that message.
            response = await client.get(
                FINNHUB_QUOTE_URL,
                params={"symbol": ticker},
                headers={FINNHUB_TOKEN_HEADER: settings.finnhub_api_key},
            )
            response.raise_for_status()
            payload = response.json()
    except httpx.HTTPError as exc:
        raise PriceProviderUnavailable(f"Finnhub fetch failed for {ticker}: {_describe_http_failure(exc)}") from exc

    # Finnhub answers an unknown symbol with a 200 and every field zeroed, so a zero current price is
    # "no such symbol" rather than a real quote — an empty answer, not a provider failure. A non-finite
    # or non-numeric quote is dropped the same way.
    current = _quoted_price(payload.get("c"))
    if current is None:
        return []
    return [(date_type.today(), current, "USD")]


# One data912 quote: the last price of one unit and the currency it is quoted in.
class Data912Quote(NamedTuple):
    price: Decimal
    currency: str


# One cached snapshot of every data912 board, keyed by symbol. Cleared per refresh cycle like CAFCI's.
_data912_quotes: dict[str, Data912Quote] | None = None
_data912_lock: asyncio.Lock | None = None
# Whether this cycle's download already failed, which is a SEPARATE fact from the cache being empty.
# Without it every ticker falling back to data912 re-attempts the download: measured at 60 requests to
# a service that was already answering 502, for 20 tickers. The amplification grows with the ticker
# count, so it is worst on exactly the multi-user instance this chain exists for.
_data912_load_failed = False


# Lazily creates the data912 download lock (needs a running loop, so not at import).
def _get_data912_lock() -> asyncio.Lock:
    global _data912_lock
    if _data912_lock is None:
        _data912_lock = asyncio.Lock()
    return _data912_lock


# The currency a data912 quote is in, read from its close as the board shows it. Only the bond board is read by suffix: on the stock and CEDEAR
# boards a final D or C is as often part of the company's own symbol (AMD), and Renly prices those in ARS.
def _data912_currency(board: str, symbol: str, price: Decimal) -> str:
    if board != DATA912_BOND_BOARD:
        return "ARS"
    if symbol in DATA912_DOLLAR_SYMBOLS:
        return "USD"
    return "USD" if symbol.endswith(DATA912_DOLLAR_SUFFIXES) and price < DATA912_DOLLAR_QUOTE_MAX else "ARS"


# The day a board read at `now` is stored under. The board carries no date and keeps showing Friday's
# close over the weekend, so a weekend reading belongs to that Friday. The day is Argentina's: a refresh
# at 22:30 there is already tomorrow in UTC. A holiday is not known here and keeps its own date.
def _data912_quote_date(now: datetime) -> date_type:
    day = now.astimezone(ARGENTINA_TZ).date()
    return day - timedelta(days=max(0, day.weekday() - 4))


# Downloads one data912 board and returns its last quote per symbol.
async def _fetch_data912_board(board: str) -> dict[str, Data912Quote]:
    async with httpx.AsyncClient(timeout=DATA912_TIMEOUT) as client:
        response = await client.get(f"{DATA912_BASE}/{board}")
        response.raise_for_status()
        rows = response.json()

    quotes: dict[str, Data912Quote] = {}
    for row in rows:
        symbol = (row.get("symbol") or "").strip().upper()
        # One bad close costs its own symbol, never the board.
        close = _quoted_price(row.get("c"))
        if symbol and close is not None:
            unit_price = close / DATA912_BOND_FACE_VALUE if board == DATA912_BOND_BOARD else close
            quotes[symbol] = Data912Quote(unit_price, _data912_currency(board, symbol, close))
    return quotes


# Downloads every data912 board once and caches the last quote per symbol.
async def _load_data912_cache() -> None:
    global _data912_quotes, _data912_load_failed

    # All or nothing, deliberately: `gather` without return_exceptions propagates the first failure, so
    # one dead board discards the other two. Keeping the partial set would be worse than it looks —
    # every symbol on the missing board would then answer "no price", which is an ANSWER and stops the
    # chain, rather than the outage it actually is.
    try:
        boards = await asyncio.gather(*[_fetch_data912_board(name) for name in DATA912_BOARDS])
    except (httpx.HTTPError, ValueError) as exc:
        _data912_load_failed = True
        raise PriceProviderUnavailable(f"data912 board download failed: {_describe_http_failure(exc)}") from exc

    quotes: dict[str, Data912Quote] = {}
    for board in boards:
        quotes.update(board)
    _data912_quotes = quotes
    logger.info("data912 cache loaded: %d symbols across %d boards.", len(quotes), len(DATA912_BOARDS))


# Fetches an Argentine listing's price from data912 (stocks, CEDEARs and bonds).
#
# The daily source for government bonds, which Yahoo does not price, and the fallback for CEDEARs, where the
# US-equity providers know nothing about BYMA. The board is a LIVE quote carrying no date of its own, so
# it answers for the latest trading day only (see _data912_quote_date) — hence supports_history=False,
# and the chain will not call it for a backdated lookup rather than answering the wrong question.
async def fetch_data912(
    ticker: str,
    start_date: date_type | None = None,
    end_date: date_type | None = None,
) -> PriceResult:
    # Renly stores a BYMA listing the way Yahoo spells it (AAPL.BA); data912 uses the bare symbol.
    symbol = ticker.strip().upper().removesuffix(DATA912_BYMA_SUFFIX)

    if _data912_quotes is None:
        async with _get_data912_lock():
            # Re-check after the lock — another coroutine may have populated the cache meanwhile, or
            # already discovered the service is down, in which case this ticker must not retry it.
            if _data912_load_failed:
                raise PriceProviderUnavailable("data912 is unavailable for this refresh cycle.")
            if _data912_quotes is None:
                await _load_data912_cache()

    quote = (_data912_quotes or {}).get(symbol)
    if quote is None:
        return []
    return [(_data912_quote_date(datetime.now(UTC)), quote.price, quote.currency)]


# Whether a close is a misprint: well above both the close before it and the one after it, or well below both.
# With only one of the two there is no telling which is wrong, so it is kept.
def _is_data912_misprint(close: Decimal, neighbours: list[Decimal]) -> bool:
    if len(neighbours) < 2:
        return False
    return close > DATA912_MISPRINT_FACTOR * max(neighbours) or close * DATA912_MISPRINT_FACTOR < min(neighbours)


# Fetches a bond's daily closes between two dates from data912's history, which covers most Bonares, the
# Globales and some others; it answers for the rest (T15E7) with an object instead of a list.
async def _fetch_data912_bond_history(symbol: str, start_date: date_type, end_date: date_type) -> PriceResult:
    try:
        async with httpx.AsyncClient(timeout=DATA912_TIMEOUT) as client:
            response = await client.get(f"{DATA912_BOND_HISTORY_BASE}/{url_quote(symbol, safe='')}")
            response.raise_for_status()
            rows = response.json()
        if not isinstance(rows, list):
            return []
        closes = [(date_type.fromisoformat(row["date"]), close) for row in rows if (close := _quoted_price(row.get("c"))) is not None]
    except (httpx.HTTPError, AttributeError, KeyError, TypeError, ValueError) as exc:
        raise PriceProviderUnavailable(f"data912 bond history failed for {symbol}: {_describe_http_failure(exc)}") from exc

    closes.sort()
    if not closes:
        return []
    # A listing settles in one currency, so its middle close decides it for every date: a misprint cannot.
    currency = _data912_currency(DATA912_BOND_BOARD, symbol, sorted(close for _day, close in closes)[len(closes) // 2])
    results: PriceResult = []
    for index, (day, close) in enumerate(closes):
        if day in DATA912_BAD_HISTORY_DAYS or (symbol, day) in DATA912_BAD_HISTORY_CLOSES:
            continue
        neighbours = [other for _day, other in closes[max(0, index - 1) : index] + closes[index + 1 : index + 2]]
        if start_date <= day <= end_date and not _is_data912_misprint(close, neighbours):
            results.append((day, close / DATA912_BOND_FACE_VALUE, currency))
    return results


# Fetches a government bond's price from data912: the last quote for a refresh, the closes of the given days
# for a dated request. The current trading day is read from the live board, as a refresh does, and straight
# from it: the cached boards belong to a refresh cycle and may be from an earlier day.
async def fetch_data912_bond(
    ticker: str,
    start_date: date_type | None = None,
    end_date: date_type | None = None,
) -> PriceResult:
    if start_date is None or end_date is None:
        return await fetch_data912(ticker)

    symbol = ticker.strip().upper().removesuffix(DATA912_BYMA_SUFFIX)
    quote_date = _data912_quote_date(datetime.now(UTC))
    results: PriceResult = []
    if start_date < quote_date:
        results = await _fetch_data912_bond_history(symbol, start_date, min(end_date, quote_date - timedelta(days=1)))
    if start_date <= quote_date <= end_date:
        try:
            quote = (await _fetch_data912_board(DATA912_BOND_BOARD)).get(symbol)
        except (httpx.HTTPError, AttributeError, ValueError) as exc:
            raise PriceProviderUnavailable(f"data912 bond board failed: {_describe_http_failure(exc)}") from exc
        if quote is not None:
            results.append((quote_date, quote.price, quote.currency))
    return results


# Clears the data912 cache so the next refresh cycle re-downloads the boards.
def clear_data912_cache() -> None:
    global _data912_quotes, _data912_load_failed
    _data912_quotes = None
    _data912_load_failed = False


# Fetches a crypto spot price from Coinbase's public API.
#
# Keyless and far more generous than CoinGecko's free tier, which is what makes it a real fallback
# rather than a token one. Accepts either spelling of the ticker — see to_crypto_symbol.
async def fetch_coinbase(
    ticker: str,
    start_date: date_type | None = None,
    end_date: date_type | None = None,
) -> PriceResult:
    symbol = to_crypto_symbol(ticker)
    # Coinbase dates a spot price by query param; with none it answers for now.
    params = {"date": end_date.isoformat()} if end_date else None
    price_date = end_date or date_type.today()

    try:
        async with httpx.AsyncClient(timeout=COINBASE_TIMEOUT) as client:
            response = await client.get(f"{COINBASE_SPOT_URL}/{symbol}-USD/spot", params=params)
            if response.status_code == 404:
                # Coinbase does not list this asset — it answered, so this is an empty result.
                return []
            response.raise_for_status()
            payload = response.json()
    except httpx.HTTPError as exc:
        raise PriceProviderUnavailable(f"Coinbase fetch failed for {symbol}: {_describe_http_failure(exc)}") from exc

    amount = (payload.get("data") or {}).get("amount")
    if not amount:
        return []
    # Coinbase sends the amount as a string, which Decimal reads as NaN or Infinity when it says so.
    price = Decimal(str(amount))
    if not price.is_finite():
        return []
    return [(price_date, price, "USD")]


# --- CEDEAR ratio provider ---

# Banco Comafi Excel configuration.
COMAFI_CEDEAR_URL = "https://www.comafi.com.ar/Multimedios/otros/7279.xlsx"
COMAFI_TIMEOUT = 30.0
COMAFI_HEADER_SCAN_MAX_ROW = 15
COMAFI_TICKER_HEADER_KEYWORD = "mercado"
COMAFI_TICKER_HEADER_KEYWORD_2 = "identif"
COMAFI_RATIO_HEADER_KEYWORD = "ratio"
COMAFI_BYMA_SUFFIX = ".BA"
COMAFI_RATIO_SEPARATOR = ":"


# Fetches all CEDEAR ratios from Banco Comafi's Excel file.
# Returns ratios + the internal date from the spreadsheet (for freshness comparison).
async def fetch_comafi_ratios() -> RatioFetchResult:
    import asyncio
    import io

    try:
        async with httpx.AsyncClient(timeout=COMAFI_TIMEOUT) as client:
            response = await client.get(COMAFI_CEDEAR_URL)
            response.raise_for_status()
            content = response.content
    except httpx.HTTPError:
        logger.exception("Comafi CEDEAR Excel fetch failed.")
        return RatioFetchResult([], None)

    def _parse(data: bytes) -> RatioFetchResult:
        import re

        from openpyxl import load_workbook

        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        ws = wb.active
        if ws is None:
            return RatioFetchResult([], None)

        # Parse the internal date from the first rows (e.g., "LISTA TOTAL DE CEDEARS AL  13.03.2025").
        source_date: date_type | None = None
        for row in ws.iter_rows(min_row=1, max_row=5, values_only=True):
            for cell in row:
                if isinstance(cell, date_type):
                    source_date = cell
                    break
                if isinstance(cell, str):
                    match = re.search(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", cell)
                    if match:
                        try:
                            source_date = date_type(int(match.group(3)), int(match.group(2)), int(match.group(1)))
                        except ValueError:
                            pass
            if source_date:
                break

        # Find the header row to locate columns dynamically.
        header_row = None
        ticker_col = None
        ratio_col = None
        for row in ws.iter_rows(min_row=1, max_row=COMAFI_HEADER_SCAN_MAX_ROW, values_only=False):
            for cell in row:
                val = str(cell.value or "").strip().lower()
                if COMAFI_TICKER_HEADER_KEYWORD in val and COMAFI_TICKER_HEADER_KEYWORD_2 in val:
                    header_row = cell.row
                    ticker_col = cell.column
                if COMAFI_RATIO_HEADER_KEYWORD in val:
                    ratio_col = cell.column
            if header_row and ticker_col and ratio_col:
                break

        if not header_row or not ticker_col or not ratio_col:
            logger.warning("Could not find header columns in Comafi Excel.")
            wb.close()
            return RatioFetchResult([], source_date)

        results: RatioResult = []
        for row in ws.iter_rows(min_row=header_row + 1, values_only=False):
            ticker_cell = row[ticker_col - 1].value if len(row) >= ticker_col else None
            ratio_cell = row[ratio_col - 1].value if len(row) >= ratio_col else None
            if not ticker_cell or not ratio_cell:
                continue

            ticker_str = str(ticker_cell).strip().upper()
            if not ticker_str:
                continue

            # Parse ratio — formats: "10:1", "10", "10.0".
            ratio_str = str(ratio_cell).strip().replace(",", ".")
            if COMAFI_RATIO_SEPARATOR in ratio_str:
                parts = ratio_str.split(COMAFI_RATIO_SEPARATOR)
                try:
                    ratio_val = Decimal(parts[0].strip()) / Decimal(parts[1].strip())
                except Exception:
                    continue
            else:
                try:
                    ratio_val = Decimal(ratio_str)
                except Exception:
                    continue

            # Finiteness first: comparing a NaN Decimal raises, and outside the parse's own try that
            # discarded the whole sheet rather than this one row (the rule #274 gave CAFCI).
            if not ratio_val.is_finite() or ratio_val <= 0:
                continue

            # Build BYMA ticker (add .BA suffix if not present).
            cedear_ticker = ticker_str if ticker_str.endswith(COMAFI_BYMA_SUFFIX) else f"{ticker_str}{COMAFI_BYMA_SUFFIX}"
            # Underlying is the ticker without .BA.
            underlying = ticker_str.replace(COMAFI_BYMA_SUFFIX, "")

            results.append((cedear_ticker, underlying, ratio_val))

        wb.close()
        return RatioFetchResult(results, source_date)

    try:
        return await asyncio.to_thread(_parse, content)
    except Exception:
        logger.exception("Failed to parse Comafi CEDEAR Excel.")
        return RatioFetchResult([], None)


# --- BYMA PDF ratio provider ---

BYMA_CEDEARS_PAGE_URL = "https://www.byma.com.ar/productos/productos-financieros/cedears"
BYMA_PDF_CDN_PREFIX = "https://cdn.prod.website-files.com/"
BYMA_TIMEOUT = 30.0
BYMA_RATIO_SEPARATOR = ":"
BYMA_BYMA_SUFFIX = ".BA"
# The PDF is a table — name, ticker, market, ratio — and the market cell may be empty or name a market of
# one word or two ("NYSE", "New York", "OTC US", "NASDAQ CM", "CBOE", "BOVESPA", ...). Read as one line of
# text, a row with no market and a row on a two-word market are indistinguishable ("Name ATAD 1:1" against
# "Name ITA CBOE 1:1"), and a name that wraps onto two lines leaves its row's other cells on a line of
# their own between them ("SBS NYSE 1:2"). So each row is split into CELLS by the horizontal gap between
# words (within a cell words sit one space apart, between columns several times that: a space at the
# PDF's 6.4pt is under 2pt, the narrowest column gap over 10pt), and each cell is placed in its COLUMN by
# where it starts. The ticker is the cell in the ticker column, whatever else the row holds.
BYMA_CELL_GAP = 6.0
# How far apart, vertically, words may sit and still be one row (the ratio is set a size larger than the
# rest of its row, so its top is a fraction of a point off); rows are over 12pt apart.
BYMA_ROW_TOLERANCE = 2.0


# Groups a page's words into rows (by their top, within BYMA_ROW_TOLERANCE) and each row into its cells
# (words closer than BYMA_CELL_GAP joined with a space), each as (x0, text), top to bottom and left to
# right.
def _byma_rows(words: list[dict]) -> list[list[tuple[float, str]]]:
    rows: list[list[dict]] = []
    for word in sorted(words, key=lambda w: w["top"]):
        if rows and word["top"] - rows[-1][0]["top"] <= BYMA_ROW_TOLERANCE:
            rows[-1].append(word)
        else:
            rows.append([word])
    table = []
    for row in rows:
        cells: list[tuple[float, str]] = []
        previous_x1: float | None = None
        for word in sorted(row, key=lambda w: w["x0"]):
            if previous_x1 is not None and word["x0"] - previous_x1 < BYMA_CELL_GAP:
                cells[-1] = (cells[-1][0], f"{cells[-1][1]} {word['text']}")
            else:
                cells.append((word["x0"], word["text"]))
            previous_x1 = word["x1"]
        table.append(cells)
    return table


# Where the ticker column starts and where the market column starts, read off the rows themselves: in
# every full row (name, ticker, market, ratio) the ticker starts right of every name and left of every
# market, so each boundary is the midpoint of the gap between the two columns' starts. Read from the data
# rather than the header, whose words are drawn four times over (a fake bold) and extract as
# "CCCCóóóóddddiiiiggggoooo". None when the rows do not show two clean gaps, so nothing is guessed.
def _byma_columns(rows: list[list[tuple[float, str]]]) -> tuple[float, float] | None:
    full = [row for row in rows if len(row) == 4]
    if not full:
        return None
    names, tickers, markets = ([row[i][0] for row in full] for i in range(3))
    if max(names) >= min(tickers) or max(tickers) >= min(markets):
        return None
    return (max(names) + min(tickers)) / 2, (max(tickers) + min(markets)) / 2


# Fetches all CEDEAR ratios from the BYMA PDF.
# First discovers the current PDF URL from the BYMA page, then parses the PDF.
# Returns ratios + the date from the PDF filename (for freshness comparison).
async def fetch_byma_ratios() -> RatioFetchResult:
    import asyncio

    # Step 1: Discover the PDF URL from the BYMA page.
    try:
        async with httpx.AsyncClient(timeout=BYMA_TIMEOUT, follow_redirects=True) as client:
            page_response = await client.get(BYMA_CEDEARS_PAGE_URL)
            page_response.raise_for_status()
            page_html = page_response.text
    except httpx.HTTPError:
        logger.exception("BYMA CEDEARs page fetch failed.")
        return RatioFetchResult([], None)

    # Find the PDF URL in the page HTML (CDN link with "CEDEARs" in the filename).
    import re

    pdf_match = re.search(
        rf'({re.escape(BYMA_PDF_CDN_PREFIX)}[^"\']+CEDEARs[^"\']*\.pdf)',
        page_html,
        re.IGNORECASE,
    )
    if not pdf_match:
        logger.warning("Could not find CEDEAR PDF link on BYMA page.")
        return RatioFetchResult([], None)

    pdf_url = pdf_match.group(1)

    # Parse the date from the PDF's filename, wherever in it the date sits: the live file leads with it
    # ("2026-09-16-BYMA-CEDEARs.pdf"), an older one ended with it ("BYMA-CEDEARs-2026-02-03.pdf").
    source_date: date_type | None = None
    date_match = re.search(r"(\d{4})-(\d{2})-(\d{2})", pdf_url.rsplit("/", 1)[-1])
    if date_match:
        try:
            source_date = date_type(int(date_match.group(1)), int(date_match.group(2)), int(date_match.group(3)))
        except ValueError:
            pass

    # Step 2: Download the PDF.
    try:
        async with httpx.AsyncClient(timeout=BYMA_TIMEOUT) as client:
            pdf_response = await client.get(pdf_url)
            pdf_response.raise_for_status()
            pdf_content = pdf_response.content
    except httpx.HTTPError:
        logger.exception("BYMA CEDEAR PDF download failed: %s", pdf_url)
        return RatioFetchResult([], source_date)

    # Step 3: Parse the PDF.
    def _parse(data: bytes) -> RatioResult:
        import io

        import pdfplumber

        results: RatioResult = []
        skipped: list[str] = []
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            # Rows ending in an "N:N" ratio, so the header and footer rows and a wrapped name's own lines
            # never count.
            rows = []
            for page in pdf.pages:
                for cells in _byma_rows(page.extract_words()):
                    ratio_match = re.fullmatch(rf"(\d+){re.escape(BYMA_RATIO_SEPARATOR)}(\d+)", cells[-1][1])
                    if ratio_match:
                        rows.append((cells, ratio_match))
        columns = _byma_columns([cells for cells, _ in rows])
        if columns is None:
            logger.warning("BYMA CEDEAR PDF: could not place its columns; no ratios read from %d rows.", len(rows))
            return results
        ticker_starts, market_starts = columns
        for cells, ratio_match in rows:
            # Exactly one cell in the ticker column. A row with none, or two, is a layout this parser does
            # not know, and is skipped by name rather than guessed at.
            in_ticker_column = [text for x0, text in cells[:-1] if ticker_starts <= x0 < market_starts]
            if len(in_ticker_column) != 1 or " " in in_ticker_column[0] or not any(c.isalnum() for c in in_ticker_column[0]):
                skipped.append(" | ".join(text for _, text in cells))
                continue
            ticker = in_ticker_column[0].upper()

            # Parse ratio.
            numerator = int(ratio_match.group(1))
            denominator = int(ratio_match.group(2))
            if denominator == 0:
                continue
            ratio_val = Decimal(numerator) / Decimal(denominator)

            if ratio_val <= 0:
                continue

            cedear_ticker = ticker if ticker.endswith(BYMA_BYMA_SUFFIX) else f"{ticker}{BYMA_BYMA_SUFFIX}"
            underlying = ticker.replace(BYMA_BYMA_SUFFIX, "")

            results.append((cedear_ticker, underlying, ratio_val))

        if skipped:
            logger.warning("BYMA CEDEAR PDF: skipped %d rows whose cells do not read as a CEDEAR row: %s", len(skipped), skipped)
        return results

    try:
        ratios = await asyncio.to_thread(_parse, pdf_content)
        return RatioFetchResult(ratios, source_date)
    except Exception:
        logger.exception("Failed to parse BYMA CEDEAR PDF.")
        return RatioFetchResult([], source_date)


# --- FCI (mutual fund) price provider ---

CAFCI_EXCEL_URL = "https://api.pub.cafci.org.ar/pb_get"
CAFCI_TIMEOUT = 30.0
CAFCI_HEADER_SCAN_MAX_ROW = 15
CAFCI_CODE_HEADER = "código cafci"
CAFCI_VCP_HEADER = "valor"
CAFCI_DATE_HEADER = "fecha"
CAFCI_CURRENCY_HEADER = "moneda fondo"

SOURCE_ARGENTIADATOS = "argentinadatos"
ARGENTIADATOS_BASE = "https://api.argentinadatos.com/v1/finanzas/fci"
ARGENTIADATOS_TYPES = ["mercadoDinero", "rentaFija", "rentaVariable", "rentaMixta", "otros"]
ARGENTIADATOS_TIMEOUT = 15.0

# Module-level caches. Populated on first fetch per process lifecycle.
# _cafci_prices: code → (date, price, currency). All funds from the latest Excel download.
# _cafci_registry: code → fund name. Used for ArgentinaDatos fallback.
_cafci_prices: dict[str, tuple[date_type, Decimal, str]] | None = None
# Whether this cycle's CAFCI download or parse failed. A failure leaves _cafci_prices as an EMPTY DICT
# rather than None so a second caller does not re-download — good, but that one sentinel then has to
# mean two different things, and the chain needs them apart: an empty dict because CAFCI is down must
# fall through to ArgentinaDatos, while an empty result for a fund CAFCI simply does not list must not.
# Without this flag a CAFCI outage reads as "this fund has no price" and silently skips the fallback.
_cafci_load_failed = False
_cafci_registry: dict[str, str] | None = None
_cafci_lock: asyncio.Lock | None = None


# Returns the process-wide CAFCI download lock, creating it lazily on first use.
def _get_cafci_lock() -> asyncio.Lock:
    global _cafci_lock
    if _cafci_lock is None:
        _cafci_lock = asyncio.Lock()
    return _cafci_lock


# Clears the CAFCI cache. Called before each refresh cycle so the next fetch re-downloads.
def clear_fci_cache() -> None:
    global _cafci_prices, _cafci_registry, _cafci_load_failed
    _cafci_prices = None
    _cafci_registry = None
    _cafci_load_failed = False


# Fetches the latest FCI cuotaparte price for a given CAFCI code, from the CAFCI public Excel.
#
# Its ArgentinaDatos fallback used to live INSIDE this function, and moving it out to a chain entry of
# its own is what stops the stored source lying: every price served by the fallback was written with
# source "cafci", because the row's source came from the category map rather than from whoever actually
# answered. SOURCE_ARGENTIADATOS was declared and never once used.
async def fetch_cafci(
    ticker: str,
    start_date: date_type | None = None,
    end_date: date_type | None = None,
) -> PriceResult:
    # Try cached CAFCI data first (populated by the first call in the refresh cycle).
    if _cafci_load_failed:
        raise PriceProviderUnavailable(f"CAFCI Excel unavailable for {ticker}.")
    if _cafci_prices is not None:
        entry = _cafci_prices.get(ticker)
        return [entry] if entry else []

    # First call — download and cache. Lock ensures only one download even with concurrent calls.
    async with _get_cafci_lock():
        # Re-check after acquiring lock (another coroutine may have populated the cache, or already
        # found the service down — in which case this ticker must report that rather than re-download).
        if _cafci_load_failed:
            raise PriceProviderUnavailable(f"CAFCI Excel unavailable for {ticker}.")
        if _cafci_prices is not None:
            entry = _cafci_prices.get(ticker)
            return [entry] if entry else []
        await _load_cafci_cache()

    # The download or parse failing is the provider not ANSWERING, and it has to say so: the loader
    # leaves an empty dict behind either way, so reading the dict alone would report a CAFCI outage as
    # "this fund has no price" and stop the chain before ArgentinaDatos.
    if _cafci_load_failed or _cafci_prices is None:
        raise PriceProviderUnavailable(f"CAFCI Excel unavailable for {ticker}.")

    entry = _cafci_prices.get(ticker)
    return [entry] if entry else []


# Fetches an FCI price from the ArgentinaDatos JSON API, the fallback behind CAFCI.
#
# Worth knowing before relying on it: it resolves a fund by NAME, and the name comes from the registry
# that _load_cafci_cache builds — so it covers "CAFCI answered but does not carry this fund" and not
# "CAFCI is down", where the registry is empty and there is no name to search by. That was equally true
# when the fallback was nested inside fetch_cafci; it is only visible now.
async def fetch_argentinadatos(
    ticker: str,
    start_date: date_type | None = None,
    end_date: date_type | None = None,
) -> PriceResult:
    return await _fetch_fci_from_argentinadatos(ticker)


# Downloads the CAFCI Excel and caches all fund prices + registry in module-level dicts.
# Called once per refresh cycle — subsequent fetch_cafci() calls read from cache.
async def _load_cafci_cache() -> None:
    global _cafci_prices, _cafci_registry, _cafci_load_failed
    import asyncio
    import io

    try:
        async with httpx.AsyncClient(timeout=CAFCI_TIMEOUT) as client:
            response = await client.get(CAFCI_EXCEL_URL)
            response.raise_for_status()
            content = response.content
    except httpx.HTTPError:
        logger.exception("CAFCI Excel fetch failed.")
        _cafci_prices = {}
        _cafci_load_failed = True
        return

    def _parse(data: bytes) -> tuple[dict[str, tuple[date_type, Decimal, str]], dict[str, str]]:
        import re

        from openpyxl import load_workbook

        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        ws = wb.active
        if ws is None:
            return {}, {}

        # Find the header row by locating the CAFCI code column, then map all columns from that row.
        code_col = None
        vcp_col = None
        date_col = None
        currency_col = None
        header_row = None

        for row in ws.iter_rows(min_row=1, max_row=CAFCI_HEADER_SCAN_MAX_ROW, values_only=False):
            for cell in row:
                if CAFCI_CODE_HEADER in str(cell.value or "").strip().lower():
                    header_row = cell.row
                    break
            if header_row:
                for cell in row:
                    val = str(cell.value or "").strip().lower()
                    if CAFCI_CODE_HEADER in val:
                        code_col = cell.column
                    if CAFCI_VCP_HEADER in val:
                        vcp_col = cell.column
                    if CAFCI_DATE_HEADER in val:
                        date_col = cell.column
                    if CAFCI_CURRENCY_HEADER in val:
                        currency_col = cell.column
                break

        if not header_row or not code_col or not vcp_col:
            logger.warning("Could not find header columns in CAFCI Excel.")
            wb.close()
            return {}, {}

        # Parse all rows into the prices dict and registry.
        prices: dict[str, tuple[date_type, Decimal, str]] = {}
        registry: dict[str, str] = {}

        for row in ws.iter_rows(min_row=header_row + 2, values_only=False):
            code_cell = row[code_col - 1].value if len(row) >= code_col else None
            if not code_cell:
                continue

            code_str = str(int(code_cell)) if isinstance(code_cell, (int, float)) else str(code_cell).strip()
            fund_name = str(row[0].value or "").strip()
            if fund_name:
                registry[code_str] = fund_name

            # Extract VCP.
            vcp_cell = row[vcp_col - 1].value if len(row) >= vcp_col else None
            if not vcp_cell:
                continue
            try:
                vcp = Decimal(str(vcp_cell).strip().replace(",", "."))
            except Exception:
                continue
            # Checked before the sign: comparing a NaN Decimal raises, which would fail the whole load.
            if not vcp.is_finite() or vcp <= 0:
                continue

            # Extract date.
            price_date = None
            if date_col:
                date_cell = row[date_col - 1].value if len(row) >= date_col else None
                if isinstance(date_cell, date_type):
                    price_date = date_cell
                elif date_cell:
                    match = re.search(r"(\d{1,2})/(\d{1,2})/(\d{2,4})", str(date_cell))
                    if match:
                        y = int(match.group(3))
                        if y < 100:
                            y += 2000
                        try:
                            price_date = date_type(y, int(match.group(2)), int(match.group(1)))
                        except ValueError:
                            pass

            if not price_date:
                price_date = date_type.today()

            # Extract currency.
            currency = "ARS"
            if currency_col:
                curr_cell = row[currency_col - 1].value if len(row) >= currency_col else None
                if curr_cell:
                    currency = str(curr_cell).strip().upper()

            prices[code_str] = (price_date, vcp, currency)

        wb.close()
        return prices, registry

    try:
        prices, registry = await asyncio.to_thread(_parse, content)
        _cafci_prices = prices
        _cafci_registry = registry
        logger.info("CAFCI cache loaded: %d prices, %d registry entries.", len(prices), len(registry))
    except Exception:
        logger.exception("Failed to parse CAFCI Excel.")
        _cafci_prices = {}
        _cafci_load_failed = True


# Fetches FCI price from the ArgentinaDatos JSON API (fallback).
# Requires _cafci_registry to map CAFCI code → fund name.
async def _fetch_fci_from_argentinadatos(ticker: str) -> PriceResult:
    global _cafci_registry

    # Need the fund name to search in ArgentinaDatos.
    fund_name = (_cafci_registry or {}).get(ticker)
    if not fund_name:
        logger.warning("No fund name in registry for CAFCI code %s. Cannot query ArgentinaDatos.", ticker)
        return []

    # Fetch all types in parallel.
    async def _fetch_type(fci_type: str) -> list[dict]:
        try:
            async with httpx.AsyncClient(timeout=ARGENTIADATOS_TIMEOUT) as client:
                response = await client.get(f"{ARGENTIADATOS_BASE}/{fci_type}/ultimo")
                response.raise_for_status()
                return response.json()
        except Exception:
            return []

    import asyncio

    all_results = await asyncio.gather(*[_fetch_type(t) for t in ARGENTIADATOS_TYPES])

    # Search all responses for the fund name.
    fund_name_lower = fund_name.lower()
    for items in all_results:
        for item in items:
            fondo = (item.get("fondo") or "").strip()
            if fondo.lower() == fund_name_lower:
                vcp = item.get("vcp")
                fecha = item.get("fecha")
                if not vcp or not fecha:
                    continue
                try:
                    price_date = date_type.fromisoformat(fecha)
                    price_val = Decimal(str(vcp))
                    if not price_val.is_finite():
                        continue
                    return [(price_date, price_val, "ARS")]
                except Exception:
                    continue

    logger.warning("Fund '%s' not found in ArgentinaDatos.", fund_name)
    return []
