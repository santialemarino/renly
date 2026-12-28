from datetime import UTC, date, datetime
from decimal import Decimal

import httpx
import pytest

from app.services import price_providers
from app.services.price_providers import Data912Quote, PriceProviderUnavailable

# How each provider decides between "I could not answer" and "the answer is nothing" (INFRA-9), plus
# the ticker translation that lets two providers disagree about what a ticker IS.
#
# Every case here is one a provider answers with HTTP 200, which is what makes them worth pinning: a
# non-200 is caught by raise_for_status and needs no test, while these look like success to the
# transport and are only distinguishable by reading the body.


# A fake httpx.AsyncClient yielding a canned status + JSON, or raising.
#
# It returns a REAL httpx.Response built on a REAL httpx.Request, so `raise_for_status()` is httpx's
# own and produces httpx's own message — which is built from the full request URL. That realism is
# load-bearing rather than tidiness: a hand-rolled `HTTPStatusError("401", request=None)` stringifies
# to "401", so every assertion about what an error message leaks would pass over a message that could
# not contain a URL in the first place. Verified by mutation — with the simpler stub, two of the three
# key-leak tests below passed against the leaking code.
#
# `raw_body` sends bytes as they are, for a body httpx would refuse to encode: its `json=` rejects NaN,
# while the `json.loads` behind `response.json()` reads the NaN and Infinity literals a provider may send.
def _fake_client(
    *,
    json_body=None,
    raw_body: bytes | None = None,
    status: int = 200,
    error: Exception | None = None,
    captured: list | None = None,
):
    class _Client:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def get(self, url, params=None, headers=None):
            if captured is not None:
                # Headers are captured too, because WHERE a credential travels is itself a thing tests
                # assert on — see TestTheFinnhubKeyNeverReachesALogLine.
                captured.append((url, params, headers))
            if error is not None:
                raise error
            request = httpx.Request("GET", url, params=params, headers=headers)
            if raw_body is not None:
                return httpx.Response(status, request=request, content=raw_body)
            # `json=None` would serialise an EMPTY body, so a later `.json()` raises JSONDecodeError
            # rather than returning None the way the old stub did. Only pass a body when there is one.
            if json_body is None:
                return httpx.Response(status, request=request)
            return httpx.Response(status, request=request, json=json_body)

    return _Client


class TestCoinGeckoReportsARateLimitItServesWithHTTP200:
    @pytest.mark.asyncio
    async def test_a_429_carried_in_the_BODY_is_a_provider_failure(self, monkeypatch):
        # Reproduced live before it was written: CoinGecko answers a throttled request with HTTP 200 and
        # the error inside `status`, so raise_for_status never fires and `prices` is simply absent. Read
        # as an empty list — which is exactly the shape of a coin with no history — a rate-limited
        # refresh was indistinguishable from a quiet market, and a chain built on that would never fall
        # back. Three calls in a row were enough to trigger it.
        body = {"status": {"error_code": 429, "error_message": "You've exceeded the Rate Limit"}}
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(json_body=body))

        with pytest.raises(PriceProviderUnavailable, match="rate-limited"):
            await price_providers.fetch_coingecko("bitcoin")

    @pytest.mark.asyncio
    async def test_a_genuinely_empty_series_is_an_ANSWER_not_a_failure(self, monkeypatch):
        # The other side of the same branch: no `status` error, no prices. The provider worked and the
        # coin has no data — the chain must stop here rather than ask the next provider the same thing.
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(json_body={"prices": []}))

        assert await price_providers.fetch_coingecko("bitcoin") == []

    @pytest.mark.asyncio
    async def test_a_transport_error_is_a_provider_failure(self, monkeypatch):
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(error=httpx.ConnectError("simulated outage")))

        with pytest.raises(PriceProviderUnavailable):
            await price_providers.fetch_coingecko("bitcoin")


class TestYahooTheDayStillTradingIsNotAPrice:
    @pytest.mark.asyncio
    async def test_a_NaN_close_is_dropped_and_the_real_closes_kept(self, monkeypatch):
        # Reproduced live (AAPL, SPY, 2026-10-26): `history(period="5d")` ends with today's row, whose
        # Close is NaN until the market has closed. A real DataFrame, so the row walk is yfinance's shape.
        import sys
        import types

        import pandas as pd

        frame = pd.DataFrame(
            {"Close": [101.25, 102.5, float("nan")]},
            index=pd.DatetimeIndex(["2026-10-22", "2026-10-23", "2026-10-26"]),
        )

        class _Ticker:
            def __init__(self, ticker):
                self.info = {"currency": "usd"}

            def history(self, **kwargs):
                return frame

        monkeypatch.setitem(sys.modules, "yfinance", types.SimpleNamespace(Ticker=_Ticker))
        assert await price_providers.fetch_yfinance("AAPL") == [
            (date(2026, 10, 22), Decimal("101.25"), "USD"),
            (date(2026, 10, 23), Decimal("102.5"), "USD"),
        ]


class TestTheTwoCryptoProvidersDisagreeAboutWhatATickerIs:
    # CoinGecko addresses a coin by id ("bitcoin") and 404s on a symbol; Coinbase wants the symbol
    # ("BTC"). Nothing validates the ticker on entry, so both spellings exist in real data — a holding
    # stored as "BTC" fetched nothing at all, silently, for as long as it had been there.

    def test_a_symbol_becomes_a_coingecko_id(self):
        assert price_providers.to_coingecko_id("BTC") == "bitcoin"
        assert price_providers.to_coingecko_id("eth") == "ethereum"

    def test_a_coin_id_is_left_alone(self):
        assert price_providers.to_coingecko_id("bitcoin") == "bitcoin"

    def test_a_coin_id_becomes_a_symbol(self):
        assert price_providers.to_crypto_symbol("bitcoin") == "BTC"
        assert price_providers.to_crypto_symbol("BTC") == "BTC"

    def test_an_unlisted_ticker_passes_through_both_ways(self):
        # The table covers the coins people actually hold, not all ten thousand. An unknown ticker must
        # still reach whichever provider already spells it that way rather than being mangled.
        assert price_providers.to_coingecko_id("SOMECOIN") == "SOMECOIN"
        assert price_providers.to_crypto_symbol("somecoin") == "SOMECOIN"

    def test_the_two_directions_agree_for_every_listed_coin(self):
        # Stated as a relationship over the whole table rather than per coin, so an entry added later is
        # covered by the same assertion instead of needing its own.
        for symbol, coin_id in price_providers._COINGECKO_IDS_BY_SYMBOL.items():
            assert price_providers.to_coingecko_id(symbol) == coin_id
            assert price_providers.to_crypto_symbol(coin_id) == symbol


class TestCoinbaseSeparatesAnUnlistedAssetFromAnOutage:
    @pytest.mark.asyncio
    async def test_a_404_is_an_empty_answer(self, monkeypatch):
        # Coinbase lists a few hundred assets against CoinGecko's thousands, so "not listed here" is a
        # normal answer for a long-tail coin — not a reason to report the provider down.
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(status=404))

        assert await price_providers.fetch_coinbase("SOMECOIN") == []

    @pytest.mark.asyncio
    async def test_a_price_is_returned_for_either_ticker_spelling(self, monkeypatch):
        captured: list = []
        body = {"data": {"amount": "75817.05", "base": "BTC", "currency": "USD"}}
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(json_body=body, captured=captured))

        rows = await price_providers.fetch_coinbase("bitcoin")

        assert [row[1] for row in rows] == [Decimal("75817.05")]
        assert [row[2] for row in rows] == ["USD"]
        assert "BTC-USD" in captured[0][0], "the coin id must be translated to the symbol Coinbase wants"

    @pytest.mark.asyncio
    async def test_a_transport_error_is_a_provider_failure(self, monkeypatch):
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(error=httpx.ConnectError("down")))

        with pytest.raises(PriceProviderUnavailable):
            await price_providers.fetch_coinbase("BTC")


class TestFinnhubSeparatesAnUnknownSymbolFromAnOutage:
    @pytest.mark.asyncio
    async def test_a_zeroed_quote_is_an_empty_answer(self, monkeypatch):
        # Finnhub answers an unknown symbol with HTTP 200 and every field zero rather than a 404, so a
        # zero current price means "no such symbol" — an answer, not a failure.
        from app.config import settings

        monkeypatch.setattr(settings, "finnhub_api_key", "test-key")
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(json_body={"c": 0, "h": 0, "l": 0}))

        assert await price_providers.fetch_finnhub("NOSUCH") == []

    @pytest.mark.asyncio
    async def test_no_key_configured_is_a_provider_failure_not_an_empty_answer(self, monkeypatch):
        # Belt and braces with the chain's is_configured skip: if Finnhub is ever reached without a key,
        # it must not report "this ticker has no price" and stop the chain on a configuration problem.
        from app.config import settings

        monkeypatch.setattr(settings, "finnhub_api_key", None)

        with pytest.raises(PriceProviderUnavailable, match="no API key"):
            await price_providers.fetch_finnhub("AAPL")

    @pytest.mark.asyncio
    async def test_a_REJECTED_key_is_a_provider_failure_rather_than_silence(self, monkeypatch):
        # The realistic mistake is a mistyped key, and Finnhub answers that with 401 (verified live:
        # `{"error":"Invalid API key."}`). It has to surface as the provider being unavailable — logged,
        # and the chain moving on — rather than as "this ticker has no price", which would make a
        # configuration error look like a quiet market for as long as nobody checked.
        from app.config import settings

        monkeypatch.setattr(settings, "finnhub_api_key", "mistyped-key")
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(status=401))

        with pytest.raises(PriceProviderUnavailable):
            await price_providers.fetch_finnhub("AAPL")

    def test_is_configured_follows_the_setting(self, monkeypatch):
        from app.config import settings

        monkeypatch.setattr(settings, "finnhub_api_key", None)
        assert price_providers.finnhub_is_configured() is False
        monkeypatch.setattr(settings, "finnhub_api_key", "test-key")
        assert price_providers.finnhub_is_configured() is True


class TestData912SpeaksBYMASymbols:
    @pytest.mark.asyncio
    async def test_the_BA_suffix_renly_stores_is_stripped_for_the_lookup(self, monkeypatch):
        # Renly stores a BYMA listing the way Yahoo spells it (AAPL.BA); data912 uses the bare symbol.
        # Without the strip it finds nothing for every single ticker — which would look exactly like
        # data912 not carrying them.
        monkeypatch.setattr(price_providers, "_data912_quotes", {"AAPL": Data912Quote(Decimal("26600"), "ARS")})

        rows = await price_providers.fetch_data912("AAPL.BA")

        assert [(row[1], row[2]) for row in rows] == [(Decimal("26600"), "ARS")]

    @pytest.mark.asyncio
    async def test_a_symbol_the_board_does_not_carry_is_an_empty_answer(self, monkeypatch):
        monkeypatch.setattr(price_providers, "_data912_quotes", {"AAPL": Data912Quote(Decimal("26600"), "ARS")})

        assert await price_providers.fetch_data912("NOSUCH") == []

    @pytest.mark.asyncio
    async def test_a_failed_board_download_is_a_provider_failure(self, monkeypatch):
        monkeypatch.setattr(price_providers, "_data912_quotes", None)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(error=httpx.ConnectError("down")))

        with pytest.raises(PriceProviderUnavailable):
            await price_providers.fetch_data912("AAPL.BA")

    @pytest.mark.asyncio
    async def test_clearing_the_cache_forces_the_next_cycle_to_re_download(self, monkeypatch):
        monkeypatch.setattr(price_providers, "_data912_quotes", {"AAPL": Data912Quote(Decimal("1"), "ARS")})
        price_providers.clear_data912_cache()
        assert price_providers._data912_quotes is None


class TestACachedProviderRemembersThatItFailed:
    # Both cached providers keep one snapshot per refresh cycle, and a failed load has to be recorded
    # as a FAILURE rather than as an empty snapshot. Getting this wrong breaks in two different ways,
    # one per provider, and neither is visible from a single-ticker test.

    @pytest.mark.asyncio
    async def test_a_down_data912_is_downloaded_once_per_cycle_not_once_per_ticker(self, monkeypatch):
        # Measured before the fix: 20 tickers falling back to data912 produced 60 requests to a service
        # already answering 502, because a failed load left the cache None and every waiting ticker
        # retried it. The amplification grows with the ticker count, so it is worst on exactly the
        # multi-user instance this chain exists for.
        import asyncio

        requests: list[str] = []
        monkeypatch.setattr(price_providers, "_data912_quotes", None)
        monkeypatch.setattr(price_providers, "_data912_load_failed", False)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(error=httpx.ConnectError("down"), captured=requests))

        results = await asyncio.gather(*[price_providers.fetch_data912(f"T{i}.BA") for i in range(20)], return_exceptions=True)

        assert all(isinstance(r, PriceProviderUnavailable) for r in results), "every ticker must report the outage"
        assert len(requests) == len(price_providers.DATA912_BOARDS), f"one download per cycle, got {len(requests)} requests"

    @pytest.mark.asyncio
    async def test_a_down_CAFCI_reports_an_outage_rather_than_an_empty_fund_list(self, monkeypatch):
        # The failure that silently disabled a fallback. _load_cafci_cache leaves `{}` behind on failure
        # so a second caller does not re-download — but that sentinel cannot say WHY it is empty, so
        # reading the dict alone reported "CAFCI is down" as "this fund has no price", which is an
        # ANSWER and stops the chain. ArgentinaDatos was never reached on the one outage it exists for.
        monkeypatch.setattr(price_providers, "_cafci_prices", None)
        monkeypatch.setattr(price_providers, "_cafci_load_failed", False)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(error=httpx.ConnectError("down")))

        with pytest.raises(PriceProviderUnavailable):
            await price_providers.fetch_cafci("2409")

    @pytest.mark.asyncio
    async def test_a_call_arriving_AFTER_the_failed_load_also_reports_the_outage(self, monkeypatch):
        # The path a mutation sweep found untested: once the load has failed, the cache is `{}` rather
        # than None, so every LATER caller takes the early cache-hit branch and never reaches the lock.
        # Without the flag checked there too, fund #2 onwards reads `{}` as "no price for this fund" —
        # an answer — and the chain stops before ArgentinaDatos. The concurrent test above cannot see
        # this: those callers all queue on the lock before the cache is set, so they exit by the other
        # branch entirely.
        monkeypatch.setattr(price_providers, "_cafci_prices", {})
        monkeypatch.setattr(price_providers, "_cafci_load_failed", True)

        with pytest.raises(PriceProviderUnavailable):
            await price_providers.fetch_cafci("2409")

    @pytest.mark.asyncio
    async def test_a_fund_CAFCI_genuinely_lacks_is_still_an_empty_answer(self, monkeypatch):
        # The other side, and the reason the flag exists rather than simply raising whenever the dict is
        # empty: a successful download that does not list this fund must NOT advance the chain, because
        # ArgentinaDatos resolves a fund by a name only that same download provides.
        monkeypatch.setattr(price_providers, "_cafci_prices", {"9999": (date(2026, 9, 16), Decimal("10"), "ARS")})
        monkeypatch.setattr(price_providers, "_cafci_load_failed", False)

        assert await price_providers.fetch_cafci("2409") == []

    @pytest.mark.asyncio
    async def test_clearing_the_cache_clears_the_failure_too(self, monkeypatch):
        # Otherwise one bad cycle disables the provider for the life of the process.
        monkeypatch.setattr(price_providers, "_data912_load_failed", True)
        monkeypatch.setattr(price_providers, "_cafci_load_failed", True)

        price_providers.clear_data912_cache()
        price_providers.clear_fci_cache()

        assert price_providers._data912_load_failed is False
        assert price_providers._cafci_load_failed is False


# The secret used throughout this section. Distinctive on purpose: every assertion below is "this
# string appears nowhere", so it has to be one that could not occur by accident.
_SECRET = "FAKE-FINNHUB-KEY-a1b2c3-SECRET"


class TestTheFinnhubKeyNeverReachesALogLine:
    # Finnhub is the one provider taking a credential, and it accepts it either as a `token` query
    # parameter or as a header. The two are NOT equivalent for anything downstream: httpx builds an
    # HTTPStatusError's message from the full request URL, that message went into the
    # PriceProviderUnavailable, and asset_price_service logs it on every failed refresh — so the query
    # form put the key in stdout once per ticker per cycle, and into Sentry with a DSN configured.
    #
    # Pinned as three separate facts because they fail independently: where the key travels, what the
    # error message says, and what actually reaches a log handler.

    @pytest.mark.asyncio
    async def test_the_key_travels_as_a_header_and_never_in_the_url_or_query(self, monkeypatch):
        from app.config import settings

        captured: list = []
        monkeypatch.setattr(settings, "finnhub_api_key", _SECRET)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(json_body={"c": 1}, captured=captured))

        await price_providers.fetch_finnhub("AAPL")

        url, params, headers = captured[0]
        assert headers[price_providers.FINNHUB_TOKEN_HEADER] == _SECRET
        assert _SECRET not in url
        assert _SECRET not in str(params), "the key must not be a query parameter — that is what put it in the logs"
        assert "token" not in (params or {})

    @pytest.mark.asyncio
    async def test_a_rejected_key_produces_an_error_message_carrying_neither_the_key_nor_a_url(self, monkeypatch):
        from app.config import settings

        monkeypatch.setattr(settings, "finnhub_api_key", _SECRET)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(status=401))

        with pytest.raises(PriceProviderUnavailable) as raised:
            await price_providers.fetch_finnhub("AAPL")

        message = str(raised.value)
        assert _SECRET not in message
        # Not "no 'http' anywhere" — the class name is HTTPStatusError. What must never appear is a
        # URL, which is the thing that carries the query string.
        assert "://" not in message, f"a URL reached the message: {message}"
        assert "token=" not in message, f"a query credential reached the message: {message}"
        # It must still SAY something useful, or the fix would just have blinded the operator.
        assert "Finnhub" in message and "AAPL" in message

    @pytest.mark.asyncio
    async def test_nothing_the_refresh_logs_contains_the_key(self, monkeypatch, caplog):
        # The end-to-end shape of the leak: a provider failure travelling all the way to the log line
        # the price refresh writes. Asserted on real captured log records rather than on the message
        # string, because the logging call is where the two halves finally meet.
        import logging

        from app.config import settings
        from app.models.investment import InvestmentCategory
        from app.services import asset_price_service

        monkeypatch.setattr(settings, "finnhub_api_key", _SECRET)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(status=401))
        monkeypatch.setattr(
            asset_price_service,
            "_CATEGORY_PROVIDERS",
            {InvestmentCategory.stocks: (asset_price_service._FINNHUB,)},
        )

        with caplog.at_level(logging.DEBUG):
            await asset_price_service._fetch_through_chain("AAPL", InvestmentCategory.stocks, None, None)

        emitted = "\n".join(record.getMessage() for record in caplog.records)
        assert emitted, "nothing was logged, so this assertion would pass over an empty string"
        assert _SECRET not in emitted, f"the API key reached a log line:\n{emitted}"


class TestRedactingTheUrlDoesNotBlindTheOperator:
    # The first version of `_describe_http_failure` reduced EVERY provider failure to a class name,
    # including ones that never carried a credential — so a yfinance rate limit logged "Exception",
    # a schema drift logged "KeyError", and a bad JSON body logged "ValueError", each with no message
    # and no traceback. That trades a real leak for a real loss: only HTTPStatusError builds its
    # message from the request URL, and it is the only one that has to give anything up.

    def test_the_url_bearing_failure_keeps_only_its_status(self):
        request = httpx.Request("GET", "https://p.example/v1/q?symbol=AAPL&apikey=SUPER-SECRET")
        exc = httpx.HTTPStatusError("boom", request=request, response=httpx.Response(401, request=request))

        described = price_providers._describe_http_failure(exc)

        assert "SUPER-SECRET" not in described
        assert "://" not in described
        assert "401" in described, "the status is the part an operator needs — 'the provider said 401', not 'no data'"

    @pytest.mark.parametrize(
        "exc,expected_fragment",
        [
            (httpx.ConnectError("[Errno 8] nodename nor servname provided"), "nodename"),
            (httpx.ReadTimeout("timed out after 15s"), "timed out"),
            (KeyError("Close"), "Close"),
            (ValueError("Expecting value: line 1 column 1"), "Expecting value"),
        ],
    )
    def test_every_other_failure_keeps_its_message(self, exc, expected_fragment):
        described = price_providers._describe_http_failure(exc)

        assert type(exc).__name__ in described
        assert expected_fragment in described, f"the diagnostic was dropped: {described!r}"


# Every provider keeps finite prices only, the rule fetch_yfinance has (TestYahooTheDayStillTradingIsNotAPrice).
# A NaN or Infinity stored as a price fails the price endpoints' response validation and freezes into
# an auto-snapshot's value. Each body is the provider's own wire shape with the bad value as a literal,
# so it reaches the provider through the same parse a real response would.
class TestEveryProviderKeepsFinitePricesOnly:
    @pytest.mark.asyncio
    async def test_coingecko_drops_NaN_and_Infinity_points(self, monkeypatch):
        body = b'{"prices": [[1761436800000, 67000.5], [1761523200000, NaN], [1761609600000, Infinity]]}'
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(raw_body=body))

        rows = await price_providers.fetch_coingecko("bitcoin")

        assert [row[1] for row in rows] == [Decimal("67000.5")]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("literal", [b"NaN", b"Infinity"])
    async def test_finnhub_answers_a_non_finite_quote_with_nothing(self, monkeypatch, literal):
        from app.config import settings

        monkeypatch.setattr(settings, "finnhub_api_key", "test-key")
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(raw_body=b'{"c": ' + literal + b"}"))

        assert await price_providers.fetch_finnhub("AAPL") == []

    @pytest.mark.asyncio
    async def test_data912_leaves_a_non_finite_close_out_of_the_board(self, monkeypatch):
        board = b'[{"symbol": "AAPL", "c": 26600}, {"symbol": "GGAL", "c": NaN}, {"symbol": "YPFD", "c": Infinity}]'
        monkeypatch.setattr(price_providers, "_data912_quotes", None)
        monkeypatch.setattr(price_providers, "_data912_load_failed", False)
        monkeypatch.setattr(price_providers, "DATA912_BOARDS", ("arg_cedears",))
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(raw_body=board))

        await price_providers._load_data912_cache()

        assert price_providers._data912_quotes == {"AAPL": Data912Quote(Decimal("26600"), "ARS")}

    @pytest.mark.asyncio
    @pytest.mark.parametrize("amount", ["NaN", "Infinity"])
    async def test_coinbase_answers_a_non_finite_amount_with_nothing(self, monkeypatch, amount):
        body = {"data": {"amount": amount, "base": "BTC", "currency": "USD"}}
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(json_body=body))

        assert await price_providers.fetch_coinbase("BTC") == []

    @pytest.mark.asyncio
    async def test_cafci_skips_a_non_finite_value_and_keeps_the_rest_of_the_sheet(self, monkeypatch):
        # A NaN Decimal raises when compared to zero, so before the rule one such cell failed the whole
        # download and marked CAFCI down for the cycle, rather than costing only its own fund.
        import io

        from openpyxl import Workbook

        workbook = Workbook()
        sheet = workbook.active
        sheet.append(["Fondo", "Código CAFCI", "Valor (mil cuotapartes)", "Fecha", "Moneda Fondo"])
        sheet.append([None, None, None, None, None])
        sheet.append(["Fondo NaN", 1001, "NaN", "26/10/2026", "ARS"])
        sheet.append(["Fondo Inf", 1002, "Infinity", "26/10/2026", "ARS"])
        sheet.append(["Fondo Real", 1003, 1234.5, "26/10/2026", "ARS"])
        buffer = io.BytesIO()
        workbook.save(buffer)
        monkeypatch.setattr(price_providers, "_cafci_prices", None)
        monkeypatch.setattr(price_providers, "_cafci_registry", None)
        monkeypatch.setattr(price_providers, "_cafci_load_failed", False)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(raw_body=buffer.getvalue()))

        await price_providers._load_cafci_cache()

        assert price_providers._cafci_load_failed is False
        assert price_providers._cafci_prices == {"1003": (date(2026, 10, 26), Decimal("1234.5"), "ARS")}

    @pytest.mark.asyncio
    async def test_argentinadatos_skips_a_non_finite_vcp_for_the_next_match(self, monkeypatch):
        body = (
            b'[{"fondo": "Fondo Real", "vcp": NaN, "fecha": "2026-10-25"},'
            b' {"fondo": "Fondo Real", "vcp": Infinity, "fecha": "2026-10-25"},'
            b' {"fondo": "Fondo Real", "vcp": 1234.5, "fecha": "2026-10-26"}]'
        )
        monkeypatch.setattr(price_providers, "_cafci_registry", {"1003": "Fondo Real"})
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(raw_body=body))

        assert await price_providers._fetch_fci_from_argentinadatos("1003") == [(date(2026, 10, 26), Decimal("1234.5"), "ARS")]


# A provider may send a quote as JSON text as readily as a number. `math.isfinite` raises TypeError on
# a string, which for data912 sat inside the board loop and failed the whole cache load — every symbol
# then read as "data912 is down". Text that is a price is kept; text that is not costs only its own row.
class TestAQuoteSentAsTextIsReadOrSkippedAlone:
    @pytest.mark.asyncio
    @pytest.mark.parametrize(("quote", "expected"), [('"187.25"', [Decimal("187.25")]), ('"n/a"', []), ('"0"', []), ('"NaN"', [])])
    async def test_finnhub_reads_a_text_quote_and_answers_nothing_for_a_bad_one(self, monkeypatch, quote, expected):
        from app.config import settings

        monkeypatch.setattr(settings, "finnhub_api_key", "test-key")
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(raw_body=b'{"c": ' + quote.encode() + b"}"))

        assert [row[1] for row in await price_providers.fetch_finnhub("AAPL")] == expected

    @pytest.mark.asyncio
    async def test_data912_keeps_text_closes_and_drops_only_the_bad_rows(self, monkeypatch):
        board = (
            b'[{"symbol": "AAPL", "c": 26600}, {"symbol": "GGAL", "c": "5120.5"},'
            b' {"symbol": "YPFD", "c": "sin cotizar"}, {"symbol": "PAMP", "c": true}, {"symbol": "TXAR", "c": "0"}]'
        )
        monkeypatch.setattr(price_providers, "_data912_quotes", None)
        monkeypatch.setattr(price_providers, "_data912_load_failed", False)
        monkeypatch.setattr(price_providers, "DATA912_BOARDS", ("arg_cedears",))
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(raw_body=board))

        await price_providers._load_data912_cache()

        assert price_providers._data912_load_failed is False
        assert price_providers._data912_quotes == {
            "AAPL": Data912Quote(Decimal("26600"), "ARS"),
            "GGAL": Data912Quote(Decimal("5120.5"), "ARS"),
        }


# A fake httpx.AsyncClient answering each data912 board with its own rows.
def _boards_client(boards: dict[str, list[dict]]):
    class _Client:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def get(self, url, params=None, headers=None):
            return httpx.Response(200, request=httpx.Request("GET", url), json=boards.get(url.rsplit("/", 1)[-1], []))

    return _Client


# The board carries no currency field. Every close below is the one data912 showed on 2026-12-25.
class TestData912TellsDollarBondListingsFromPesoOnes:
    @pytest.fixture(autouse=True)
    def _boards(self, monkeypatch):
        bonds = {
            "AL30": 88550,
            "AL30D": 53.19,
            "AL30C": 50.28,
            "TX28D": 0.878,
            "BPA7D": 105,
            "CO2D7": 102,
            "BA37D": 109690,
            "CO27D": 168900,
            "TZXD7": 297.95,
        }
        boards = {
            "arg_bonds": [{"symbol": symbol, "c": close} for symbol, close in bonds.items()],
            "arg_cedears": [{"symbol": "AMD", "c": 750.5}],
            "arg_stocks": [{"symbol": "GGAL", "c": 5120.5}],
        }
        monkeypatch.setattr(price_providers, "_data912_quotes", None)
        monkeypatch.setattr(price_providers, "_data912_load_failed", False)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _boards_client(boards))

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("ticker", "currency"),
        [
            ("AL30.BA", "ARS"),
            ("AL30D.BA", "USD"),
            ("AL30C.BA", "USD"),
            ("TX28D.BA", "USD"),
            ("BPA7D.BA", "USD"),
            ("CO2D7.BA", "USD"),  # A dollar listing whose D is not last.
            ("BA37D.BA", "ARS"),  # Peso listings whose own name ends in D.
            ("CO27D.BA", "ARS"),
            ("TZXD7.BA", "ARS"),  # A peso bond with a D inside its name.
            ("AMD.BA", "ARS"),  # Not on the bond board: the D is the company's.
            ("GGAL.BA", "ARS"),
        ],
    )
    async def test_the_currency_of_each_listing(self, ticker, currency):
        [(_day, _price, quoted_in)] = await price_providers.fetch_data912(ticker)

        assert quoted_in == currency

    # 1,000 of face value at a quote of 88,550 per 100 is worth 885,500, not 88,550,000.
    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("ticker", "unit_price"),
        [("AL30.BA", "885.5"), ("AL30D.BA", "0.5319"), ("TX28D.BA", "0.00878"), ("AMD.BA", "750.5"), ("GGAL.BA", "5120.5")],
    )
    async def test_a_bond_is_priced_per_unit_of_face_value_and_a_share_as_quoted(self, ticker, unit_price):
        [(_day, price, _currency)] = await price_providers.fetch_data912(ticker)

        assert price == Decimal(unit_price)


class TestData912DatesAReadingByTheArgentineTradingDay:
    @pytest.mark.parametrize(
        ("now", "expected"),
        [
            (datetime(2026, 12, 23, 22, 0, tzinfo=UTC), date(2026, 12, 23)),
            # 01:30 UTC on Thursday is still Wednesday evening in Argentina.
            (datetime(2026, 12, 24, 1, 30, tzinfo=UTC), date(2026, 12, 23)),
            # Saturday and Sunday still show Friday's close.
            (datetime(2026, 12, 19, 22, 0, tzinfo=UTC), date(2026, 12, 18)),
            (datetime(2026, 12, 20, 22, 0, tzinfo=UTC), date(2026, 12, 18)),
            (datetime(2026, 12, 21, 22, 0, tzinfo=UTC), date(2026, 12, 21)),
        ],
    )
    def test_the_day_a_reading_is_stored_under(self, now, expected):
        assert price_providers._data912_quote_date(now) == expected

    @pytest.mark.asyncio
    async def test_a_fetched_row_carries_that_day(self, monkeypatch):
        class _Saturday(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 12, 19, 22, 0, tzinfo=UTC)

        monkeypatch.setattr(price_providers, "datetime", _Saturday)
        monkeypatch.setattr(price_providers, "_data912_quotes", {"AL30": Data912Quote(Decimal("885.5"), "ARS")})

        assert await price_providers.fetch_data912("AL30.BA") == [(date(2026, 12, 18), Decimal("885.5"), "ARS")]


# A bond asked for by date: its history for a past day, the live board for the current trading day.
class TestABondPriceOnADate:
    @pytest.fixture(autouse=True)
    def _data912(self, monkeypatch):
        class _Wednesday(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 12, 23, 15, 0, tzinfo=UTC)

        answers = {
            "arg_bonds": [{"symbol": "AL30", "c": 88300}, {"symbol": "T15E7", "c": 159.18}],
            "AL30": [
                {"date": "2021-11-03", "c": 6407},
                {"date": "2021-11-04", "c": 6.45},
                {"date": "2021-11-05", "c": 6498},
                {"date": "2023-03-08", "c": 7600},
                {"date": "2023-03-09", "c": 4700},
                {"date": "2023-03-10", "c": 7700},
                {"date": "2026-12-21", "c": 88460},
                {"date": "2026-12-22", "c": 88370},
                {"date": "2026-12-23", "c": 1},
            ],
            "AL30D": [
                {"date": "2023-08-02", "c": 31.26},
                {"date": "2023-08-03", "c": 26.45},
                {"date": "2023-08-04", "c": 31.59},
                {"date": "2026-12-21", "c": 52.95},
                {"date": "2026-12-22", "c": 53.1},
            ],
            "GD30D": [
                {"date": "2023-11-21", "c": 34.28},
                {"date": "2023-11-22", "c": 30.01},
                {"date": "2023-11-23", "c": 37.25},
            ],
            "BA37D": [
                {"date": "2023-11-21", "c": 36000},
                {"date": "2023-11-22", "c": 38000},
                {"date": "2023-11-23", "c": 40840},
                {"date": "2026-12-18", "c": 109000},
                {"date": "2026-12-21", "c": 109690},
                {"date": "2026-12-22", "c": 109.69},
            ],
            "T15E7": {"Error": "no such ticker"},
        }
        monkeypatch.setattr(price_providers, "datetime", _Wednesday)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _boards_client(answers))
        # Quotes a refresh cached on an earlier day, which must not be stored as today's.
        monkeypatch.setattr(price_providers, "_data912_quotes", {"AL30": Data912Quote(Decimal("1"), "ARS")})

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("ticker", "day", "price", "currency"),
        [
            ("AL30.BA", date(2026, 12, 22), "883.7", "ARS"),
            ("AL30D.BA", date(2026, 12, 22), "0.531", "USD"),
            ("AL30.BA", date(2021, 11, 3), "64.07", "ARS"),
            ("GD30D.BA", date(2023, 11, 21), "0.3428", "USD"),
            ("BA37D.BA", date(2023, 11, 22), "380", "ARS"),  # The day GD30D is wrong is right for the rest.
            ("BA37D.BA", date(2026, 12, 21), "1096.9", "ARS"),  # Its newest close is a misprint that reads as dollars.
            ("AL30.BA", date(2026, 12, 23), "883", "ARS"),  # Today, from the board and not the cache.
            ("T15E7.BA", date(2026, 12, 23), "1.5918", "ARS"),  # Not in the history, but on the board.
        ],
    )
    async def test_the_price_of_that_day(self, ticker, day, price, currency):
        assert await price_providers.fetch_data912_bond(ticker, day, day) == [(day, Decimal(price), currency)]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("ticker", "day"),
        [
            ("AL30.BA", date(2021, 11, 4)),  # A misprint, a thousand times low.
            ("AL30.BA", date(2023, 3, 9)),  # One that is only a third low.
            ("GD30D.BA", date(2023, 11, 22)),  # Wrong for this bond alone.
            ("AL30D.BA", date(2023, 8, 3)),  # The day data912 has wrong for most listings.
            ("AL30.BA", date(2026, 12, 20)),  # A Sunday.
            ("AL30.BA", date(2026, 12, 24)),  # Tomorrow.
            ("T15E7.BA", date(2026, 12, 22)),
        ],
    )
    async def test_no_price_rather_than_a_wrong_one(self, ticker, day):
        assert await price_providers.fetch_data912_bond(ticker, day, day) == []

    @pytest.mark.asyncio
    async def test_a_range_up_to_today_takes_today_from_the_board(self):
        found = await price_providers.fetch_data912_bond("AL30.BA", date(2026, 12, 22), date(2026, 12, 23))

        assert found == [(date(2026, 12, 22), Decimal("883.7"), "ARS"), (date(2026, 12, 23), Decimal("883"), "ARS")]

    @pytest.mark.asyncio
    async def test_a_real_change_of_level_is_kept(self, monkeypatch):
        rows = [{"date": f"2026-12-{day}", "c": close} for day, close in ((14, 100), (15, 101), (16, 9000), (17, 9100))]
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _boards_client({"AL30": rows}))

        found = await price_providers.fetch_data912_bond("AL30.BA", date(2026, 12, 14), date(2026, 12, 17))

        assert [price for _day, price, _currency in found] == [Decimal("1"), Decimal("1.01"), Decimal("90"), Decimal("91")]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("day", [date(2026, 12, 22), date(2026, 12, 23)])
    async def test_an_answer_of_another_shape_is_an_outage(self, monkeypatch, day):
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _boards_client({"arg_bonds": {"Error": "x"}, "AL30": [{"date": None, "c": 1}]}))

        with pytest.raises(PriceProviderUnavailable):
            await price_providers.fetch_data912_bond("AL30.BA", day, day)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("day", [date(2026, 12, 22), date(2026, 12, 23)])
    async def test_an_outage_is_reported_as_one(self, monkeypatch, day):
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(status=502))

        with pytest.raises(PriceProviderUnavailable):
            await price_providers.fetch_data912_bond("AL30.BA", day, day)


class TestComafiSkipsANonFiniteRatioAlone:
    @pytest.mark.asyncio
    async def test_a_NaN_or_Infinity_ratio_costs_its_own_row_and_not_the_sheet(self, monkeypatch):
        # A NaN Decimal raises when compared to zero, and that comparison sat outside the per-row try, so
        # one such cell dropped every Comafi ratio for the cycle (the CAFCI case #274 fixed).
        import io

        from openpyxl import Workbook

        workbook = Workbook()
        sheet = workbook.active
        sheet.append(["LISTA TOTAL DE CEDEARS AL 13.03.2025"])
        sheet.append(["Programa", "Identificación Mercado", "Ratio Cedear / Acción ó ADR"])
        sheet.append(["Apple Inc.", "AAPL", "20:1"])
        sheet.append(["Broken Co", "NANR", "NaN"])
        sheet.append(["Broken Co", "NANS", "nan:1"])
        sheet.append(["Broken Co", "INFR", "Infinity"])
        sheet.append(["Ambev S.A.", "ABEV", "1:3"])
        buffer = io.BytesIO()
        workbook.save(buffer)
        monkeypatch.setattr(price_providers.httpx, "AsyncClient", _fake_client(raw_body=buffer.getvalue()))

        result = await price_providers.fetch_comafi_ratios()

        assert result.ratios == [("AAPL.BA", "AAPL", Decimal(20)), ("ABEV.BA", "ABEV", Decimal(1) / Decimal(3))]
        assert result.source_date == date(2025, 3, 13)
