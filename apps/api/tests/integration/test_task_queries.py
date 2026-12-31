import itertools
import json
import os
from datetime import date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models.task import TASK_TITLE_MAX_LENGTH, Task, TaskRepeatFrom, TaskRepeatMonthBy, TaskRepeatUnit
from app.models.user import User
from app.repositories import export_repository, task_repository
from app.schemas.task import TaskRepeat
from app.services import restore_service

# What only a real Postgres can answer about tasks: which list a task is on and in what order, what the
# table refuses, and that a backup restores without repeating a task or breaking a series.
#
# Admin role (renly_admin, BYPASSRLS): who may see a task is test_rls_isolation.py's question.

DB_URL = os.getenv("LEDGER_TEST_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="set LEDGER_TEST_DATABASE_URL (a real Postgres with the schema applied) to run these",
)

_EMAILS = ("tasks_a@test.local", "tasks_b@test.local")
_START = datetime(2026, 7, 1, 12, 0)
_DAY = date(2026, 7, 6)
_SERIES = UUID("00000000-0000-4000-8000-000000000001")

# One whole rule per shape the table knows; each refusal below is one of these with a single thing wrong.
_DAILY = {
    "due_on": _DAY,
    "repeat_unit": TaskRepeatUnit.day,
    "repeat_every": 1,
    "repeat_from": TaskRepeatFrom.due,
    "repeat_anchor": _DAY,
    "repeat_on": _DAY,
    "repeat_series": _SERIES,
}
_WEEKLY = {**_DAILY, "repeat_unit": TaskRepeatUnit.week, "repeat_weekdays": [1, 3]}
_MONTHLY = {**_DAILY, "repeat_unit": TaskRepeatUnit.month, "repeat_month_by": TaskRepeatMonthBy.day}
_FROM_DONE = {"repeat_from": TaskRepeatFrom.done}


# Two users with no tasks. Everything the tests write hangs off them and cascades away with them.
@pytest_asyncio.fixture
async def users():
    engine = create_async_engine(DB_URL)
    async with AsyncSession(engine, expire_on_commit=False) as session:
        await _cleanup(session)
        insert = text("INSERT INTO users (name, email, password_hash) VALUES ('t', :e, 'h') RETURNING id")
        ids = [(await session.execute(insert, {"e": email})).scalar_one() for email in _EMAILS]
        await session.commit()
        try:
            yield {"session": session, "a": ids[0], "b": ids[1]}
        finally:
            await session.rollback()
            await _cleanup(session)
    await engine.dispose()


async def _cleanup(session: AsyncSession) -> None:
    await session.execute(text("DELETE FROM users WHERE email = ANY(:e)"), {"e": list(_EMAILS)})
    await session.commit()


async def _add(session: AsyncSession, user_id: int, title: str = "task", **fields) -> Task:
    task = Task(**{"user_id": user_id, "client_id": uuid4(), "title": title, **fields})
    session.add(task)
    await session.flush()
    return task


class TestTheLists:
    @pytest.mark.asyncio
    async def test_a_task_is_on_exactly_one_of_the_two_lists(self, users):
        session, a = users["session"], users["a"]
        await _add(session, a, "open")
        await _add(session, a, "finished", done_at=_START)
        await _add(session, users["b"], "somebody else's")
        await _add(session, users["b"], "somebody else's, finished", done_at=_START)

        to_do, to_do_total = await task_repository.list_by_user(session, a)
        done, done_total = await task_repository.list_by_user(session, a, done=True)
        assert ([t.title for t in to_do], to_do_total) == (["open"], 1)
        assert ([t.title for t in done], done_total) == (["finished"], 1)

    @pytest.mark.asyncio
    async def test_to_do_goes_by_day_then_oldest_first_with_no_day_last(self, users):
        # Inserted so that neither the ids nor the creation dates alone give the order asserted.
        session, a = users["session"], users["a"]
        for title, due_on, created_day in (
            ("no day, newer", None, 1),
            ("no day, older", None, 0),
            ("later", _DAY + timedelta(days=1), 0),
            ("sooner, newer", _DAY, 3),
            ("sooner, older", _DAY, 2),
        ):
            await _add(session, a, title, due_on=due_on, created_at=_START + timedelta(days=created_day))
        tasks, _ = await task_repository.list_by_user(session, a)
        assert [t.title for t in tasks] == ["sooner, older", "sooner, newer", "later", "no day, older", "no day, newer"]

    @pytest.mark.asyncio
    async def test_done_goes_by_when_it_was_done_last_first(self, users):
        # The last done is the first inserted, the oldest and the one planned earliest.
        session, a = users["session"], users["a"]
        for days in (2, 1, 0):
            when = _START + timedelta(days=days)
            await _add(session, a, f"done {days}", done_at=when, created_at=_START - timedelta(days=days), due_on=_DAY - timedelta(days=days))
        tasks, _ = await task_repository.list_by_user(session, a, done=True)
        assert [t.title for t in tasks] == ["done 2", "done 1", "done 0"]

    @pytest.mark.parametrize("done", [False, True], ids=["to do", "done"])
    @pytest.mark.asyncio
    async def test_pages_neither_repeat_nor_skip_tasks_that_tie(self, users, done):
        session, a = users["session"], users["a"]
        ids = [(await _add(session, a, due_on=_DAY, created_at=_START, done_at=_START if done else None)).id for _ in range(25)]
        pages = [await task_repository.list_by_user(session, a, done=done, page=page, page_size=10) for page in (1, 2, 3)]
        assert [len(tasks) for tasks, _ in pages] == [10, 10, 5]
        assert {total for _, total in pages} == {25}
        assert [t.id for tasks, _ in pages for t in tasks] == sorted(ids, reverse=done)


class TestTheTitleAndTheIds:
    @pytest.mark.parametrize("title", ["x", "  x  ", "ñ" * TASK_TITLE_MAX_LENGTH], ids=["one", "padded", "longest"])
    @pytest.mark.asyncio
    async def test_it_accepts_any_title_up_to_the_limit(self, users, title):
        assert (await _add(users["session"], users["a"], title)).id is not None

    @pytest.mark.parametrize(
        ("title", "constraint"),
        [
            ("", "tasks_title_not_blank"),
            (" \n\t ", "tasks_title_not_blank"),
            ("x" * (TASK_TITLE_MAX_LENGTH + 1), "tasks_title_length"),
        ],
        ids=["empty", "whitespace", "one too long"],
    )
    @pytest.mark.asyncio
    async def test_it_refuses_a_blank_or_over_long_one(self, users, title, constraint):
        with pytest.raises(IntegrityError, match=constraint):
            await _add(users["session"], users["a"], title)

    @pytest.mark.asyncio
    async def test_a_client_id_is_held_once_per_user_and_never_globally(self, users):
        session, client_id = users["session"], uuid4()
        await _add(session, users["a"], client_id=client_id)
        await _add(session, users["b"], client_id=client_id)
        with pytest.raises(IntegrityError, match="tasks_client_id_once"):
            await _add(session, users["a"], client_id=client_id)


class TestASeries:
    @pytest.mark.asyncio
    async def test_it_has_one_task_to_do_and_any_number_done(self, users):
        session, a = users["session"], users["a"]
        for days in range(3):
            await _add(session, a, done_at=_START + timedelta(days=days), **_DAILY)
        await _add(session, a, **_DAILY)
        with pytest.raises(IntegrityError, match="tasks_one_to_do_per_series"):
            await _add(session, a, **_DAILY)

    @pytest.mark.asyncio
    async def test_two_users_can_each_have_it_to_do(self, users):
        mine = await _add(users["session"], users["a"], **_DAILY)
        theirs = await _add(users["session"], users["b"], **_DAILY)
        assert mine.id != theirs.id


class TestTheRepeatRule:
    @pytest.mark.parametrize(
        "rule",
        [
            _DAILY,
            {**_DAILY, "repeat_unit": TaskRepeatUnit.year, "repeat_every": 999},
            {**_DAILY, "repeat_until": _DAY},
            {**_DAILY, "repeat_times": 1, "repeat_remaining": 1},
            {**_DAILY, "repeat_times": 999, "repeat_remaining": 999},
            {**_DAILY, **_FROM_DONE},
            {**_WEEKLY, "repeat_weekdays": [7]},
            {**_WEEKLY, "repeat_weekdays": [1, 2, 3, 4, 5, 6, 7]},
            {**_WEEKLY, "repeat_weekdays": None, **_FROM_DONE},
            _MONTHLY,
            {**_MONTHLY, "repeat_month_by": TaskRepeatMonthBy.weekday},
            {**_MONTHLY, **_FROM_DONE},
        ],
        ids=[
            "daily",
            "every 999 years",
            "until a day",
            "one time",
            "999 times",
            "daily from done",
            "sundays",
            "every weekday",
            "weekly from done",
            "monthly by day",
            "monthly by weekday",
            "monthly from done",
        ],
    )
    @pytest.mark.asyncio
    async def test_it_accepts_a_whole_one_and_reads_it_back(self, users, rule):
        session = users["session"]
        task = await _add(session, users["a"], **rule)
        await session.refresh(task)
        assert {name: getattr(task, name) for name in rule} == rule

    # Each case is refused by the constraint it names and, being otherwise whole, by no other. The
    # constraints are checked in name order, so a case that broke two would still name only the first.
    @pytest.mark.parametrize(
        ("rule", "constraint"),
        [
            ({"repeat_every": 1}, "tasks_repeat_whole"),
            ({"repeat_from": TaskRepeatFrom.due}, "tasks_repeat_whole"),
            ({"repeat_anchor": _DAY}, "tasks_repeat_whole"),
            ({"repeat_on": _DAY}, "tasks_repeat_whole"),
            ({"repeat_until": _DAY}, "tasks_repeat_whole"),
            ({"repeat_times": 1, "repeat_remaining": 1}, "tasks_repeat_whole"),
            ({"repeat_weekdays": [1]}, "tasks_repeat_whole"),
            ({"repeat_month_by": TaskRepeatMonthBy.day}, "tasks_repeat_whole"),
            ({"repeat_series": _SERIES}, "tasks_repeat_whole"),
            ({**_DAILY, "repeat_every": None}, "tasks_repeat_whole"),
            ({**_DAILY, "repeat_from": None}, "tasks_repeat_whole"),
            ({**_DAILY, "repeat_anchor": None}, "tasks_repeat_whole"),
            ({**_DAILY, "repeat_on": None}, "tasks_repeat_whole"),
            ({**_DAILY, "repeat_series": None}, "tasks_repeat_whole"),
            ({**_DAILY, "due_on": None}, "tasks_repeat_has_day"),
            ({**_DAILY, "repeat_every": 0}, "tasks_repeat_every_range"),
            ({**_DAILY, "repeat_every": 1000}, "tasks_repeat_every_range"),
            ({**_DAILY, "repeat_weekdays": [1]}, "tasks_repeat_weekdays_weekly"),
            ({**_WEEKLY, "repeat_weekdays": None}, "tasks_repeat_weekdays_weekly"),
            ({**_WEEKLY, **_FROM_DONE}, "tasks_repeat_weekdays_weekly"),
            ({**_WEEKLY, "repeat_weekdays": []}, "tasks_repeat_weekdays_valid"),
            ({**_WEEKLY, "repeat_weekdays": [0]}, "tasks_repeat_weekdays_valid"),
            ({**_WEEKLY, "repeat_weekdays": [8]}, "tasks_repeat_weekdays_valid"),
            ({**_WEEKLY, "repeat_weekdays": [1, 1]}, "tasks_repeat_weekdays_valid"),
            ({**_WEEKLY, "repeat_weekdays": [1, None]}, "tasks_repeat_weekdays_valid"),
            ({**_WEEKLY, "repeat_weekdays": [[1, 2]]}, "tasks_repeat_weekdays_valid"),
            ({**_DAILY, "repeat_month_by": TaskRepeatMonthBy.day}, "tasks_repeat_month_by_monthly"),
            ({**_MONTHLY, "repeat_month_by": None}, "tasks_repeat_month_by_monthly"),
            ({**_MONTHLY, "repeat_month_by": TaskRepeatMonthBy.weekday, **_FROM_DONE}, "tasks_repeat_done_by_day"),
            ({**_DAILY, "repeat_until": _DAY, "repeat_times": 2, "repeat_remaining": 2}, "tasks_repeat_one_end"),
            ({**_DAILY, "repeat_times": 2}, "tasks_repeat_times_paired"),
            ({**_DAILY, "repeat_remaining": 2}, "tasks_repeat_times_paired"),
            ({**_DAILY, "repeat_times": 1000, "repeat_remaining": 1}, "tasks_repeat_times_range"),
            ({**_DAILY, "repeat_times": 2, "repeat_remaining": 0}, "tasks_repeat_remaining_range"),
            ({**_DAILY, "repeat_times": 2, "repeat_remaining": 3}, "tasks_repeat_remaining_range"),
        ],
    )
    @pytest.mark.asyncio
    async def test_it_refuses_a_broken_one(self, users, rule, constraint):
        with pytest.raises(IntegrityError, match=f'"{constraint}"'):
            await _add(users["session"], users["a"], **rule)

    # Every mix of the parts, good and bad: one the request let through and the table refused would be a 409
    # with no reason in it, and one only the request refused could be restored and never edited.
    @pytest.mark.asyncio
    async def test_a_request_accepts_exactly_what_the_table_does(self, users):
        session, accepted, refused = users["session"], 0, 0
        for unit, counted_from, weekdays, month_by, until, times, every in itertools.product(
            TaskRepeatUnit,
            TaskRepeatFrom,
            (None, [1], [1, 7], [1, 1], [], [0], [8]),
            (None, *TaskRepeatMonthBy),
            (None, "2026-07-06"),
            (None, 0, 1, 999, 1000),
            (0, 1, 999, 1000),
        ):
            # A step or a count out of range is tried with one ending, or the list would be ten times as long.
            if every != 1 and (times is not None or until is not None):
                continue
            sent = {"unit": unit, "from": counted_from, "weekdays": weekdays, "month_by": month_by, "until": until, "times": times, "every": every}
            try:
                TaskRepeat.model_validate(sent)
                by_request = True
            except ValidationError:
                by_request = False
            columns = {
                **{"repeat_unit": unit, "repeat_from": counted_from, "repeat_weekdays": weekdays, "repeat_month_by": month_by},
                **{"repeat_until": until and date.fromisoformat(until), "repeat_times": times, "repeat_remaining": times, "repeat_every": every},
            }
            try:
                async with session.begin_nested() as savepoint:
                    await _add(session, users["a"], **{**_DAILY, **columns})
                    await savepoint.rollback()
                by_table = True
            except IntegrityError:
                by_table = False
            assert by_request == by_table, sent
            accepted, refused = accepted + by_table, refused + (not by_table)
        assert accepted >= 50 and refused > 500


def _user(user_id: int) -> User:
    return User(id=user_id, email="t@test.local", password_hash="x", session_epoch=0)


# A user's export file, from the export's own query and the encoder its endpoint uses.
async def _export_file(session: AsyncSession, user_id: int) -> bytes:
    return json.dumps(jsonable_encoder(await export_repository.dump_user_data(session, user_id))).encode()


def _tasks_stat(result) -> tuple[int, int]:
    stat = next(s for s in result.entities if s.entity == "tasks")
    return stat.restore, stat.skipped_unresolved


class TestABackupRestores:
    @pytest.mark.asyncio
    async def test_into_another_account_with_every_column_as_it_was(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        first = await _add(session, a, "1 done", done_at=_START, created_at=_START, **{**_WEEKLY, "repeat_times": 4, "repeat_remaining": 4})
        await _add(
            session, a, "2 next", created_at=_START, follows_client_id=first.client_id, **{**_WEEKLY, "repeat_times": 4, "repeat_remaining": 3}
        )
        await _add(
            session,
            a,
            "3 monthly",
            created_at=_START,
            **{**_MONTHLY, "repeat_on": _DAY - timedelta(days=3), "repeat_until": _DAY, "repeat_series": uuid4()},
        )
        await _add(session, a, "4 one-off", created_at=_START)
        await session.commit()

        result = await restore_service.confirm_restore(session, _user(b), "renly-export.json", await _export_file(session, a))

        assert _tasks_stat(result) == (4, 0)
        # Every column but the three a restore gives a new value, so a column added later is compared too.
        rows = text("SELECT to_jsonb(t) - 'id' - 'user_id' - 'updated_at' FROM tasks t WHERE user_id = :u ORDER BY title")
        original = (await session.execute(rows, {"u": a})).scalars().all()
        assert original[1]["follows_client_id"] == original[0]["client_id"]
        assert (await session.execute(rows, {"u": b})).scalars().all() == original

    # A backup made before repeat_on existed does not name it, and the table refuses a rule without it.
    @pytest.mark.asyncio
    async def test_a_rule_from_before_its_day_was_kept_stands_for_the_planned_one(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        await _add(session, a, "1 repeats", **{**_DAILY, "repeat_on": _DAY - timedelta(days=3)})
        await _add(session, a, "2 one-off", due_on=_DAY)
        await session.commit()
        data = json.loads(await _export_file(session, a))
        assert [row.pop("repeat_on") for row in sorted(data["tasks"], key=lambda row: row["title"])] == ["2026-07-03", None]
        content = json.dumps(data).encode()

        preview = await restore_service.preview_restore(session, _user(b), "renly-export.json", content)
        confirmed = await restore_service.confirm_restore(session, _user(b), "renly-export.json", content)

        assert [_tasks_stat(r) for r in (preview, confirmed)] == [(2, 0), (2, 0)]
        tasks, _ = await task_repository.list_by_user(session, b)
        assert {t.title: t.repeat_on for t in tasks} == {"1 repeats": _DAY, "2 one-off": None}

    @pytest.mark.asyncio
    async def test_over_the_same_account_adding_only_what_is_missing(self, users):
        session, a = users["session"], users["a"]
        kept = await _add(session, a, "kept", done_at=_START, **_DAILY)
        lost = await _add(session, a, "lost", follows_client_id=kept.client_id, **_DAILY)
        lost_client_id = lost.client_id
        await session.commit()
        content = await _export_file(session, a)
        await session.delete(lost)
        await session.commit()

        preview = await restore_service.preview_restore(session, _user(a), "renly-export.json", content)
        first = await restore_service.confirm_restore(session, _user(a), "renly-export.json", content)
        again = await restore_service.confirm_restore(session, _user(a), "renly-export.json", content)

        assert [_tasks_stat(r) for r in (preview, first, again)] == [(1, 1), (1, 1), (0, 2)]
        tasks, total = await task_repository.list_by_user(session, a)
        assert ([(t.client_id, t.follows_client_id) for t in tasks], total) == ([(lost_client_id, kept.client_id)], 1)

    # The series moved on since the backup, each time in a different way. Every task is named by its place in
    # it (A, then B after it, then C), and `account` is what the account holds now.
    @pytest.mark.parametrize(
        ("backup", "account", "counts", "after"),
        [
            pytest.param({"A": "done", "B": "to do"}, {"A": "to do"}, (0, 2), {"A": "to do"}, id="put back"),
            pytest.param(
                {"A": "done", "B": "done", "C": "to do"},
                {"A": "done", "B2": "to do"},
                (1, 2),
                {"A": "done", "B": "done", "B2": "to do"},
                id="put back and done again",
            ),
            pytest.param({"A": "to do"}, {"B": "to do"}, (0, 1), {"B": "to do"}, id="first one deleted"),
        ],
    )
    @pytest.mark.asyncio
    async def test_without_a_second_task_to_do_in_a_series(self, users, backup, account, counts, after):
        session, a = users["session"], users["a"]
        client_ids = {name: uuid4() for name in ("A", "B", "B2", "C")}
        follows = {"B": client_ids["A"], "B2": client_ids["A"], "C": client_ids["B"]}

        async def hold(names: dict[str, str]) -> None:
            await session.execute(text("DELETE FROM tasks WHERE user_id = :u"), {"u": a})
            for name, state in names.items():
                done_at = _START if state == "done" else None
                await _add(session, a, name, client_id=client_ids[name], follows_client_id=follows.get(name), done_at=done_at, **_DAILY)
            await session.commit()

        await hold(backup)
        content = await _export_file(session, a)
        await hold(account)

        preview = await restore_service.preview_restore(session, _user(a), "renly-export.json", content)
        confirmed = await restore_service.confirm_restore(session, _user(a), "renly-export.json", content)

        assert [_tasks_stat(r) for r in (preview, confirmed)] == [counts, counts]
        rows = (await session.execute(text("SELECT title, done_at FROM tasks WHERE user_id = :u"), {"u": a})).all()
        assert {title: "done" if done_at else "to do" for title, done_at in rows} == after

    # Never written by an export, which reads a table that cannot hold it; a hand-edited file can.
    @pytest.mark.asyncio
    async def test_a_file_with_two_to_do_in_one_series_brings_the_first(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        await _add(session, a, "first", **_DAILY)
        await _add(session, a, "second", **{**_DAILY, "repeat_series": uuid4()})
        await session.commit()
        data = json.loads(await _export_file(session, a))
        for row in data["tasks"]:
            row["repeat_series"] = str(_SERIES)
        content = json.dumps(data).encode()

        preview = await restore_service.preview_restore(session, _user(b), "renly-export.json", content)
        confirmed = await restore_service.confirm_restore(session, _user(b), "renly-export.json", content)

        assert [_tasks_stat(r) for r in (preview, confirmed)] == [(1, 1), (1, 1)]
        tasks, _ = await task_repository.list_by_user(session, b)
        assert [t.title for t in tasks] == [data["tasks"][0]["title"]]
