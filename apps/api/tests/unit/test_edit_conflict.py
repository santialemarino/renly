import re
from datetime import UTC, date, datetime
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import get_admin_session, get_auth_session, get_session
from app.deps.auth import get_current_user
from app.domain import EditConflictError, ensure_not_edited_since
from app.main import create_app
from app.models.installment import Installment
from app.models.payment_obligation import PaymentObligation
from app.models.subscription import Subscription
from app.models.user import User
from app.rate_limit import limiter
from app.services import installment_service, payment_obligation_service, subscription_service
from tests.unit.plan_lock_stub import stub_plan_locks

USER = User(id=1, email="a@b.c", name="A", password_hash="x")
STORED = datetime(2026, 3, 1, 10, 0, 0, 123456, tzinfo=UTC)


class TestEnsureNotEditedSince:
    def test_the_stored_version_passes(self):
        ensure_not_edited_since(STORED, STORED)

    def test_no_version_passes(self):
        ensure_not_edited_since(STORED, None)

    # A row can carry an EARLIER time than the version an edit started from: the database stamps it with
    # the start of its transaction. Either side of the stored one is a different version.
    @pytest.mark.parametrize("microsecond", [123455, 123457])
    def test_any_other_version_is_refused(self, microsecond):
        with pytest.raises(EditConflictError):
            ensure_not_edited_since(STORED, STORED.replace(microsecond=microsecond))

    def test_a_time_without_an_offset_is_utc(self):
        ensure_not_edited_since(STORED, STORED.replace(tzinfo=None))
        ensure_not_edited_since(STORED.replace(tzinfo=None), STORED)


_COMMON = {"id": 7, "user_id": 1, "name": "Before", "currency": "ARS", "created_at": STORED, "updated_at": STORED}
_ROUTES = [
    (
        "/subscriptions",
        subscription_service.subscription_repository,
        Subscription(**_COMMON, amount=Decimal("10"), billing_cycle="monthly", next_billing_date=date(2026, 3, 10), anchor_day=10),
    ),
    (
        "/installments",
        installment_service.installment_repository,
        Installment(
            **_COMMON,
            total_amount=Decimal("120"),
            installment_amount=Decimal("10"),
            installments_count=12,
            current_installment=1,
            start_date=date(2026, 3, 10),
        ),
    ),
    (
        "/payment-obligations",
        payment_obligation_service.payment_obligation_repository,
        PaymentObligation(**_COMMON, amount=Decimal("10"), next_due_date=date(2026, 3, 10), anchor_day=10, recurrence="monthly"),
    ),
]


# Driven over HTTP, so what is pinned is the round trip a client makes: read `updated_at` from one answer
# and send the same text back.
@pytest.mark.parametrize(("path", "repository", "stored"), _ROUTES, ids=[route[0] for route in _ROUTES])
class TestTheEditRoutes:
    @pytest.fixture
    def client(self, monkeypatch, repository, stored):
        limiter.reset()
        stub_plan_locks(monkeypatch)
        monkeypatch.setattr(repository, "get_by_id", AsyncMock(return_value=stored.model_copy()))
        app = create_app(Settings(database_url="postgresql+asyncpg://u:p@localhost:5432/renly", jwt_secret="x" * 32))

        async def session():
            yield AsyncMock()

        for dependency in (get_session, get_admin_session, get_auth_session):
            app.dependency_overrides[dependency] = session
        app.dependency_overrides[get_current_user] = lambda: USER
        yield TestClient(app)
        limiter.reset()

    def test_the_version_just_read_is_accepted(self, client, path):
        version = client.put(f"{path}/7", json={"name": "First"}).json()["updated_at"]
        assert re.search(r"\.123456", version)
        response = client.put(f"{path}/7", json={"name": "Second", "expected_updated_at": version})
        assert (response.status_code, response.json()["name"]) == (200, "Second")

    def test_an_older_version_answers_409_with_its_code(self, client, path):
        response = client.put(f"{path}/7", json={"name": "Second", "expected_updated_at": "2026-03-01T10:00:00.123455Z"})
        assert (response.status_code, response.json()["code"]) == (409, "edit_conflict")

    @pytest.mark.parametrize("body", [{"name": "Second"}, {"name": "Second", "expected_updated_at": None}])
    def test_a_client_that_sends_no_version_is_unaffected(self, client, path, body):
        response = client.put(f"{path}/7", json=body)
        assert (response.status_code, response.json()["name"]) == (200, "Second")
