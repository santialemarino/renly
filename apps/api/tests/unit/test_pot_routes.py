# Route-level contracts that live in the ROUTER rather than in a service, and that therefore no
# service test can protect.
#
# The one that matters most is which SESSION each endpoint is handed. Creating a pot writes the very
# permission row its own RLS policy reads, so it needs the privileged session; rewiring it to
# SessionDep would leave every service test green while the endpoint 500s against a real database.
# The counterweight matters just as much: a plain read must STAY on the request session, or the
# perimeter widens one endpoint at a time and RLS quietly stops being the thing enforcing visibility.

from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import get_admin_session, get_auth_session, get_session
from app.deps.auth import get_current_user
from app.main import create_app
from app.models.user import User
from app.schemas.pot import PotCreate, PotUpdate
from app.services import pot_ownership_service, pot_service

USER = User(id=1, name="Santi", email="u@test", password_hash="x", session_epoch=0)

_POT_JSON = {
    "id": 5,
    "group_id": 10,
    "name": None,
    "base_currency": "USD",
    "snapshot_cadence": "monthly",
    "visibility": "members",
    "dollar_rate": "mep",
    "dollar_rate_proposal": None,
    "can_change_dollar_rate": True,
    "is_default": True,
    "nav": None,
    "valued_as_of": None,
    "is_stale": False,
    "unit_price": None,
    "total_units": "0",
    "my_percentage": "0",
    "can_write": True,
    "shares": [],
    "permissions": [],
    "created_at": "2026-08-25T00:00:00",
    "updated_at": "2026-08-25T00:00:00",
}


# What the dollar-rate routes answer: the rate surface alone.
_RATE_JSON = {
    "pot_id": 5,
    "name": None,
    "group_id": 10,
    "group_name": "Casa",
    "dollar_rate": "mep",
    "dollar_rate_proposal": None,
    "can_change_dollar_rate": True,
}


# What each stubbed service returns, for the endpoints whose response model is not a single pot.
_STUB_RETURNS = {
    "list_pots": [],
    "list_holdings": {"investments": [], "accounts": []},
    "list_contributable_holdings": {"investments": [], "accounts": []},
    "get_value_series": {"interval": "monthly", "points": []},
}


# Builds the real app with the DB and auth dependencies faked, so a request exercises the router's
# own wiring. `sessions` records which override each endpoint actually resolved.
def _client(sessions: dict) -> TestClient:
    app = create_app(Settings(database_url="postgresql+asyncpg://u:p@localhost:5432/renly", jwt_secret="x" * 32))

    async def _request_session():
        sessions["kind"] = "request"
        yield AsyncMock()

    async def _admin_session():
        sessions["kind"] = "privileged"
        yield AsyncMock()

    app.dependency_overrides[get_session] = _request_session
    app.dependency_overrides[get_admin_session] = _admin_session
    app.dependency_overrides[get_auth_session] = _admin_session
    app.dependency_overrides[get_current_user] = lambda: USER
    return TestClient(app, raise_server_exceptions=False)


class TestSessionWiring:
    @pytest.mark.asyncio
    async def test_creating_a_pot_is_handed_the_privileged_session(self, monkeypatch):
        # The bootstrap: the pot's first permission row is what app_can_view_pot reads, so the insert
        # cannot satisfy its own predicate.
        sessions: dict = {}
        monkeypatch.setattr(pot_service, "create_pot", AsyncMock(return_value=_POT_JSON))
        response = _client(sessions).post("/pots", json={"group_id": 10, "base_currency": "USD"})
        assert response.status_code == 201
        assert sessions["kind"] == "privileged"

    # The dollar rate is the owners' say, and an owner can be hidden from the pot they own — exactly who
    # the pot's row policies refuse. So its four routes take the privileged session and the service
    # states the rule itself: a member who may see the pot or owns part of it.
    @pytest.mark.parametrize(
        ("method", "path", "body"),
        [
            ("get", "/pots/5/dollar-rate", None),
            ("post", "/pots/5/dollar-rate", {"dollar_rate": "blue"}),
            ("post", "/pots/5/dollar-rate/agree", None),
            ("delete", "/pots/5/dollar-rate", None),
        ],
    )
    @pytest.mark.asyncio
    async def test_the_dollar_rate_routes_take_the_privileged_session(self, monkeypatch, method, path, body):
        sessions: dict = {}
        for name in ("get_dollar_rate", "propose_dollar_rate", "agree_dollar_rate", "withdraw_dollar_rate"):
            monkeypatch.setattr(pot_service, name, AsyncMock(return_value=_RATE_JSON))
        response = getattr(_client(sessions), method)(path, **({"json": body} if body is not None else {}))
        assert response.status_code == 200
        assert sessions["kind"] == "privileged"

    @pytest.mark.parametrize(
        ("method", "path", "body"),
        [
            ("get", "/pots", None),
            ("get", "/pots/5", None),
            ("get", "/pots/5/series", None),
            ("put", "/pots/5", {"name": "Casa"}),
            ("delete", "/pots/5", None),
            ("put", "/pots/5/permissions/100", {"can_view": True, "can_write": False}),
            ("delete", "/pots/5/permissions/100", None),
            ("get", "/pots/5/holdings", None),
            ("get", "/pots/5/holdings/contributable", None),
            ("post", "/pots/5/holdings", {"investment_ids": [1]}),
            ("post", "/pots/5/holdings/remove", {"investment_ids": [1]}),
        ],
    )
    @pytest.mark.asyncio
    async def test_every_other_pot_endpoint_stays_on_the_request_session(self, monkeypatch, method, path, body):
        # The counterweight to the test above. Without it, "use the privileged session" spreads.
        sessions: dict = {}
        for name in (
            "list_pots",
            "get_pot",
            "get_value_series",
            "list_holdings",
            "list_contributable_holdings",
            "update_pot",
            "delete_pot",
            "set_permission",
            "clear_permission",
            "move_holdings",
        ):
            monkeypatch.setattr(pot_service, name, AsyncMock(return_value=_STUB_RETURNS.get(name, _POT_JSON)))
        response = getattr(_client(sessions), method)(path, **({"json": body} if body is not None else {}))
        assert response.status_code in (200, 204)
        assert sessions["kind"] == "request"

    # A change that hid the pot from its own author is saved, with no pot to answer with; any other answers
    # with the pot.
    @pytest.mark.parametrize(
        ("name", "method", "path", "body"),
        [
            ("update_pot", "put", "/pots/5", {"visibility": "owners"}),
            ("set_permission", "put", "/pots/5/permissions/100", {"can_view": False, "can_write": False}),
            ("clear_permission", "delete", "/pots/5/permissions/100", None),
        ],
    )
    @pytest.mark.asyncio
    async def test_a_change_that_hid_the_pot_from_the_caller_answers_with_no_content(self, monkeypatch, name, method, path, body):
        client = _client({})
        for answer, status_code in ((None, 204), (_POT_JSON, 200)):
            monkeypatch.setattr(pot_service, name, AsyncMock(return_value=answer))
            response = getattr(client, method)(path, **({"json": body} if body is not None else {}))
            assert response.status_code == status_code
            assert (response.content == b"") == (answer is None)
        documented = client.app.openapi()["paths"][path.replace("/5", "/{pot_id}").replace("/100", "/{member_id}")][method]["responses"]
        assert {"200", "204"} <= set(documented) and "content" not in documented["204"]

    @pytest.mark.parametrize(
        ("path", "body"),
        [
            ("/pots/5/ownership/opening", {"date": "2026-01-01", "value": "100.00", "shares": {"100": "100"}}),
            ("/pots/5/ownership/movements", {"type": "contribution", "date": "2026-06-01", "member_id": 100, "amount": "5.00"}),
            ("/pots/5/ownership/reagreements", {"date": "2026-06-01", "from_member_id": 100, "to_member_id": 101, "percentage": "10"}),
            ("/pots/5/holdings/contribute", {"investment_id": 12}),
        ],
    )
    @pytest.mark.asyncio
    async def test_every_ledger_write_stays_on_the_request_session(self, monkeypatch, path, body):
        # These are gated by app_can_write_pot at the DATABASE, which only happens on the request
        # session. Handing one the privileged session would bypass the policy entirely.
        sessions: dict = {}
        event = {
            "id": 1,
            "pot_id": 5,
            "type": "contribution",
            "date": "2026-06-01",
            "member_id": 100,
            "member_name": "Santi",
            "units": "1",
            "unit_price": "1",
            "can_confirm": False,
            "can_unconfirm": False,
            "can_delete": True,
            "created_at": "2026-08-25T00:00:00",
        }
        monkeypatch.setattr(pot_ownership_service, "record_opening", AsyncMock(return_value=[event]))
        monkeypatch.setattr(pot_ownership_service, "record_movement", AsyncMock(return_value=event))
        monkeypatch.setattr(pot_ownership_service, "record_reagreement", AsyncMock(return_value=event))
        monkeypatch.setattr(pot_ownership_service, "contribute_holding", AsyncMock(return_value=event))
        response = _client(sessions).post(path, json=body)
        assert response.status_code == 201
        assert sessions["kind"] == "request"


# The confirmation's two routes. Its own class rather than a line on the ledger-write enumeration above,
# because it differs from every write there in three ways at once: it answers 200 rather than 201, it is
# the ledger's only UPDATE, and the two directions share a path and differ only by METHOD — which is
# exactly the pairing a copy-paste gets wrong, by wiring both verbs to the same service function.
class TestTheConfirmationRoutes:
    _EVENT = {
        "id": 1,
        "pot_id": 5,
        "type": "reagreement",
        "date": "2026-06-01",
        "member_id": 100,
        "member_name": "Santi",
        "counterparty_member_id": 101,
        "counterparty_name": "Ana",
        "units": "-2",
        "unit_price": "1.100000",
        "confirmed_at": "2026-09-08T00:00:00",
        "can_confirm": False,
        "can_unconfirm": True,
        "can_delete": False,
        "created_at": "2026-08-28T00:00:00",
    }

    @pytest.mark.asyncio
    async def test_each_verb_reaches_its_own_service_function(self, monkeypatch):
        confirm = AsyncMock(return_value=self._EVENT)
        unconfirm = AsyncMock(return_value={**self._EVENT, "confirmed_at": None, "can_confirm": True, "can_unconfirm": False})
        monkeypatch.setattr(pot_ownership_service, "confirm_event", confirm)
        monkeypatch.setattr(pot_ownership_service, "unconfirm_event", unconfirm)

        assert _client({}).post("/pots/5/ownership/7/confirm").status_code == 200
        confirm.assert_awaited_once()
        unconfirm.assert_not_awaited()
        # And the pot and event ids arrive from the path, in that order — swapping them would confirm
        # an entry in a pot the caller named as an event.
        assert confirm.await_args.args[1:3] == (5, 7)

        assert _client({}).delete("/pots/5/ownership/7/confirm").status_code == 200
        unconfirm.assert_awaited_once()

    @pytest.mark.asyncio
    async def test_the_confirmation_stays_on_the_request_session(self, monkeypatch):
        # The confirm's rule is enforced by an RLS policy, which only applies on the request session —
        # the privileged one would bypass it and let a pot's writer confirm their own act.
        for verb in ("post", "delete"):
            sessions: dict = {}
            monkeypatch.setattr(pot_ownership_service, "confirm_event", AsyncMock(return_value=self._EVENT))
            monkeypatch.setattr(pot_ownership_service, "unconfirm_event", AsyncMock(return_value=self._EVENT))
            assert getattr(_client(sessions), verb)("/pots/5/ownership/7/confirm").status_code == 200
            assert sessions["kind"] == "request", verb

    @pytest.mark.asyncio
    async def test_the_response_carries_the_timestamp_and_the_three_permission_flags(self, monkeypatch):
        # The surface renders these as given, so a field dropped from the response model is a badge that
        # never shows and an action that never appears.
        monkeypatch.setattr(pot_ownership_service, "confirm_event", AsyncMock(return_value=self._EVENT))
        body = _client({}).post("/pots/5/ownership/7/confirm").json()
        assert body["confirmed_at"] == "2026-09-08T00:00:00"
        assert (body["can_confirm"], body["can_unconfirm"], body["can_delete"]) == (False, True, False)


class TestRequestContract:
    @pytest.mark.asyncio
    async def test_a_pot_cannot_be_created_in_an_unsupported_currency(self, monkeypatch):
        monkeypatch.setattr(pot_service, "create_pot", AsyncMock(return_value=_POT_JSON))
        response = _client({}).post("/pots", json={"group_id": 10, "base_currency": "XYZ"})
        assert response.status_code == 422

    @pytest.mark.asyncio
    async def test_the_base_currency_cannot_be_changed_after_creation(self, monkeypatch):
        # It is the unit of every figure already in the ledger, so changing it would restate every
        # past event at a rate nobody chose. The guarantee lives in the SCHEMA — the field simply does
        # not exist on the update body — so that is what is asserted. Checking the service call
        # arguments instead would be a tautology: the router names its two keywords explicitly, so
        # base_currency could be added to the schema and the assertion would still pass.
        assert "base_currency" not in PotUpdate.model_fields
        assert "base_currency" in PotCreate.model_fields

        update = AsyncMock(return_value=_POT_JSON)
        monkeypatch.setattr(pot_service, "update_pot", update)
        response = _client({}).put("/pots/5", json={"name": "Casa", "base_currency": "ARS"})
        assert response.status_code == 200

    @pytest.mark.asyncio
    async def test_the_dollar_rate_changes_only_by_proposal(self, monkeypatch):
        # Changing it takes every owner's agreement, so the settings update cannot carry it — the field
        # does not exist there, and a proposal accepts only one of the three rates.
        assert "dollar_rate" not in PotUpdate.model_fields
        propose = AsyncMock(return_value=_RATE_JSON)
        monkeypatch.setattr(pot_service, "propose_dollar_rate", propose)
        assert _client({}).post("/pots/5/dollar-rate", json={"dollar_rate": "tarjeta"}).status_code == 422
        response = _client({}).post("/pots/5/dollar-rate", json={"dollar_rate": "blue"})
        assert response.status_code == 200
        assert propose.await_args.kwargs["dollar_rate"] == "blue"

    def test_a_new_pot_names_no_rate_unless_told_otherwise(self):
        # None rather than a fixed rate, so the service starts the pot on its group's rate: a body
        # default of mep would pin every pot an API client creates to mep whatever its group settles at.
        assert PotCreate(group_id=1, base_currency="USD").dollar_rate is None


# A contribution names exactly ONE holding, and the boundary is what enforces it.
#
# Here rather than only in the service, because the service is written to a resolved holding: it asks
# require_contributable_holding for one and never sees the pair. Neither id would resolve nothing and
# both would resolve whichever the resolver happened to check first — moving a holding the caller never
# saw named, with a ledger entry describing the other.
class TestOneHoldingPerContribution:
    _EVENT = {
        "id": 1,
        "pot_id": 5,
        "type": "contribution",
        "date": "2026-06-01",
        "member_id": 100,
        "member_name": "Santi",
        "units": "50",
        "unit_price": "1.100000",
        "can_confirm": False,
        "can_unconfirm": False,
        "can_delete": True,
        "created_at": "2026-09-07T00:00:00",
    }

    @pytest.mark.parametrize(
        ("body", "why"),
        [
            ({}, "neither id names anything to contribute"),
            ({"investment_id": 12, "account_id": 7}, "both ids name two things for one entry"),
        ],
    )
    @pytest.mark.asyncio
    async def test_a_body_that_does_not_name_exactly_one_holding_is_refused(self, monkeypatch, body, why):
        contribute = AsyncMock(return_value=self._EVENT)
        monkeypatch.setattr(pot_ownership_service, "contribute_holding", contribute)
        response = _client({}).post("/pots/5/holdings/contribute", json=body)
        assert response.status_code == 422, why
        contribute.assert_not_awaited()

    @pytest.mark.parametrize(("field", "value"), [("investment_id", 12), ("account_id", 7)])
    @pytest.mark.asyncio
    async def test_either_id_alone_reaches_the_service_with_the_other_left_null(self, monkeypatch, field, value):
        contribute = AsyncMock(return_value=self._EVENT)
        monkeypatch.setattr(pot_ownership_service, "contribute_holding", contribute)
        response = _client({}).post("/pots/5/holdings/contribute", json={field: value})
        assert response.status_code == 201
        assert contribute.await_args.kwargs[field] == value
        other = "account_id" if field == "investment_id" else "investment_id"
        assert contribute.await_args.kwargs[other] is None


# How the request body's "the whole share" is stated, and what the router hands the service.
#
# Worth being here rather than only in the service tests: the service takes ONE nullable percentage
# where None means the whole stake, and the router is the only place that translates the body's pair
# into it. A wrong translation is a full buy-out silently becoming a percentage move, or the reverse —
# and every service test would stay green.
class TestWholeShare:
    _EVENT = {
        "id": 1,
        "pot_id": 5,
        "type": "reagreement",
        "date": "2026-06-01",
        "member_id": 100,
        "member_name": "Santi",
        "units": "-2",
        "unit_price": "33.333333",
        "can_confirm": False,
        "can_unconfirm": False,
        "can_delete": True,
        "created_at": "2026-08-28T00:00:00",
    }

    @pytest.mark.asyncio
    async def test_a_whole_stake_reaches_the_service_as_a_null_percentage(self, monkeypatch):
        record = AsyncMock(return_value=self._EVENT)
        monkeypatch.setattr(pot_ownership_service, "record_reagreement", record)
        response = _client({}).post(
            "/pots/5/ownership/reagreements",
            json={"date": "2026-06-01", "from_member_id": 100, "to_member_id": 101, "whole_share": True},
        )
        assert response.status_code == 201
        assert record.await_args.kwargs["percentage"] is None

    @pytest.mark.asyncio
    async def test_a_stated_percentage_reaches_the_service_unchanged(self, monkeypatch):
        record = AsyncMock(return_value=self._EVENT)
        monkeypatch.setattr(pot_ownership_service, "record_reagreement", record)
        response = _client({}).post(
            "/pots/5/ownership/reagreements",
            json={"date": "2026-06-01", "from_member_id": 100, "to_member_id": 101, "percentage": "10"},
        )
        assert response.status_code == 201
        assert record.await_args.kwargs["percentage"] == Decimal("10")

    @pytest.mark.parametrize(
        ("body", "why"),
        [
            ({"percentage": "10", "whole_share": True}, "two answers to one question"),
            ({}, "no answer at all"),
        ],
    )
    @pytest.mark.asyncio
    async def test_a_reagreement_states_the_share_exactly_once(self, monkeypatch, body, why):
        # Both refused at the request boundary, so the service never sees a body it would have to
        # guess about. Silently preferring one would discard a figure the caller typed.
        record = AsyncMock(return_value=self._EVENT)
        monkeypatch.setattr(pot_ownership_service, "record_reagreement", record)
        response = _client({}).post(
            "/pots/5/ownership/reagreements",
            json={"date": "2026-06-01", "from_member_id": 100, "to_member_id": 101, **body},
        )
        assert response.status_code == 422, why
        record.assert_not_awaited()

    @pytest.mark.parametrize("type", ["contribution", "opening", "reagreement"])
    @pytest.mark.asyncio
    async def test_only_a_withdrawal_can_take_a_whole_share(self, monkeypatch, type):
        # A contribution issues units FROM money, so there is no share to take the whole of. Refused
        # in the schema rather than as a coded refusal: it is a malformed body, not a rule about this
        # pot, and nothing in the app can produce it.
        record = AsyncMock(return_value=self._EVENT)
        monkeypatch.setattr(pot_ownership_service, "record_movement", record)
        response = _client({}).post(
            "/pots/5/ownership/movements",
            json={"type": type, "date": "2026-06-01", "member_id": 100, "amount": "5.00", "whole_share": True},
        )
        assert response.status_code == 422
        record.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_a_withdrawal_may_take_a_whole_share(self, monkeypatch):
        record = AsyncMock(return_value=self._EVENT)
        monkeypatch.setattr(pot_ownership_service, "record_movement", record)
        response = _client({}).post(
            "/pots/5/ownership/movements",
            json={"type": "withdrawal", "date": "2026-06-01", "member_id": 100, "amount": "5.00", "whole_share": True},
        )
        assert response.status_code == 201
        assert record.await_args.kwargs["whole_share"] is True
