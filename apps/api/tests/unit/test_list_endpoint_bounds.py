# SEC-11: every list endpoint this API serves is bounded, and this is the test that says so once
# instead of once per endpoint.
#
# The recurring defect in this codebase is not arithmetic. It is that N places each independently
# enumerate the same set, a member is added, and only some of them learn about it — seven instances so
# far across the shared-money initiative. "Which endpoints return a list" is exactly that shape: a new
# list endpoint is written, nobody thinks about its row count, and it ships unbounded. So the set is
# not restated here, it is READ OFF THE MOUNTED ROUTER, and every comparison is a set difference.
#
# Three properties make this catch the CLASS rather than one instance of it:
#
# * The population comes from `app.routes` — the real FastAPI app with the real routers — and a route
#   counts as a list read if its response model IS a list or CARRIES an `items` field, or if its body is
#   OPAQUE (a bare dict, `Any`, or no model at all), because then nothing here can tell whether it holds
#   a list, and an endpoint must not escape the check by being annotated loosely. Neither test reads a
#   name, so a new endpoint cannot avoid the check by being called something else.
# * Every endpoint must land in exactly one of three buckets, and the buckets are compared against the
#   router both ways. An unclassified endpoint fails; a classified endpoint that no longer exists fails
#   too, so the lists cannot rot into a description of a router that has moved on.
# * BOUNDED — the bucket for "neither paginated nor capped" — is a dict of endpoint to REASON, so
#   adding one costs writing down why. That is the bucket a defect would hide in, and the cost of
#   entering it is the only thing standing between it and a dumping ground.

from types import UnionType
from typing import Any, Union, get_args, get_origin
from unittest.mock import AsyncMock

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.config import Settings
from app.db import get_admin_session, get_auth_session, get_session
from app.deps.api_key_auth import get_jwt_or_api_key_user
from app.deps.auth import get_current_user
from app.main import app, create_app
from app.models.user import User
from app.schemas.pagination import PaginatedResponse
from app.utils.pagination import DEFAULT_PAGE_SIZE, MAX_LIST_ROWS, MAX_PAGE, MAX_PAGE_SIZE

USER = User(id=1, name="Tester", email="t@example.com", password_hash="h", is_admin=True)


# Endpoints that serve a page: the caller asks for one and is told the total, so nothing is unreachable.
# Read as a set of (method, path) so two verbs on one path stay distinguishable.
PAGINATED = {
    ("GET", "/accounts/{account_id}/movements"),
    ("GET", "/accounts/{account_id}/reconciliations"),
    ("GET", "/admin/invites"),
    ("GET", "/asset-prices/{ticker}"),
    ("GET", "/credit-cards/{card_id}/reconciliations"),
    ("GET", "/credit-cards/{card_id}/settlements"),
    ("GET", "/expenses"),
    ("GET", "/feedback"),
    ("GET", "/groups/{group_id}/expenses"),
    ("GET", "/groups/{group_id}/income"),
    ("GET", "/groups/{group_id}/settlements"),
    ("GET", "/income"),
    ("GET", "/investments"),
    ("GET", "/investments/{investment_id}/snapshots"),
    ("GET", "/investments/{investment_id}/transactions"),
    ("GET", "/notes"),
    ("GET", "/notifications"),
    ("GET", "/pots/{pot_id}/ownership"),
    ("GET", "/savings-goals/{goal_id}/movements"),
    ("GET", "/tasks"),
    ("GET", "/transfers"),
}

# Endpoints capped at MAX_LIST_ROWS instead: their row count grows with what the user chose to create
# rather than with time, so a ceiling far above any plausible holding bounds the query without ever
# being the reason somebody cannot see a row. No contract change, and no pager on a list that will
# never fill one page.
CAPPED = {
    ("GET", "/accounts"),
    ("GET", "/api-keys"),
    ("GET", "/collections"),
    ("GET", "/credit-cards"),
    ("GET", "/groups"),
    ("GET", "/installments"),
    ("GET", "/payment-obligations"),
    ("GET", "/pots"),
    ("GET", "/savings-goals"),
    ("GET", "/subscriptions"),
}

# Endpoints that need neither, each with the reason it is already bounded. Entering this bucket costs
# writing the reason down, which is the point: it is where an unbounded read would otherwise hide.
BOUNDED = {
    ("GET", "/credit-cards/{card_id}/statements"): (
        "Computed rather than queried: list_recent_statements walks back RECENT_STATEMENTS_LIMIT closing "
        "dates from today, so the row count is a constant and no query returns a row per statement."
    ),
    ("GET", "/exchange-rates"): "A required `date` query parameter bounds it to one day's rate per supported pair.",
    ("GET", "/health"): "Opaque only because it is unannotated: a constant one-key liveness body that reads nothing.",
    ("GET", "/me/export"): (
        "Unbounded BY CONTRACT: the export is the user's whole data set (AUTH-6), so a page or a cap would make it "
        "an incomplete backup. Its row count is one user's own rows, and its cost is bounded by EXPORT_LIMIT "
        "per user instead (app/rate_limit.py), pinned by tests/unit/test_perimeter_hardening.py."
    ),
    ("GET", "/groups/{group_id}/activity"): "Already takes a bounded `limit` query parameter of its own (the group hub's activity feed).",
    ("GET", "/payments-calendar"): "Required `year` and `month` parameters bound it to one month.",
    ("GET", "/dashboard/composition"): "Fixed buckets — one row per net-worth component, an enumerated constant.",
    ("GET", "/finance-metrics/expense-breakdown"): "One row per expense category, an enumerated constant.",
    ("GET", "/finance-metrics/income-breakdown"): "One row per income category, an enumerated constant.",
    ("GET", "/metrics/allocation"): "One row per investment category, an enumerated constant.",
    ("GET", "/metrics/allocation/by-collection"): (
        "One row per collection. Bounded by the same MAX_LIST_ROWS ceiling as /collections — metrics_service "
        "reads the collections table directly rather than through collection_service, so the cap is passed at "
        "its own call site."
    ),
    ("GET", "/metrics/investments/summary"): "One row per investment category, an enumerated constant.",
    ("GET", "/savings-goals/free-money"): "One row per currency the user has money in, of the few the app supports.",
    ("GET", "/savings-goals/groups"): "One row per goal group, an enumerated constant.",
}


# Every mounted GET route that serves a collection — its response model IS a list, or carries `items` —
# or whose body is opaque, so it cannot be shown not to. Read off the app rather than restated, so an
# endpoint cannot dodge the check by being named something else — and `items` rather than a name suffix,
# because the envelope is what makes it a collection. The value is the envelope model, when there is one.
def _list_routes() -> dict[tuple[str, str], type | None]:
    found: dict[tuple[str, str], type | None] = {}
    for route in app.routes:
        if not isinstance(route, APIRoute) or "GET" not in route.methods:
            continue
        shape = _shape(route.response_model)
        if shape is not False:
            found[("GET", route.path)] = shape
    return found


# What a response model says about the body: False for a single object (not a list read), None for a bare
# list or an opaque body, or the BaseModel envelope carrying `items`. An `X | None` reads as its X.
def _shape(model) -> type | bool | None:
    if model is None or model is Any:
        return None
    if isinstance(model, UnionType) or get_origin(model) is Union:
        shapes = [_shape(arg) for arg in get_args(model) if arg is not type(None)]
        return next((shape for shape in shapes if shape is not False), False)
    if get_origin(model) is list:
        return None
    if isinstance(model, type) and issubclass(model, BaseModel):
        return model if "items" in model.model_fields else False
    return None


# Every query parameter a route accepts, INCLUDING those a sub-dependency contributes. `page` and
# `page_size` come from the shared PageQuery dependency, so they are not on the route's own dependant —
# reading only that would report an empty set and pass nothing.
def _query_params(route: APIRoute) -> dict[str, object]:
    found: dict[str, object] = {}

    def walk(dependant) -> None:
        for param in dependant.query_params:
            found[param.name] = param
        for sub in dependant.dependencies:
            walk(sub)

    walk(route.dependant)
    return found


# The routes this app mounts, keyed the way the buckets above are.
def _routes_by_key() -> dict[tuple[str, str], APIRoute]:
    return {("GET", route.path): route for route in app.routes if isinstance(route, APIRoute) and "GET" in route.methods}


# The value of one annotated-constraint attribute on a parameter (`le`, `ge`), or None when absent.
# Looked up by attribute rather than by position: the metadata list holds one object per constraint in
# declaration order, so an index would silently read `ge` after a reordering.
def _constraint(param, name: str):
    return next((getattr(m, name) for m in param.field_info.metadata if hasattr(m, name)), None)


def _client() -> TestClient:
    test_app = create_app(Settings(database_url="postgresql+asyncpg://u:p@localhost:5432/renly", jwt_secret="x" * 32))

    async def _fake_session():
        yield AsyncMock()

    test_app.dependency_overrides[get_session] = _fake_session
    test_app.dependency_overrides[get_admin_session] = _fake_session
    test_app.dependency_overrides[get_auth_session] = _fake_session
    test_app.dependency_overrides[get_current_user] = lambda: USER
    return TestClient(test_app, raise_server_exceptions=False)


class TestTheWindowItself:
    def test_the_default_and_the_ceiling_are_pinned(self):
        # Pinned to literals on purpose. Every other assertion in this file compares an endpoint against
        # DEFAULT_PAGE_SIZE / MAX_PAGE_SIZE, so all of them move together if the constants move and the
        # suite stays green while every client's page size silently changes. This is the one place that
        # notices — the API contract is the NUMBER, not the agreement between two copies of it.
        assert (DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE) == (25, 100)

    def test_the_row_ceiling_is_pinned(self):
        assert MAX_LIST_ROWS == 500

    def test_the_page_ceiling_keeps_the_offset_inside_bigint(self):
        # Not a taste question: the page becomes an OFFSET and Postgres types OFFSET as bigint, so this
        # bound is what stands between a query string and a 500. Asserted as the ARITHMETIC rather than
        # as the number, so raising either ceiling later cannot quietly reintroduce the overflow.
        assert (MAX_PAGE - 1) * MAX_PAGE_SIZE < 2**63 - 1


class TestEveryListEndpointIsClassified:
    def test_no_list_endpoint_is_left_unbounded(self):
        # THE assertion this file exists for. A new list endpoint lands here until somebody decides
        # whether it pages, caps, or is already bounded — which is the decision that was never forced
        # before SEC-11, and is why 21 endpoints returned every matching row.
        assert set(_list_routes()) - PAGINATED - CAPPED - set(BOUNDED) == set()

    def test_no_classification_describes_an_endpoint_that_no_longer_exists(self):
        # The direction the check above cannot see. A stale entry reads as coverage while describing
        # nothing, and would let a renamed endpoint slip into the unbounded set unnoticed.
        assert (PAGINATED | CAPPED | set(BOUNDED)) - set(_list_routes()) == set()

    def test_the_three_buckets_do_not_overlap(self):
        # An endpoint in two buckets is a claim that it both pages and does not, and whichever
        # assertion ran first would pass.
        assert PAGINATED & CAPPED == set()
        assert PAGINATED & set(BOUNDED) == set()
        assert CAPPED & set(BOUNDED) == set()

    def test_every_bounded_endpoint_states_why(self):
        # The cost of entering the bucket where a defect would hide.
        assert [key for key, reason in BOUNDED.items() if not reason.strip()] == []


class TestThePaginatedOnesActuallyPage:
    def test_each_declares_the_shared_page_window(self):
        # Reads the mounted route's own query parameters rather than the source, so an endpoint listed
        # as paginated that forgot the dependency fails here instead of silently serving every row.
        routes = _routes_by_key()
        for key in sorted(PAGINATED):
            assert {"page", "page_size"} <= set(_query_params(routes[key])), key

    def test_each_takes_its_window_from_the_SHARED_dependency(self):
        # Provenance, not just values — and the distinction is not academic. Three endpoints declared
        # `page` and `page_size` inline with constraints that happened to match the shared ones, so the
        # value assertions above passed them; when `le=MAX_PAGE` was later added to the dependency, those
        # three silently did not get it and stayed 500-able. A guard that checks what a parameter SAYS
        # cannot notice a second source of truth saying the same thing.
        routes = _routes_by_key()
        for key in sorted(PAGINATED):
            names = {dep.call.__name__ for dep in routes[key].dependant.dependencies if dep.call is not None}
            assert "_page_params" in names, f"{key} declares its own page window instead of using PageQuery"

    def test_each_response_carries_the_page_fields(self):
        # `total` is what lets a client draw a pager at all; without it a page is just a truncation.
        for key, model in _list_routes().items():
            if key not in PAGINATED:
                continue
            assert model is not None and issubclass(model, PaginatedResponse), key

    def test_the_ceiling_and_the_default_are_the_same_everywhere(self):
        # The whole point of the shared dependency. Four endpoints held three different answers before
        # SEC-11 (20/100, 25/100, and the feed's 20/50), which is how a client learns to guess.
        routes = _routes_by_key()
        for key in sorted(PAGINATED):
            params = _query_params(routes[key])
            assert params["page_size"].default == DEFAULT_PAGE_SIZE, key
            assert _constraint(params["page_size"], "le") == MAX_PAGE_SIZE, key
            assert _constraint(params["page_size"], "ge") == 1, key
            # ge=1 on the page number is load-bearing: page 0 computes a NEGATIVE offset, which Postgres
            # rejects at runtime — a 500 on a query string anyone can type.
            assert _constraint(params["page"], "ge") == 1, key


class TestTheCappedOnesActuallyCap:
    # Classifying an endpoint as CAPPED used to be the whole check: deleting `limit=MAX_LIST_ROWS` from
    # the accounts list left every test here green, because nothing asked whether the query that serves the
    # list carries the ceiling. This drives each capped endpoint over HTTP against a session that records
    # every statement it is handed, and requires one of them to be a SELECT bounded at exactly
    # MAX_LIST_ROWS. Compiled with literal binds, so the number checked is the one Postgres would receive.

    @staticmethod
    def _statements_for(path: str) -> tuple[int, list[str]]:
        seen: list[str] = []

        class _Result:
            def __getattr__(self, name):
                return lambda *args, **kwargs: _Empty()

        class _Empty(list):
            def __getattr__(self, name):
                return lambda *args, **kwargs: _Empty() if name in ("all", "scalars", "unique", "mappings") else None

        class _RecordingSession:
            async def execute(self, statement, *args, **kwargs):
                seen.append(str(statement.compile(compile_kwargs={"literal_binds": True})))
                return _Result()

            def __getattr__(self, name):
                async def _noop(*args, **kwargs):
                    return None

                return _noop

        async def _session():
            yield _RecordingSession()

        test_app = create_app(Settings(database_url="postgresql+asyncpg://u:p@localhost:5432/renly", jwt_secret="x" * 32))
        for dependency in (get_session, get_admin_session, get_auth_session):
            test_app.dependency_overrides[dependency] = _session
        test_app.dependency_overrides[get_current_user] = lambda: USER
        test_app.dependency_overrides[get_jwt_or_api_key_user] = lambda: USER
        status = TestClient(test_app, raise_server_exceptions=False).get(path).status_code
        return status, seen

    # A capped endpoint with more than one capped branch is probed once per branch: `/pots` lists every
    # visible pot, and `/pots?group_id=` lists one group's — both bounded (`pot_service.list_pots`).
    BRANCH_PROBES = (("GET", "/pots?group_id=1"),)

    @pytest.mark.parametrize(("method", "path"), sorted(CAPPED) + list(BRANCH_PROBES))
    def test_the_list_query_carries_the_ceiling(self, method, path):
        status, statements = self._statements_for(path)
        assert status == 200, f"{path} answered {status} — the probe never reached its query"
        bounded = [sql for sql in statements if sql.lstrip().upper().startswith("SELECT") and f"LIMIT {MAX_LIST_ROWS}" in sql]
        assert bounded, f"{path} issued no SELECT bounded at LIMIT {MAX_LIST_ROWS}: {statements}"

    def test_the_probe_can_see_an_unbounded_read(self):
        # The other half: a paginated endpoint's page read carries its page size, never the list ceiling,
        # so the check above is reading the statement rather than finding the number anywhere.
        _, statements = self._statements_for("/expenses")
        assert any(f"LIMIT {DEFAULT_PAGE_SIZE}" in sql for sql in statements), statements
        assert not any(f"LIMIT {MAX_LIST_ROWS}" in sql for sql in statements)


class TestAnOversizedPageIsRefused:
    # Refused rather than clamped, and that is a decision: a clamped response disagrees with the request
    # with no signal, so a client asking for 1000 rows and getting 100 cannot tell it did not get them
    # all. The refusal happens in the dependency, BEFORE the handler runs, which is why no endpoint has
    # to implement it and none can get it wrong.

    @pytest.mark.parametrize("path", ["/expenses", "/income", "/investments", "/transfers", "/notifications"])
    def test_a_page_size_over_the_ceiling_is_a_422(self, path):
        assert _client().get(path, params={"page_size": MAX_PAGE_SIZE + 1}).status_code == 422

    @pytest.mark.parametrize("path", ["/expenses", "/income", "/investments", "/transfers", "/notifications"])
    def test_the_ceiling_itself_is_accepted(self, path):
        # The boundary from the other side: a cap that refuses its own maximum is off by one, and a test
        # that only pushes past it cannot tell the difference.
        assert _client().get(path, params={"page_size": MAX_PAGE_SIZE}).status_code != 422

    @pytest.mark.parametrize("page_size", [0, -1])
    def test_a_page_size_below_one_is_a_422(self, page_size):
        assert _client().get("/expenses", params={"page_size": page_size}).status_code == 422

    @pytest.mark.parametrize("page", [0, -1])
    def test_a_page_number_below_one_is_a_422(self, page):
        # Without ge=1 a page of 0 computes a NEGATIVE offset, which Postgres rejects at runtime — a 500
        # on a query string a client can type.
        assert _client().get("/expenses", params={"page": page}).status_code == 422

    @pytest.mark.parametrize("page", [MAX_PAGE + 1, 10**20])
    def test_a_page_number_above_the_ceiling_is_a_422(self, page):
        # The other end, and the one that shipped missing. `?page=100000000000000000000` computes an
        # OFFSET of 2.5e21; Postgres answers `bigint out of range`, asyncpg raises, and the endpoint
        # 500s — a denial of service on every paginated endpoint, from a query string, in the change
        # whose whole purpose is closing one.
        assert _client().get("/expenses", params={"page": page}).status_code == 422

    def test_the_ceiling_page_itself_is_accepted(self):
        # The boundary from the other side: a bound that refuses its own maximum is off by one.
        assert _client().get("/expenses", params={"page": MAX_PAGE}).status_code != 422


class TestTheDecoratorAndTheFunctionAgree:
    # Not a pagination rule, but the defect SEC-11 kept producing: changing an endpoint's shape means
    # changing it TWICE — the `response_model=` on the decorator and the function's return annotation —
    # and FastAPI serializes by the decorator while the type checker reads the annotation. A settlements
    # endpoint shipped in this very change with `response_model=list[CardSettlementResponse]` over a
    # function returning an envelope, and nothing failed: `pnpm check:api` imports the app without
    # calling it, and no test drove that route over HTTP.

    def test_no_route_declares_one_response_model_and_returns_another(self):
        import typing

        mismatched = [
            (sorted(route.methods)[0], route.path)
            for route in app.routes
            if isinstance(route, APIRoute)
            and route.response_model is not None
            and typing.get_type_hints(route.endpoint).get("return") not in (None, route.response_model)
        ]
        assert mismatched == []
