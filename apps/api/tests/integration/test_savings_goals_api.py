import asyncio
import os
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.db import get_admin_session, get_auth_session, get_session, set_session_user
from app.domain import SavingsGoalPlan
from app.main import create_app
from app.models.savings_goal import GoalGroup, GoalMovementSource, SavingsGoalKind, SavingsGoalRule
from app.models.user import User
from app.rate_limit import limiter
from app.repositories import goal_movement_repository, savings_goal_repository, user_repository
from app.services import api_key_service, auth_service

# The savings goals endpoints over HTTP, with real tokens and the request role's row policies: a retried save,
# every way a goal changes place, writes that meet, stale edits, closed goals, the money in one, and somebody
# else's goal.
#
# It needs a real Postgres because the answers are the database's: the lock that puts one person's writes in
# a row, the numbering of the places, and the checks made when a transaction commits.

APP_URL = os.getenv("RLS_TEST_DATABASE_URL")
ADMIN_URL = os.getenv("RLS_TEST_ADMIN_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not APP_URL or not ADMIN_URL,
    reason="set RLS_TEST_DATABASE_URL + RLS_TEST_ADMIN_DATABASE_URL (a real Postgres with the RLS schema) to run these",
)

_EMAILS = {"a": "goals_api_a@test.local", "b": "goals_api_b@test.local"}
_MISSING_ID = 2**31 - 1
_GROUPS = ["protected", "important", "room"]

# What a goal saved with only a name and a currency has.
_DEFAULTS = {
    "target": None,
    "currency": "USD",
    "due_on": None,
    "group": "important",
    "kind": "ending",
    "rule": "none",
    "rule_amount": None,
    "rule_percent": None,
    "every_months": None,
    "months": None,
    "starts_on": None,
}
_FIXED = {"rule": "fixed", "rule_amount": "200.00", "every_months": 1}


# The real app with only its sessions swapped, two signed-in users, and both session factories.
@pytest_asyncio.fixture
async def api():
    app_engine = create_async_engine(APP_URL, pool_size=15)
    admin_engine = create_async_engine(ADMIN_URL, pool_size=15)
    app_factory = sessionmaker(app_engine, class_=AsyncSession, expire_on_commit=False)
    admin_factory = sessionmaker(admin_engine, class_=AsyncSession, expire_on_commit=False)

    async def request_session():
        async with app_factory() as session:
            yield session

    async def privileged_session():
        async with admin_factory() as session:
            yield session

    app = create_app()
    app.dependency_overrides[get_session] = request_session
    app.dependency_overrides[get_auth_session] = privileged_session
    app.dependency_overrides[get_admin_session] = privileged_session
    limiter.reset()
    await _cleanup(admin_factory)
    ids, headers = {}, {}
    async with admin_factory() as s:
        for key, email in _EMAILS.items():
            insert = text("INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('n', :e, 'h', NOW()) RETURNING id")
            ids[key] = (await s.execute(insert, {"e": email})).scalar_one()
            token = auth_service.create_access_token(User(id=ids[key], email=email, name="n", password_hash="h", session_epoch=0))
            headers[key] = {"Authorization": f"Bearer {token}"}
        await s.commit()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test") as client:
        yield {"client": client, "ids": ids, "headers": headers, "app": app_factory, "admin": admin_factory}
    limiter.reset()
    await _cleanup(admin_factory)
    await app_engine.dispose()
    await admin_engine.dispose()


async def _cleanup(admin_factory) -> None:
    async with admin_factory() as s:
        await s.execute(text("DELETE FROM users WHERE email = ANY(:e)"), {"e": list(_EMAILS.values())})
        await s.commit()


# One request as a user, under /savings-goals.
async def _call(api, method: str, path: str = "", *, user: str = "a", **kwargs) -> httpx.Response:
    return await api["client"].request(method, f"/savings-goals{path}", headers=api["headers"][user], **kwargs)


# The same, failing on anything but the status expected. Returns: the body.
async def _ok(api, method: str, path: str = "", *, status: int = 200, **kwargs) -> dict:
    response = await _call(api, method, path, **kwargs)
    assert response.status_code == status, response.text
    return response.json()


async def _saved(api, name: str = "goal", *, client_id=None, user: str = "a", **fields) -> dict:
    body = {"client_id": str(client_id or uuid4()), "name": name, "currency": "USD", **fields}
    return await _ok(api, "POST", status=201, user=user, json=body)


# The body of an edit that leaves a goal as it is, but for the changes.
def _edit(goal: dict, **changes) -> dict:
    return {**{name: goal[name] for name in ("name", *_DEFAULTS)}, **changes}


# The names of a user's open goals in each group, which also have to be numbered from 0 without gaps.
async def _order(api, user: str = "a") -> dict[str, list[str]]:
    items = (await _ok(api, "GET", user=user))["items"]
    found = {group: [goal for goal in items if goal["group"] == group] for group in _GROUPS}
    for group, goals in found.items():
        assert [goal["position"] for goal in goals] == list(range(len(goals))), group
    return {group: [goal["name"] for goal in goals] for group, goals in found.items()}


def _only(**groups: list[str]) -> dict[str, list[str]]:
    return {group: groups.get(group, []) for group in _GROUPS}


# Waits until another connection waits for a lock this session holds.
async def _wait_until_blocked(api, holder: AsyncSession) -> None:
    pid = (await holder.execute(text("SELECT pg_backend_pid()"))).scalar_one()
    async with api["admin"]() as watcher:
        for _ in range(200):
            if (await watcher.execute(text("SELECT count(*) FROM pg_stat_activity WHERE :p = ANY(pg_blocking_pids(pid))"), {"p": pid})).scalar_one():
                return
            await watcher.rollback()
            await asyncio.sleep(0.02)
    pytest.fail("nothing ever waited for the write in flight")


class TestASaveIsStoredOnce:
    @pytest.mark.asyncio
    async def test_a_name_and_a_currency_are_enough(self, api):
        client_id = uuid4()
        goal = await _saved(api, "  Trip  ", client_id=client_id)
        of_the_server = {name: goal[name] for name in ("id", "created_at", "updated_at")}
        closed_or_paused = {"paused_at": None, "closed_at": None, "closed_as": None}
        progress = dict.fromkeys(("gives", "needed", "times_left", "ways_out"))
        money = {"saved": "0", "saved_at_close": None, "progress": {**progress, "state": "no_target", "date_passed": False, "skipped_currencies": []}}
        assert goal == {**_DEFAULTS, **closed_or_paused, **of_the_server, **money, "client_id": str(client_id), "name": "Trip", "position": 0}
        assert await _ok(api, "GET", f"/{goal['id']}") == goal
        assert (await _ok(api, "GET"))["items"] == [goal]

    @pytest.mark.asyncio
    async def test_a_late_retry_returns_it_as_it_is_now(self, api):
        client_id = uuid4()
        first = await _saved(api, "first", client_id=client_id)
        edited = await _ok(api, "PUT", f"/{first['id']}", json=_edit(first, name="edited", group="room"))
        assert await _saved(api, "another", client_id=client_id, group="protected") == edited
        assert await _order(api) == _only(room=["edited"])

    @pytest.mark.asyncio
    async def test_two_people_using_one_client_id_each_keep_their_own(self, api):
        client_id = uuid4()
        mine, theirs = await _saved(api, "mine", client_id=client_id), await _saved(api, "theirs", client_id=client_id, user="b")
        assert (mine["name"], theirs["name"]) == ("mine", "theirs") and mine["id"] != theirs["id"]

    # The first save is held open, uncommitted, until the retry is seen waiting for it.
    @pytest.mark.asyncio
    async def test_a_retry_that_meets_the_first_save_in_flight_succeeds(self, api):
        client_id, user_id = uuid4(), api["ids"]["a"]
        nothing = dict.fromkeys(("target", "due_on", "rule_amount", "rule_percent", "every_months", "months", "starts_on"))
        plan = SavingsGoalPlan(name="first", currency="USD", kind=SavingsGoalKind.ending, rule=SavingsGoalRule.none, **nothing)
        async with api["app"]() as first:
            set_session_user(first, user_id)
            await user_repository.lock(first, user_id)
            goal_id = await savings_goal_repository.create(first, user_id, client_id, GoalGroup.room, plan)
            retry = asyncio.create_task(_saved(api, "second", client_id=client_id))
            try:
                await _wait_until_blocked(api, first)
                await first.commit()
                goal = await asyncio.wait_for(retry, 10)
            finally:
                retry.cancel()
        assert (goal["id"], goal["name"], goal["group"]) == (goal_id, "first", "room")
        assert await _order(api) == _only(room=["first"])


class TestTheValuesOfAGoal:
    @pytest.mark.parametrize(
        "fields",
        [
            {**_FIXED, "every_months": 12, "starts_on": "2027-02-01"},
            {"rule": "income_percent", "rule_percent": "12.50", "months": [6, 12], "kind": "lasting", "target": "6000.00"},
            {"rule": "left_percent", "rule_percent": "100.00", "every_months": 1, "starts_on": "2027-02-01"},
            {"rule": "by_date", "target": "3500.00", "due_on": "2020-01-01", "every_months": 1, "group": "protected", "currency": "ARS"},
        ],
        ids=lambda fields: fields["rule"],
    )
    @pytest.mark.asyncio
    async def test_come_back_as_they_were_saved_and_an_edit_replaces_them_all(self, api, fields):
        goal = await _saved(api, **fields)
        assert {name: goal[name] for name in _DEFAULTS} == {**_DEFAULTS, **fields}
        cleared = await _ok(api, "PUT", f"/{goal['id']}", json={"name": "plain", **_DEFAULTS})
        assert {name: cleared[name] for name in _DEFAULTS} == _DEFAULTS
        back = await _ok(api, "PUT", f"/{goal['id']}", json=_edit(goal))
        assert back == {**goal, "updated_at": back["updated_at"]}

    # Counted from some day, or "every third month" would not say which ones.
    @pytest.mark.asyncio
    async def test_every_third_month_is_counted_from_today_when_no_day_is_sent(self, api):
        async with api["admin"]() as s:
            settings = '{"timezone": "Pacific/Kiritimati"}'
            statement = text("INSERT INTO user_settings (user_id, settings) VALUES (:u, CAST(:s AS jsonb))")
            await s.execute(statement, {"u": api["ids"]["a"], "s": settings})
            await s.commit()
        today = {(datetime.now(UTC) + timedelta(hours=14)).date().isoformat()}
        goal = await _saved(api, **{**_FIXED, "every_months": 3})
        edited = await _ok(api, "PUT", f"/{goal['id']}", json=_edit(goal, starts_on=None))
        today.add((datetime.now(UTC) + timedelta(hours=14)).date().isoformat())
        assert {goal["starts_on"], edited["starts_on"]} <= today
        monthly = await _ok(api, "PUT", f"/{goal['id']}", json=_edit(goal, every_months=1, starts_on=None))
        assert monthly["starts_on"] is None

    # Saved by the request role, which only reaches the check at the commit with its own user still set.
    @pytest.mark.asyncio
    async def test_going_by_date_and_back_moves_both_rows(self, api):
        goal = await _saved(api, rule="by_date", target="10.00", due_on="2027-07-06", every_months=1)
        lasting = await _ok(api, "PUT", f"/{goal['id']}", json=_edit(goal, rule="none", every_months=None, due_on=None, kind="lasting"))
        assert (lasting["rule"], lasting["due_on"]) == ("none", None)
        assert (await _ok(api, "PUT", f"/{goal['id']}", json=_edit(goal)))["rule"] == "by_date"


class TestThePlaces:
    @pytest.mark.parametrize(
        ("name", "group", "position", "after"),
        [
            pytest.param("a", "important", 0, _only(important=["a", "b", "c"], room=["x", "y"]), id="where it is"),
            pytest.param("a", "important", 1, _only(important=["b", "a", "c"], room=["x", "y"]), id="down"),
            pytest.param("a", "important", 2, _only(important=["b", "c", "a"], room=["x", "y"]), id="to the end"),
            pytest.param("c", "important", 0, _only(important=["c", "a", "b"], room=["x", "y"]), id="up"),
            pytest.param("b", "room", 0, _only(important=["a", "c"], room=["b", "x", "y"]), id="first in another group"),
            pytest.param("b", "room", 1, _only(important=["a", "c"], room=["x", "b", "y"]), id="inside another group"),
            pytest.param("b", "room", 999, _only(important=["a", "c"], room=["x", "y", "b"]), id="past the last"),
            pytest.param("b", "protected", 0, _only(protected=["b"], important=["a", "c"], room=["x", "y"]), id="alone in an empty one"),
        ],
    )
    @pytest.mark.asyncio
    async def test_a_move_puts_it_there_and_the_others_make_room(self, api, name, group, position, after):
        goals = {one: await _saved(api, one, group="room" if one in "xy" else "important") for one in "abcxy"}
        # A closed goal of each group, which must not take a place from the open ones.
        for closed_in in ("important", "room"):
            closed = await _saved(api, "closed", group=closed_in)
            await _ok(api, "POST", f"/{closed['id']}/close", json={"closed_as": "done"})
        await _saved(api, "theirs", user="b")
        moved = await _ok(api, "PUT", f"/{goals[name]['id']}/place", json={"group": group, "position": position})
        assert (moved["group"], moved["position"]) == (group, after[group].index(name))
        assert await _order(api) == after
        assert await _order(api, "b") == _only(important=["theirs"])

    @pytest.mark.asyncio
    async def test_closing_reopening_deleting_and_changing_group_leave_no_gap(self, api):
        goals = {one: await _saved(api, one) for one in "abcd"}
        for one in "ab":
            closed = await _ok(api, "POST", f"/{goals[one]['id']}/close", json={"closed_as": "done"})
            assert closed["position"] is None
        assert await _order(api) == _only(important=["c", "d"])
        await _saved(api, "e")
        reopened = await _ok(api, "POST", f"/{goals['a']['id']}/reopen")
        assert reopened["position"] == 3
        assert await _order(api) == _only(important=["c", "d", "e", "a"])
        assert (await _call(api, "DELETE", f"/{goals['c']['id']}")).status_code == 204
        assert (await _call(api, "GET", f"/{goals['c']['id']}")).status_code == 404
        assert await _order(api) == _only(important=["d", "e", "a"])
        await _ok(api, "PUT", f"/{goals['d']['id']}", json=_edit(goals["d"], group="room"))
        assert await _order(api) == _only(important=["e", "a"], room=["d"])

    # A move that read the group before the first one committed would write an order that no longer exists.
    @pytest.mark.asyncio
    async def test_a_move_waits_for_the_one_in_flight(self, api):
        user_id = api["ids"]["a"]
        goals = {one: await _saved(api, one) for one in "abcd"}
        async with api["app"]() as first:
            set_session_user(first, user_id)
            await user_repository.lock(first, user_id)
            order = [goals[one]["id"] for one in "dabc"]
            await savings_goal_repository.set_order(first, user_id, GoalGroup.important, order)
            second = asyncio.create_task(_ok(api, "PUT", f"/{goals['c']['id']}/place", json={"group": "important", "position": 1}))
            try:
                await _wait_until_blocked(api, first)
                await first.commit()
                await asyncio.wait_for(second, 10)
            finally:
                second.cancel()
        assert await _order(api) == _only(important=["d", "c", "a", "b"])

    # A restore that did not wait would number its goals without seeing the one being saved.
    @pytest.mark.asyncio
    async def test_a_restore_waits_for_a_save_in_flight(self, api):
        user_id = api["ids"]["a"]
        await _saved(api, "mine", group="room")
        for name in ("restored", "restored too"):
            await _saved(api, name, group="room", user="b")
        export = (await api["client"].get("/me/export", headers=api["headers"]["b"])).content
        file = {"file": ("renly-export.json", export, "application/json")}
        async with api["app"]() as first:
            set_session_user(first, user_id)
            await user_repository.lock(first, user_id)
            restore = asyncio.create_task(api["client"].post("/restore", headers=api["headers"]["a"], files=file))
            try:
                await _wait_until_blocked(api, first)
                nothing = dict.fromkeys(("target", "due_on", "rule_amount", "rule_percent", "every_months", "months", "starts_on"))
                plan = SavingsGoalPlan(name="saved", currency="USD", kind=SavingsGoalKind.ending, rule=SavingsGoalRule.none, **nothing)
                await savings_goal_repository.create(first, user_id, uuid4(), GoalGroup.room, plan)
                await first.commit()
                response = await asyncio.wait_for(restore, 10)
            finally:
                restore.cancel()
        assert response.status_code == 200, response.text
        assert await _order(api) == _only(room=["mine", "saved", "restored", "restored too"])

    # Every kind of write that gives or frees a place, at once. _order fails on two goals in one place.
    @pytest.mark.asyncio
    async def test_many_writes_at_once_all_succeed_and_share_no_place(self, api):
        goals = [await _saved(api, f"g{n}", group=_GROUPS[n % 2]) for n in range(8)]
        for _round in range(3):
            writes = [
                _call(api, "PUT", f"/{goal['id']}/place", json={"group": group, "position": 0})
                for goal in goals[:4]
                for group in ("important", "room")
            ]
            writes += [_call(api, "POST", json={"client_id": str(uuid4()), "name": "new", "currency": "USD", "group": "room"}) for _ in range(2)]
            writes += [_call(api, "POST", f"/{goals[5]['id']}/close", json={"closed_as": "done"}), _call(api, "POST", f"/{goals[5]['id']}/reopen")]
            statuses = {response.status_code for response in await asyncio.gather(*writes)}
            assert statuses == {200, 201}
            # One of the two writes on that goal is the last, and either may be.
            await _ok(api, "POST", f"/{goals[5]['id']}/reopen")
            order = await _order(api)
            assert sum(len(names) for names in order.values()) == 8 + 2 * (_round + 1)
        async with api["admin"]() as s:
            clashes = text("SELECT count(*) - count(DISTINCT (group_key, position)) FROM savings_goals WHERE user_id = :u")
            assert (await s.execute(clashes, {"u": api["ids"]["a"]})).scalar_one() == 0


class TestTwoEditsAtOnce:
    # What each change made in the meantime does to an edit opened before it.
    @pytest.mark.parametrize(
        ("method", "suffix", "body", "status"),
        [
            pytest.param("PUT", "", {**_DEFAULTS, "name": "elsewhere"}, 409, id="an edit of the goal"),
            pytest.param("PUT", "", {**_DEFAULTS, **_FIXED, "name": "goal"}, 409, id="an edit of its rule alone"),
            pytest.param("PUT", "/place", {"group": "room", "position": 0}, 409, id="a move to another group"),
            pytest.param("PUT", "/place", {"group": "important", "position": 1}, 200, id="a move in its group"),
            pytest.param("POST", "/pause", None, 200, id="a pause"),
        ],
    )
    @pytest.mark.asyncio
    async def test_a_stale_edit_is_refused_when_it_would_undo_something(self, api, method, suffix, body, status):
        goal, other = await _saved(api), await _saved(api, "other")
        between = await _ok(api, method, f"/{goal['id']}{suffix}", json=body)
        response = await _call(api, "PUT", f"/{goal['id']}", json=_edit(goal, name="stale", expected_updated_at=goal["updated_at"]))
        assert response.status_code == status, response.text
        now = await _ok(api, "GET", f"/{goal['id']}")
        if status == 409:
            assert response.json()["code"] == "edit_conflict" and now == between
            again = _edit(now, name="again", expected_updated_at=now["updated_at"])
            assert (await _ok(api, "PUT", f"/{goal['id']}", json=again))["name"] == "again"
        else:
            # Neither of these is something an edit sends, so it must not undo them either.
            assert now == {**between, "name": "stale", "updated_at": now["updated_at"]}
        # A goal that only made room was not changed.
        assert (await _ok(api, "GET", f"/{other['id']}"))["updated_at"] == other["updated_at"]


class TestPausedAndClosed:
    @pytest.mark.parametrize(("suffix", "back", "field"), [("/pause", "/resume", "paused_at"), ("/close", "/reopen", "closed_at")])
    @pytest.mark.asyncio
    async def test_each_repeated_changes_nothing(self, api, suffix, back, field):
        goal = await _saved(api)
        body = {"json": {"closed_as": "done"}} if suffix == "/close" else {}
        there = await _ok(api, "POST", f"/{goal['id']}{suffix}", **body)
        assert there[field] is not None
        assert await _ok(api, "POST", f"/{goal['id']}{suffix}", **body) == there
        returned = await _ok(api, "POST", f"/{goal['id']}{back}")
        assert returned == {**goal, "updated_at": returned["updated_at"]}
        assert await _ok(api, "POST", f"/{goal['id']}{back}") == returned

    @pytest.mark.asyncio
    async def test_closed_goals_are_on_their_own_list_last_closed_first(self, api):
        first, second, still_open = [await _saved(api, name) for name in ("first", "second", "open")]
        await _ok(api, "POST", f"/{second['id']}/pause")
        for goal, closed_as in ((second, "cancelled"), (first, "done")):
            await _ok(api, "POST", f"/{goal['id']}/close", json={"closed_as": closed_as})
        closed = (await _ok(api, "GET", params={"closed": True}))["items"]
        assert [(goal["name"], goal["closed_as"]) for goal in closed] == [("first", "done"), ("second", "cancelled")]
        assert [goal["id"] for goal in (await _ok(api, "GET"))["items"]] == [still_open["id"]]
        # Another outcome replaces the first and keeps the moment; the pause is still there on the way back.
        other = await _ok(api, "POST", f"/{second['id']}/close", json={"closed_as": "done"})
        assert (other["closed_as"], other["closed_at"]) == ("done", closed[1]["closed_at"])
        assert (await _ok(api, "POST", f"/{second['id']}/reopen"))["paused_at"] is not None

    @pytest.mark.parametrize(("method", "suffix"), [("PUT", ""), ("PUT", "/place"), ("POST", "/pause"), ("POST", "/resume")])
    @pytest.mark.asyncio
    async def test_a_closed_goal_changes_only_once_it_is_open_again(self, api, method, suffix):
        goal = await _saved(api)
        closed = await _ok(api, "POST", f"/{goal['id']}/close", json={"closed_as": "done"})
        body = {"group": "room", "position": 0} if suffix == "/place" else _edit(goal, name="changed", group="room")
        refused = await _call(api, method, f"/{goal['id']}{suffix}", json=body)
        assert (refused.status_code, refused.json()["code"]) == (409, "savings_goal_closed")
        assert await _ok(api, "GET", f"/{goal['id']}") == closed
        assert (await _call(api, "DELETE", f"/{goal['id']}")).status_code == 204


class TestTheGroups:
    @staticmethod
    def _as_they_come() -> list[dict]:
        return [{"group": group, "name": None, "position": position, "fill": "order"} for position, group in enumerate(_GROUPS)]

    async def _stored(self, api) -> list[tuple]:
        async with api["admin"]() as s:
            rows = text("SELECT group_key::text, name, position, fill::text FROM goal_group_settings WHERE user_id = :u ORDER BY position")
            return [tuple(row) for row in (await s.execute(rows, {"u": api["ids"]["a"]})).all()]

    @pytest.mark.asyncio
    async def test_only_what_changes_is_stored(self, api):
        usual = self._as_they_come()
        assert (await _ok(api, "GET", "/groups"))["items"] == usual
        for path, body in (("/order", {"groups": _GROUPS}), ("/room/name", {"name": None}), ("/room/fill", {"fill": "order"})):
            assert (await _ok(api, "PUT", f"/groups{path}", json=body))["items"] == usual
        assert await self._stored(api) == []
        renamed = await _ok(api, "PUT", "/groups/important/name", json={"name": "  Lo importante "})
        assert renamed["items"] == [usual[0], {**usual[1], "name": "Lo importante"}, usual[2]]
        assert await self._stored(api) == [("important", "Lo importante", 1, "order")]

    @pytest.mark.asyncio
    async def test_each_change_leaves_the_others_alone(self, api):
        await _ok(api, "PUT", "/groups/room/name", json={"name": "Si sobra"})
        await _ok(api, "PUT", "/groups/room/fill", json={"fill": "even"})
        await _ok(api, "PUT", "/groups/protected/fill", json={"fill": "even"})
        reordered = await _ok(api, "PUT", "/groups/order", json={"groups": ["room", "protected", "important"]})
        expected = [("room", "Si sobra", 0, "even"), ("protected", None, 1, "even"), ("important", None, 2, "order")]
        assert [tuple(item[key] for key in ("group", "name", "position", "fill")) for item in reordered["items"]] == expected
        assert await self._stored(api) == expected
        back = await _ok(api, "PUT", "/groups/room/name", json={"name": None})
        assert back["items"][0] == {"group": "room", "name": None, "position": 0, "fill": "even"}
        assert await _ok(api, "GET", "/groups") == back
        assert (await _ok(api, "GET", "/groups", user="b"))["items"] == self._as_they_come()

    @pytest.mark.asyncio
    async def test_the_list_of_goals_follows_their_order(self, api):
        for group in _GROUPS:
            for n in (1, 2):
                await _saved(api, f"{group} {n}", group=group)
        await _ok(api, "PUT", "/groups/order", json={"groups": ["room", "protected", "important"]})
        names = [goal["name"] for goal in (await _ok(api, "GET"))["items"]]
        assert names == ["room 1", "room 2", "protected 1", "protected 2", "important 1", "important 2"]

    @pytest.mark.asyncio
    async def test_two_first_orders_at_once_leave_one_of_them(self, api):
        orders = [["room", "protected", "important"], ["important", "room", "protected"]]
        responses = await asyncio.gather(*(_call(api, "PUT", "/groups/order", json={"groups": order}) for order in orders * 3))
        assert {response.status_code for response in responses} == {200}
        assert [item["group"] for item in (await _ok(api, "GET", "/groups"))["items"]] in orders

    @pytest.mark.parametrize(
        ("path", "body"),
        [
            ("/order", {"groups": ["room", "protected"]}),
            ("/order", {"groups": ["room", "protected", "room"]}),
            ("/order", {"groups": [*_GROUPS, "room"]}),
            ("/room/name", {"name": " "}),
            ("/room/name", {"name": "x" * 61}),
            ("/room/name", {"name": "a\x00b"}),
            ("/room/name", {}),
            ("/room/fill", {"fill": "last"}),
            ("/other/name", {"name": "x"}),
        ],
    )
    @pytest.mark.asyncio
    async def test_what_cannot_be_stored_is_a_validation_error(self, api, path, body):
        refused = await _call(api, "PUT", f"/groups{path}", json=body)
        assert (refused.status_code, refused.json()["code"]) == (422, "validation_error")
        assert await self._stored(api) == []


# A body that moves money. Returns: the one that repeats it, too.
def _amount(amount, *, client_id=None, **fields) -> dict:
    return {"client_id": str(client_id or uuid4()), "amount": str(amount), **fields}


# Sets money aside for a goal, or takes it out. Returns: the answer.
async def _move(api, goal: dict, amount, *, how: str = "set-aside", **fields) -> dict:
    return await _ok(api, "POST", f"/{goal['id']}/{how}", status=201, json=_amount(amount, **fields))


# What a goal has now, and the signed amount and source of each of its movements, newest first.
async def _money(api, goal: dict, user: str = "a") -> tuple[float, list[tuple[float, str]]]:
    page = await _ok(api, "GET", f"/{goal['id']}/movements", user=user)
    assert page["total"] == len(page["items"])
    now = await _ok(api, "GET", f"/{goal['id']}", user=user)
    return float(now["saved"]), [(float(one["amount"]), one["source"]) for one in page["items"]]


class TestMoneySetAside:
    @pytest.mark.asyncio
    async def test_goes_in_and_out_and_every_answer_says_what_is_left(self, api):
        goal, other = await _saved(api, target="500"), await _saved(api, "other")
        await _move(api, other, "40")
        first = await _move(api, goal, "100.50")
        client_id = uuid4()
        second = await _move(api, goal, "30", how="take-out", client_id=client_id, moved_on="2026-07-01")
        assert first["goal"]["saved"] == "100.50"
        expected = {"client_id": str(client_id), "amount": "-30.00", "moved_on": "2026-07-01", "for_month": None, "source": "by_hand"}
        assert {name: second["movement"][name] for name in expected} == expected
        assert second["goal"] == await _ok(api, "GET", f"/{goal['id']}")
        assert (second["goal"]["saved"], second["goal"]["updated_at"]) == ("70.50", goal["updated_at"])
        free = {"currency": "USD", "cash": "0", "card_debt": "0", "owed_to_groups": "0", "set_aside": "110.50", "free": "-110.50"}
        assert second["free_money"] == free
        assert await _ok(api, "GET", "/free-money") == {"items": [free], "currency": None, "converted_free": None, "skipped_currencies": []}
        assert (await _ok(api, "GET", "/free-money", params={"currency": "usd"}))["converted_free"] == "-110.50"
        assert [item["saved"] for item in (await _ok(api, "GET"))["items"]] == ["70.50", "40.00"]
        assert (await _ok(api, "GET", "/free-money", user="b"))["items"] == []

    @pytest.mark.asyncio
    async def test_a_retry_is_stored_once_whatever_happened_since(self, api):
        goal, other = await _saved(api), await _saved(api, "other")
        bodies = {"set-aside": _amount(100), "take-out": _amount(60)}
        firsts = {how: await _ok(api, "POST", f"/{goal['id']}/{how}", status=201, json=body) for how, body in bodies.items()}
        # Now there is less than what it took out, and then the goal is closed.
        for _ in range(2):
            for how, body in bodies.items():
                again = await _ok(api, "POST", f"/{goal['id']}/{how}", status=201, json=body)
                assert again["movement"] == firsts[how]["movement"]
                assert again["goal"] == await _ok(api, "GET", f"/{goal['id']}")
            await _ok(api, "POST", f"/{goal['id']}/close", json={"closed_as": "done"})
        assert await _money(api, goal) == (0, [(-40, "closing"), (-60, "by_hand"), (100, "by_hand")])
        # An id is one goal's: another has its own movement under it.
        await _ok(api, "POST", f"/{other['id']}/set-aside", status=201, json=bodies["set-aside"])
        assert (await _money(api, other))[0] == 100

    @pytest.mark.asyncio
    async def test_no_more_comes_out_than_there_is(self, api):
        goal = await _saved(api)
        await _move(api, goal, "50.25")
        refused = await _call(api, "POST", f"/{goal['id']}/take-out", json=_amount("50.26"))
        assert refused.status_code == 400
        assert {**refused.json(), "detail": ""} == {"detail": "", "code": "savings_goal_not_enough_saved", "saved": "50.25", "currency": "USD"}
        assert (await _move(api, goal, "50.25", how="take-out"))["goal"]["saved"] == "0.00"

    # The first is held open until the second is seen waiting for it. Each fits alone and the two don't.
    @pytest.mark.asyncio
    async def test_two_that_meet_cannot_both_take_the_same_money(self, api):
        goal, user_id = await _saved(api), api["ids"]["a"]
        await _move(api, goal, "100")
        async with api["app"]() as first:
            set_session_user(first, user_id)
            await user_repository.lock(first, user_id)
            values = {"client_id": uuid4(), "amount": Decimal(-70), "moved_on": date(2026, 7, 1), "source": GoalMovementSource.by_hand}
            await goal_movement_repository.create(first, goal["id"], user_id, **values, created_at=datetime(2026, 7, 1))
            second = asyncio.create_task(_call(api, "POST", f"/{goal['id']}/take-out", json=_amount("70")))
            try:
                await _wait_until_blocked(api, first)
                await first.commit()
                refused = await asyncio.wait_for(second, 10)
            finally:
                second.cancel()
        assert (refused.status_code, refused.json()["saved"]) == (400, "30.00")
        assert (await _money(api, goal))[0] == 30

    @pytest.mark.asyncio
    async def test_many_at_once_never_leave_less_than_nothing(self, api):
        goal = await _saved(api)
        await _move(api, goal, "100")
        same = _amount("5")
        bodies = [_amount("30") for _ in range(6)] + [same] * 4
        answers = await asyncio.gather(*(_call(api, "POST", f"/{goal['id']}/take-out", json=body) for body in bodies))
        codes = [response.status_code for response in answers]
        assert codes[:6].count(201) == 3 and set(codes) == {201, 400}
        # The repeated one fits whatever order they came in, and counts once.
        assert codes[6:] == [201] * 4
        assert await _money(api, goal) == (5, await self._taken(api, goal))

    @staticmethod
    async def _taken(api, goal: dict) -> list[tuple[float, str]]:
        movements = (await _money(api, goal))[1]
        assert sorted(movements) == [(-30, "by_hand")] * 3 + [(-5, "by_hand"), (100, "by_hand")]
        return movements

    @pytest.mark.asyncio
    async def test_the_day_is_today_or_earlier_where_the_person_is(self, api):
        async with api["admin"]() as s:
            statement = text("INSERT INTO user_settings (user_id, settings) VALUES (:u, CAST(:s AS jsonb))")
            await s.execute(statement, {"u": api["ids"]["a"], "s": '{"timezone": "Pacific/Kiritimati"}'})
            await s.commit()
        goal = await _saved(api)
        before = (datetime.now(UTC) + timedelta(hours=14)).date()
        moved_on = date.fromisoformat((await _move(api, goal, "10"))["movement"]["moved_on"])
        after = (datetime.now(UTC) + timedelta(hours=14)).date()
        assert before <= moved_on <= after
        await _move(api, goal, "10", moved_on=before.isoformat())
        for how in ("set-aside", "take-out"):
            body = _amount("1", moved_on=(after + timedelta(days=1)).isoformat())
            refused = await _call(api, "POST", f"/{goal['id']}/{how}", json=body)
            assert (refused.status_code, refused.json()["code"]) == (400, "savings_goal_movement_future_date")
        assert (await _money(api, goal))[0] == 20

    @pytest.mark.parametrize(
        "changes", [{"amount": "0"}, {"amount": "-5"}, {"amount": "1.001"}, {"amount": "NaN"}, {"client_id": "x"}, {"moved_on": 0}, {"amount": None}]
    )
    @pytest.mark.asyncio
    async def test_what_is_no_amount_is_a_validation_error(self, api, changes):
        goal = await _saved(api)
        for how in ("set-aside", "take-out"):
            refused = await _call(api, "POST", f"/{goal['id']}/{how}", json={**_amount("5"), **changes})
            assert (refused.status_code, refused.json()["code"]) == (422, "validation_error")
        assert await _money(api, goal) == (0, [])

    @pytest.mark.asyncio
    async def test_a_paused_goal_takes_it_and_a_closed_one_does_not(self, api):
        goal = await _saved(api)
        await _ok(api, "POST", f"/{goal['id']}/pause")
        await _move(api, goal, "20")
        assert (await _move(api, goal, "5", how="take-out"))["goal"]["progress"]["state"] == "paused"
        await _ok(api, "POST", f"/{goal['id']}/close", json={"closed_as": "done"})
        for how in ("set-aside", "take-out"):
            refused = await _call(api, "POST", f"/{goal['id']}/{how}", json=_amount("1"))
            assert (refused.status_code, refused.json()["code"]) == (409, "savings_goal_closed")

    @pytest.mark.asyncio
    async def test_closing_frees_it_all_and_the_goal_says_what_it_had(self, api):
        goal, empty = await _saved(api), await _saved(api, "empty")
        await _move(api, goal, "80")
        for outcome in ("done", "cancelled"):
            closed = await _ok(api, "POST", f"/{goal['id']}/close", json={"closed_as": outcome})
            assert (closed["saved"], closed["saved_at_close"], closed["progress"]) == ("0.00", "80.00", None)
        assert await _money(api, goal) == (0, [(-80, "closing"), (80, "by_hand")])
        assert (await _ok(api, "GET", "/free-money"))["items"] == []
        assert (await _ok(api, "POST", f"/{empty['id']}/close", json={"closed_as": "done"}))["saved_at_close"] == "0"
        assert await _money(api, empty) == (0, [])
        listed = (await _ok(api, "GET", params={"closed": True}))["items"]
        assert [(one["name"], one["saved_at_close"]) for one in listed] == [("empty", "0"), ("goal", "80.00")]
        reopened = await _ok(api, "POST", f"/{goal['id']}/reopen")
        assert (reopened["saved"], reopened["saved_at_close"], reopened["progress"]["state"]) == ("0.00", None, "no_target")
        # Closed again with nothing in it: what it had the first time is not what it had now. Then with some.
        assert (await _ok(api, "POST", f"/{goal['id']}/close", json={"closed_as": "done"}))["saved_at_close"] == "0"
        await _ok(api, "POST", f"/{goal['id']}/reopen")
        await _move(api, goal, "15")
        assert (await _ok(api, "POST", f"/{goal['id']}/close", json={"closed_as": "done"}))["saved_at_close"] == "15.00"

    # Its movements are amounts in the currency it has, also when they add up to nothing.
    @pytest.mark.asyncio
    async def test_the_currency_stays_once_it_has_had_any(self, api):
        goal = await _saved(api)
        goal = await _ok(api, "PUT", f"/{goal['id']}", json=_edit(goal, currency="EUR"))
        for how in ("set-aside", "take-out"):
            await _move(api, goal, "10", how=how)
            refused = await _call(api, "PUT", f"/{goal['id']}", json=_edit(goal, currency="USD", name="changed"))
            assert (refused.status_code, refused.json()["code"]) == (409, "savings_goal_currency_locked")
        assert (await _ok(api, "PUT", f"/{goal['id']}", json=_edit(goal, name="changed")))["currency"] == "EUR"

    @pytest.mark.asyncio
    async def test_the_list_is_paged_newest_first_and_goes_with_the_goal(self, api):
        goal = await _saved(api)
        days = ["2026-07-02", "2026-07-03", "2026-07-02", "2026-07-01"]
        for amount, day in enumerate(days, start=1):
            await _move(api, goal, amount, moved_on=day)
        pages = [await _ok(api, "GET", f"/{goal['id']}/movements", params={"page": page, "page_size": 3}) for page in (1, 2)]
        assert [[float(one["amount"]) for one in page["items"]] for page in pages] == [[2, 3, 1], [4]]
        assert [(page["total"], page["page"], page["page_size"]) for page in pages] == [(4, 1, 3), (4, 2, 3)]
        assert (await _call(api, "DELETE", f"/{goal['id']}")).status_code == 204
        assert (await _call(api, "GET", f"/{goal['id']}/movements")).status_code == 404
        assert (await _ok(api, "GET", "/free-money"))["items"] == []
        async with api["admin"]() as s:
            left = text("SELECT count(*) FROM goal_movements WHERE user_id = :u")
            assert (await s.execute(left, {"u": api["ids"]["a"]})).scalar_one() == 0

    # How a goal is going, as the API says it. The arithmetic is test_goal_progress.py's.
    @pytest.mark.asyncio
    async def test_a_goal_that_is_behind_comes_with_its_ways_out(self, api):
        today = datetime.now(UTC).date()
        goal = await _saved(api, target="1000", due_on=(today - timedelta(days=40)).isoformat(), **_FIXED)
        progress = (await _move(api, goal, "900"))["goal"]["progress"]
        month_end = (today.replace(day=1) + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        ways = {"each_time": None, "due_on": month_end.isoformat(), "target": "900.00"}
        said = {"state": "behind", "gives": "200.00", "needed": None, "times_left": 0, "date_passed": True, "skipped_currencies": []}
        assert progress == {**said, "ways_out": ways}
        assert (await _move(api, goal, "100"))["goal"]["progress"]["state"] == "reached"


_ON_ONE_GOAL = [
    ("GET", ""),
    ("PUT", ""),
    ("PUT", "/place"),
    ("DELETE", ""),
    ("POST", "/pause"),
    ("POST", "/resume"),
    ("POST", "/close"),
    ("POST", "/reopen"),
    ("GET", "/movements"),
    ("POST", "/set-aside"),
    ("POST", "/take-out"),
]
# Every body at once: each request reads the fields it knows.
_ANY_BODY = {"name": "evil", **_DEFAULTS, "group": "room", "position": 0, "closed_as": "done", "client_id": str(uuid4()), "amount": "5"}


class TestSomebodyElses:
    @pytest.mark.parametrize(("method", "suffix"), _ON_ONE_GOAL)
    @pytest.mark.asyncio
    async def test_theirs_and_a_missing_one_are_the_same_404(self, api, method, suffix):
        theirs = await _saved(api, "theirs", user="b")
        await _ok(api, "POST", f"/{theirs['id']}/set-aside", status=201, user="b", json=_amount("10"))
        theirs = await _ok(api, "GET", f"/{theirs['id']}", user="b")
        answers = [await _call(api, method, f"/{goal_id}{suffix}", json=_ANY_BODY) for goal_id in (theirs["id"], _MISSING_ID)]
        assert [(r.status_code, r.json()) for r in answers] == [(404, {"detail": "Savings goal not found", "code": "not_found"})] * 2
        assert await _ok(api, "GET", f"/{theirs['id']}", user="b") == theirs
        assert (await _ok(api, "GET"))["items"] == []
        assert await _money(api, theirs, "b") == (10, [(10, "by_hand")])

    # Read past the policies, every sum and list still has only the owner's.
    @pytest.mark.asyncio
    async def test_each_read_of_the_money_names_the_owner_itself(self, api):
        a, theirs = api["ids"]["a"], await _saved(api, "theirs", user="b")
        await _ok(api, "POST", f"/{theirs['id']}/set-aside", status=201, user="b", json=_amount("10"))
        await _ok(api, "POST", f"/{theirs['id']}/close", user="b", json={"closed_as": "done"})
        async with api["admin"]() as s:
            for user_id, has in ((api["ids"]["b"], True), (a, False)):
                reads = [
                    (await goal_movement_repository.list_by_goal(s, theirs["id"], user_id, page=1, page_size=5))[1],
                    await goal_movement_repository.exists_for_goal(s, theirs["id"], user_id),
                    await goal_movement_repository.sum_by_goal(s, user_id, goal_id=theirs["id"]),
                    await goal_movement_repository.sum_by_currency(s, user_id),
                    await goal_movement_repository.sum_closing_by_goal(s, user_id),
                ]
                assert [bool(read) for read in reads] == [has] * 5

    # The privileged role skips the row policies, so only the statement's own owner predicate is left.
    @pytest.mark.asyncio
    async def test_each_write_names_the_owner_itself(self, api):
        a = api["ids"]["a"]
        theirs, other = [await _saved(api, name, user="b") for name in ("theirs", "other")]
        now = datetime(2026, 7, 6)
        plan = SavingsGoalPlan("evil", None, "ARS", None, SavingsGoalKind.lasting, SavingsGoalRule.none, *[None] * 5)
        async with api["admin"]() as s:
            await savings_goal_repository.update_plan(s, theirs["id"], a, plan)
            await savings_goal_repository.set_group(s, theirs["id"], a, GoalGroup.room)
            await savings_goal_repository.set_order(s, a, GoalGroup.room, [other["id"], theirs["id"]])
            await savings_goal_repository.mark_edited(s, theirs["id"], a, now)
            await savings_goal_repository.set_paused(s, theirs["id"], a, now)
            await savings_goal_repository.set_closed(s, theirs["id"], a, now, "done")
            await savings_goal_repository.delete(s, theirs["id"], a)
            await s.commit()
        assert (await _ok(api, "GET", user="b"))["items"] == [theirs, other]

    # B's places have a gap that only numbering B's goals may close.
    @pytest.mark.asyncio
    async def test_numbering_one_persons_goals_leaves_everybody_elses(self, api):
        theirs = await _saved(api, "theirs", user="b")
        async with api["admin"]() as s:
            await s.execute(text("UPDATE savings_goals SET position = 7 WHERE goal_id = :i"), {"i": theirs["id"]})
            await savings_goal_repository.renumber(s, api["ids"]["a"])
            await s.commit()
        assert (await _ok(api, "GET", f"/{theirs['id']}", user="b"))["position"] == 7


class TestWhoMayCall:
    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("GET", ""),
            ("POST", ""),
            ("GET", "/free-money"),
            ("GET", "/groups"),
            ("PUT", "/groups/order"),
            ("PUT", "/groups/room/name"),
            ("PUT", "/groups/room/fill"),
            *((method, f"/1{suffix}") for method, suffix in _ON_ONE_GOAL),
        ],
    )
    @pytest.mark.asyncio
    async def test_a_personal_api_key_is_refused(self, api, method, path):
        user = User(id=api["ids"]["a"], email=_EMAILS["a"], name="n", password_hash="h", session_epoch=0)
        async with api["app"]() as s:
            set_session_user(s, user.id)
            _, raw_key = await api_key_service.create_key(s, user, name="shortcut")
        headers = {"Authorization": f"Bearer {raw_key}"}
        # The key itself works, on an endpoint that takes one.
        assert (await api["client"].get("/settings", headers=headers)).status_code == 200
        refused = await api["client"].request(method, f"/savings-goals{path}", headers=headers, json=_ANY_BODY)
        assert (refused.status_code, refused.json()["code"]) == (401, "invalid_auth_token")
