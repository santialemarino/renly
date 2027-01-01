from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import get_session
from app.deps.auth import get_current_user
from app.main import create_app
from app.models.user import User, UserPlan
from app.rate_limit import limiter
from app.services import asset_price_service

# Two routes call an outside price provider for whoever asks, so each has its own limit per user instead of
# the API-wide hundred a minute: POST /asset-prices/refresh, once per ticker held, ten an hour; and GET
# /asset-prices/{ticker}/lookup, once per date not stored yet, thirty a minute and three hundred an hour.


# The limiter's counts are shared in memory; each test starts from zero.
@pytest.fixture(autouse=True)
def _reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


def _client() -> TestClient:
    app = create_app(Settings(database_url="postgresql+asyncpg://u:p@localhost:5432/renly", jwt_secret="x" * 32))

    async def _session():
        yield AsyncMock()

    user = User(id=1, name="Santi", email="u@test", password_hash="x", session_epoch=0, plan=UserPlan.free)
    app.dependency_overrides[get_session] = _session
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app, raise_server_exceptions=False)


def test_an_eleventh_refresh_in_an_hour_is_refused_before_any_provider_is_called(monkeypatch):
    refresh = AsyncMock(return_value=3)
    monkeypatch.setattr(asset_price_service, "refresh_user_prices", refresh)
    client = _client()

    responses = [client.post("/asset-prices/refresh") for _ in range(11)]

    assert [response.status_code for response in responses] == [202] * 10 + [429]
    assert responses[0].json() == {"prices_stored": 3}
    assert responses[-1].json()["code"] == "rate_limited"
    assert int(responses[-1].headers["Retry-After"]) > 60
    assert refresh.await_count == 10


def test_a_lookup_past_thirty_in_a_minute_is_refused_before_any_provider_is_called(monkeypatch):
    lookup = AsyncMock(return_value=None)
    monkeypatch.setattr(asset_price_service, "lookup_price", lookup)
    client = _client()

    responses = [client.get("/asset-prices/AAPL/lookup", params={"date": "2026-03-02", "category": "stocks"}) for _ in range(31)]

    assert [response.status_code for response in responses] == [200] * 30 + [429]
    assert responses[-1].json()["code"] == "rate_limited"
    assert 0 < int(responses[-1].headers["Retry-After"]) <= 60
    assert lookup.await_count == 30
