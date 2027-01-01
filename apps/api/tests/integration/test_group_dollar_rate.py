import asyncio
import os
from datetime import date
from decimal import Decimal

import pytest
import pytest_asyncio
from sqlalchemy import text

# A group's dollar rate and the pot-owner removal guard, run through the real services on the
# RESTRICTED role with a real user context — the shape a request has.
#
# Both need a real Postgres for a reason a mocked session cannot cover. The rate's writes go through the
# group_money_settings and shared_audit_log row policies, which ask whether the WRITER is still a member:
# a member who leaves as the last holdout of a pending change has the change applied by their own
# request, and that only works if it is written before their seat goes inactive. And the removal guard
# reads pot ledgers an admin may not be allowed to see: a pot hidden from the remover still holds the
# removed member's units, which only the privileged session can count.
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.db import set_session_user
from app.domain import (
    GroupAdminRequiredError,
    GroupBalanceOutstandingError,
    GroupDollarRateAlreadyAgreedError,
    GroupMemberOwnsPotError,
    GroupMemberPotChangePendingError,
    NotFoundError,
    PotSeatDepartedError,
)
from app.models.exchange_rate import DollarRate
from app.models.group_money_settings import SplitMethod
from app.models.pot import PotVisibility
from app.models.shared_audit import AuditAction
from app.models.shared_income import IncomeDestination
from app.models.user import User
from app.repositories import group_repository, pot_repository
from app.schemas.shared_expense import SharedExpenseSplitInput
from app.schemas.shared_income import SharedIncomeSplitInput
from app.services import (
    group_money_service,
    group_service,
    group_settlement_service,
    pot_ownership_service,
    pot_service,
    shared_expense_service,
    shared_income_service,
    user_account_service,
)

APP_URL = os.getenv("RLS_TEST_DATABASE_URL")
ADMIN_URL = os.getenv("RLS_TEST_ADMIN_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not APP_URL or not ADMIN_URL,
    reason="set RLS_TEST_DATABASE_URL + RLS_TEST_ADMIN_DATABASE_URL (a real Postgres with the RLS schema) to run these",
)

_EMAILS = {
    "admin": "grate_admin@test.local",
    "owner": "grate_owner@test.local",
    "third": "grate_third@test.local",
}
_GROUP = "Group rate integration"


async def _scalar(session: AsyncSession, sql: str, **params):
    return (await session.execute(text(sql), params)).scalar_one()


async def _cleanup(session: AsyncSession) -> None:
    await session.execute(text("DELETE FROM users WHERE email = ANY(:emails)"), {"emails": list(_EMAILS.values())})
    await session.execute(text("DELETE FROM groups WHERE name = :n"), {"n": _GROUP})
    await session.commit()


# One group: an admin, an owner, a third member and a name-only seat. One pot with 'owners' visibility
# that the admin has no row on — so it is hidden from them — split 50/50 between the owner and the
# third member.
@pytest_asyncio.fixture
async def seeded():
    admin_engine = create_async_engine(ADMIN_URL)
    app_engine = create_async_engine(APP_URL)
    app = sessionmaker(app_engine, class_=AsyncSession, expire_on_commit=False)
    admin = sessionmaker(admin_engine, class_=AsyncSession, expire_on_commit=False)

    async with admin() as s:
        await _cleanup(s)
        users = {
            key: await _scalar(s, "INSERT INTO users (name, email, password_hash) VALUES (:n, :e, 'h') RETURNING id", n=key, e=email)
            for key, email in _EMAILS.items()
        }
        group = await _scalar(s, "INSERT INTO groups (name, kind, created_by) VALUES (:n, 'household', :u) RETURNING id", n=_GROUP, u=users["admin"])
        await s.execute(text("INSERT INTO group_money_settings (group_id) VALUES (:g)"), {"g": group})
        seats = {
            key: await _scalar(
                s,
                "INSERT INTO group_members (group_id, user_id, display_name, role) VALUES (:g, :u, :n, :r) RETURNING id",
                g=group,
                u=users[key],
                n=key,
                r="admin" if key == "admin" else "member",
            )
            for key in ("admin", "owner", "third")
        }
        seats["placeholder"] = await _scalar(s, "INSERT INTO group_members (group_id, display_name) VALUES (:g, 'placeholder') RETURNING id", g=group)
        pot = await _scalar(
            s, "INSERT INTO pots (group_id, name, base_currency, visibility) VALUES (:g, 'Hidden', 'USD', 'owners') RETURNING id", g=group
        )
        for key in ("owner", "third"):
            await s.execute(
                text("INSERT INTO pot_member_permissions (pot_id, member_id, can_view, can_write) VALUES (:p, :m, TRUE, TRUE)"),
                {"p": pot, "m": seats[key]},
            )
            await s.execute(
                text(
                    "INSERT INTO pot_ownership_events (pot_id, type, date, member_id, units, unit_price)"
                    " VALUES (:p, 'opening', '2026-01-01', :m, 50, 1)"
                ),
                {"p": pot, "m": seats[key]},
            )
        await s.commit()

    yield {"users": users, "group": group, "seats": seats, "pot": pot, "app": app, "admin": admin}

    async with admin() as s:
        await s.execute(text("DELETE FROM pots WHERE group_id = :g"), {"g": group})
        await _cleanup(s)
    await app_engine.dispose()
    await admin_engine.dispose()


def _user(seeded, key: str) -> User:
    return User(id=seeded["users"][key], name=key, email=_EMAILS[key], password_hash="h", session_epoch=0)


# Runs one service call as `key`, on the restricted role with their context set.
async def _as(seeded, key: str, call):
    async with seeded["app"]() as s:
        set_session_user(s, seeded["users"][key])
        return await call(s, _user(seeded, key))


async def _settings_row(seeded) -> tuple:
    async with seeded["admin"]() as s:
        return (
            await s.execute(
                text("SELECT dollar_rate::text, dollar_rate_proposal::text, dollar_rate_agreed_by FROM group_money_settings WHERE group_id = :g"),
                {"g": seeded["group"]},
            )
        ).one()


async def _is_active(seeded, key: str) -> bool:
    async with seeded["admin"]() as s:
        return await _scalar(s, "SELECT is_active FROM group_members WHERE id = :m", m=seeded["seats"][key])


# Moves the owner's whole share to the third member — the effect a buy-out has on the ledger.
async def _buy_out_owner(seeded) -> None:
    async with seeded["admin"]() as s:
        await s.execute(
            text(
                "INSERT INTO pot_ownership_events (pot_id, type, date, member_id, counterparty_member_id, units, unit_price, confirmed_at)"
                " VALUES (:p, 'reagreement', '2026-02-01', :m, :c, -50, 1, NOW())"
            ),
            {"p": seeded["pot"], "m": seeded["seats"]["owner"], "c": seeded["seats"]["third"]},
        )
        await s.commit()


class TestTheMembersAgree:
    @pytest.mark.asyncio
    async def test_a_change_waits_for_every_active_member_and_then_applies(self, seeded):
        group = seeded["group"]
        await _as(seeded, "admin", lambda s, u: group_money_service.propose_dollar_rate(s, group, u, dollar_rate=DollarRate.blue))
        assert await _settings_row(seeded) == ("mep", "blue", [seeded["seats"]["admin"]])

        # The placeholder is never waited for; the owner and the third member are.
        read = await _as(seeded, "owner", lambda s, u: group_money_service.get_settings(s, group, u))
        assert sorted(read.dollar_rate_proposal.waiting_on) == ["owner", "third"]
        assert read.dollar_rate_proposal.can_agree is True

        await _as(seeded, "owner", lambda s, u: group_money_service.agree_dollar_rate(s, group, u))
        with pytest.raises(GroupDollarRateAlreadyAgreedError):
            await _as(seeded, "owner", lambda s, u: group_money_service.agree_dollar_rate(s, group, u))
        assert (await _settings_row(seeded))[0] == "mep"

        await _as(seeded, "third", lambda s, u: group_money_service.agree_dollar_rate(s, group, u))
        assert await _settings_row(seeded) == ("blue", None, [])

        async with seeded["admin"]() as s:
            steps = (
                await s.execute(
                    text(
                        "SELECT action::text, payload->>'variant' FROM shared_audit_log"
                        " WHERE group_id = :g AND entity_type = 'group_money_settings' ORDER BY id"
                    ),
                    {"g": group},
                )
            ).all()
        assert steps == [("updated", "dollar_rate_proposed"), ("confirmed", None), ("confirmed", None), ("updated", "dollar_rate")]

    @pytest.mark.asyncio
    async def test_the_last_holdout_leaving_applies_the_change_and_the_leave_still_succeeds(self, seeded):
        # The leaver's own request writes the settings row and an audit entry, both behind policies that
        # ask whether the writer is a member — so this only passes if it happens before the seat goes.
        group = seeded["group"]
        await _buy_out_owner(seeded)
        await _as(seeded, "admin", lambda s, u: group_money_service.propose_dollar_rate(s, group, u, dollar_rate=DollarRate.oficial))
        await _as(seeded, "third", lambda s, u: group_money_service.agree_dollar_rate(s, group, u))
        assert (await _settings_row(seeded))[1] == "oficial"

        async with seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(s, seeded["users"]["owner"])
            await group_service.remove_member(s, admin_session, group, seeded["seats"]["owner"], _user(seeded, "owner"))

        assert await _is_active(seeded, "owner") is False
        assert await _settings_row(seeded) == ("oficial", None, [])


class TestAPotOwnerCannotLeaveTheirShareBehind:
    @pytest.mark.asyncio
    async def test_an_admin_cannot_remove_an_owner_of_a_pot_hidden_from_them(self, seeded):
        group, seats = seeded["group"], seeded["seats"]
        async with seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(s, seeded["users"]["admin"])
            # The pot really is hidden from the remover: the check cannot be leaning on their view of it.
            assert (await s.execute(text("SELECT count(*) FROM pots WHERE id = :p"), {"p": seeded["pot"]})).scalar_one() == 0
            with pytest.raises(GroupMemberOwnsPotError):
                await group_service.remove_member(s, admin_session, group, seats["owner"], _user(seeded, "admin"))
        assert await _is_active(seeded, "owner") is True

    @pytest.mark.asyncio
    async def test_an_owner_cannot_leave_either(self, seeded):
        async with seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(s, seeded["users"]["owner"])
            with pytest.raises(GroupMemberOwnsPotError):
                await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["owner"], _user(seeded, "owner"))
        assert await _is_active(seeded, "owner") is True

    @pytest.mark.asyncio
    async def test_once_the_share_is_bought_out_the_removal_goes_through(self, seeded):
        await _buy_out_owner(seeded)
        async with seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(s, seeded["users"]["admin"])
            await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["owner"], _user(seeded, "admin"))
        assert await _is_active(seeded, "owner") is False


class TestARemovalAndALedgerWriteCannotInterleave:
    # The window between counting a seat's units and deactivating it. A removal holds the SEAT's lock
    # (exclusively) while it counts; a ledger write that hands the seat units takes the same lock (shared)
    # after its pot's. So whichever comes second waits. Proved by holding one side open and watching the
    # other time out on the lock rather than slip through.

    @pytest.mark.asyncio
    async def test_a_buy_in_waits_for_a_removal_holding_the_seat(self, seeded):
        async with seeded["app"]() as removal, seeded["app"]() as writer:
            set_session_user(removal, seeded["users"]["admin"])
            set_session_user(writer, seeded["users"]["third"])
            await group_repository.lock_members(removal, [seeded["seats"]["owner"]])
            await writer.execute(text("SET LOCAL lock_timeout = '300ms'"))
            with pytest.raises(DBAPIError, match="lock timeout"):
                await pot_ownership_service.record_reagreement(
                    writer,
                    seeded["pot"],
                    _user(seeded, "third"),
                    date=date(2026, 3, 1),
                    from_member_id=seeded["seats"]["third"],
                    to_member_id=seeded["seats"]["owner"],
                    percentage=Decimal("10"),
                )
            await writer.rollback()
            await removal.rollback()

    @pytest.mark.asyncio
    async def test_a_removal_waits_for_a_ledger_write_in_flight(self, seeded):
        await _buy_out_owner(seeded)
        async with seeded["app"]() as writer, seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(writer, seeded["users"]["third"])
            set_session_user(s, seeded["users"]["admin"])
            # A write handing the owner units, between its locks and its commit.
            await pot_repository.lock(writer, seeded["pot"])
            await group_repository.lock_members(writer, [seeded["seats"]["owner"]], shared=True)
            await s.execute(text("SET LOCAL lock_timeout = '300ms'"))
            with pytest.raises(DBAPIError, match="lock timeout"):
                await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["owner"], _user(seeded, "admin"))
            await s.rollback()
            await writer.rollback()
        assert await _is_active(seeded, "owner") is True

    @pytest.mark.asyncio
    async def test_a_removal_racing_a_buy_in_counts_the_units_it_waited_for(self, seeded):
        # The race itself, end to end: the owner's share has gone, a buy-in handing them units is in
        # flight, and an admin removes them meanwhile. The removal must see those units and refuse —
        # not count an empty ledger, then wait out the write and deactivate a seat that owns part of
        # the pot.
        await _buy_out_owner(seeded)

        # A ledger write handing the owner units, following the protocol every ledger write does (the
        # pot's lock, then the receiving seat's, shared), held open between its insert and its commit so
        # the removal arrives in between.
        async def buy_in():
            async with seeded["app"]() as writer:
                set_session_user(writer, seeded["users"]["third"])
                await pot_repository.lock(writer, seeded["pot"])
                await group_repository.lock_members(writer, [seeded["seats"]["owner"]], shared=True)
                await writer.execute(
                    text(
                        "INSERT INTO pot_ownership_events (pot_id, type, date, member_id, counterparty_member_id, units, unit_price)"
                        " VALUES (:p, 'reagreement', '2026-03-01', :m, :c, -10, 1)"
                    ),
                    {"p": seeded["pot"], "m": seeded["seats"]["third"], "c": seeded["seats"]["owner"]},
                )
                await asyncio.sleep(0.6)
                await writer.commit()

        async def remove():
            await asyncio.sleep(0.2)
            async with seeded["app"]() as s, seeded["admin"]() as admin_session:
                set_session_user(s, seeded["users"]["admin"])
                await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["owner"], _user(seeded, "admin"))

        results = await asyncio.wait_for(asyncio.gather(buy_in(), remove(), return_exceptions=True), timeout=15)
        assert isinstance(results[1], GroupMemberOwnsPotError), results
        assert await _is_active(seeded, "owner") is True

    @pytest.mark.asyncio
    async def test_editing_a_pot_and_a_ledger_write_do_not_deadlock(self, seeded):
        # The independent review's reproduction: an edit of the pot's row whose audit entry references
        # the group, racing a ledger write that holds the pot. Both must finish, in some order.
        async def edit():
            async with seeded["app"]() as editor:
                set_session_user(editor, seeded["users"]["owner"])
                pot = await pot_repository.get_by_id(editor, seeded["pot"])
                pot.name = "renamed"
                await pot_repository.save(editor, pot)
                await editor.flush()
                await asyncio.sleep(0.3)
                await pot_service._audit(editor, pot, _user(seeded, "owner"), AuditAction.updated)
                await editor.commit()

        async def write():
            await asyncio.sleep(0.1)
            async with seeded["app"]() as writer:
                set_session_user(writer, seeded["users"]["third"])
                await pot_repository.lock(writer, seeded["pot"])
                await pot_service._audit(writer, await pot_repository.get_by_id(writer, seeded["pot"]), _user(seeded, "third"), AuditAction.updated)
                await writer.commit()

        async with seeded["app"]() as holder:
            # Somebody holding the group the way a removal or a settle-up does, released mid-race.
            set_session_user(holder, seeded["users"]["admin"])
            await group_repository.lock(holder, seeded["group"])
            results = await asyncio.wait_for(asyncio.gather(edit(), write(), _release(holder, 0.5), return_exceptions=True), timeout=10)
        assert [type(r).__name__ for r in results if isinstance(r, Exception)] == []
        async with seeded["admin"]() as s:
            assert await _scalar(s, "SELECT name FROM pots WHERE id = :p", p=seeded["pot"]) == "renamed"


async def _release(session: AsyncSession, after: float) -> None:
    await asyncio.sleep(after)
    await session.commit()


class TestAShareCannotComeBackToASeatThatHasGone:
    @pytest.mark.asyncio
    async def test_leaving_is_refused_while_a_buy_out_naming_the_seat_waits_for_confirmation(self, seeded):
        await _sell_owner_share_unconfirmed(seeded)
        async with seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(s, seeded["users"]["owner"])
            with pytest.raises(GroupMemberPotChangePendingError):
                await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["owner"], _user(seeded, "owner"))
        assert await _is_active(seeded, "owner") is True

    @pytest.mark.asyncio
    async def test_deleting_a_take_out_of_a_departed_seat_is_refused(self, seeded):
        # The independent review's path, through a take-out, which has no confirmation to wait for: the
        # owner's whole share leaves, they leave the group, and somebody deletes the entry.
        async with seeded["admin"]() as s:
            event = await _scalar(
                s,
                "INSERT INTO pot_ownership_events (pot_id, type, date, member_id, units, unit_price, amount)"
                " VALUES (:p, 'withdrawal', '2026-02-01', :m, -50, 1, 50) RETURNING id",
                p=seeded["pot"],
                m=seeded["seats"]["owner"],
            )
            await s.commit()
        async with seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(s, seeded["users"]["owner"])
            await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["owner"], _user(seeded, "owner"))
        with pytest.raises(PotSeatDepartedError):
            await _as(seeded, "third", lambda s, u: pot_ownership_service.delete_event(s, seeded["pot"], event, u))
        async with seeded["admin"]() as s:
            assert await _scalar(s, "SELECT count(*) FROM pot_ownership_events WHERE id = :e", e=event) == 1

    @pytest.mark.asyncio
    async def test_deleting_a_buy_out_after_its_seller_deleted_their_account_is_refused(self, seeded):
        # The account-deletion half: the seat stays active but loses its account.
        event = await _sell_owner_share_unconfirmed(seeded, confirmed=True)
        async with seeded["admin"]() as s:
            await s.execute(text("UPDATE pot_ownership_events SET confirmed_at = NULL WHERE id = :e"), {"e": event})
            await s.execute(text("UPDATE group_members SET user_id = NULL, joined_at = NOW() WHERE id = :m"), {"m": seeded["seats"]["owner"]})
            await s.commit()
        with pytest.raises(PotSeatDepartedError):
            await _as(seeded, "third", lambda s, u: pot_ownership_service.delete_event(s, seeded["pot"], event, u))


# The owner sells their whole share to the third member, as a buy-out not yet confirmed.
async def _sell_owner_share_unconfirmed(seeded, *, confirmed: bool = False) -> int:
    async with seeded["admin"]() as s:
        event = await _scalar(
            s,
            "INSERT INTO pot_ownership_events (pot_id, type, date, member_id, counterparty_member_id, units, unit_price, confirmed_at)"
            " VALUES (:p, 'reagreement', '2026-02-01', :m, :c, -50, 1, " + ("NOW()" if confirmed else "NULL") + ") RETURNING id",
            p=seeded["pot"],
            m=seeded["seats"]["owner"],
            c=seeded["seats"]["third"],
        )
        await s.commit()
    return event


class TestTheLockOrderHoldsAgainstEveryOtherWriter:
    # The independent review's round-two reproductions: each pairs a removal with a path that takes the
    # locks around it in some other combination, and each must finish rather than deadlock — group, pot,
    # seat, in that order, with the group's lock letting rows that merely name the group through.

    @staticmethod
    async def _removal_racing_a_group_holder(seeded, write_sql: str) -> list:
        # Somebody holding the group the way a settle-up or a rate proposal does, who then writes a row
        # naming the leaving seat, while that seat's own removal runs.
        await _buy_out_owner(seeded)
        outcomes: list = []
        async with seeded["app"]() as holder:
            set_session_user(holder, seeded["users"]["admin"])
            await group_repository.lock(holder, seeded["group"])

            async def removal():
                async with seeded["app"]() as s, seeded["admin"]() as admin_session:
                    set_session_user(s, seeded["users"]["owner"])
                    await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["owner"], _user(seeded, "owner"))

            task = asyncio.create_task(removal())
            await asyncio.sleep(0.5)
            params = {"g": seeded["group"], "m": seeded["seats"]["owner"], "a": seeded["seats"]["admin"], "u": seeded["users"]["admin"]}
            await holder.execute(text(write_sql), params)
            await holder.commit()
            try:
                await asyncio.wait_for(task, timeout=10)
                outcomes.append(None)
            except Exception as error:  # noqa: BLE001 — the outcome IS the assertion
                outcomes.append(error)
        return outcomes

    @pytest.mark.asyncio
    async def test_a_settlement_naming_the_seat_finishes_and_the_removal_then_sees_its_balance(self, seeded):
        [outcome] = await self._removal_racing_a_group_holder(
            seeded,
            "INSERT INTO group_settlements (group_id, from_member_id, to_member_id, date, amount, currency, created_by)"
            " VALUES (:g, :m, :a, '2026-11-01', 1, 'USD', :u)",
        )
        # The settlement got there first and opened a balance, so the removal is refused for it.
        assert isinstance(outcome, GroupBalanceOutstandingError), outcome
        assert await _is_active(seeded, "owner") is True

    @pytest.mark.asyncio
    async def test_a_rate_proposal_naming_the_seat_finishes_and_so_does_the_removal(self, seeded):
        [outcome] = await self._removal_racing_a_group_holder(
            seeded,
            "UPDATE group_money_settings SET dollar_rate_proposal = 'blue', dollar_rate_proposed_by = :m,"
            " dollar_rate_agreed_by = ARRAY[:m]::bigint[] WHERE group_id = :g",
        )
        assert outcome is None
        assert await _is_active(seeded, "owner") is False

    @pytest.mark.asyncio
    async def test_a_ledger_write_holding_the_seat_still_writes_its_audit_row_while_a_removal_waits(self, seeded):
        await _buy_out_owner(seeded)
        async with seeded["app"]() as writer:
            set_session_user(writer, seeded["users"]["third"])
            pot = await pot_repository.get_by_id(writer, seeded["pot"])
            await pot_repository.lock(writer, pot.id)
            await group_repository.lock_members(writer, [seeded["seats"]["owner"]], shared=True)

            async def removal():
                async with seeded["app"]() as s, seeded["admin"]() as admin_session:
                    set_session_user(s, seeded["users"]["owner"])
                    await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["owner"], _user(seeded, "owner"))

            task = asyncio.create_task(removal())
            await asyncio.sleep(0.5)
            # The removal now holds the group and waits for the seat; the audit row names the group.
            await pot_service._audit(writer, pot, _user(seeded, "third"), AuditAction.updated)
            await writer.commit()
            await asyncio.wait_for(task, timeout=10)
        assert await _is_active(seeded, "owner") is False

    @pytest.mark.asyncio
    async def test_editing_a_pot_through_the_service_beside_a_ledger_write(self, seeded):
        # Visible to the admin who edits it.
        async with seeded["admin"]() as s:
            await s.execute(text("UPDATE pots SET visibility = 'members' WHERE id = :p"), {"p": seeded["pot"]})
            await s.commit()

        async def edit():
            await _as(seeded, "admin", lambda s, u: pot_service.update_pot(s, seeded["pot"], u, name="renamed"))

        async def ledger():
            async with seeded["app"]() as writer:
                set_session_user(writer, seeded["users"]["owner"])
                await pot_repository.lock(writer, seeded["pot"])
                await group_repository.lock_members(writer, [seeded["seats"]["owner"]], shared=True)
                await asyncio.sleep(0.4)
                await pot_service._audit(writer, await pot_repository.get_by_id(writer, seeded["pot"]), _user(seeded, "owner"), AuditAction.updated)
                await writer.commit()

        results = await asyncio.wait_for(asyncio.gather(ledger(), edit(), return_exceptions=True), timeout=10)
        assert [r for r in results if isinstance(r, Exception)] == []


# The writes that put a balance on a seat, each naming the owner's seat, as the admin records them.
_FIVE_DOLLARS = {"date": date(2026, 11, 1), "amount": Decimal("5"), "currency": "USD"}


async def _settle(s, seeded, user):
    seats = seeded["seats"]
    return await group_settlement_service.record_settlement(
        s,
        seeded["group"],
        user,
        from_member_id=seats["admin"],
        to_member_id=seats["owner"],
        date=date(2026, 11, 1),
        amount=Decimal("5"),
        currency="USD",
    )


async def _settle_across_buckets(s, seeded, user):
    seats = seeded["seats"]
    return await group_settlement_service.record_waterfall(
        s,
        seeded["group"],
        user,
        from_member_id=seats["admin"],
        to_member_id=seats["owner"],
        date=date(2026, 11, 1),
        amount=Decimal("5"),
        currency="USD",
    )


def _expense_figures(seeded) -> dict:
    seats = seeded["seats"]
    return {
        "date": date(2026, 11, 1),
        "amount": Decimal("10"),
        "currency": "USD",
        "split_method": SplitMethod.equal,
        "splits": [SharedExpenseSplitInput(member_id=seats["admin"]), SharedExpenseSplitInput(member_id=seats["owner"])],
        "payer_member_id": seats["admin"],
    }


async def _spend(s, seeded, user):
    return await shared_expense_service.create_expense(s, seeded["group"], user, **_expense_figures(seeded))


async def _edit_spending(s, seeded, user):
    return await shared_expense_service.update_expense(s, seeded["group"], seeded["expense"], user, **_expense_figures(seeded))


def _income_figures(seeded) -> dict:
    seats = seeded["seats"]
    return {
        "date": date(2026, 11, 1),
        "amount": Decimal("10"),
        "currency": "USD",
        "split_method": SplitMethod.equal,
        "splits": [SharedIncomeSplitInput(member_id=seats["admin"]), SharedIncomeSplitInput(member_id=seats["owner"])],
        "destination": IncomeDestination.distributed,
        "received_by_member_id": seats["admin"],
    }


async def _earn(s, seeded, user):
    return await shared_income_service.create_income(s, seeded["group"], user, **_income_figures(seeded))


async def _edit_earning(s, seeded, user):
    return await shared_income_service.update_income(s, seeded["group"], seeded["income"], user, **_income_figures(seeded))


_BALANCE_WRITES = [_settle, _settle_across_buckets, _spend, _edit_spending, _earn, _edit_earning]


# What the two edits edit: an expense and an income that name nobody yet, so no balance is open. The
# amount and the old `updated_at` differ from what the edits write, so each edit really changes its row.
async def _seed_edited_rows(seeded) -> None:
    params = {"g": seeded["group"], "u": seeded["users"]["admin"]}
    async with seeded["admin"]() as s:
        seeded["expense"] = await _scalar(
            s,
            "INSERT INTO shared_expenses (group_id, date, amount, currency, split_method, created_by, updated_at)"
            " VALUES (:g, '2026-11-01', 9, 'USD', 'equal', :u, '2026-11-01') RETURNING id",
            **params,
        )
        seeded["income"] = await _scalar(
            s,
            "INSERT INTO shared_income (group_id, date, amount, currency, split_method, destination, created_by, updated_at)"
            " VALUES (:g, '2026-11-01', 9, 'USD', 'equal', 'distributed', :u, '2026-11-01') RETURNING id",
            **params,
        )
        await s.commit()


class TestABalanceWriteRacingARemoval:
    # A settlement, a shared expense or a shared income checks that the seats it names are active, and a removal can take
    # one of them between that check and the insert. The insert would wait for the removal and then land
    # on the inactive seat, leaving a balance on somebody the removal had just found settled up.

    @pytest.mark.asyncio
    @pytest.mark.parametrize("write", _BALANCE_WRITES)
    async def test_a_write_that_waited_out_the_removal_is_refused(self, seeded, write):
        await _seed_edited_rows(seeded)
        async with seeded["app"]() as removal:
            set_session_user(removal, seeded["users"]["third"])
            await group_repository.lock(removal, seeded["group"])
            await group_repository.lock_members(removal, [seeded["seats"]["owner"]])
            racing = asyncio.create_task(_as(seeded, "admin", lambda s, user: write(s, seeded, user)))
            await asyncio.sleep(0.5)
            assert not racing.done(), "the write did not wait for the removal"
            await removal.execute(text("UPDATE group_members SET is_active = FALSE WHERE id = :m"), {"m": seeded["seats"]["owner"]})
            await removal.commit()
        [outcome] = await asyncio.wait_for(asyncio.gather(racing, return_exceptions=True), timeout=10)

        assert isinstance(outcome, NotFoundError), outcome
        async with seeded["admin"]() as s:
            params = {"m": seeded["seats"]["owner"]}
            assert await _scalar(s, "SELECT count(*) FROM group_settlements WHERE :m IN (from_member_id, to_member_id)", **params) == 0
            assert await _scalar(s, "SELECT count(*) FROM shared_expense_splits WHERE member_id = :m", **params) == 0
            assert await _scalar(s, "SELECT count(*) FROM shared_income_splits WHERE member_id = :m", **params) == 0

    @pytest.mark.asyncio
    async def test_two_writes_naming_the_same_seat_do_not_wait_for_each_other(self, seeded):
        async with seeded["app"]() as other, seeded["app"]() as s:
            set_session_user(other, seeded["users"]["third"])
            set_session_user(s, seeded["users"]["admin"])
            await group_repository.lock_members(other, [seeded["seats"]["owner"]], shared=True)
            await s.execute(text("SET LOCAL lock_timeout = '300ms'"))
            assert (await _settle(s, seeded, _user(seeded, "admin"))).id
            await other.rollback()

    @pytest.mark.asyncio
    @pytest.mark.parametrize("write", _BALANCE_WRITES)
    async def test_a_write_holding_its_seats_and_the_groups_deletion_do_not_deadlock(self, seeded, monkeypatch, write):
        # Deleting the group takes its row and then, by the cascade, its seats; a write that held its seats
        # without the group would need the group's row at its insert and meet the deletion the other way
        # round. The write is paused right after it takes its seats, so the deletion always arrives between.
        await _seed_edited_rows(seeded)
        async with seeded["admin"]() as s:
            await s.execute(text("DELETE FROM pots WHERE id = :p"), {"p": seeded["pot"]})
            await s.commit()
        holding, resume = asyncio.Event(), asyncio.Event()
        lock_members = group_repository.lock_members

        async def lock_then_pause(session, member_ids, *, shared=False):
            await lock_members(session, member_ids, shared=shared)
            holding.set()
            await resume.wait()

        monkeypatch.setattr(group_repository, "lock_members", lock_then_pause)
        writing = asyncio.create_task(_as(seeded, "admin", lambda s, user: write(s, seeded, user)))
        await asyncio.wait_for(holding.wait(), timeout=10)
        deleting = asyncio.create_task(_as(seeded, "admin", lambda s, user: group_service.delete_group(s, seeded["group"], user)))
        await asyncio.sleep(0.5)
        assert not deleting.done(), "the deletion did not wait for the write"
        resume.set()
        written, deleted = await asyncio.wait_for(asyncio.gather(writing, deleting, return_exceptions=True), timeout=15)

        assert not isinstance(written, Exception), written
        assert deleted is None, deleted
        async with seeded["admin"]() as s:
            assert await _scalar(s, "SELECT count(*) FROM groups WHERE id = :g", g=seeded["group"]) == 0


# The remaining settlement writes, each against a row `_seed_settlements` left for it.
async def _write_off(s, seeded, user):
    seats = seeded["seats"]
    return await group_settlement_service.record_write_off(
        s, seeded["group"], user, from_member_id=seats["owner"], to_member_id=seats["admin"], **_FIVE_DOLLARS
    )


async def _confirm(s, seeded, user):
    return await group_settlement_service.confirm_settlement(s, seeded["group"], seeded["pending"], user)


async def _unconfirm(s, seeded, user):
    return await group_settlement_service.unconfirm_settlement(s, seeded["group"], seeded["confirmed"], user)


async def _attach_leg(s, seeded, user):
    return await group_settlement_service.set_leg(s, seeded["group"], seeded["pending"], user, account_id=seeded["account"])


_SETTLEMENT_WRITES = [_settle, _settle_across_buckets, _write_off, _confirm, _unconfirm, _attach_leg]


# A payment that leaves the owner owing the admin, and two the owner made to the admin: one still
# pending and one confirmed. Dated in the past, so an edit's new `updated_at` cannot match the old one.
async def _seed_settlements(seeded) -> None:
    seats = seeded["seats"]
    async with seeded["admin"]() as s:
        for key, payer, payee, amount, status in (
            ("overpaid", "admin", "owner", 100, "confirmed"),
            ("pending", "owner", "admin", 1, "pending"),
            ("confirmed", "owner", "admin", 1, "confirmed"),
        ):
            seeded[key] = await _scalar(
                s,
                "INSERT INTO group_settlements (group_id, from_member_id, to_member_id, date, amount, currency, status, confirmed_at, updated_at)"
                " VALUES (:g, :f, :t, '2026-11-01', :a, 'USD', CAST(:s AS group_settlement_status),"
                " CASE WHEN :s = 'confirmed' THEN NOW() END, '2026-11-01') RETURNING id",
                g=seeded["group"],
                f=seats[payer],
                t=seats[payee],
                a=amount,
                s=status,
            )
        seeded["account"] = await _scalar(
            s,
            "INSERT INTO accounts (user_id, created_by, name, type, currency, opening_date)"
            " VALUES (:u, :u, 'Race', 'bank', 'USD', '2026-01-01') RETURNING id",
            u=seeded["users"]["admin"],
        )
        await s.commit()


class TestTheGroupIsDeletedRightAfterAWriteCommits:
    # The write's locks go with its commit, so a deletion that was waiting on them can finish before the
    # service runs its next line. The write did land, so its answer must not depend on the row still being there.

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("write", "table"),
        [
            *((write, "group_settlements") for write in _SETTLEMENT_WRITES),
            (_spend, "shared_expenses"),
            (_edit_spending, "shared_expenses"),
            (_earn, "shared_income"),
            (_edit_earning, "shared_income"),
        ],
    )
    async def test_the_write_still_answers_with_the_row_it_saved(self, seeded, write, table):
        await _seed_edited_rows(seeded)
        await _seed_settlements(seeded)
        async with seeded["admin"]() as s:
            await s.execute(text("DELETE FROM pots WHERE id = :p"), {"p": seeded["pot"]})
            await s.commit()
        saved = {}

        async with seeded["app"]() as session:
            set_session_user(session, seeded["users"]["admin"])
            commit = session.commit

            async def commit_then_lose_the_group():
                await commit()
                async with seeded["admin"]() as s:
                    saved.update((await s.execute(text(f"SELECT id, updated_at FROM {table} WHERE group_id = :g"), {"g": seeded["group"]})).all())
                await _as(seeded, "admin", lambda s, user: group_service.delete_group(s, seeded["group"], user))

            session.commit = commit_then_lose_the_group
            answer = await write(session, seeded, _user(seeded, "admin"))

        async with seeded["admin"]() as s:
            assert await _scalar(s, "SELECT count(*) FROM groups WHERE id = :g", g=seeded["group"]) == 0
        rows = answer if isinstance(answer, list) else [answer]
        assert rows
        # The trigger sets `updated_at`, so matching it proves the answer was read back from the database.
        assert [row.updated_at for row in rows] == [saved[row.id] for row in rows]


# The group writes that take the group's row and then the deleted account's seat, made by the owner.
async def _remove_the_leaver(seeded, s, admin_session, user):
    await group_service.remove_member(s, admin_session, seeded["group"], seeded["seats"]["admin"], user)


async def _pay_the_leaver(seeded, s, admin_session, user):
    seats = seeded["seats"]
    await group_settlement_service.record_waterfall(
        s, seeded["group"], user, from_member_id=seats["owner"], to_member_id=seats["admin"], **_FIVE_DOLLARS
    )


async def _delete_the_group(seeded, s, admin_session, user):
    await group_service.delete_group(s, seeded["group"], user)


class TestTheGroupsCreatorDeletesTheirAccount:
    # Deleting an account writes the row of every group it created, and holds its seats while it does. Every
    # other writer takes the group first and the seat second, so the deletion has to as well.

    @staticmethod
    async def _prepare(seeded, monkeypatch) -> None:
        async def correct(*_args) -> bool:
            return True

        monkeypatch.setattr(user_account_service.auth_service, "verify_password", correct)
        async with seeded["admin"]() as s:
            await s.execute(text("UPDATE group_members SET role = 'admin' WHERE id = :m"), {"m": seeded["seats"]["owner"]})
            await s.commit()

    @staticmethod
    async def _delete_account(seeded) -> None:
        async with seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(s, seeded["users"]["admin"])
            admin_session.info["deleting"] = True
            user = await s.get(User, seeded["users"]["admin"])
            await user_account_service.delete_account(admin_session, user, "password", _EMAILS["admin"])

    @staticmethod
    async def _write(seeded, write) -> None:
        async with seeded["app"]() as s, seeded["admin"]() as admin_session:
            set_session_user(s, seeded["users"]["owner"])
            await write(seeded, s, admin_session, _user(seeded, "owner"))

    # Makes one side stop right after it takes a lock, until `resume` is set.
    @staticmethod
    def _pause_after(monkeypatch, lock_name: str, *, deleting: bool) -> tuple[asyncio.Event, asyncio.Event]:
        holding, resume = asyncio.Event(), asyncio.Event()
        lock = getattr(group_repository, lock_name)

        async def lock_then_pause(session, *args, **kwargs):
            locked = await lock(session, *args, **kwargs)
            if session.info.get("deleting", False) is deleting:
                holding.set()
                await resume.wait()
            return locked

        monkeypatch.setattr(group_repository, lock_name, lock_then_pause)
        return holding, resume

    @pytest.mark.asyncio
    @pytest.mark.parametrize("write", [_remove_the_leaver, _pay_the_leaver, _delete_the_group])
    async def test_a_write_arriving_during_the_deletion_waits_and_both_finish(self, seeded, monkeypatch, write):
        await self._prepare(seeded, monkeypatch)
        holding, resume = self._pause_after(monkeypatch, "lock_members_of_user", deleting=True)
        deleting = asyncio.create_task(self._delete_account(seeded))
        await asyncio.wait_for(holding.wait(), timeout=10)
        writing = asyncio.create_task(self._write(seeded, write))
        await asyncio.sleep(0.5)
        assert not writing.done(), "the write did not wait for the deletion"
        resume.set()
        outcomes = await asyncio.wait_for(asyncio.gather(deleting, writing, return_exceptions=True), timeout=15)

        assert outcomes == [None, None]
        async with seeded["admin"]() as s:
            assert await _scalar(s, "SELECT count(*) FROM users WHERE id = :u", u=seeded["users"]["admin"]) == 0

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("write", "refusal"),
        # A removal leaves the deletion nothing to object to; a payment leaves the account owing it.
        [(_remove_the_leaver, None), (_pay_the_leaver, GroupBalanceOutstandingError)],
    )
    async def test_a_deletion_arriving_during_a_write_waits_and_sees_what_it_did(self, seeded, monkeypatch, write, refusal):
        await self._prepare(seeded, monkeypatch)
        holding, resume = self._pause_after(monkeypatch, "lock", deleting=False)
        writing = asyncio.create_task(self._write(seeded, write))
        await asyncio.wait_for(holding.wait(), timeout=10)
        deleting = asyncio.create_task(self._delete_account(seeded))
        await asyncio.sleep(0.5)
        assert not deleting.done(), "the deletion did not wait for the write"
        resume.set()
        written, deleted = await asyncio.wait_for(asyncio.gather(writing, deleting, return_exceptions=True), timeout=15)

        assert written is None, written
        assert deleted is None if refusal is None else isinstance(deleted, refusal), deleted
        async with seeded["admin"]() as s:
            assert await _scalar(s, "SELECT count(*) FROM users WHERE id = :u", u=seeded["users"]["admin"]) == (refusal is not None)


# Every other group and pot write that answers with what it saved: who makes it, what has to be there first,
# and the call. The pot-creation and pot-rate routes run on the privileged session, as in the app.
_GROUP_RATE_PENDING = (
    "UPDATE group_money_settings SET dollar_rate_proposal = 'blue', dollar_rate_proposed_by = :admin,"
    " dollar_rate_agreed_by = ARRAY[{agreed}]::bigint[] WHERE group_id = :group"
)
_POT_RATE_PENDING = (
    "UPDATE pots SET dollar_rate_proposal = 'blue', dollar_rate_proposed_by = :owner, dollar_rate_agreed_by = ARRAY[:owner]::bigint[] WHERE id = :pot"
)
_BUY_OUT = (
    "INSERT INTO pot_ownership_events (id, pot_id, type, date, member_id, counterparty_member_id, units, unit_price, confirmed_at)"
    " VALUES (-1, :pot, 'reagreement', '2026-02-01', :owner, :third, -50, 1, {confirmed})"
)
_ANSWERING_WRITES = {
    "rename the group": ("admin", [], lambda s, d, u: group_service.update_group(s, d["group"], u, name=_GROUP)),
    "change the group's kind": ("admin", [], lambda s, d, u: group_service.update_group(s, d["group"], u, kind="trip")),
    "add a member": ("admin", [], lambda s, d, u: group_service.add_member(s, d["group"], u, display_name="new")),
    "rename a member": ("admin", [], lambda s, d, u: group_service.update_member(s, d["group"], d["seats"]["owner"], u, display_name="new")),
    "change the group's settings": (
        "admin",
        [],
        lambda s, d, u: group_money_service.update_settings(s, d["group"], u, auto_finalise_settlements=True),
    ),
    "propose the group's rate": ("admin", [], lambda s, d, u: group_money_service.propose_dollar_rate(s, d["group"], u, dollar_rate=DollarRate.blue)),
    "set the group's rate alone": (
        "admin",
        ["UPDATE group_members SET is_active = FALSE WHERE id IN (:owner, :third)"],
        lambda s, d, u: group_money_service.propose_dollar_rate(s, d["group"], u, dollar_rate=DollarRate.blue),
    ),
    "agree to the group's rate": (
        "third",
        [_GROUP_RATE_PENDING.format(agreed=":admin")],
        lambda s, d, u: group_money_service.agree_dollar_rate(s, d["group"], u),
    ),
    "agree last to the group's rate": (
        "third",
        [_GROUP_RATE_PENDING.format(agreed=":admin, :owner")],
        lambda s, d, u: group_money_service.agree_dollar_rate(s, d["group"], u),
    ),
    "withdraw the group's rate": (
        "admin",
        [_GROUP_RATE_PENDING.format(agreed=":admin")],
        lambda s, d, u: group_money_service.withdraw_dollar_rate(s, d["group"], u),
    ),
    "create a pot": ("admin", [], lambda s, d, u: pot_service.create_pot(s, d["group"], u, base_currency="USD", name="new")),
    "rename a pot": ("admin", [], lambda s, d, u: pot_service.update_pot(s, d["pot"], u, name="new")),
    "give access to a pot": (
        "admin",
        [],
        lambda s, d, u: pot_service.set_permission(s, d["pot"], d["seats"]["owner"], u, can_view=True, can_write=False),
    ),
    "clear access to a pot": ("admin", [], lambda s, d, u: pot_service.clear_permission(s, d["pot"], d["seats"]["owner"], u)),
    "move a holding into a pot": (
        "owner",
        [
            "DELETE FROM pot_ownership_events WHERE pot_id = :pot",
            "INSERT INTO accounts (id, user_id, created_by, name, type, currency, opening_date)"
            " SELECT -1, user_id, user_id, 'Race', 'bank', 'USD', '2026-01-01' FROM group_members WHERE id = :owner",
        ],
        lambda s, d, u: pot_service.move_holdings(s, d["pot"], u, account_ids=[-1]),
    ),
    "propose a pot's rate": ("owner", [], lambda s, d, u: pot_service.propose_dollar_rate(s, d["pot"], u, dollar_rate=DollarRate.blue)),
    "agree to a pot's rate": ("third", [_POT_RATE_PENDING], lambda s, d, u: pot_service.agree_dollar_rate(s, d["pot"], u)),
    "withdraw a pot's rate": ("owner", [_POT_RATE_PENDING], lambda s, d, u: pot_service.withdraw_dollar_rate(s, d["pot"], u)),
    "confirm a buy-out": ("owner", [_BUY_OUT.format(confirmed="NULL")], lambda s, d, u: pot_ownership_service.confirm_event(s, d["pot"], -1, u)),
    "unconfirm a buy-out": ("owner", [_BUY_OUT.format(confirmed="NOW()")], lambda s, d, u: pot_ownership_service.unconfirm_event(s, d["pot"], -1, u)),
}
_PRIVILEGED_WRITES = {"create a pot", "propose a pot's rate", "agree to a pot's rate", "withdraw a pot's rate"}

# What each answer must repeat from the row the write left behind. The triggers set `updated_at`, so
# matching it proves the answer was read back from the database.
_SAVED = {
    "GroupResponse": ("SELECT id, name, kind::text, updated_at FROM groups WHERE id = :id", "id"),
    "PotResponse": ("SELECT id, name, updated_at FROM pots WHERE id = :id", "id"),
    "GroupMoneySettingsResponse": (
        "SELECT dollar_rate::text, auto_finalise_settlements FROM group_money_settings WHERE group_id = :id",
        "group_id",
    ),
    "PotDollarRateResponse": ("SELECT dollar_rate::text FROM pots WHERE id = :id", "pot_id"),
    "PotOwnershipEventResponse": ("SELECT id, confirmed_at FROM pot_ownership_events WHERE id = :id", "id"),
}


class TestTheGroupIsDeletedRightAfterAGroupOrPotWriteCommits:
    # As above, for the writes whose row is the group, a seat, its settings, a pot or a pot's ledger entry.

    @pytest.mark.asyncio
    @pytest.mark.parametrize("name", _ANSWERING_WRITES)
    async def test_the_write_still_answers_with_what_it_saved(self, seeded, name):
        actor, setup, write = _ANSWERING_WRITES[name]
        params = {"group": seeded["group"], "pot": seeded["pot"], **seeded["seats"]}
        async with seeded["admin"]() as s:
            for statement in ("UPDATE pots SET visibility = 'members' WHERE id = :pot", *setup):
                await s.execute(text(statement), {key: value for key, value in params.items() if f":{key}" in statement})
            await s.commit()
        saved: dict[str, dict] = {"seats": {}}

        async with seeded["admin" if name in _PRIVILEGED_WRITES else "app"]() as session:
            set_session_user(session, seeded["users"][actor])
            commit = session.commit

            async def commit_then_lose_the_group():
                await commit()
                async with seeded["admin"]() as s:
                    for kind, (query, id_field) in _SAVED.items():
                        ids = {"id": seeded["pot"], "group_id": seeded["group"], "pot_id": seeded["pot"]}
                        row_id = {"GroupResponse": seeded["group"], "PotOwnershipEventResponse": -1}.get(kind, ids[id_field])
                        if kind == "PotResponse" and name == "create a pot":
                            row_id = await _scalar(s, "SELECT max(id) FROM pots WHERE group_id = :g", g=seeded["group"])
                        row = (await s.execute(text(query), {"id": row_id})).mappings().one_or_none()
                        saved[kind] = dict(row) if row is not None else {}
                    seats = await s.execute(text("SELECT id, updated_at FROM group_members WHERE group_id = :g"), {"g": seeded["group"]})
                    saved["seats"] = dict(seats.all())
                    await s.execute(text("DELETE FROM accounts WHERE pot_id = :p"), {"p": seeded["pot"]})
                    await s.execute(text("DELETE FROM groups WHERE id = :g"), {"g": seeded["group"]})
                    await s.commit()

            session.commit = commit_then_lose_the_group
            answer = await write(session, seeded, _user(seeded, actor))

        assert saved["seats"], "the write never committed"
        expected = saved[type(answer).__name__]
        assert expected
        assert {field: getattr(answer, field) for field in expected} == expected
        if type(answer).__name__ == "GroupResponse":
            assert {member.id: member.updated_at for member in answer.members} == saved["seats"]


class TestAnAdminTakesAwayTheirOwnViewOfAPot:
    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "write",
        [
            lambda s, d, u: pot_service.set_permission(s, d["pot"], d["seats"]["admin"], u, can_view=False, can_write=False),
            lambda s, d, u: pot_service.clear_permission(s, d["pot"], d["seats"]["admin"], u),
        ],
        ids=["set", "clear"],
    )
    async def test_the_change_stands_and_the_answer_holds_no_pot(self, seeded, write):
        params = {"p": seeded["pot"], "m": seeded["seats"]["admin"]}
        async with seeded["admin"]() as s:
            await s.execute(text("INSERT INTO pot_member_permissions (pot_id, member_id, can_view, can_write) VALUES (:p, :m, TRUE, TRUE)"), params)
            await s.commit()
        assert await _as(seeded, "admin", lambda s, u: write(s, seeded, u)) is None
        async with seeded["admin"]() as s:
            assert await _scalar(s, "SELECT count(*) FROM pot_member_permissions WHERE pot_id = :p AND member_id = :m AND can_view", **params) == 0

    # The same on a pot every member sees: the row that denies them is hidden from them with the pot.
    @pytest.mark.asyncio
    async def test_denying_yourself_a_pot_everyone_sees_answers_with_no_pot(self, seeded):
        async with seeded["admin"]() as s:
            await s.execute(text("UPDATE pots SET visibility = 'members' WHERE id = :p"), {"p": seeded["pot"]})
            await s.commit()
        seat = seeded["seats"]["admin"]
        answer = await _as(seeded, "admin", lambda s, u: pot_service.set_permission(s, seeded["pot"], seat, u, can_view=False, can_write=False))
        assert answer is None
        async with seeded["admin"]() as s:
            assert not await _scalar(s, "SELECT can_view FROM pot_member_permissions WHERE pot_id = :p AND member_id = :m", p=seeded["pot"], m=seat)

    # With no permission row, an admin sees a pot only while every member does, so leaving it to its owners
    # hides it from them. The change and its entry in the activity are saved all the same.
    @pytest.mark.asyncio
    async def test_leaving_the_pot_to_its_owners_stands_and_is_recorded(self, seeded):
        async with seeded["admin"]() as s:
            await s.execute(text("UPDATE pots SET visibility = 'members' WHERE id = :p"), {"p": seeded["pot"]})
            await s.commit()
        answer = await _as(seeded, "admin", lambda s, u: pot_service.update_pot(s, seeded["pot"], u, name="new", visibility=PotVisibility.owners))
        assert answer is None
        async with seeded["admin"]() as s:
            pot = await s.execute(text("SELECT name, visibility::text FROM pots WHERE id = :p"), {"p": seeded["pot"]})
            assert pot.one() == ("new", "owners")
            entries = await s.execute(
                text("SELECT actor_user_id, action::text, payload ->> 'pot' FROM shared_audit_log WHERE pot_id = :p"), {"p": seeded["pot"]}
            )
            assert entries.all() == [(seeded["users"]["admin"], "updated", "new")]

    @pytest.mark.asyncio
    async def test_an_admin_who_still_sees_the_pot_gets_it_back(self, seeded):
        async with seeded["admin"]() as s:
            await s.execute(text("UPDATE pots SET visibility = 'members' WHERE id = :p"), {"p": seeded["pot"]})
            await s.execute(
                text("INSERT INTO pot_member_permissions (pot_id, member_id, can_view, can_write) VALUES (:p, :m, TRUE, FALSE)"),
                {"p": seeded["pot"], "m": seeded["seats"]["admin"]},
            )
            await s.commit()
        answer = await _as(seeded, "admin", lambda s, u: pot_service.update_pot(s, seeded["pot"], u, visibility=PotVisibility.owners))
        async with seeded["admin"]() as s:
            updated_at = await _scalar(s, "SELECT updated_at FROM pots WHERE id = :p", p=seeded["pot"])
        assert (answer.visibility, answer.updated_at) == (PotVisibility.owners, updated_at)

    # The seeded pot is already hidden from the admin: an answer of "saved, and hidden" would tell them it
    # exists. A member who sees it but does not manage the group is refused as before.
    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "write",
        [
            lambda s, d, u: pot_service.update_pot(s, d["pot"], u, visibility=PotVisibility.owners),
            lambda s, d, u: pot_service.set_permission(s, d["pot"], d["seats"]["admin"], u, can_view=False, can_write=False),
            lambda s, d, u: pot_service.clear_permission(s, d["pot"], d["seats"]["owner"], u),
        ],
        ids=["update", "set", "clear"],
    )
    async def test_a_caller_who_could_not_make_the_change_is_still_refused(self, seeded, write):
        with pytest.raises(NotFoundError):
            await _as(seeded, "admin", lambda s, u: write(s, seeded, u))
        with pytest.raises(GroupAdminRequiredError):
            await _as(seeded, "owner", lambda s, u: write(s, seeded, u))
        async with seeded["admin"]() as s:
            assert await _scalar(s, "SELECT count(*) FROM pot_member_permissions WHERE pot_id = :p", p=seeded["pot"]) == 2
            assert await _scalar(s, "SELECT count(*) FROM shared_audit_log WHERE pot_id = :p", p=seeded["pot"]) == 0
