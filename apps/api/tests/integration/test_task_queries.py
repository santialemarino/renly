import json
import os
from datetime import date, datetime, timedelta
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi.encoders import jsonable_encoder
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models.task import TASK_TITLE_MAX_LENGTH, Task, TaskRepeatFrom, TaskRepeatMonthBy, TaskRepeatUnit
from app.models.user import User
from app.repositories import export_repository, task_repository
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

# One whole rule per shape the table knows; each refusal below is one of these with a single thing wrong.
_DAILY = {"due_on": _DAY, "repeat_unit": TaskRepeatUnit.day, "repeat_every": 1, "repeat_from": TaskRepeatFrom.due, "repeat_anchor": _DAY}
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

    @pytest.mark.parametrize(
        ("column", "constraint"),
        [("client_id", "tasks_client_id_once"), ("follows_client_id", "tasks_follows_once")],
    )
    @pytest.mark.asyncio
    async def test_an_id_is_held_once_per_user_and_never_globally(self, users, column, constraint):
        session, value = users["session"], uuid4()
        await _add(session, users["a"], **{column: value})
        await _add(session, users["b"], **{column: value})
        with pytest.raises(IntegrityError, match=constraint):
            await _add(session, users["a"], **{column: value})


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
            ({"repeat_until": _DAY}, "tasks_repeat_whole"),
            ({"repeat_times": 1, "repeat_remaining": 1}, "tasks_repeat_whole"),
            ({"repeat_weekdays": [1]}, "tasks_repeat_whole"),
            ({"repeat_month_by": TaskRepeatMonthBy.day}, "tasks_repeat_whole"),
            ({**_DAILY, "repeat_every": None}, "tasks_repeat_whole"),
            ({**_DAILY, "repeat_from": None}, "tasks_repeat_whole"),
            ({**_DAILY, "repeat_anchor": None}, "tasks_repeat_whole"),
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
        await _add(session, a, "3 monthly", created_at=_START, **{**_MONTHLY, "repeat_until": _DAY})
        await _add(session, a, "4 one-off", created_at=_START)
        await session.commit()

        result = await restore_service.confirm_restore(session, _user(b), "renly-export.json", await _export_file(session, a))

        assert _tasks_stat(result) == (4, 0)
        # Every column but the three a restore gives a new value, so a column added later is compared too.
        rows = text("SELECT to_jsonb(t) - 'id' - 'user_id' - 'updated_at' FROM tasks t WHERE user_id = :u ORDER BY title")
        original = (await session.execute(rows, {"u": a})).scalars().all()
        assert original[1]["follows_client_id"] == original[0]["client_id"]
        assert (await session.execute(rows, {"u": b})).scalars().all() == original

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

    # Put back and done again since the backup: the series has a new next task under a new id, and the
    # one in the file follows the same task. Inserting it would fail the whole restore on tasks_follows_once.
    @pytest.mark.asyncio
    async def test_without_a_second_next_task_after_the_same_one(self, users):
        session, a = users["session"], users["a"]
        done = await _add(session, a, "done", done_at=_START, **_DAILY)
        old_next = await _add(session, a, "next in the backup", follows_client_id=done.client_id, **_DAILY)
        await _add(session, a, "unrelated, lost since")
        await session.commit()
        content = await _export_file(session, a)
        await session.execute(text("DELETE FROM tasks WHERE user_id = :u AND title LIKE 'unrelated%'"), {"u": a})
        await session.delete(old_next)
        await session.flush()
        await _add(session, a, "next today", follows_client_id=done.client_id, **_DAILY)
        await session.commit()

        result = await restore_service.confirm_restore(session, _user(a), "renly-export.json", content)

        assert _tasks_stat(result) == (1, 2)
        tasks, _ = await task_repository.list_by_user(session, a)
        assert [t.title for t in tasks] == ["next today", "unrelated, lost since"]
