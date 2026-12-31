import asyncio
import os
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.db import get_admin_session, get_auth_session, get_session, set_session_user
from app.main import create_app
from app.models.user import User
from app.rate_limit import limiter
from app.repositories import note_repository
from app.services import api_key_service, auth_service

# The notes endpoints over HTTP, with real tokens and the request role's row policies: a save retried any
# way a client can retry it, the two idempotent moves, and somebody else's note.
#
# It needs a real Postgres because the answers are the database's: the unique constraint two simultaneous
# saves meet, and the update that must reach no row but the caller's own.

APP_URL = os.getenv("RLS_TEST_DATABASE_URL")
ADMIN_URL = os.getenv("RLS_TEST_ADMIN_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not APP_URL or not ADMIN_URL,
    reason="set RLS_TEST_DATABASE_URL + RLS_TEST_ADMIN_DATABASE_URL (a real Postgres with the RLS schema) to run these",
)

_EMAILS = {"a": "notes_api_a@test.local", "b": "notes_api_b@test.local"}
_MISSING_ID = 2**31 - 1


# The real app with only its sessions swapped, two signed-in users, and both session factories.
@pytest_asyncio.fixture
async def api():
    app_engine = create_async_engine(APP_URL, pool_size=10)
    admin_engine = create_async_engine(ADMIN_URL)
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


# One request as a user.
async def _call(api, method: str, path: str = "/notes", *, user: str = "a", **kwargs) -> httpx.Response:
    return await api["client"].request(method, path, headers=api["headers"][user], **kwargs)


# Saves a note and returns it, failing on anything but a 201.
async def _saved(api, body: str = "note", *, client_id=None, user: str = "a") -> dict:
    response = await _call(api, "POST", user=user, json={"client_id": str(client_id or uuid4()), "body": body})
    assert response.status_code == 201, response.text
    return response.json()


# The ids on one of a user's two lists, and its total.
async def _listed(api, *, done: bool = False, user: str = "a") -> tuple[list[int], int]:
    page = (await _call(api, "GET", user=user, params={"done": done})).json()
    return [note["id"] for note in page["items"]], page["total"]


class TestASaveIsStoredOnce:
    @pytest.mark.asyncio
    async def test_the_same_save_again_returns_the_same_note_unchanged(self, api):
        client_id = uuid4()
        first = await _saved(api, "milk\neggs", client_id=client_id)
        assert first["client_id"] == str(client_id) and first["body"] == "milk\neggs" and first["done_at"] is None
        assert await _saved(api, "milk\neggs", client_id=client_id) == first
        assert await _listed(api) == ([first["id"]], 1)

    @pytest.mark.asyncio
    async def test_another_text_under_a_used_id_changes_nothing(self, api):
        client_id = uuid4()
        first = await _saved(api, "milk", client_id=client_id)
        done = (await _call(api, "POST", f"/notes/{first['id']}/done")).json()
        assert done["done_at"] is not None
        assert await _saved(api, "milk and eggs", client_id=client_id) == done
        assert await _listed(api, done=True) == ([first["id"]], 1)

    # An attempt given up on can still arrive, long after the person went on from it.
    @pytest.mark.asyncio
    async def test_a_late_attempt_does_not_undo_an_edit(self, api):
        client_id = uuid4()
        first = await _saved(api, "milk", client_id=client_id)
        edited = (await _call(api, "PUT", f"/notes/{first['id']}", json={"body": "milk and eggs"})).json()
        assert await _saved(api, "milk", client_id=client_id) == edited
        assert edited["body"] == "milk and eggs"

    @pytest.mark.asyncio
    async def test_two_people_using_one_client_id_each_keep_their_own(self, api):
        client_id = uuid4()
        mine, theirs = await _saved(api, "mine", client_id=client_id), await _saved(api, "theirs", client_id=client_id, user="b")
        assert (mine["body"], theirs["body"]) == ("mine", "theirs") and mine["id"] != theirs["id"]
        assert await _listed(api) == ([mine["id"]], 1)

    # The first save is held open, uncommitted, until the retry is seen waiting on it, so the two are
    # truly simultaneous: the retry has already found no note to read when it meets the constraint.
    @pytest.mark.parametrize("retried", ["same text", "another text"])
    @pytest.mark.asyncio
    async def test_a_retry_that_meets_the_first_save_in_flight_succeeds(self, api, retried):
        client_id = uuid4()
        async with api["app"]() as first, api["admin"]() as watcher:
            set_session_user(first, api["ids"]["a"])
            await note_repository.insert_once(first, api["ids"]["a"], client_id, "same text")
            holder = (await first.execute(text("SELECT pg_backend_pid()"))).scalar_one()
            retry = asyncio.create_task(_saved(api, retried, client_id=client_id))
            try:
                for _ in range(200):
                    waiting = text("SELECT count(*) FROM pg_stat_activity WHERE :holder = ANY(pg_blocking_pids(pid))")
                    if (await watcher.execute(waiting, {"holder": holder})).scalar_one():
                        break
                    await watcher.rollback()
                    await asyncio.sleep(0.02)
                else:
                    pytest.fail("the retry never waited on the save in flight")
                assert not retry.done()
                await first.commit()
                note = await asyncio.wait_for(retry, 10)
            finally:
                retry.cancel()
        assert note["body"] == "same text"
        assert await _listed(api) == ([note["id"]], 1)

    @pytest.mark.asyncio
    async def test_a_burst_of_retries_all_succeed_with_one_note(self, api):
        client_id = uuid4()
        notes = await asyncio.gather(*(_saved(api, f"text {n}", client_id=client_id) for n in range(8)))
        assert len({note["id"] for note in notes}) == 1
        assert len({(note["body"], note["created_at"]) for note in notes}) == 1
        assert await _listed(api) == ([notes[0]["id"]], 1)

    # The first save is in the table when the retry's insert meets it, and gone when the retry reads it.
    @pytest.mark.asyncio
    async def test_a_retry_saves_it_again_when_the_first_is_deleted_under_it(self, api, monkeypatch):
        client_id = uuid4()
        first = await _saved(api, "first", client_id=client_id)
        insert_once, deleted = note_repository.insert_once, []

        async def insert_then_lose_it(*args, **kwargs):
            await insert_once(*args, **kwargs)
            if not deleted:
                async with api["admin"]() as s:
                    result = await s.execute(text("DELETE FROM notes WHERE id = :id RETURNING id"), {"id": first["id"]})
                    deleted.append(result.scalar_one())
                    await s.commit()

        monkeypatch.setattr(note_repository, "insert_once", insert_then_lose_it)
        again = await _saved(api, "second", client_id=client_id)
        assert (deleted, again["body"]) == ([first["id"]], "second") and again["id"] != first["id"]
        assert await _listed(api) == ([again["id"]], 1)


class TestDoneAndBack:
    @pytest.mark.asyncio
    async def test_each_move_repeated_changes_nothing(self, api):
        note = await _saved(api)
        path = f"/notes/{note['id']}"
        done = (await _call(api, "POST", f"{path}/done")).json()
        assert done["done_at"] is not None
        assert (await _call(api, "POST", f"{path}/done")).json() == done
        assert (await _listed(api), await _listed(api, done=True)) == (([], 0), ([note["id"]], 1))

        back = (await _call(api, "POST", f"{path}/put-back")).json()
        assert back == {**note, "updated_at": back["updated_at"]}
        assert (await _call(api, "POST", f"{path}/put-back")).json() == back
        assert (await _listed(api), await _listed(api, done=True)) == (([note["id"]], 1), ([], 0))

    @pytest.mark.asyncio
    async def test_the_done_list_follows_when_they_were_done(self, api):
        older, newer = await _saved(api, "older"), await _saved(api, "newer")
        assert (await _listed(api))[0] == [newer["id"], older["id"]]
        for note in (newer, older):
            await _call(api, "POST", f"/notes/{note['id']}/done")
        assert (await _listed(api, done=True))[0] == [older["id"], newer["id"]]


class TestEditAndDelete:
    @pytest.mark.asyncio
    async def test_an_edit_replaces_the_text_alone(self, api):
        note = await _saved(api, "before")
        done = (await _call(api, "POST", f"/notes/{note['id']}/done")).json()
        edited = (await _call(api, "PUT", f"/notes/{note['id']}", json={"body": " after\nline two "})).json()
        assert edited == {**done, "body": "after\nline two", "updated_at": edited["updated_at"]}

    @pytest.mark.asyncio
    async def test_a_deleted_note_is_gone(self, api):
        note, kept = await _saved(api), await _saved(api)
        assert (await _call(api, "DELETE", f"/notes/{note['id']}")).status_code == 204
        assert await _listed(api) == ([kept["id"]], 1)
        assert (await _call(api, "DELETE", f"/notes/{note['id']}")).status_code == 404


_ON_ONE_NOTE = [("PUT", ""), ("DELETE", ""), ("POST", "/done"), ("POST", "/put-back")]


class TestSomebodyElses:
    @pytest.mark.parametrize(("method", "suffix"), _ON_ONE_NOTE)
    @pytest.mark.asyncio
    async def test_theirs_and_a_missing_one_are_the_same_404(self, api, method, suffix):
        theirs = await _saved(api, "theirs", user="b")
        if suffix == "/put-back":
            theirs = (await _call(api, "POST", f"/notes/{theirs['id']}/done", user="b")).json()
        kwargs = {"json": {"body": "evil"}} if method == "PUT" else {}
        answers = [await _call(api, method, f"/notes/{note_id}{suffix}", **kwargs) for note_id in (theirs["id"], _MISSING_ID)]
        assert [(r.status_code, r.json()) for r in answers] == [(404, {"detail": "Note not found", "code": "not_found"})] * 2
        page = (await _call(api, "GET", user="b", params={"done": suffix == "/put-back"})).json()
        assert page["items"] == [theirs]

    # The privileged role skips the row policies, so only the statement's own owner predicate is left.
    @pytest.mark.asyncio
    async def test_each_update_names_the_owner_itself(self, api):
        a, b = api["ids"]["a"], api["ids"]["b"]
        on_list = await _saved(api, "on the list", user="b")
        done = await _saved(api, "done", user="b")
        await _call(api, "POST", f"/notes/{done['id']}/done", user="b")
        async with api["admin"]() as s:
            await note_repository.update_body(s, on_list["id"], a, "evil")
            await note_repository.mark_done(s, on_list["id"], a)
            await note_repository.put_back(s, done["id"], a)
            await s.commit()
            rows = (await s.execute(text("SELECT body, done_at IS NULL FROM notes WHERE user_id = :b ORDER BY id"), {"b": b})).all()
        assert [tuple(row) for row in rows] == [("on the list", True), ("done", False)]


class TestWhoMayCall:
    @pytest.mark.parametrize(("method", "path"), [("GET", "/notes"), ("POST", "/notes"), *((m, f"/notes/1{s}") for m, s in _ON_ONE_NOTE)])
    @pytest.mark.asyncio
    async def test_a_personal_api_key_is_refused(self, api, method, path):
        user = User(id=api["ids"]["a"], email=_EMAILS["a"], name="n", password_hash="h", session_epoch=0)
        async with api["app"]() as s:
            set_session_user(s, user.id)
            _, raw_key = await api_key_service.create_key(s, user, name="shortcut")
        headers = {"Authorization": f"Bearer {raw_key}"}
        # The key itself works, on an endpoint that takes one.
        assert (await api["client"].get("/settings", headers=headers)).status_code == 200
        refused = await api["client"].request(method, path, headers=headers, json={"client_id": str(uuid4()), "body": "x"})
        assert (refused.status_code, refused.json()["code"]) == (401, "invalid_auth_token")


@pytest.mark.parametrize("body", ["  \n ", "x" * 10_001, "a\x00b"], ids=["blank", "one too long", "nul"])
@pytest.mark.asyncio
async def test_text_the_table_cannot_hold_is_a_validation_error(api, body):
    note = await _saved(api)
    responses = [
        await _call(api, "POST", json={"client_id": str(uuid4()), "body": body}),
        await _call(api, "PUT", f"/notes/{note['id']}", json={"body": body}),
    ]
    assert [(r.status_code, r.json()["code"]) for r in responses] == [(422, "validation_error")] * 2
    assert await _listed(api) == ([note["id"]], 1)
