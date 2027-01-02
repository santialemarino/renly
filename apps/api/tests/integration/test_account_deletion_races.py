import asyncio
import os
from datetime import date
from decimal import Decimal

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.db import set_session_user
from app.models.exchange_rate import DollarRate
from app.models.group_money_settings import SplitMethod
from app.models.shared_income import IncomeDestination
from app.models.user import User
from app.repositories import group_repository
from app.schemas.shared_expense import SharedExpenseSplitInput
from app.schemas.shared_income import SharedIncomeSplitInput
from app.services import (
    group_invite_service,
    group_money_service,
    group_service,
    group_settlement_service,
    notification_service,
    pot_service,
    shared_audit_service,
    shared_expense_service,
    shared_income_service,
    user_account_service,
)

# Deleting an account or a group against every write that holds a row under it. Whatever arrives in
# between, a deletion does all of its work or none of it, and nobody is left waiting on anybody.
#
# Every race is made, never hoped for: the write is stopped right before its audit entry, holding the row it
# changed and about to reach for the user and the group, and the deletion is shown to be waiting before the
# write goes on.

APP_URL = os.getenv("RLS_TEST_DATABASE_URL")
ADMIN_URL = os.getenv("RLS_TEST_ADMIN_DATABASE_URL")

pytestmark = [
    pytest.mark.skipif(not (APP_URL and ADMIN_URL), reason="set RLS_TEST_DATABASE_URL and RLS_TEST_ADMIN_DATABASE_URL to run these"),
    pytest.mark.asyncio,
]

_NAMES = ("leaver", "other", "joiner")
_DAY = date(2026, 11, 1)
_TOKEN = "deletion-race-token"


def _email(name: str) -> str:
    return f"{name}@deletion-races.test"


class _World:
    def __init__(self, app, admin):
        self.app, self.admin = app, admin
        self.ids: dict[str, int] = {}

    def user(self, name: str) -> User:
        return User(id=self.ids[name], name=name, email=_email(name), password_hash="h", session_epoch=0)

    async def scalar(self, sql: str, **params):
        async with self.admin() as s:
            return (await s.execute(text(sql), params)).scalar_one()

    async def run(self, sql: str, **params) -> None:
        async with self.admin() as s:
            await s.execute(text(sql), params)
            await s.commit()

    async def delete_account(self, name: str) -> None:
        async with self.admin() as s:
            await user_account_service.delete_account(s, self.user(name), "password", _email(name))

    async def delete_group(self, name: str) -> None:
        async with self.app() as s:
            set_session_user(s, self.ids[name])
            await group_service.delete_group(s, self.ids["group"], self.user(name))

    async def write(self, name: str, call, *, privileged: bool = False) -> None:
        async with (self.admin if privileged else self.app)() as s:
            set_session_user(s, self.ids[name])
            await call(s, self.ids, self.user(name))

    # The other member proposed a dollar rate for the group, and only the leaver has still to agree.
    async def propose_a_rate(self) -> None:
        await self.run(
            "UPDATE group_money_settings SET dollar_rate_proposal = 'blue', dollar_rate_proposed_by = :m, "
            "dollar_rate_agreed_by = ARRAY[:m]::bigint[] WHERE group_id = :g",
            m=self.ids["other_seat"],
            g=self.ids["group"],
        )

    async def dollar_rate(self) -> tuple[str, str | None]:
        async with self.admin() as s:
            row = await s.execute(
                text("SELECT dollar_rate::text, dollar_rate_proposal::text FROM group_money_settings WHERE group_id = :g"), {"g": self.ids["group"]}
            )
            return tuple(row.one())

    # Whether `task` is waiting for a lock somebody else holds, looked at until it is or has finished.
    async def waits(self, task: asyncio.Task) -> bool:
        async with asyncio.timeout(10), self.admin() as s:
            blocked = text("SELECT count(*) FROM pg_locks JOIN pg_stat_activity USING (pid) WHERE datname = current_database() AND NOT granted")
            while not task.done():
                if (await s.execute(blocked)).scalar_one():
                    return True
                # A transaction keeps the sessions it first saw, and the one that will wait may not be open yet.
                await s.rollback()
                await asyncio.sleep(0.01)
        return False

    # What the leaver had and was alone in: the account, a group nobody else can see, a holding in its pot
    # and the invite that let them in. All there, or all gone.
    async def leavers_belongings(self) -> tuple[int, int, int, int]:
        return (
            await self.scalar("SELECT count(*) FROM users WHERE id = :i", i=self.ids["leaver"]),
            await self.scalar("SELECT count(*) FROM groups WHERE id = :i", i=self.ids["alone"]),
            await self.scalar("SELECT count(*) FROM accounts WHERE id = :i AND pot_id = :p", i=self.ids["held"], p=self.ids["alone_pot"]),
            await self.scalar("SELECT count(*) FROM invites WHERE email = :e", e=_email("leaver")),
        )


_INTACT, _GONE = (1, 1, 1, 1), (0, 0, 0, 0)


async def _cleanup(s: AsyncSession) -> None:
    mine = "SELECT id FROM users WHERE email LIKE '%@deletion-races.test'"
    pots = "SELECT p.id FROM pots p JOIN groups g ON g.id = p.group_id WHERE g.name LIKE 'deletion race%'"
    await s.execute(text(f"DELETE FROM accounts WHERE user_id IN ({mine}) OR pot_id IN ({pots})"))
    await s.execute(text("DELETE FROM groups WHERE name LIKE 'deletion race%'"))
    await s.execute(text("DELETE FROM users WHERE email LIKE '%@deletion-races.test'"))
    await s.commit()


# A group the leaver created and shares with `other`, with a pot, an invited seat and something of each kind
# of shared money, square between the two. And a group the leaver is alone in, whose pot holds an account.
@pytest_asyncio.fixture
async def world(monkeypatch):
    engines = [create_async_engine(url) for url in (APP_URL, ADMIN_URL)]
    world = _World(*(sessionmaker(engine, class_=AsyncSession, expire_on_commit=False) for engine in engines))

    async def correct(*_args) -> bool:
        return True

    async def nobody(*_args, **_kwargs) -> None:
        return None

    monkeypatch.setattr(user_account_service.auth_service, "verify_password", correct)
    for name in ("dispatch", "dispatch_many"):
        monkeypatch.setattr(notification_service, name, nobody)

    async with world.admin() as s:
        await _cleanup(s)
        ids = world.ids

        async def insert(key: str, sql: str, **params) -> int:
            ids[key] = (await s.execute(text(f"{sql} RETURNING id"), params)).scalar_one()
            return ids[key]

        for name in _NAMES:
            await insert(name, "INSERT INTO users (name, email, password_hash) VALUES (:n, :e, 'h')", n=name, e=_email(name))
        await insert(
            "platform_invite",
            "INSERT INTO invites (email, token_hash, invited_by, expires_at) VALUES (:e, 'deletion-race', :u, now() + interval '1 day')",
            e=_email("leaver"),
            u=ids["other"],
        )
        leaver = ids["leaver"]
        for key in ("group", "alone"):
            await insert(key, "INSERT INTO groups (name, kind, created_by) VALUES (:n, 'household', :u)", n=f"deletion race {key}", u=leaver)
            await s.execute(text("INSERT INTO group_money_settings (group_id) VALUES (:g)"), {"g": ids[key]})
        seat = "INSERT INTO group_members (group_id, user_id, display_name, role, joined_at) VALUES (:g, :u, :n, 'admin', now())"
        await insert("leaver_seat", seat, g=ids["group"], u=leaver, n="leaver")
        await insert("other_seat", seat, g=ids["group"], u=ids["other"], n="other")
        await insert("alone_seat", seat, g=ids["alone"], u=leaver, n="leaver")
        for key, group in (("invited_seat", "group"), ("alone_invited_seat", "alone")):
            await insert(key, "INSERT INTO group_members (group_id, display_name) VALUES (:g, 'invited')", g=ids[group])
            await insert(
                f"{key}_invite",
                "INSERT INTO group_invites (group_id, member_id, token_hash, expires_at, created_by) "
                "VALUES (:g, :m, :h, now() + interval '1 day', :u)",
                g=ids[group],
                m=ids[key],
                h=group_invite_service._hash_token(f"{_TOKEN}-{group}"),
                u=leaver,
            )
        for key, group, seats in (("pot", "group", ("leaver_seat", "other_seat")), ("alone_pot", "alone", ("alone_seat",))):
            await insert(key, "INSERT INTO pots (group_id, name, base_currency) VALUES (:g, 'pot', 'USD')", g=ids[group])
            for member in seats:
                await s.execute(
                    text("INSERT INTO pot_member_permissions (pot_id, member_id, can_view, can_write) VALUES (:p, :m, true, true)"),
                    {"p": ids[key], "m": ids[member]},
                )
        account = (
            "INSERT INTO accounts (user_id, pot_id, created_by, name, type, currency, opening_balance, opening_date) "
            "VALUES (:u, :p, :c, 'race', 'bank', 'USD', 100, '2026-01-01')"
        )
        await insert("private", account, u=leaver, p=None, c=leaver)
        await insert("held", account, u=None, p=ids["alone_pot"], c=leaver)
        for key, giver, taker in (("paid", "leaver_seat", "other_seat"), ("received", "other_seat", "leaver_seat")):
            await insert(
                key,
                "INSERT INTO group_settlements (group_id, from_member_id, to_member_id, date, amount, currency, status, confirmed_at, created_by) "
                "VALUES (:g, :f, :t, :d, 5, 'USD', 'confirmed', now(), :u)",
                g=ids["group"],
                f=ids[giver],
                t=ids[taker],
                d=_DAY,
                u=leaver,
            )
        for key, table, columns, values in (("expense", "shared_expenses", "", ""), ("income", "shared_income", ", destination", ", 'distributed'")):
            await insert(
                key,
                f"INSERT INTO {table} (group_id, date, amount, currency, split_method, created_by{columns}) "
                f"VALUES (:g, :d, 9, 'USD', 'equal', :u{values})",
                g=ids["group"],
                d=_DAY,
                u=leaver,
            )
        await s.commit()
    yield world
    async with world.admin() as s:
        await _cleanup(s)
    for engine in engines:
        await engine.dispose()


_SPLIT = {"date": _DAY, "amount": Decimal("10"), "currency": "USD", "split_method": SplitMethod.equal}


async def _edit_expense(s, d, user):
    seat = d["other_seat"]
    await shared_expense_service.update_expense(
        s, d["group"], d["expense"], user, payer_member_id=seat, splits=[SharedExpenseSplitInput(member_id=seat)], **_SPLIT
    )


async def _edit_income(s, d, user):
    seat = d["other_seat"]
    await shared_income_service.update_income(
        s,
        d["group"],
        d["income"],
        user,
        destination=IncomeDestination.distributed,
        received_by_member_id=seat,
        splits=[SharedIncomeSplitInput(member_id=seat)],
        **_SPLIT,
    )


async def _rename_account(s, d, user):
    await user_account_service.update_profile(s, await s.get(User, user.id), "renamed", rename_group_seats=True)


_WRITES = {
    "invite again": lambda s, d, u: group_invite_service.create_invite(s, d["group"], d["invited_seat"], u),
    "revoke an invite": lambda s, d, u: group_invite_service.revoke_invite(s, d["group"], d["invited_seat"], u),
    "take a confirmation back": lambda s, d, u: group_settlement_service.unconfirm_settlement(s, d["group"], d["received"], u),
    "set a settlement's account": lambda s, d, u: group_settlement_service.set_leg(s, d["group"], d["received"], u, account_id=d["private"]),
    "edit a shared expense": _edit_expense,
    "edit a shared income": _edit_income,
    "move a holding into a pot": lambda s, d, u: pot_service.move_holdings(s, d["pot"], u, account_ids=[d["private"]]),
    "rename a member": lambda s, d, u: group_service.update_member(s, d["group"], d["invited_seat"], u, display_name="new"),
    "change the settings": lambda s, d, u: group_money_service.update_settings(s, d["group"], u, auto_finalise_settlements=True),
    "rename the account": _rename_account,
    "edit a pot": lambda s, d, u: pot_service.update_pot(s, d["pot"], u, name="new"),
    "propose a pot's rate": lambda s, d, u: pot_service.propose_dollar_rate(s, d["pot"], u, dollar_rate=DollarRate.blue),
    "join": lambda s, d, u: group_invite_service.accept_invite(s, f"{_TOKEN}-group", u),
    "join the group left alone": lambda s, d, u: group_invite_service.accept_invite(s, f"{_TOKEN}-alone", u),
}
_PRIVILEGED = {"propose a pot's rate", "join", "join the group left alone"}


# Runs `write` up to `owner.name`, starts `deletion`, shows that it waits, and lets both finish. Returns what
# each answered, an exception included.
async def _race(world, monkeypatch, write, deletion, *, owner=shared_audit_service, name: str = "record") -> tuple[object, object]:
    reached, go_on = asyncio.Event(), asyncio.Event()
    real = getattr(owner, name)

    async def stopped_once(session, *args, **kwargs):
        if not reached.is_set():
            # What the write has changed so far is sent first, so its row is locked.
            await session.flush()
            reached.set()
            await go_on.wait()
        return await real(session, *args, **kwargs)

    monkeypatch.setattr(owner, name, stopped_once)
    writing = asyncio.create_task(write)
    stopped = asyncio.create_task(reached.wait())
    await asyncio.wait({writing, stopped}, timeout=10, return_when=asyncio.FIRST_COMPLETED)
    assert stopped.done(), f"the write never reached its gate: {writing}"
    deleting = asyncio.create_task(deletion)
    waited = await world.waits(deleting)
    go_on.set()
    results = await asyncio.wait_for(asyncio.gather(writing, deleting, return_exceptions=True), timeout=12)
    assert waited, "the deletion did not wait for the write"
    return results[0], results[1]


class TestAnAccountDeletedWhileItWritesInAnotherTab:
    @pytest.mark.parametrize("write", list(_WRITES)[:7])
    async def test_the_deletion_finishes_whole(self, world, monkeypatch, write):
        written, deleted = await _race(world, monkeypatch, world.write("leaver", _WRITES[write]), world.delete_account("leaver"))

        assert deleted is None, deleted
        # Postgres ends whichever side it looks at first, so the write may be the one that fails.
        assert written is None or "deadlock" in str(written), written
        assert await world.leavers_belongings() == _GONE

    # Something put into the pot of a group that is about to go, which nothing can be left in.
    async def test_a_holding_moved_into_the_pot_that_goes(self, world, monkeypatch):
        move = world.write("leaver", lambda s, d, u: pot_service.move_holdings(s, d["alone_pot"], u, account_ids=[d["private"]]))
        outcomes = await _race(world, monkeypatch, move, world.delete_account("leaver"))

        assert outcomes[1] is None, outcomes
        assert await world.leavers_belongings() == _GONE
        assert await world.scalar("SELECT count(*) FROM accounts WHERE id = :i", i=world.ids["private"]) == 0

    async def test_a_deletion_that_fails_at_the_last_step_changes_nothing(self, world, monkeypatch):
        async def fail(*_args) -> None:
            raise RuntimeError("the last step failed")

        monkeypatch.setattr(group_repository, "delete_by_ids", fail)
        with pytest.raises(RuntimeError):
            await world.delete_account("leaver")
        assert await world.leavers_belongings() == _INTACT


class TestAnAccountDeletedBesideAnotherAccount:
    # The leaver created the group, left it, and the other member is the last one in it, so their deletion
    # takes the group with it while the leaver's clears their name from its rows.
    async def test_the_last_member_of_a_group_its_creator_left(self, world, monkeypatch):
        await world.run("UPDATE group_members SET is_active = false WHERE id = :i", i=world.ids["leaver_seat"])
        await world.run("UPDATE accounts SET user_id = NULL, pot_id = :p WHERE id = :i", p=world.ids["pot"], i=world.ids["private"])
        outcomes = await _race(
            world, monkeypatch, world.delete_account("other"), world.delete_account("leaver"), owner=pot_service, name="absorb_group_pots"
        )

        assert outcomes == (None, None)
        assert await world.leavers_belongings() == _GONE
        assert await world.scalar("SELECT count(*) FROM groups WHERE id = :i", i=world.ids["group"]) == 0
        assert await world.scalar("SELECT count(*) FROM users WHERE id = :i", i=world.ids["other"]) == 0

    async def test_somebody_joining_the_group_left_alone_keeps_it(self, world, monkeypatch):
        outcomes = await _race(
            world, monkeypatch, world.write("joiner", _WRITES["join the group left alone"], privileged=True), world.delete_account("leaver")
        )

        assert outcomes == (None, None)
        members = "SELECT count(*) FROM group_members WHERE group_id = :g AND user_id = :u AND is_active"
        assert await world.scalar(members, g=world.ids["alone"], u=world.ids["joiner"]) == 1
        # The pot stays the group's, with what it holds.
        assert await world.leavers_belongings() == (0, 1, 1, 0)

    # The seat that lost its account no longer counts, so nobody is left to wait for.
    async def test_a_pending_dollar_rate_that_waited_only_for_the_leaver_applies(self, world):
        await world.propose_a_rate()
        await world.delete_account("leaver")

        assert await world.dollar_rate() == ("blue", None)

    async def test_the_group_deleted_while_the_rate_applies(self, world, monkeypatch):
        await world.propose_a_rate()
        outcomes = await _race(world, monkeypatch, world.delete_account("leaver"), world.delete_group("other"))

        assert outcomes == (None, None)
        assert await world.scalar("SELECT count(*) FROM groups WHERE id = :i", i=world.ids["group"]) == 0

    # The account is gone and its rate about to apply when the member who proposed it takes it back.
    async def test_a_rate_withdrawn_at_that_moment_does_not_apply(self, world, monkeypatch):
        await world.propose_a_rate()
        record, holding, go_on = shared_audit_service.record, asyncio.Event(), asyncio.Event()
        withdrawing: list[asyncio.Task] = []

        async def stopped_once(session, *args, **kwargs):
            if not holding.is_set():
                await session.flush()
                holding.set()
                await go_on.wait()
            return await record(session, *args, **kwargs)

        monkeypatch.setattr(shared_audit_service, "record", stopped_once)
        async with world.admin() as s:
            commit = s.commit

            async def commit_then_withdraw() -> None:
                await commit()
                if not withdrawing:
                    call = world.write("other", lambda s, d, u: group_money_service.withdraw_dollar_rate(s, d["group"], u))
                    withdrawing.append(asyncio.create_task(call))
                    await asyncio.wait_for(holding.wait(), timeout=10)

            s.commit = commit_then_withdraw
            deleting = asyncio.create_task(user_account_service.delete_account(s, world.user("leaver"), "password", _email("leaver")))
            await asyncio.wait_for(holding.wait(), timeout=10)
            waited = await world.waits(deleting)
            go_on.set()
            outcomes = await asyncio.wait_for(asyncio.gather(deleting, *withdrawing, return_exceptions=True), timeout=12)

        assert waited, "the deletion did not wait for the withdrawal"
        assert outcomes == [None, None]
        assert await world.dollar_rate() == ("mep", None)


class TestAGroupDeletedWhileSomethingInItIsEdited:
    @pytest.mark.parametrize("write", [name for name in _WRITES if name != "join the group left alone"])
    async def test_both_finish(self, world, monkeypatch, write):
        # A pot that holds something keeps its group from being deleted; what was moved in is moved out.
        if write == "move a holding into a pot":
            await world.run("UPDATE accounts SET user_id = NULL, pot_id = :p WHERE id = :i", p=world.ids["pot"], i=world.ids["private"])
            call = lambda s, d, u: pot_service.move_holdings(s, d["pot"], u, account_ids=[d["private"]], into=False)  # noqa: E731
        else:
            call = _WRITES[write]
        name = "joiner" if write == "join" else "leaver"
        outcomes = await _race(world, monkeypatch, world.write(name, call, privileged=write in _PRIVILEGED), world.delete_group("other"))

        assert outcomes == (None, None)
        assert await world.scalar("SELECT count(*) FROM groups WHERE id = :i", i=world.ids["group"]) == 0
