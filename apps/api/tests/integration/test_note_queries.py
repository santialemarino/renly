import json
import os
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi.encoders import jsonable_encoder
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models.note import NOTE_BODY_MAX_LENGTH, Note
from app.models.user import User
from app.repositories import export_repository, note_repository
from app.services import restore_service

# What only a real Postgres can answer about notes: which list a note is on and in what order, what the
# table refuses, and that a backup restores without repeating a note.
#
# Admin role (renly_admin, BYPASSRLS): who may see a note is test_rls_isolation.py's question.

DB_URL = os.getenv("LEDGER_TEST_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="set LEDGER_TEST_DATABASE_URL (a real Postgres with the schema applied) to run these",
)

_EMAILS = ("notes_a@test.local", "notes_b@test.local")
_START = datetime(2026, 7, 1, 12, 0)


# Two users with no notes. Everything the tests write hangs off them and cascades away with them.
@pytest_asyncio.fixture
async def users():
    engine = create_async_engine(DB_URL)
    async with AsyncSession(engine, expire_on_commit=False) as session:
        await _cleanup(session)
        insert = text("INSERT INTO users (name, email, password_hash) VALUES ('n', :e, 'h') RETURNING id")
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


async def _add(session: AsyncSession, user_id: int, body: str = "note", **fields) -> Note:
    note = Note(**{"user_id": user_id, "client_id": uuid4(), "body": body, **fields})
    session.add(note)
    await session.flush()
    return note


class TestTheList:
    @pytest.mark.asyncio
    async def test_a_note_is_on_exactly_one_of_the_two_lists(self, users):
        session, a = users["session"], users["a"]
        await _add(session, a, "open")
        await _add(session, a, "finished", done_at=_START)
        await _add(session, users["b"], "somebody else's")
        await _add(session, users["b"], "somebody else's, finished", done_at=_START)

        on_list, on_list_total = await note_repository.list_by_user(session, a)
        done, done_total = await note_repository.list_by_user(session, a, done=True)
        assert ([n.body for n in on_list], on_list_total) == (["open"], 1)
        assert ([n.body for n in done], done_total) == (["finished"], 1)

    @pytest.mark.asyncio
    async def test_putting_a_note_back_returns_it_to_the_list(self, users):
        session, a = users["session"], users["a"]
        note = await _add(session, a, done_at=_START)
        await note_repository.put_back(session, note.id, a)
        assert (await note_repository.list_by_user(session, a))[1] == 1
        assert (await note_repository.list_by_user(session, a, done=True))[1] == 0

    @pytest.mark.asyncio
    async def test_it_is_newest_first_by_date_and_not_by_id(self, users):
        # The newest is inserted first, so an order by id alone reads the other way round.
        session, a = users["session"], users["a"]
        for days in (2, 1, 0):
            await _add(session, a, f"day {days}", created_at=_START + timedelta(days=days))
        notes, _ = await note_repository.list_by_user(session, a)
        assert [n.body for n in notes] == ["day 2", "day 1", "day 0"]

    @pytest.mark.asyncio
    async def test_the_done_ones_are_last_done_first_and_not_by_when_they_were_written(self, users):
        session, a = users["session"], users["a"]
        for written, finished in ((2, 3), (1, 5), (0, 4)):
            await _add(session, a, f"done {finished}", created_at=_START + timedelta(days=written), done_at=_START + timedelta(days=finished))
        notes, _ = await note_repository.list_by_user(session, a, done=True)
        assert [n.body for n in notes] == ["done 5", "done 4", "done 3"]

    @pytest.mark.parametrize("done", [False, True])
    @pytest.mark.asyncio
    async def test_pages_neither_repeat_nor_skip_notes_written_at_the_same_instant(self, users, done):
        session, a = users["session"], users["a"]
        ids = [(await _add(session, a, created_at=_START, done_at=_START if done else None)).id for _ in range(25)]
        pages = [await note_repository.list_by_user(session, a, done=done, page=page, page_size=10) for page in (1, 2, 3)]
        assert [len(notes) for notes, _ in pages] == [10, 10, 5]
        assert {total for _, total in pages} == {25}
        assert [n.id for notes, _ in pages for n in notes] == sorted(ids, reverse=True)

    @pytest.mark.asyncio
    async def test_a_deleted_note_is_gone(self, users):
        session, a = users["session"], users["a"]
        note = await _add(session, a)
        await note_repository.delete(session, note)
        await session.flush()
        assert await note_repository.get_by_id(session, note.id, a) is None


class TestWhatTheTableRefuses:
    @pytest.mark.parametrize("body", ["x", "  x  ", "\n\nx", "ñ" * NOTE_BODY_MAX_LENGTH], ids=["one", "padded", "second line", "longest"])
    @pytest.mark.asyncio
    async def test_it_accepts_any_text_up_to_the_limit(self, users, body):
        note = await _add(users["session"], users["a"], body)
        assert note.id is not None

    @pytest.mark.parametrize(
        ("body", "constraint"),
        [
            ("", "notes_body_not_blank"),
            ("   ", "notes_body_not_blank"),
            (" \n\t ", "notes_body_not_blank"),
            ("x" * (NOTE_BODY_MAX_LENGTH + 1), "notes_body_length"),
        ],
        ids=["empty", "spaces", "newline and tab", "one too long"],
    )
    @pytest.mark.asyncio
    async def test_it_refuses_a_blank_or_over_long_one(self, users, body, constraint):
        with pytest.raises(IntegrityError, match=constraint):
            await _add(users["session"], users["a"], body)

    @pytest.mark.asyncio
    async def test_one_user_cannot_hold_a_client_id_twice(self, users):
        client_id = uuid4()
        await _add(users["session"], users["a"], client_id=client_id)
        with pytest.raises(IntegrityError, match="notes_client_id_once"):
            await _add(users["session"], users["a"], client_id=client_id)

    @pytest.mark.asyncio
    async def test_two_users_can_hold_the_same_client_id(self, users):
        client_id = uuid4()
        mine = await _add(users["session"], users["a"], client_id=client_id)
        theirs = await _add(users["session"], users["b"], client_id=client_id)
        assert mine.id != theirs.id


def _user(user_id: int) -> User:
    return User(id=user_id, email="n@test.local", password_hash="x", session_epoch=0)


# A user's export file, from the export's own query and the encoder its endpoint uses.
async def _export_file(session: AsyncSession, user_id: int) -> bytes:
    return json.dumps(jsonable_encoder(await export_repository.dump_user_data(session, user_id))).encode()


def _notes_stat(result) -> tuple[int, int]:
    stat = next(s for s in result.entities if s.entity == "notes")
    return stat.restore, stat.skipped_unresolved


class TestABackupRestores:
    @pytest.mark.asyncio
    async def test_into_another_account_with_every_note_as_it_was(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        await _add(session, a, "open", created_at=_START)
        await _add(session, a, "finished", created_at=_START, done_at=_START + timedelta(days=1))
        await session.commit()

        result = await restore_service.confirm_restore(session, _user(b), "renly-export.json", await _export_file(session, a))

        assert _notes_stat(result) == (2, 0)
        columns = text("SELECT client_id, body, done_at, created_at FROM notes WHERE user_id = :u ORDER BY body")
        original = (await session.execute(columns, {"u": a})).all()
        assert len(original) == 2
        assert (await session.execute(columns, {"u": b})).all() == original

    @pytest.mark.asyncio
    async def test_over_the_same_account_adding_only_what_is_missing(self, users):
        session, a = users["session"], users["a"]
        await _add(session, a, "kept")
        lost = await _add(session, a, "lost")
        await session.commit()
        content = await _export_file(session, a)
        await note_repository.delete(session, lost)
        await session.commit()

        preview = await restore_service.preview_restore(session, _user(a), "renly-export.json", content)
        first = await restore_service.confirm_restore(session, _user(a), "renly-export.json", content)
        again = await restore_service.confirm_restore(session, _user(a), "renly-export.json", content)

        assert [_notes_stat(r) for r in (preview, first, again)] == [(1, 1), (1, 1), (0, 2)]
        notes, total = await note_repository.list_by_user(session, a)
        assert (sorted(n.body for n in notes), total) == (["kept", "lost"], 2)
