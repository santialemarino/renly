import asyncio
import os
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import ModuleType

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.db import set_session_user
from app.domain import EditConflictError
from app.models.user import User
from app.repositories import (
    account_repository,
    expense_repository,
    installment_repository,
    payment_obligation_repository,
    subscription_repository,
    user_repository,
)
from app.services import (
    account_service,
    auto_expense_service,
    card_reconciliation_service,
    expense_service,
    installment_service,
    payment_obligation_service,
    subscription_service,
    transfer_service,
)

# A recurring plan's row is moved by three writers: an edit of the plan, an expense linked to it and the
# scheduler. Each reads the row, decides and writes it back, so each has to hold it from the read on
# (plan_lock_service). Only a real Postgres shows whether they do, and whether the order they take their
# locks in leaves any two of them waiting on each other.
#
# Every race below is made, never hoped for: one side runs the real service and is stopped at a chosen
# point with its locks held, the other is started and shown to be waiting, and then the first goes on.
#
# Admin role (renly_admin, BYPASSRLS) except for the last class, which takes the locks as renly_app.

DB_URL = os.getenv("LEDGER_TEST_DATABASE_URL")
APP_URL = os.getenv("RLS_TEST_DATABASE_URL")

pytestmark = [
    pytest.mark.skipif(not DB_URL, reason="set LEDGER_TEST_DATABASE_URL (a real Postgres with the schema applied) to run these"),
    pytest.mark.asyncio,
]

_EMAIL = "plan_edit_races@test.local"
_OTHER_EMAIL = "plan_edit_races_other@test.local"
# Long enough for a statement that is not blocked to have finished.
_SETTLE = 0.4
_FEB, _MAR, _APR, _MAY = (date(2026, month, 10) for month in (2, 3, 4, 5))


# What differs between the three plans. `cursor` is the column a payment moves, `marks` its value at the
# February, March, April and May cycle, `link` the expense's foreign key.
@dataclass(frozen=True)
class _Plan:
    table: str
    service: ModuleType
    update: str
    delete: str
    link: str
    cursor: str
    marks: dict[date, object]


_PLANS = [
    _Plan(
        "subscriptions",
        subscription_service,
        "update_subscription",
        "delete_subscription",
        "subscription_id",
        "next_billing_date",
        {d: d for d in (_FEB, _MAR, _APR, _MAY)},
    ),
    _Plan(
        "installments",
        installment_service,
        "update_installment",
        "delete_installment",
        "installment_id",
        "current_installment",
        {_FEB: 2, _MAR: 3, _APR: 4, _MAY: 5},
    ),
    _Plan(
        "payment_obligations",
        payment_obligation_service,
        "update_obligation",
        "delete_obligation",
        "payment_obligation_id",
        "next_due_date",
        {d: d for d in (_FEB, _MAR, _APR, _MAY)},
    ),
]
_by_plan = pytest.mark.parametrize("plan", _PLANS, ids=[p.table for p in _PLANS])
_by_scheduled_plan = pytest.mark.parametrize("plan", _PLANS[:2], ids=[p.table for p in _PLANS[:2]])


@dataclass
class _World:
    maker: sessionmaker
    user: User
    account_id: int
    ids: dict[str, int]
    spare_subscription_id: int

    async def scalar(self, sql: str, **params):
        async with self.maker() as s:
            return (await s.execute(text(sql), params)).scalar_one()

    async def cursor(self, plan: _Plan):
        return await self.scalar(f"SELECT {plan.cursor} FROM {plan.table} WHERE id = :i", i=self.ids[plan.table])

    async def version(self, plan: _Plan) -> datetime:
        return await self.scalar(f"SELECT updated_at FROM {plan.table} WHERE id = :i", i=self.ids[plan.table])

    async def name(self, plan: _Plan) -> str:
        return await self.scalar(f"SELECT name FROM {plan.table} WHERE id = :i", i=self.ids[plan.table])

    async def linked_dates(self, plan: _Plan) -> list[date]:
        async with self.maker() as s:
            rows = await s.execute(text(f"SELECT date FROM expense_entries WHERE {plan.link} = :i ORDER BY date"), {"i": self.ids[plan.table]})
            return list(rows.scalars().all())

    def edit(self, s: AsyncSession, plan: _Plan, **fields):
        return getattr(plan.service, plan.update)(s, self.ids[plan.table], self.user, **fields)

    def pay(self, s: AsyncSession, plan: _Plan, day: date, **fields):
        return expense_service.create_expense(
            s, self.user, date=day, amount=Decimal("10"), currency="USD", **{plan.link: self.ids[plan.table]}, **fields
        )


async def _cleanup(s: AsyncSession) -> None:
    await s.execute(text("DELETE FROM users WHERE email IN (:a, :b)"), {"a": _EMAIL, "b": _OTHER_EMAIL})
    await s.commit()


# One user with an account and one plan of each kind, all funded from it, whose next payment is March's.
@pytest_asyncio.fixture
async def world():
    engine = create_async_engine(DB_URL)
    maker = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with maker() as s:
        await _cleanup(s)

        async def insert(sql: str, **params) -> int:
            return (await s.execute(text(f"{sql} RETURNING id"), params)).scalar_one()

        user_id = await insert("INSERT INTO users (name, email, password_hash) VALUES ('race', :e, 'h')", e=_EMAIL)
        account_id = await insert(
            "INSERT INTO accounts (user_id, created_by, name, type, currency, opening_balance, opening_date) "
            "VALUES (:u, :u, 'race', 'bank', 'USD', 0, '2026-01-01')",
            u=user_id,
        )
        subscription = (
            "INSERT INTO subscriptions (user_id, name, amount, currency, billing_cycle, next_billing_date, anchor_day, default_account_id) "
            "VALUES (:u, 'before', 10, 'USD', 'monthly', :d, 10, :a)"
        )
        ids = {
            "subscriptions": await insert(subscription, u=user_id, d=_MAR, a=account_id),
            "installments": await insert(
                "INSERT INTO installments (user_id, name, total_amount, installment_amount, currency, installments_count, "
                "current_installment, start_date, default_account_id) VALUES (:u, 'before', 120, 10, 'USD', 12, 3, '2026-01-10', :a)",
                u=user_id,
                a=account_id,
            ),
            "payment_obligations": await insert(
                "INSERT INTO payment_obligations (user_id, name, amount, currency, next_due_date, anchor_day, recurrence, default_account_id) "
                "VALUES (:u, 'before', 10, 'USD', :d, 10, 'monthly', :a)",
                u=user_id,
                d=_MAR,
                a=account_id,
            ),
        }
        # Not due in any test, so the scheduler leaves it alone.
        spare = await insert(subscription, u=user_id, d=date(2027, 6, 10), a=account_id)
        await s.commit()
    yield _World(maker, User(id=user_id, name="race", email=_EMAIL, password_hash="h", session_epoch=0), account_id, ids, spare)
    async with maker() as s:
        await _cleanup(s)
    await engine.dispose()


# A point one side of a race stops at, holding whatever it has locked, until the test lets it go on.
class _Gate:
    def __init__(self) -> None:
        self.reached = asyncio.Event()
        self.open = asyncio.Event()

    async def wait_here(self) -> None:
        self.reached.set()
        await self.open.wait()

    # Stops this session right before it commits, with everything it was going to write already sent.
    def before_commit(self, s: AsyncSession) -> None:
        commit = s.commit

        async def gated() -> None:
            await s.flush()
            await self.wait_here()
            await commit()

        s.commit = gated

    # Stops the first call of `name` on `owner` before it runs.
    def before_call(self, monkeypatch, owner, name: str) -> None:
        real = getattr(owner, name)

        async def gated(*args, **kwargs):
            if not self.reached.is_set():
                await self.wait_here()
            return await real(*args, **kwargs)

        monkeypatch.setattr(owner, name, gated)

    # Stops the first call of `name` on `owner` once it has run, so what it wrote is locked.
    def after_call(self, monkeypatch, owner, name: str) -> None:
        real = getattr(owner, name)

        async def gated(*args, **kwargs):
            first = not self.reached.is_set()
            result = await real(*args, **kwargs)
            if first:
                await self.wait_here()
            return result

        monkeypatch.setattr(owner, name, gated)


# Runs `first` to its gate, shows that `second` then waits for it, and lets both finish. Returns what
# each answered, an exception included.
async def _race(gate: _Gate, first, second) -> tuple[object, object]:
    leading = asyncio.create_task(first)
    stopped = asyncio.create_task(gate.reached.wait())
    await asyncio.wait({leading, stopped}, timeout=10, return_when=asyncio.FIRST_COMPLETED)
    assert stopped.done(), f"the first side never reached its gate: {leading}"
    following = asyncio.create_task(second)
    await asyncio.sleep(_SETTLE)
    waited = not following.done()
    gate.open.set()
    results = await asyncio.wait_for(asyncio.gather(leading, following, return_exceptions=True), timeout=20)
    assert waited, "the second side did not wait for the first"
    return results[0], results[1]


class TestAStaleEditIsRefused:
    @_by_plan
    async def test_the_second_of_two_edits_from_one_version_is_refused(self, world, plan):
        opened = await world.version(plan)
        async with world.maker() as s:
            await world.edit(s, plan, name="first", expected_updated_at=opened)
        async with world.maker() as s:
            with pytest.raises(EditConflictError):
                await world.edit(s, plan, name="second", expected_updated_at=opened)
        assert await world.name(plan) == "first"

    @_by_plan
    async def test_an_edit_from_the_version_a_save_returned_goes_through(self, world, plan):
        async with world.maker() as s:
            saved = await world.edit(s, plan, name="first", expected_updated_at=await world.version(plan))
        async with world.maker() as s:
            await world.edit(s, plan, name="second", expected_updated_at=saved.updated_at)
        assert await world.name(plan) == "second"

    # A version one microsecond off is another version: nothing on the way may round it.
    @_by_plan
    async def test_the_version_is_compared_to_the_microsecond(self, world, plan):
        opened = await world.version(plan)
        async with world.maker() as s:
            with pytest.raises(EditConflictError):
                await world.edit(s, plan, name="x", expected_updated_at=opened + timedelta(microseconds=1))

    # The version a create answers with carries no offset; sending it back must still match the row.
    async def test_the_version_a_create_returned_matches_the_stored_one(self, world):
        async with world.maker() as s:
            made = await subscription_service.create_subscription(
                s, world.user, name="new", amount=Decimal("1"), currency="USD", billing_cycle="monthly", next_billing_date=_MAY
            )
        assert made.updated_at.tzinfo is None
        async with world.maker() as s:
            edited = await subscription_service.update_subscription(s, made.id, world.user, name="newer", expected_updated_at=made.updated_at)
        assert edited.name == "newer"

    # Archiving, or one new amount, names no version: it is saved, and touches only its own field.
    @_by_plan
    async def test_a_partial_change_without_a_version_keeps_the_rest(self, world, plan):
        async with world.maker() as s:
            await world.edit(s, plan, name="first")
        async with world.maker() as s:
            await world.edit(s, plan, is_active=False)
        assert await world.name(plan) == "first"

    @_by_plan
    async def test_a_form_opened_before_a_payment_cannot_move_the_date_back(self, world, plan):
        opened = await world.version(plan)
        async with world.maker() as s:
            await world.pay(s, plan, _MAR)
        async with world.maker() as s:
            with pytest.raises(EditConflictError):
                await world.edit(s, plan, **{plan.cursor: plan.marks[_MAR]}, expected_updated_at=opened)
        assert await world.cursor(plan) == plan.marks[_APR]

    @_by_scheduled_plan
    async def test_a_form_opened_before_the_scheduler_ran_cannot_move_the_date_back(self, world, plan):
        opened = await world.version(plan)
        async with world.maker() as s:
            await auto_expense_service.generate_auto_expenses(s, now_utc=datetime(2026, 3, 10, 1, 5, tzinfo=UTC))
        assert await world.cursor(plan) == plan.marks[_APR]
        async with world.maker() as s:
            with pytest.raises(EditConflictError):
                await world.edit(s, plan, **{plan.cursor: plan.marks[_MAR]}, expected_updated_at=opened)
        assert await world.cursor(plan) == plan.marks[_APR]


class TestTwoWritersAtTheSameMoment:
    @_by_plan
    async def test_of_two_edits_in_flight_one_is_saved_and_one_refused(self, world, plan):
        opened = await world.version(plan)
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            first, second = await _race(
                gate,
                world.edit(a, plan, name="first", expected_updated_at=opened),
                world.edit(b, plan, name="second", expected_updated_at=opened),
            )
        assert first.name == "first"
        assert isinstance(second, EditConflictError)
        assert await world.name(plan) == "first"

    # Deleting February's payment while March's is being recorded: March's is the most recent one, so the
    # date stays where March's payment put it.
    @_by_plan
    async def test_a_payment_in_flight_is_seen_by_the_deletion_of_an_older_one(self, world, plan):
        february = await self._february(world, plan)
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            _, reversed_ = await _race(gate, world.pay(a, plan, _MAR), expense_service.delete_expense(b, february, world.user))
        assert reversed_ is None
        assert await world.cursor(plan) == plan.marks[_APR]

    # The same pair the other way round: the payment decides from the date the deletion left.
    @_by_plan
    async def test_a_payment_waits_for_a_deletion_that_moves_the_date_back(self, world, plan):
        february = await self._february(world, plan)
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            reversed_, paid = await _race(gate, expense_service.delete_expense(a, february, world.user), world.pay(b, plan, _FEB))
        assert reversed_ is not None
        assert paid[1] is not None
        assert await world.cursor(plan) == plan.marks[_MAR]

    # Unlinking is the other way a payment stops counting.
    @_by_plan
    async def test_a_payment_in_flight_is_seen_by_the_unlinking_of_an_older_one(self, world, plan):
        february = await self._february(world, plan)
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            _, edited = await _race(gate, world.pay(a, plan, _MAR), expense_service.update_expense(b, february, world.user, **{plan.link: None}))
        assert edited[2] is None
        assert await world.cursor(plan) == plan.marks[_APR]

    async def test_two_payments_of_one_obligation_each_move_the_date(self, world):
        plan = _PLANS[2]
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            several = expense_service.create_expenses_for_obligation_cycles(
                b, world.user, cycles=1, date=_MAR, amount=Decimal("10"), currency="USD", payment_obligation_id=world.ids[plan.table]
            )
            await _race(gate, world.pay(a, plan, _MAR), several)
        assert await world.cursor(plan) == plan.marks[_MAY]

    # March paid a day early while the scheduler is about to charge it: one charge, not two.
    @_by_scheduled_plan
    async def test_the_scheduler_waits_for_a_payment_in_flight_and_does_not_repeat_it(self, world, plan):
        other = _PLANS[1] if plan is _PLANS[0] else _PLANS[0]
        async with world.maker() as s:
            await world.edit(s, other, is_active=False)
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            tick = auto_expense_service.generate_auto_expenses(b, now_utc=datetime(2026, 3, 10, 1, 5, tzinfo=UTC))
            _, created = await _race(gate, world.pay(a, plan, date(2026, 3, 9)), tick)
        assert created == 0
        assert await world.linked_dates(plan) == [date(2026, 3, 9)]
        assert await world.cursor(plan) == plan.marks[_APR]

    # Archived while the scheduler was between its scan and its lock: nothing is charged.
    @_by_scheduled_plan
    async def test_the_scheduler_drops_a_plan_archived_since_its_scan(self, world, plan):
        other = _PLANS[1] if plan is _PLANS[0] else _PLANS[0]
        async with world.maker() as s:
            await world.edit(s, other, is_active=False)
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            tick = auto_expense_service.generate_auto_expenses(b, now_utc=datetime(2026, 3, 10, 1, 5, tzinfo=UTC))
            _, created = await _race(gate, world.edit(a, plan, is_active=False), tick)
        assert created == 0
        assert await world.linked_dates(plan) == []

    # Two tabs link one expense to two different plans. They lock different plans, so the expense's own
    # lock is what stops the second, whose plan to move back is no longer the one it locked.
    async def test_an_expense_moved_to_another_plan_meanwhile_is_refused(self, world):
        async with world.maker() as s:
            entry, _ = await expense_service.create_expense(s, world.user, date=_MAR, amount=Decimal("10"), currency="USD")
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            _, second = await _race(
                gate,
                expense_service.update_expense(a, entry.id, world.user, subscription_id=world.ids["subscriptions"]),
                expense_service.update_expense(b, entry.id, world.user, subscription_id=world.spare_subscription_id),
            )
        assert isinstance(second, EditConflictError)
        assert await world.linked_dates(_PLANS[0]) == [_MAR]

    # A payment of the March cycle's predecessor, so the date already stands at March because of it.
    async def _february(self, world, plan) -> int:
        async with world.maker() as s:
            row = await s.execute(
                text(
                    f"INSERT INTO expense_entries (user_id, date, amount, currency, source, {plan.link}) "
                    "VALUES (:u, :d, 10, 'USD', 'manual', :p) RETURNING id"
                ),
                {"u": world.user.id, "d": _FEB, "p": world.ids[plan.table]},
            )
            await s.commit()
            return row.scalar_one()


# Deleting an account or a user locks that row and then, by the cascade, its plans. A writer stopped with
# its plan locked and its insert still to come needs that same row next, so unless it took the row first
# the two would each hold what the other wants and Postgres would kill one of them.
class TestNoDeadlockWithADeletion:
    @_by_plan
    async def test_paying_from_an_account_that_is_being_deleted(self, world, monkeypatch, plan):
        gate = _Gate()
        gate.before_call(monkeypatch, expense_service, "_insert_expense_row")
        async with world.maker() as a, world.maker() as b:
            results = await _race(
                gate,
                world.pay(a, plan, _MAR, account_id=world.account_id),
                account_service.delete_account(b, world.account_id, world.user),
            )
        assert [r for r in results if isinstance(r, BaseException)] == []
        assert await world.cursor(plan) == plan.marks[_APR]

    @_by_plan
    async def test_paying_while_the_user_is_being_deleted(self, world, monkeypatch, plan):
        gate = _Gate()
        gate.before_call(monkeypatch, expense_service, "_insert_expense_row")
        async with world.maker() as a, world.maker() as b:
            results = await _race(gate, world.pay(a, plan, _MAR), _delete_user(b, world.user.id))
        assert [r for r in results if isinstance(r, BaseException)] == []

    @_by_plan
    async def test_editing_a_plan_onto_an_account_that_is_being_deleted(self, world, monkeypatch, plan):
        gate = _Gate()
        gate.before_call(monkeypatch, account_service, "validate_effective_default_link")
        async with world.maker() as s:
            second = await account_service.create_account(
                s, world.user, name="second", type="bank", currency="USD", opening_balance=Decimal("0"), opening_date=date(2026, 1, 1)
            )
        # Both accounts go in one statement, so the deletion holds the new one while it waits for the plan.
        both = text("DELETE FROM accounts WHERE id IN (:a, :b)")
        async with world.maker() as a, world.maker() as b:

            async def delete_both() -> None:
                await b.execute(both, {"a": world.account_id, "b": second.id})
                await b.commit()

            results = await _race(gate, world.edit(a, plan, default_account_id=second.id), delete_both())
        assert [r for r in results if isinstance(r, BaseException)] == []

    @_by_scheduled_plan
    async def test_the_scheduler_charging_an_account_that_is_being_deleted(self, world, monkeypatch, plan):
        gate = _Gate()
        name = "linked_subscription_dates_across_users" if plan is _PLANS[0] else "linked_installment_dates_across_users"
        gate.before_call(monkeypatch, expense_repository, name)
        async with world.maker() as a, world.maker() as b:
            tick = auto_expense_service.generate_auto_expenses(a, now_utc=datetime(2026, 3, 10, 1, 5, tzinfo=UTC))
            results = await _race(gate, tick, account_service.delete_account(b, world.account_id, world.user))
        assert [r for r in results if isinstance(r, BaseException)] == []
        assert results[0] == 2

    # Deleting a plan unlinks its expenses, so it takes the plan and then the expense, as a payment's
    # deletion does. The one that waited finds the link gone and has nothing to move back.
    @_by_plan
    async def test_deleting_a_payment_of_a_plan_that_is_being_deleted(self, world, plan):
        async with world.maker() as s:
            entry, _ = await world.pay(s, plan, _MAR)
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            results = await _race(
                gate,
                getattr(plan.service, plan.delete)(a, world.ids[plan.table], world.user),
                expense_service.delete_expense(b, entry.id, world.user),
            )
        assert [r for r in results if isinstance(r, BaseException)] == []
        assert await world.scalar("SELECT count(*) FROM expense_entries WHERE id = :i", i=entry.id) == 0


# The scheduler charges subscriptions and then installments in one transaction, so what it holds after the
# first half must leave nothing the second half still has to wait for.
class TestTheSchedulerAgainstAnotherWriter:
    _TICK = datetime(2026, 3, 10, 1, 5, tzinfo=UTC)

    # Both plans are paid by one card, whose statement up to the end of April is already reconciled. The
    # subscription's charge flags that statement, and so does the user's own payment of the installment.
    async def test_a_card_payment_of_an_installment_between_its_two_halves(self, world, monkeypatch):
        async with world.maker() as s:
            row = await s.execute(
                text("INSERT INTO credit_cards (user_id, name, closing_day, due_day, currency) VALUES (:u, 'race', 25, 5, 'USD') RETURNING id"),
                {"u": world.user.id},
            )
            card_id = row.scalar_one()
            for plan in _PLANS[:2]:
                await s.execute(
                    text(f"UPDATE {plan.table} SET default_account_id = NULL, payment_method = 'credit_card', credit_card_id = :c WHERE id = :i"),
                    {"c": card_id, "i": world.ids[plan.table]},
                )
            await s.execute(
                text(
                    "INSERT INTO card_reconciliations (user_id, card_id, currency, period_start, period_end, statement_balance, "
                    "computed_balance, difference) VALUES (:u, :c, 'USD', '2026-03-26', '2026-04-25', 0, 0, 0)"
                ),
                {"u": world.user.id, "c": card_id},
            )
            await s.commit()
        gate = _Gate()
        gate.after_call(monkeypatch, card_reconciliation_service, "mark_stale_for_date")
        async with world.maker() as a, world.maker() as b:
            results = await _race(
                gate,
                auto_expense_service.generate_auto_expenses(a, now_utc=self._TICK),
                world.pay(b, _PLANS[1], _APR, payment_method="credit_card", credit_card_id=card_id),
            )
        assert [r for r in results if isinstance(r, BaseException)] == []
        assert results[0] == 2
        assert await world.linked_dates(_PLANS[0]) == [_MAR]
        assert await world.linked_dates(_PLANS[1]) == [_MAR, _APR]
        assert await world.cursor(_PLANS[1]) == _PLANS[1].marks[_MAY]
        assert await world.scalar("SELECT is_stale FROM card_reconciliations WHERE card_id = :c", c=card_id) is True

    # A reconciled statement of a new card, over the charges up to `through`.
    async def _statement(self, world, s: AsyncSession, card_id: int, start: date, through: date) -> int:
        row = await s.execute(
            text(
                "INSERT INTO card_reconciliations (user_id, card_id, currency, period_start, period_end, statement_balance, "
                "computed_balance, difference) VALUES (:u, :c, 'USD', :s, :e, 0, 0, 0) RETURNING id"
            ),
            {"u": world.user.id, "c": card_id, "s": start, "e": through},
        )
        return row.scalar_one()

    async def _card(self, world, s: AsyncSession) -> int:
        row = await s.execute(
            text("INSERT INTO credit_cards (user_id, name, closing_day, due_day, currency) VALUES (:u, 'race', 25, 5, 'USD') RETURNING id"),
            {"u": world.user.id},
        )
        return row.scalar_one()

    # The subscription is paid by the second card and the installment by the first, while an edit moves a
    # charge from the first card to the second: each flags a statement of both.
    async def test_a_charge_moved_between_the_cards_of_its_two_halves(self, world, monkeypatch):
        async with world.maker() as s:
            cards = [await self._card(world, s) for _ in range(2)]
            for card_id in cards:
                await self._statement(world, s, card_id, date(2026, 3, 26), date(2026, 4, 25))
            for plan, card_id in zip(_PLANS[:2], reversed(cards), strict=True):
                await s.execute(
                    text(f"UPDATE {plan.table} SET default_account_id = NULL, payment_method = 'credit_card', credit_card_id = :c WHERE id = :i"),
                    {"c": card_id, "i": world.ids[plan.table]},
                )
            await s.commit()
            entry, _ = await expense_service.create_expense(
                s, world.user, date=_FEB, amount=Decimal("7"), currency="USD", payment_method="credit_card", credit_card_id=cards[0]
            )
            await s.execute(text("UPDATE card_reconciliations SET is_stale = false WHERE user_id = :u"), {"u": world.user.id})
            await s.commit()
        gate = _Gate()
        gate.after_call(monkeypatch, card_reconciliation_service, "mark_stale_for_date")
        async with world.maker() as a, world.maker() as b:
            results = await _race(
                gate,
                auto_expense_service.generate_auto_expenses(a, now_utc=self._TICK),
                expense_service.update_expense(b, entry.id, world.user, credit_card_id=cards[1]),
            )
        assert [r for r in results if isinstance(r, BaseException)] == []
        assert results[0] == 2
        assert await world.scalar("SELECT credit_card_id FROM expense_entries WHERE id = :i", i=entry.id) == cards[1]
        assert await world.scalar("SELECT count(*) FROM card_reconciliations WHERE user_id = :u AND is_stale", u=world.user.id) == 2

    # Two statements of one card, the later one recorded first. Recording the earlier one again takes its row
    # and then the later one's, and an edit flags both.
    async def test_a_charge_edited_while_an_earlier_statement_is_replaced(self, world, monkeypatch):
        async with world.maker() as s:
            card_id = await self._card(world, s)
            later = await self._statement(world, s, card_id, date(2026, 3, 26), date(2026, 4, 25))
            await self._statement(world, s, card_id, date(2026, 2, 26), date(2026, 3, 25))
            await s.commit()
            entry, _ = await expense_service.create_expense(
                s, world.user, date=_FEB, amount=Decimal("7"), currency="USD", payment_method="credit_card", credit_card_id=card_id
            )
            await s.execute(text("UPDATE card_reconciliations SET is_stale = false WHERE user_id = :u"), {"u": world.user.id})
            await s.commit()
        gate = _Gate()
        gate.before_call(monkeypatch, card_reconciliation_service, "mark_stale_for_date")
        async with world.maker() as a, world.maker() as b:
            results = await _race(
                gate,
                card_reconciliation_service.create_or_replace(
                    a,
                    card_id,
                    world.user,
                    currency="USD",
                    period_start=date(2026, 2, 26),
                    period_end=date(2026, 3, 25),
                    statement_balance=Decimal("9"),
                ),
                expense_service.update_expense(b, entry.id, world.user, amount=Decimal("8")),
            )
        assert [r for r in results if isinstance(r, BaseException)] == []
        assert await world.scalar("SELECT is_stale FROM card_reconciliations WHERE id = :i", i=later) is True

    # The subscription is paid from the account with the higher id and the installment from the lower one,
    # while a transfer between the two locks them low to high.
    async def test_a_transfer_between_the_accounts_of_its_two_halves(self, world, monkeypatch):
        async with world.maker() as s:
            second = await account_service.create_account(
                s, world.user, name="second", type="bank", currency="USD", opening_balance=Decimal("0"), opening_date=date(2026, 1, 1)
            )
            await world.edit(s, _PLANS[0], default_account_id=second.id)
        assert second.id > world.account_id
        gate = _Gate()
        gate.before_call(monkeypatch, expense_repository, "linked_subscription_dates_across_users")
        async with world.maker() as a, world.maker() as b:
            results = await _race(
                gate,
                auto_expense_service.generate_auto_expenses(a, now_utc=self._TICK),
                transfer_service.create_transfer(
                    b, world.user, from_account_id=world.account_id, to_account_id=second.id, date=_MAR, from_amount=Decimal("5")
                ),
            )
        assert [r for r in results if isinstance(r, BaseException)] == []
        assert results[0] == 2
        assert [await world.linked_dates(plan) for plan in _PLANS[:2]] == [[_MAR], [_MAR]]

    # Each half is decided on the rows as they stand once locked: what was paid or archived since the scan
    # is left out without holding back the other plan.
    @_by_scheduled_plan
    @pytest.mark.parametrize("change", ["paid", "archived"])
    async def test_a_plan_changed_since_the_scan_does_not_hold_back_the_other(self, world, plan, change):
        other = _PLANS[1] if plan is _PLANS[0] else _PLANS[0]
        gate = _Gate()
        async with world.maker() as a, world.maker() as b:
            gate.before_commit(a)
            writer = world.pay(a, plan, date(2026, 3, 9)) if change == "paid" else world.edit(a, plan, is_active=False)
            _, created = await _race(gate, writer, auto_expense_service.generate_auto_expenses(b, now_utc=self._TICK))
        assert created == 1
        assert await world.linked_dates(other) == [_MAR]
        assert await world.linked_dates(plan) == ([date(2026, 3, 9)] if change == "paid" else [])


async def _delete_user(s: AsyncSession, user_id: int) -> None:
    await s.execute(text("DELETE FROM users WHERE id = :i"), {"i": user_id})
    await s.commit()


# A locking read answers to the UPDATE policy, and one that matches no row takes no lock and says nothing.
# So the locks are taken as the role the API runs as: the owner gets every one of them, nobody else any.
@pytest.mark.skipif(not APP_URL, reason="set RLS_TEST_DATABASE_URL (the same database, as renly_app)")
class TestTheApiRoleTakesTheLocks:
    async def _held(self, world, user_id: int) -> list[int]:
        engine = create_async_engine(APP_URL)
        try:
            async with sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)() as s:
                set_session_user(s, user_id)
                plans = [
                    *await subscription_repository.lock_by_ids(s, [world.ids["subscriptions"]], user_id=user_id),
                    *await installment_repository.lock_by_ids(s, [world.ids["installments"]], user_id=user_id),
                    *await payment_obligation_repository.lock_by_ids(s, [world.ids["payment_obligations"]], user_id=user_id),
                ]
                return [
                    *await user_repository.lock_against_deletion(s, [world.user.id]),
                    *await account_repository.lock_against_deletion(s, [world.account_id]),
                    *[plan.id for plan in plans],
                ]
        finally:
            await engine.dispose()

    async def test_the_owner_takes_every_lock(self, world):
        assert await self._held(world, world.user.id) == [world.user.id, world.account_id, *world.ids.values()]

    async def test_somebody_else_takes_none(self, world):
        async with world.maker() as s:
            row = await s.execute(text("INSERT INTO users (name, email, password_hash) VALUES ('other', :e, 'h') RETURNING id"), {"e": _OTHER_EMAIL})
            other_id = row.scalar_one()
            await s.commit()
        assert await self._held(world, other_id) == []

    # The owner filter is the service's own, not only the policy's: the admin role has no policy behind it.
    async def test_the_owner_filter_holds_without_the_policy(self, world):
        async with world.maker() as s:
            assert await subscription_repository.lock_by_ids(s, [world.ids["subscriptions"]], user_id=world.user.id + 1) == []
            assert await installment_repository.lock_by_ids(s, [world.ids["installments"]], user_id=world.user.id + 1) == []
            assert await payment_obligation_repository.lock_by_ids(s, [world.ids["payment_obligations"]], user_id=world.user.id + 1) == []
