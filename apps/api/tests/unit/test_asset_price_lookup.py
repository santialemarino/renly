from datetime import date
from decimal import Decimal

import pytest

from app.domain.currency import RatePoint
from app.models.asset_price import AssetPrice
from app.models.exchange_rate import ExchangeRatePair
from app.models.investment import InvestmentCategory
from app.services import asset_price_service
from app.utils.metrics import RateLookup

_DAY = date(2026, 12, 23)


class TestAConvertedUnitPriceKeepsItsPrecision:
    # A bond is priced per unit of face value, so in dollars it is often under a cent. The snapshot form
    # multiplies the converted price by the quantity: rounded to cents, AL30 would value 0.7% low, TX28 14%
    # high, and T15E7 at nothing. MEP 1,659.5, quotes of 2026-12-25 divided by 100.
    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("ticker", "pesos", "dollars"),
        [("AL30.BA", "885.5", "0.533594"), ("TX28.BA", "14.56", "0.008774"), ("T15E7.BA", "1.5918", "0.000959")],
    )
    async def test_a_peso_bond_converted_to_dollars(self, monkeypatch, ticker, pesos, dollars):
        async def stored(session, ticker, price_date):
            return AssetPrice(ticker=ticker, date=_DAY, price=Decimal(pesos), currency="ARS", source="data912")

        async def lookup(session, user_id, investment_id):
            return RateLookup("mep", {ExchangeRatePair.USD_ARS_MEP: [RatePoint(_DAY, Decimal("1659.5"))]})

        monkeypatch.setattr(asset_price_service.asset_price_repository, "get_by_ticker_and_date", stored)
        monkeypatch.setattr(asset_price_service, "_conversion_lookup", lookup)

        result = await asset_price_service.lookup_price(None, 1, ticker, InvestmentCategory.government_bonds, _DAY, "USD")

        assert (result.converted_price, result.converted_currency) == (Decimal(dollars), "USD")
