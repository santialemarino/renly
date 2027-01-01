import asyncio
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from sqlalchemy import text

from app.services import settings_service, task_service
from tests.integration.test_tasks_api import _call, _listed, _saved, api, pytestmark

# Repeating tasks over HTTP: what doing, putting back, deleting and editing one leaves of its series, asked of
# a real Postgres because a series having one task to do is the table's rule and two requests at once are its
# locks. Which day comes next is tests/unit/test_task_repeat.py's question.
#
# It is 10:00 UTC on Monday 6 July 2026 unless a test moves the clock.

__all__ = ["api", "pytestmark"]

_DAILY = {"every": 1, "unit": "day"}
_MONDAYS = {"every": 1, "unit": "week", "weekdays": [1]}


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    class Clock(datetime):
        at = datetime(2026, 7, 6, 10, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.at

    for module in (settings_service, task_service):
        monkeypatch.setattr(module, "datetime", Clock)
    return Clock


# A repeating task, saved for the Monday unless told otherwise.
async def _repeating(api, repeat: dict, **fields) -> dict:
    return await _saved(api, **{"due_on": "2026-07-06", "repeat": repeat, **fields})


async def _do(api, task: dict) -> dict:
    response = await _call(api, "POST", f"/tasks/{task['id']}/done")
    assert response.status_code == 200, response.text
    return response.json()


async def _put_back(api, task: dict) -> dict:
    response = await _call(api, "POST", f"/tasks/{task['id']}/put-back")
    assert response.status_code == 200, response.text
    return response.json()


async def _edit(api, task: dict, **fields):
    body = {name: task[name] for name in ("title", "due_on", "repeat")}
    return await _call(api, "PUT", f"/tasks/{task['id']}", json={**body, **fields})


async def _to_do(api, user: str = "a") -> list[dict]:
    return (await _call(api, "GET", user=user)).json()["items"]


async def _set_timezone(api, name: str) -> None:
    async with api["admin"]() as s:
        await s.execute(
            text("INSERT INTO user_settings (user_id, settings) VALUES (:u, jsonb_build_object('timezone', CAST(:tz AS text)))"),
            {"u": api["ids"]["a"], "tz": name},
        )
        await s.commit()


# The columns no response carries, by task id.
async def _hidden(api, *tasks: dict) -> list[tuple]:
    async with api["admin"]() as s:
        query = text("SELECT id, repeat_anchor::text, repeat_series, follows_client_id::text, repeat_on::text FROM tasks WHERE id = ANY(:ids)")
        rows = {row[0]: tuple(row[1:]) for row in (await s.execute(query, {"ids": [t["id"] for t in tasks]})).all()}
    return [rows[task["id"]] for task in tasks]


class TestSaving:
    @pytest.mark.asyncio
    async def test_the_response_says_the_rule_the_place_and_the_next_day(self, api):
        rule = {"every": 2, "unit": "week", "weekdays": [4, 1], "from": "due", "times": 12}
        task = await _repeating(api, rule)
        place = {"anchor_on": "2026-07-06", "stands_on": "2026-07-06", "position": 1, "next_on": "2026-07-09"}
        assert task["repeat"] == {**rule, "weekdays": [1, 4], "month_by": None, "until": None, **place}
        assert await _to_do(api) == [task]

    # 02:30 UTC on the 6th is still the evening of the 5th in Buenos Aires.
    @pytest.mark.asyncio
    async def test_with_no_day_it_starts_on_the_persons_today(self, api, clock):
        await _set_timezone(api, "America/Argentina/Buenos_Aires")
        clock.at = datetime(2026, 7, 6, 2, 30, tzinfo=UTC)
        task = await _repeating(api, _DAILY, due_on=None)
        assert (task["due_on"], task["repeat"]["next_on"]) == ("2026-07-05", "2026-07-06")
        assert (await _saved(api, "a one-off"))["due_on"] is None

    @pytest.mark.asyncio
    async def test_an_end_before_the_first_day_is_refused(self, api):
        body = {"client_id": str(uuid4()), "title": "x", "repeat": {**_DAILY, "until": "2026-07-05"}}
        for due_on in ("2026-07-06", None):
            refused = await _call(api, "POST", json={**body, "due_on": due_on})
            assert (refused.status_code, refused.json()["code"]) == (422, "task_repeat_ends_before_start")
        assert await _listed(api) == ([], 0)

    @pytest.mark.asyncio
    async def test_a_retry_after_midnight_still_finds_what_was_saved(self, api, clock):
        fields = {"client_id": uuid4(), "due_on": None}
        first = await _repeating(api, {**_DAILY, "until": "2026-07-06"}, **fields)
        clock.at = datetime(2026, 7, 7, 10, tzinfo=UTC)
        assert await _repeating(api, {**_DAILY, "until": "2026-07-06"}, **fields) == first

    @pytest.mark.asyncio
    async def test_half_a_rule_is_a_validation_error(self, api):
        task = await _repeating(api, _DAILY)
        half = {"every": 1, "unit": "week"}
        refusals = [await _call(api, "POST", json={"client_id": str(uuid4()), "title": "x", "repeat": half}), await _edit(api, task, repeat=half)]
        assert [(r.status_code, r.json()["code"]) for r in refusals] == [(422, "validation_error")] * 2
        assert await _to_do(api) == [task]


class TestDone:
    @pytest.mark.asyncio
    async def test_it_leaves_the_next_time_in_its_place(self, api):
        task = await _repeating(api, {**_MONDAYS, "times": 3}, title="water the plants")
        done = await _do(api, task)
        following = done["next"]
        assert following == {
            **task,
            **{name: following[name] for name in ("id", "client_id", "created_at", "updated_at")},
            "due_on": "2026-07-13",
            "repeat": {**task["repeat"], "stands_on": "2026-07-13", "position": 2, "next_on": "2026-07-20"},
        }
        assert following["id"] != task["id"] and following["client_id"] != task["client_id"]
        assert done["repeat"] == {**task["repeat"], "next_on": None}
        assert (await _to_do(api), await _listed(api, done=True)) == ([following], ([task["id"]], 1))
        first, second = await _hidden(api, task, following)
        assert first[2] is None and second == ("2026-07-06", first[1], task["client_id"], "2026-07-13")

    @pytest.mark.asyncio
    async def test_doing_it_again_finds_the_same_next_one(self, api):
        task = await _repeating(api, _DAILY)
        done = await _do(api, task)
        assert await _do(api, task) == done
        assert await _listed(api) == ([done["next"]["id"]], 1)

        # Once that one is done too, the first has nothing after it to show.
        await _do(api, done["next"])
        assert (await _do(api, task))["next"] is None

    @pytest.mark.asyncio
    async def test_ticks_at_the_same_time_leave_one(self, api):
        task = await _repeating(api, _DAILY)
        answers = await asyncio.gather(*(_do(api, task) for _ in range(8)))
        assert len({answer["next"]["id"] for answer in answers}) == 1 and len({answer["done_at"] for answer in answers}) == 1
        assert await _listed(api) == ([answers[0]["next"]["id"]], 1)

    @pytest.mark.parametrize("end", [{"times": 2}, {"until": "2026-07-07"}], ids=["after two times", "on the 7th"])
    @pytest.mark.asyncio
    async def test_nothing_follows_the_last_one(self, api, end):
        task = await _repeating(api, {**_DAILY, **end})
        last = (await _do(api, task))["next"]
        assert (last["due_on"], last["repeat"]["next_on"]) == ("2026-07-07", None)
        assert (await _do(api, last))["next"] is None
        assert (await _listed(api), (await _listed(api, done=True))[1]) == (([], 0), 2)

    # 02:30 UTC on the 7th is still the evening of the 6th in Buenos Aires.
    @pytest.mark.parametrize(("timezone", "expected"), [("America/Argentina/Buenos_Aires", "2026-07-07"), ("UTC", "2026-07-08")])
    @pytest.mark.parametrize("counted_from", ["due", "done"])
    @pytest.mark.asyncio
    async def test_the_day_it_is_done_is_the_persons_own(self, api, clock, timezone, expected, counted_from):
        await _set_timezone(api, timezone)
        task = await _repeating(api, {**_DAILY, "from": counted_from})
        clock.at = datetime(2026, 7, 7, 2, 30, tzinfo=UTC)
        assert (await _to_do(api))[0]["repeat"]["next_on"] == expected
        following = (await _do(api, task))["next"]
        assert following["due_on"] == expected
        # Put back a day later, the next one is still recognised by the day this one was done.
        clock.at = datetime(2026, 7, 8, 12, tzinfo=UTC)
        assert (await _put_back(api, task))["repeat"] is not None
        assert await _listed(api) == ([task["id"]], 1)


class TestPutBack:
    @pytest.mark.asyncio
    async def test_it_takes_the_place_of_an_untouched_next_one(self, api):
        task = await _repeating(api, {**_MONDAYS, "times": 3})
        await _do(api, task)
        back = await _put_back(api, task)
        assert back == {**task, "updated_at": back["updated_at"]}
        assert (await _to_do(api), await _listed(api, done=True)) == ([back], ([], 0))
        assert await _put_back(api, task) == back
        assert (await _do(api, task))["next"]["repeat"]["position"] == 2

    @pytest.mark.asyncio
    async def test_saved_with_nothing_changed_or_moved_and_moved_back_is_untouched(self, api):
        task = await _repeating(api, _DAILY)
        following = (await _do(api, task))["next"]
        assert (await _edit(api, following)).status_code == 200
        for due_on in ("2026-07-09", following["due_on"]):
            await _call(api, "PUT", f"/tasks/{following['id']}/day", json={"due_on": due_on})
        assert (await _put_back(api, task))["repeat"] == task["repeat"]
        assert await _listed(api) == ([task["id"]], 1)

    # What became of the next one, and how many tasks there are to do once the first is put back beside it.
    @pytest.mark.parametrize(
        ("change", "to_do"),
        [
            pytest.param(lambda api, t: _edit(api, t, title="another"), 2, id="another title"),
            pytest.param(lambda api, t: _call(api, "PUT", f"/tasks/{t['id']}/day", json={"due_on": "2026-07-09"}), 2, id="moved"),
            pytest.param(lambda api, t: _edit(api, t, repeat={**_DAILY, "every": 2}), 2, id="another rule"),
            pytest.param(lambda api, t: _edit(api, t, repeat=None), 2, id="stopped repeating"),
            pytest.param(lambda api, t: _call(api, "POST", f"/tasks/{t['id']}/done"), 2, id="done"),
            pytest.param(lambda api, t: _call(api, "DELETE", f"/tasks/{t['id']}"), 2, id="only that one deleted"),
            pytest.param(lambda api, t: _call(api, "DELETE", f"/tasks/{t['id']}", params={"scope": "all"}), 1, id="all deleted"),
        ],
    )
    @pytest.mark.asyncio
    async def test_it_comes_back_as_a_one_off_when_the_series_went_on(self, api, change, to_do):
        task = await _repeating(api, _DAILY)
        assert (await change(api, (await _do(api, task))["next"])).is_success
        others = await _to_do(api)
        back = await _put_back(api, task)
        assert back == {**task, "repeat": None, "updated_at": back["updated_at"]}
        assert await _to_do(api) == [back, *others] and len(others) + 1 == to_do
        assert (await _hidden(api, task))[0][:2] == (None, None)
        assert (await _do(api, task))["next"] is None

    @pytest.mark.asyncio
    async def test_the_last_one_repeats_again(self, api):
        last = await _repeating(api, {**_DAILY, "times": 1})
        await _do(api, last)
        back = await _put_back(api, last)
        assert back == {**last, "updated_at": back["updated_at"]}

    @pytest.mark.asyncio
    async def test_one_after_another_unwinds_the_series(self, api):
        first = await _repeating(api, _DAILY)
        second = (await _do(api, first))["next"]
        await _do(api, second)
        assert (await _put_back(api, second))["repeat"]["next_on"] == "2026-07-08"
        assert (await _put_back(api, first))["repeat"] == first["repeat"]
        assert (await _listed(api), await _listed(api, done=True)) == (([first["id"]], 1), ([], 0))

    @pytest.mark.asyncio
    async def test_at_the_same_time_it_happens_once(self, api):
        task = await _repeating(api, _DAILY)
        await _do(api, task)
        answers = await asyncio.gather(*(_put_back(api, task) for _ in range(6)))
        assert all(answer == answers[0] for answer in answers) and answers[0]["repeat"] is not None
        assert await _listed(api) == ([task["id"]], 1)

    # Whichever comes first, there is one task of the series to do and nobody gets an error.
    @pytest.mark.asyncio
    async def test_racing_the_next_one_being_done_leaves_one_of_the_series(self, api):
        for _ in range(5):
            task = await _repeating(api, _DAILY)
            following = (await _do(api, task))["next"]
            back, ticked = await asyncio.gather(_put_back(api, task), _call(api, "POST", f"/tasks/{following['id']}/done"))
            assert (back["repeat"] is None, ticked.status_code) in ((True, 200), (False, 404))
            async with api["admin"]() as s:
                query = text("SELECT count(*) FROM tasks WHERE user_id = :u AND done_at IS NULL AND repeat_series IS NOT NULL")
                assert (await s.execute(query, {"u": api["ids"]["a"]})).scalar_one() == 1
                await s.execute(text("DELETE FROM tasks WHERE user_id = :u"), {"u": api["ids"]["a"]})
                await s.commit()


# Mondays, where the one of the 13th was moved: the next is counted from the 13th and from the day it is done or
# skipped, never from the day it was moved to.
class TestMovedOffItsDay:
    @pytest.mark.parametrize("path", ["", "/day"], ids=["edited", "moved"])
    @pytest.mark.parametrize("action", ["done", "delete"])
    @pytest.mark.parametrize(
        ("moved_to", "today", "expected"),
        [("2026-07-10", 10, "2026-07-20"), ("2026-07-15", 15, "2026-07-20"), ("2026-07-22", 14, "2026-07-20"), ("2026-07-22", 22, "2026-07-27")],
        ids=["to the Friday before", "to the Wednesday after", "past the next Monday, done early", "past the next Monday, done then"],
    )
    @pytest.mark.asyncio
    async def test_the_next_one_is_the_next_monday(self, api, clock, moved_to, today, expected, action, path):
        second = (await _do(api, await _repeating(api, _MONDAYS)))["next"]
        clock.at = datetime(2026, 7, today, 10, tzinfo=UTC)
        body = {"due_on": moved_to, **({"title": second["title"], "repeat": second["repeat"]} if path == "" else {})}
        moved = (await _call(api, "PUT", f"/tasks/{second['id']}{path}", json=body)).json()
        assert (moved["due_on"], moved["repeat"]["next_on"]) == (moved_to, expected)

        response = await _call(api, *(("POST", f"/tasks/{second['id']}/done") if action == "done" else ("DELETE", f"/tasks/{second['id']}")))
        assert response.is_success
        [third] = await _to_do(api)
        assert (third["due_on"], (await _hidden(api, third))[0][3]) == (expected, expected)
        if action == "done":
            # The next one is untouched, so the moved one takes its place back, on the day it was moved to.
            back = await _put_back(api, second)
            assert back == {**moved, "updated_at": back["updated_at"]}
            assert await _to_do(api) == [back]

    # The first one stands for its own day too, so bringing it forward does not repeat it.
    @pytest.mark.asyncio
    async def test_the_first_one_brought_forward_does_not_come_back(self, api):
        first = await _repeating(api, _MONDAYS, due_on="2026-07-13")
        await _call(api, "PUT", f"/tasks/{first['id']}/day", json={"due_on": "2026-07-06"})
        assert (await _do(api, first))["next"]["due_on"] == "2026-07-20"


class TestDelete:
    @pytest.mark.parametrize("params", [{}, {"scope": "this"}], ids=["by default", "asked for"])
    @pytest.mark.asyncio
    async def test_only_this_time_leaves_the_next(self, api, params):
        first = await _repeating(api, {**_MONDAYS, "times": 3})
        second = (await _do(api, first))["next"]
        assert (await _call(api, "DELETE", f"/tasks/{second['id']}", params=params)).status_code == 204
        [third] = await _to_do(api)
        assert third["id"] != second["id"]
        assert (third["due_on"], third["repeat"]["position"], third["repeat"]["next_on"]) == ("2026-07-20", 3, None)
        [hidden, first_hidden] = await _hidden(api, third, first)
        assert hidden == ("2026-07-06", first_hidden[1], first["client_id"], "2026-07-20")

        # Sent again, it does not take the next one as well.
        assert (await _call(api, "DELETE", f"/tasks/{second['id']}", params=params)).status_code == 404
        assert await _to_do(api) == [third]
        assert (await _call(api, "DELETE", f"/tasks/{third['id']}")).status_code == 204
        assert (await _listed(api), await _listed(api, done=True)) == (([], 0), ([first["id"]], 1))

    # Three weeks from the day skipped, not from today: from today it would fall before the one skipped.
    @pytest.mark.asyncio
    async def test_one_counted_from_the_day_done_is_skipped_from_its_own_day(self, api):
        task = await _repeating(api, {"every": 3, "unit": "week", "from": "done"}, due_on="2026-08-03")
        assert task["repeat"]["next_on"] == "2026-07-27"
        await _call(api, "DELETE", f"/tasks/{task['id']}")
        assert [t["due_on"] for t in await _to_do(api)] == ["2026-08-24"]

    @pytest.mark.asyncio
    async def test_all_of_them_ends_the_series_and_keeps_the_done_ones(self, api):
        first = await _repeating(api, _DAILY)
        second = (await _do(api, first))["next"]
        assert (await _call(api, "DELETE", f"/tasks/{second['id']}", params={"scope": "all"})).status_code == 204
        assert (await _listed(api), await _listed(api, done=True)) == (([], 0), ([first["id"]], 1))

    @pytest.mark.parametrize("scope", ["this", "all"])
    @pytest.mark.asyncio
    async def test_a_done_one_is_just_deleted(self, api, scope):
        first = await _repeating(api, _DAILY)
        second = (await _do(api, first))["next"]
        assert (await _call(api, "DELETE", f"/tasks/{first['id']}", params={"scope": scope})).status_code == 204
        assert (await _to_do(api), await _listed(api, done=True)) == ([second], ([], 0))

    @pytest.mark.asyncio
    async def test_another_scope_is_refused(self, api):
        task = await _repeating(api, _DAILY)
        assert (await _call(api, "DELETE", f"/tasks/{task['id']}", params={"scope": "some"})).status_code == 422
        assert await _to_do(api) == [task]


class TestEdit:
    @pytest.mark.parametrize("path", ["", "/day"], ids=["the edit", "the move"])
    @pytest.mark.asyncio
    async def test_another_day_moves_only_this_time(self, api, path):
        task = await _repeating(api, {**_MONDAYS, "times": 3})
        await _do(api, task)
        [second] = await _to_do(api)
        body = {"due_on": "2026-07-15", **({"title": "moved", "repeat": second["repeat"]} if path == "" else {})}
        moved = (await _call(api, "PUT", f"/tasks/{second['id']}{path}", json=body)).json()
        assert (moved["due_on"], moved["repeat"]) == ("2026-07-15", second["repeat"])
        [hidden] = await _hidden(api, second)
        assert (hidden[0], hidden[3]) == ("2026-07-06", "2026-07-13")

    @pytest.mark.asyncio
    async def test_other_settings_start_the_pattern_and_the_count_again(self, api):
        first = await _repeating(api, {**_DAILY, "times": 3})
        second = (await _do(api, first))["next"]
        rule = {"every": 1, "unit": "month", "month_by": "day", "times": 5}
        edited = (await _edit(api, second, due_on="2026-08-31", repeat=rule)).json()
        assert (edited["due_on"], edited["repeat"]["position"], edited["repeat"]["next_on"]) == ("2026-08-31", 1, "2026-09-30")
        [hidden] = await _hidden(api, second)
        assert (hidden[0], hidden[3]) == ("2026-08-31", "2026-08-31")

    # A task for the 31st that sits on 28 February would otherwise be one for the 28th from then on.
    @pytest.mark.parametrize("end", [{"until": "2026-12-31"}, {"times": 5}, {}], ids=["a day", "a number", "never"])
    @pytest.mark.parametrize("before", [{"until": "2026-06-30"}, {"times": 9}, {}], ids=["from a day", "from a number", "from never"])
    @pytest.mark.asyncio
    async def test_another_end_alone_keeps_the_pattern_and_the_series(self, api, clock, before, end):
        rule = {"every": 1, "unit": "month", "month_by": "day"}
        first = await _repeating(api, {**rule, **before}, due_on="2026-01-31")
        clock.at = datetime(2026, 1, 31, 10, tzinfo=UTC)
        second = (await _do(api, first))["next"]
        clock.at = datetime(2026, 2, 27, 10, tzinfo=UTC)
        hidden = await _hidden(api, second)
        edited = (await _edit(api, second, title="the rent", due_on="2026-02-27", repeat={**rule, **end})).json()
        assert (edited["title"], edited["due_on"]) == ("the rent", "2026-02-27")
        repeat = edited["repeat"]
        assert (repeat["until"], repeat["times"]) == (end.get("until"), end.get("times"))
        assert (repeat["anchor_on"], repeat["stands_on"], repeat["next_on"]) == ("2026-01-31", "2026-02-28", "2026-03-31")
        assert await _hidden(api, second) == hidden
        # It is the second of them only where the times were already counted.
        assert repeat["position"] == (None if "times" not in end else 2 if "times" in before else 1)

    @pytest.mark.asyncio
    async def test_fewer_times_leave_fewer_to_do_and_never_less_than_this_one(self, api):
        task = await _repeating(api, {**_DAILY, "times": 12})
        for _ in range(2):
            task = (await _do(api, task))["next"]
        assert task["repeat"]["position"] == 3
        refused = await _edit(api, task, repeat={**_DAILY, "times": 2})
        assert (refused.status_code, refused.json()["code"]) == (422, "task_repeat_ends_before_start")
        assert await _to_do(api) == [task]

        ten = (await _edit(api, task, repeat={**_DAILY, "times": 10})).json()
        assert (ten["repeat"]["position"], ten["repeat"]["times"], ten["repeat"]["next_on"]) == (3, 10, "2026-07-09")
        async with api["admin"]() as s:
            assert (await s.execute(text("SELECT repeat_remaining FROM tasks WHERE id = :id"), {"id": task["id"]})).scalar_one() == 8
        last = (await _edit(api, ten, repeat={**_DAILY, "times": 3})).json()
        assert (last["repeat"]["position"], last["repeat"]["next_on"]) == (3, None)
        assert (await _do(api, last))["next"] is None

    @pytest.mark.asyncio
    async def test_an_end_alone_cannot_be_before_the_day(self, api):
        task = await _repeating(api, _DAILY)
        refused = await _edit(api, task, repeat={**_DAILY, "until": "2026-07-05"})
        assert (refused.status_code, refused.json()["code"]) == (422, "task_repeat_ends_before_start")
        assert await _to_do(api) == [task]

    @pytest.mark.asyncio
    async def test_it_can_start_and_stop_repeating(self, api):
        task = await _saved(api)
        started = (await _edit(api, task, repeat=_DAILY)).json()
        assert (started["due_on"], started["repeat"]["next_on"]) == ("2026-07-06", "2026-07-07")
        stopped = (await _edit(api, started, due_on=None, repeat=None)).json()
        assert stopped == {**task, "updated_at": stopped["updated_at"]}
        assert (await _do(api, task))["next"] is None

    @pytest.mark.asyncio
    async def test_the_day_of_a_repeating_one_cannot_be_cleared(self, api):
        task = await _repeating(api, _DAILY)
        refused = await _call(api, "PUT", f"/tasks/{task['id']}/day", json={"due_on": None})
        assert (refused.status_code, refused.json()["code"]) == (422, "task_repeat_needs_day")
        assert await _to_do(api) == [task]

    # A last time left undone can still be moved to today, past the end; only new settings must end in time.
    @pytest.mark.asyncio
    async def test_the_end_binds_new_settings_and_not_a_move(self, api):
        task = await _repeating(api, {**_DAILY, "until": "2026-07-06"})
        moved = (await _edit(api, task, due_on="2026-07-08")).json()
        assert (moved["due_on"], moved["repeat"]) == ("2026-07-08", task["repeat"])
        refused = await _edit(api, moved, repeat={**_DAILY, "until": "2026-07-07"})
        assert (refused.status_code, refused.json()["code"]) == (422, "task_repeat_ends_before_start")
        assert await _to_do(api) == [moved]

    @pytest.mark.asyncio
    async def test_a_done_one_keeps_its_settings(self, api):
        task = await _repeating(api, _DAILY)
        await _do(api, task)
        for repeat in (None, {**_DAILY, "every": 2}, {**_DAILY, "times": 3}):
            refused = await _edit(api, task, repeat=repeat)
            assert (refused.status_code, refused.json()["code"]) == (409, "task_repeat_locked")
        assert (await _edit(api, task, title="fixed")).json()["title"] == "fixed"


@pytest.mark.asyncio
async def test_a_restored_series_goes_on_and_back(api):
    task = await _repeating(api, {**_MONDAYS, "times": 3})
    await _do(api, task)
    export = (await _call(api, "GET", "/me/export")).content
    restored = await _call(api, "POST", "/restore", user="b", files={"file": ("renly-export.json", export, "application/json")})
    assert restored.status_code == 200, restored.text
    [second] = await _to_do(api, user="b")
    assert (second["due_on"], second["repeat"]["position"]) == ("2026-07-13", 2)
    [first] = (await _call(api, "GET", user="b", params={"done": True})).json()["items"]
    third = (await _call(api, "POST", f"/tasks/{second['id']}/done", user="b")).json()["next"]
    assert (third["due_on"], third["repeat"]["position"]) == ("2026-07-20", 3)
    for one in (second, first):
        assert (await _call(api, "POST", f"/tasks/{one['id']}/put-back", user="b")).json()["repeat"]["times"] == 3
    assert [t["id"] for t in await _to_do(api, user="b")] == [first["id"]]


@pytest.mark.asyncio
async def test_deleting_somebody_elses_changes_nothing(api):
    theirs = await _saved(api, user="b", due_on="2026-07-06", repeat=_DAILY)
    for scope in ("this", "all"):
        assert (await _call(api, "DELETE", f"/tasks/{theirs['id']}", params={"scope": scope})).status_code == 404
    assert await _to_do(api, user="b") == [theirs]
