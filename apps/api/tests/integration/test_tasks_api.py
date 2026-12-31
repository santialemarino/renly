import asyncio
import os
from datetime import date, datetime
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
from app.repositories import task_repository
from app.services import api_key_service, auth_service

# The tasks endpoints over HTTP, with real tokens and the request role's row policies: a save retried any
# way a client can retry it, the list's order across pages, a move that leaves the title alone, the two
# idempotent moves, and somebody else's task.
#
# It needs a real Postgres because the answers are the database's: the unique constraint two simultaneous
# saves meet, and the update that must reach no row but the caller's own.

APP_URL = os.getenv("RLS_TEST_DATABASE_URL")
ADMIN_URL = os.getenv("RLS_TEST_ADMIN_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not APP_URL or not ADMIN_URL,
    reason="set RLS_TEST_DATABASE_URL + RLS_TEST_ADMIN_DATABASE_URL (a real Postgres with the RLS schema) to run these",
)

_EMAILS = {"a": "tasks_api_a@test.local", "b": "tasks_api_b@test.local"}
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
async def _call(api, method: str, path: str = "/tasks", *, user: str = "a", **kwargs) -> httpx.Response:
    return await api["client"].request(method, path, headers=api["headers"][user], **kwargs)


# Saves a task and returns it, failing on anything but a 201.
async def _saved(api, title: str = "task", *, client_id=None, user: str = "a", **fields) -> dict:
    response = await _call(api, "POST", user=user, json={"client_id": str(client_id or uuid4()), "title": title, **fields})
    assert response.status_code == 201, response.text
    return response.json()


# The ids on one of a user's two lists, and its total.
async def _listed(api, *, done: bool = False, user: str = "a") -> tuple[list[int], int]:
    page = (await _call(api, "GET", user=user, params={"done": done})).json()
    return [task["id"] for task in page["items"]], page["total"]


class TestASaveIsStoredOnce:
    @pytest.mark.asyncio
    async def test_the_same_save_again_returns_the_same_task_unchanged(self, api):
        client_id = uuid4()
        first = await _saved(api, "call the bank", client_id=client_id, due_on="2026-07-06")
        fields = {"client_id": str(client_id), "title": "call the bank", "due_on": "2026-07-06", "done_at": None, "repeat": None}
        assert first == {**fields, "id": first["id"], "created_at": first["created_at"], "updated_at": first["updated_at"]}
        assert await _saved(api, "call the bank", client_id=client_id, due_on="2026-07-06") == first
        assert await _listed(api) == ([first["id"]], 1)

    @pytest.mark.asyncio
    async def test_another_title_and_day_under_a_used_id_change_nothing(self, api):
        client_id = uuid4()
        first = await _saved(api, "call the bank", client_id=client_id)
        done = (await _call(api, "POST", f"/tasks/{first['id']}/done")).json()
        assert done["done_at"] is not None and done.pop("next") is None
        assert await _saved(api, "call the school", client_id=client_id, due_on="2026-07-06") == done
        assert await _listed(api, done=True) == ([first["id"]], 1)

    # An attempt given up on can still arrive, long after the person went on from it.
    @pytest.mark.asyncio
    async def test_a_late_attempt_does_not_undo_an_edit(self, api):
        client_id = uuid4()
        first = await _saved(api, "call the bank", client_id=client_id)
        edit = {"title": "call the school", "due_on": "2026-07-06", "repeat": None}
        edited = (await _call(api, "PUT", f"/tasks/{first['id']}", json=edit)).json()
        assert await _saved(api, "call the bank", client_id=client_id) == edited
        assert (edited["title"], edited["due_on"]) == ("call the school", "2026-07-06")

    @pytest.mark.asyncio
    async def test_two_people_using_one_client_id_each_keep_their_own(self, api):
        client_id = uuid4()
        mine, theirs = await _saved(api, "mine", client_id=client_id), await _saved(api, "theirs", client_id=client_id, user="b")
        assert (mine["title"], theirs["title"]) == ("mine", "theirs") and mine["id"] != theirs["id"]
        assert await _listed(api) == ([mine["id"]], 1)

    # The first save is held open, uncommitted, until the retry is seen waiting on it, so the two are
    # truly simultaneous: the retry has already found no task to read when it meets the constraint.
    @pytest.mark.asyncio
    async def test_a_retry_that_meets_the_first_save_in_flight_succeeds(self, api):
        client_id = uuid4()
        async with api["app"]() as first, api["admin"]() as watcher:
            set_session_user(first, api["ids"]["a"])
            await task_repository.insert_once(first, api["ids"]["a"], client_id, title="first", due_on=None)
            holder = (await first.execute(text("SELECT pg_backend_pid()"))).scalar_one()
            retry = asyncio.create_task(_saved(api, "second", client_id=client_id, due_on="2026-07-06"))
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
                task = await asyncio.wait_for(retry, 10)
            finally:
                retry.cancel()
        assert (task["title"], task["due_on"]) == ("first", None)
        assert await _listed(api) == ([task["id"]], 1)

    # The first save is in the table when the retry's insert meets it, and gone when the retry reads it.
    @pytest.mark.asyncio
    async def test_a_retry_saves_it_again_when_the_first_is_deleted_under_it(self, api, monkeypatch):
        client_id = uuid4()
        first = await _saved(api, "first", client_id=client_id)
        insert_once, deleted = task_repository.insert_once, []

        async def insert_then_lose_it(*args, **kwargs):
            await insert_once(*args, **kwargs)
            if not deleted:
                async with api["admin"]() as s:
                    result = await s.execute(text("DELETE FROM tasks WHERE id = :id RETURNING id"), {"id": first["id"]})
                    deleted.append(result.scalar_one())
                    await s.commit()

        monkeypatch.setattr(task_repository, "insert_once", insert_then_lose_it)
        again = await _saved(api, "second", client_id=client_id)
        assert (deleted, again["title"]) == ([first["id"]], "second") and again["id"] != first["id"]
        assert await _listed(api) == ([again["id"]], 1)


class TestTheList:
    @pytest.mark.asyncio
    async def test_to_do_goes_by_day_then_oldest_first_from_one_page_to_the_next(self, api):
        saved = {}
        for title, due_on in (
            ("no day", None),
            ("later", "2026-07-07"),
            ("sooner", "2026-07-06"),
            ("sooner, newer", "2026-07-06"),
            ("no day 2", None),
        ):
            saved[title] = (await _saved(api, title, due_on=due_on))["id"]
        await _saved(api, "somebody else's", user="b")
        pages = [(await _call(api, "GET", params={"page": page, "page_size": 2})).json() for page in (1, 2, 3, 4)]
        assert [task["id"] for page in pages for task in page["items"]] == [
            saved[title] for title in ("sooner", "sooner, newer", "later", "no day", "no day 2")
        ]
        assert [(page["total"], page["page"], page["page_size"], len(page["items"])) for page in pages] == [
            (5, 1, 2, 2),
            (5, 2, 2, 2),
            (5, 3, 2, 1),
            (5, 4, 2, 0),
        ]

    @pytest.mark.asyncio
    async def test_the_done_list_follows_when_they_were_done(self, api):
        first, second = await _saved(api, "first", due_on="2026-07-06"), await _saved(api, "second", due_on="2026-07-07")
        for task in (second, first):
            await _call(api, "POST", f"/tasks/{task['id']}/done")
        assert await _listed(api, done=True) == ([first["id"], second["id"]], 2)


class TestDoneAndBack:
    @pytest.mark.asyncio
    async def test_each_move_repeated_changes_nothing(self, api):
        task = await _saved(api, due_on="2026-07-06")
        path = f"/tasks/{task['id']}"
        done = (await _call(api, "POST", f"{path}/done")).json()
        assert done["done_at"] is not None
        assert (await _call(api, "POST", f"{path}/done")).json() == done
        assert (await _listed(api), await _listed(api, done=True)) == (([], 0), ([task["id"]], 1))

        back = (await _call(api, "POST", f"{path}/put-back")).json()
        assert back == {**task, "updated_at": back["updated_at"]}
        assert (await _call(api, "POST", f"{path}/put-back")).json() == back
        assert (await _listed(api), await _listed(api, done=True)) == (([task["id"]], 1), ([], 0))


class TestEditMoveAndDelete:
    @pytest.mark.asyncio
    async def test_an_edit_replaces_the_title_and_the_day_alone(self, api):
        task = await _saved(api, "before", due_on="2026-07-06")
        done = (await _call(api, "POST", f"/tasks/{task['id']}/done")).json()
        for due_on in ("2026-07-07", None):
            edited = (await _call(api, "PUT", f"/tasks/{task['id']}", json={"title": " after\nall ", "due_on": due_on, "repeat": None})).json()
            assert edited == {**task, "done_at": done["done_at"], "title": "after all", "due_on": due_on, "updated_at": edited["updated_at"]}

    @pytest.mark.asyncio
    async def test_a_move_changes_the_day_alone(self, api):
        task = await _saved(api, "before", due_on="2026-07-06")
        edited = (await _call(api, "PUT", f"/tasks/{task['id']}", json={"title": "edited elsewhere", "due_on": "2026-07-06", "repeat": None})).json()
        for due_on in ("2026-07-07", None):
            moved = (await _call(api, "PUT", f"/tasks/{task['id']}/day", json={"due_on": due_on})).json()
            assert moved == {**edited, "due_on": due_on, "updated_at": moved["updated_at"]}

    @pytest.mark.parametrize(("suffix", "body"), [("", {"title": "after", "repeat": None}), ("/day", {})], ids=["edit", "move"])
    @pytest.mark.asyncio
    async def test_leaving_the_day_out_is_refused_and_does_not_clear_it(self, api, suffix, body):
        task = await _saved(api, "before", due_on="2026-07-06")
        refused = await _call(api, "PUT", f"/tasks/{task['id']}{suffix}", json=body)
        assert (refused.status_code, refused.json()["code"]) == (422, "validation_error")
        assert (await _call(api, "GET")).json()["items"] == [task]

    @pytest.mark.asyncio
    async def test_a_deleted_task_is_gone(self, api):
        task, kept = await _saved(api), await _saved(api)
        assert (await _call(api, "DELETE", f"/tasks/{task['id']}")).status_code == 204
        assert await _listed(api) == ([kept["id"]], 1)
        assert (await _call(api, "DELETE", f"/tasks/{task['id']}")).status_code == 404


_ON_ONE_TASK = [("PUT", ""), ("PUT", "/day"), ("DELETE", ""), ("POST", "/done"), ("POST", "/put-back")]


class TestSomebodyElses:
    @pytest.mark.parametrize(("method", "suffix"), _ON_ONE_TASK)
    @pytest.mark.asyncio
    async def test_theirs_and_a_missing_one_are_the_same_404(self, api, method, suffix):
        theirs = await _saved(api, "theirs", user="b")
        if suffix == "/put-back":
            theirs = (await _call(api, "POST", f"/tasks/{theirs['id']}/done", user="b")).json()
            del theirs["next"]
        kwargs = {"json": {"title": "evil", "due_on": "2026-07-06", "repeat": None}} if method == "PUT" else {}
        answers = [await _call(api, method, f"/tasks/{task_id}{suffix}", **kwargs) for task_id in (theirs["id"], _MISSING_ID)]
        assert [(r.status_code, r.json()) for r in answers] == [(404, {"detail": "Task not found", "code": "not_found"})] * 2
        page = (await _call(api, "GET", user="b", params={"done": suffix == "/put-back"})).json()
        assert page["items"] == [theirs]

    # The privileged role skips the row policies, so only the statement's own owner predicate is left.
    @pytest.mark.asyncio
    async def test_each_update_names_the_owner_itself(self, api):
        a, b = api["ids"]["a"], api["ids"]["b"]
        to_do = await _saved(api, "to do", user="b")
        done = await _saved(api, "done", user="b")
        await _call(api, "POST", f"/tasks/{done['id']}/done", user="b")
        async with api["admin"]() as s:
            await task_repository.update_details(s, to_do["id"], a, title="evil", due_on=None)
            await task_repository.update_with_repeat(s, to_do["id"], a, title="evil", due_on=None, repeat=None, series=None)
            await task_repository.update_day(s, to_do["id"], a, date(2026, 7, 6))
            await task_repository.mark_done(s, to_do["id"], a, datetime(2026, 7, 6))
            await task_repository.put_back(s, done["id"], a)
            await s.commit()
            rows = (await s.execute(text("SELECT title, due_on, done_at IS NULL FROM tasks WHERE user_id = :b ORDER BY id"), {"b": b})).all()
        assert [tuple(row) for row in rows] == [("to do", None, True), ("done", None, False)]


class TestWhoMayCall:
    @pytest.mark.parametrize(("method", "path"), [("GET", "/tasks"), ("POST", "/tasks"), *((m, f"/tasks/1{s}") for m, s in _ON_ONE_TASK)])
    @pytest.mark.asyncio
    async def test_a_personal_api_key_is_refused(self, api, method, path):
        user = User(id=api["ids"]["a"], email=_EMAILS["a"], name="n", password_hash="h", session_epoch=0)
        async with api["app"]() as s:
            set_session_user(s, user.id)
            _, raw_key = await api_key_service.create_key(s, user, name="shortcut")
        headers = {"Authorization": f"Bearer {raw_key}"}
        # The key itself works, on an endpoint that takes one.
        assert (await api["client"].get("/settings", headers=headers)).status_code == 200
        body = {"client_id": str(uuid4()), "title": "x", "due_on": None, "repeat": None}
        refused = await api["client"].request(method, path, headers=headers, json=body)
        assert (refused.status_code, refused.json()["code"]) == (401, "invalid_auth_token")


@pytest.mark.parametrize("title", ["  \n ", "x" * 501, "a\x00b"], ids=["blank", "one too long", "nul"])
@pytest.mark.asyncio
async def test_a_title_the_table_cannot_hold_is_a_validation_error(api, title):
    task = await _saved(api)
    responses = [
        await _call(api, "POST", json={"client_id": str(uuid4()), "title": title}),
        await _call(api, "PUT", f"/tasks/{task['id']}", json={"title": title, "due_on": None, "repeat": None}),
    ]
    assert [(r.status_code, r.json()["code"]) for r in responses] == [(422, "validation_error")] * 2
    assert await _listed(api) == ([task["id"]], 1)
