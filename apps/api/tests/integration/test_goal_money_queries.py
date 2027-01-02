import os
from datetime import date, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.db import set_session_user
from app.domain import SavingsGoalPlan, quantize
from app.domain.money import MONEY_PLACES
from app.models.savings_goal import GoalGroup, SavingsGoalKind, SavingsGoalRule
from app.models.user import User
from app.repositories import account_repository, credit_card_repository
from app.services import (
    account_service,
    credit_card_service,
    dashboard_service,
    exchange_rate_service,
    finance_metrics_service,
    free_money_service,
    pot_service,
    savings_goal_service,
    settings_service,
    shared_worth_service,
)
from app.utils.dates import add_months

# The figures savings goals take from the rest of a person's money: what is free in each currency, and what a
# percentage rule gives. Each is held to what the dashboard says of the same rows, and where the two are meant to
# differ (an archived account, credit on a card, being owed by a group) the difference is the row's own amount.
#
# The rows are written by the admin role and read by the request role, because which pots a person can see is the
# policies' answer.

APP_URL = os.getenv("RLS_TEST_DATABASE_URL")
ADMIN_URL = os.getenv("RLS_TEST_ADMIN_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not APP_URL or not ADMIN_URL,
    reason="set RLS_TEST_DATABASE_URL + RLS_TEST_ADMIN_DATABASE_URL (a real Postgres with the RLS schema) to run these",
)

_PREFIX = "goal_money_"
_LONG_AGO = date(2020, 1, 1)
# A currency the app keeps no rate for.
_NO_RATE = "CHF"
D = Decimal


class _World:
    def __init__(self, app_engine, admin: AsyncSession, factory) -> None:
        self.engine = app_engine
        self.s = admin
        self.app = factory

    async def scalar(self, sql: str, **params) -> int:
        return (await self.s.execute(text(sql), params)).scalar_one()

    async def run(self, sql: str, **params) -> None:
        await self.s.execute(text(sql), params)

    async def user(self, tag: str) -> User:
        user_id = await self.scalar(
            "INSERT INTO users (name, email, password_hash) VALUES ('n', :e, 'h') RETURNING id", e=f"{_PREFIX}{tag}@test.local"
        )
        return User(id=user_id, email=f"{_PREFIX}{tag}@test.local", name="n", password_hash="h", session_epoch=0)

    async def account(self, currency: str, opening, *, user: User | None = None, pot: int | None = None, active: bool = True) -> int:
        return await self.scalar(
            "INSERT INTO accounts (user_id, pot_id, name, type, currency, opening_balance, opening_date, is_active) "
            "VALUES (:u, :p, 'account', 'bank', :c, :o, :d, :a) RETURNING id",
            **{"u": None if user is None else user.id, "p": pot, "c": currency, "o": D(opening), "d": _LONG_AGO, "a": active},
        )

    async def expense(self, user: User, currency: str, amount, *, on: date = _LONG_AGO, card: int | None = None, account: int | None = None) -> None:
        await self.run(
            "INSERT INTO expense_entries (user_id, date, amount, currency, payment_method, credit_card_id, account_id) "
            "VALUES (:u, :d, :a, :c, :m, :k, :f)",
            **{"u": user.id, "d": on, "a": D(amount), "c": currency, "m": "credit_card" if card else None, "k": card, "f": account},
        )

    async def income(self, user: User, currency: str, amount, *, on: date = _LONG_AGO, account: int | None = None) -> None:
        sql = "INSERT INTO income_entries (user_id, date, amount, currency, account_id) VALUES (:u, :d, :a, :c, :f)"
        await self.run(sql, **{"u": user.id, "d": on, "a": D(amount), "c": currency, "f": account})

    # A card that owes what is given in each currency; below 0 is credit.
    async def card(self, user: User, *, active: bool = True, **owes) -> int:
        card = await self.scalar(
            "INSERT INTO credit_cards (user_id, name, closing_day, due_day, currency, is_active) VALUES (:u, 'card', 10, 20, 'USD', :a) RETURNING id",
            **{"u": user.id, "a": active},
        )
        for currency, amount in owes.items():
            if D(amount) >= 0:
                await self.expense(user, currency, amount, card=card)
            else:
                sql = "INSERT INTO card_settlements (user_id, credit_card_id, date, amount, currency) VALUES (:u, :k, :d, :a, :c)"
                await self.run(sql, **{"u": user.id, "k": card, "d": _LONG_AGO, "a": -D(amount), "c": currency})
        return card

    # A group of the user and somebody with no account. Returns: the group and the two seats.
    async def group(self, user: User) -> tuple[int, int, int]:
        group = await self.scalar("INSERT INTO groups (name, kind, created_by) VALUES ('g', 'household', :u) RETURNING id", u=user.id)
        seat = "INSERT INTO group_members (group_id, user_id, display_name, role, is_active) VALUES (:g, :u, :n, :r, TRUE) RETURNING id"
        mine = await self.scalar(seat, g=group, u=user.id, n="me", r="admin")
        return group, mine, await self.scalar(seat, g=group, u=None, n="them", r="member")

    # A group's expense that one seat paid and the other owes whole.
    async def debt(self, group: int, currency: str, amount, *, owes: int, paid: int, on: date = _LONG_AGO) -> None:
        expense = await self.scalar(
            "INSERT INTO shared_expenses (group_id, date, amount, currency, split_method) VALUES (:g, :d, :a, :c, 'equal') RETURNING id",
            **{"g": group, "d": on, "a": D(amount), "c": currency},
        )
        for seat, consumed, fronted in ((owes, D(amount), 0), (paid, 0, D(amount))):
            sql = "INSERT INTO shared_expense_splits (shared_expense_id, group_id, member_id, amount, paid_amount) VALUES (:e, :g, :m, :a, :p)"
            await self.run(sql, **{"e": expense, "g": group, "m": seat, "a": consumed, "p": fronted})

    # A pot, divided between the seats as the units say, or not at all.
    async def pot(self, group: int, units: dict[int, str], *, currency: str = "USD", visibility: str = "members") -> int:
        sql = "INSERT INTO pots (group_id, name, base_currency, visibility) VALUES (:g, 'pot', :c, CAST(:v AS pot_visibility)) RETURNING id"
        pot = await self.scalar(sql, g=group, c=currency, v=visibility)
        for seat, share in units.items():
            await self.run(
                "INSERT INTO pot_ownership_events (pot_id, type, date, member_id, base_amount, units, unit_price) "
                "VALUES (:p, 'opening', :d, :m, :u, :u, 1)",
                **{"p": pot, "d": _LONG_AGO, "m": seat, "u": D(share)},
            )
        return pot

    # Everything the tests wrote is there for the request role to read.
    def reader(self, user: User) -> AsyncSession:
        session = self.app()
        set_session_user(session, user.id)
        return session


@pytest_asyncio.fixture
async def world():
    app_engine, admin_engine = create_async_engine(APP_URL), create_async_engine(ADMIN_URL)
    factory = sessionmaker(app_engine, class_=AsyncSession, expire_on_commit=False)
    exchange_rate_service.invalidate_rates_cache()
    async with AsyncSession(admin_engine, expire_on_commit=False) as admin:
        await _cleanup(admin)
        # Only where there is none: a rate already there is somebody else's, and no test reads its value.
        for pair, rate in (("USD_ARS_MEP", 1000), ("USD_EUR", D("0.9"))):
            sql = "INSERT INTO exchange_rates (date, pair, rate, source) VALUES (:d, :p, :r, :s) ON CONFLICT (date, pair) DO NOTHING"
            await admin.execute(text(sql), {"d": _LONG_AGO, "p": pair, "r": rate, "s": _PREFIX})
        await admin.commit()
        try:
            yield _World(app_engine, admin, factory)
        finally:
            await admin.rollback()
            await _cleanup(admin)
            exchange_rate_service.invalidate_rates_cache()
    await app_engine.dispose()
    await admin_engine.dispose()


# A pot refuses to go while anything names it, so what it holds goes first.
async def _cleanup(s: AsyncSession) -> None:
    groups = f"SELECT id FROM groups WHERE created_by IN (SELECT id FROM users WHERE email LIKE '{_PREFIX}%')"
    pots = f"SELECT id FROM pots WHERE group_id IN ({groups})"
    for table in ("pot_ownership_events", "investments", "accounts"):
        await s.execute(text(f"DELETE FROM {table} WHERE pot_id IN ({pots})"))
    await s.execute(text(f"DELETE FROM pots WHERE group_id IN ({groups})"))
    await s.execute(text(f"DELETE FROM groups WHERE id IN ({groups})"))
    await s.execute(text(f"DELETE FROM users WHERE email LIKE '{_PREFIX}%'"))
    await s.execute(text("DELETE FROM exchange_rates WHERE source = :s"), {"s": _PREFIX})
    await s.commit()


# A goal of a user's, with some money set aside for it.
async def _goal(session: AsyncSession, user: User, saved=None, *, currency: str = "USD", rule="none", percent=None, **fields) -> int:
    nothing = dict.fromkeys(("target", "due_on", "rule_amount", "every_months", "months", "starts_on"))
    plan = {**nothing, "every_months": None if rule == "none" else 1, **fields}
    plan = SavingsGoalPlan(
        name="goal", currency=currency, kind=SavingsGoalKind.ending, rule=SavingsGoalRule(rule), rule_percent=percent and D(percent), **plan
    )
    goal = await savings_goal_service.create_goal(session, user, client_id=uuid4(), group=GoalGroup.room, plan=plan)
    if saved is not None:
        await savings_goal_service.set_aside(session, goal.id, user, client_id=uuid4(), amount=D(saved), moved_on=None)
    return goal.id


# A user's free money: cash, card debt, owed to groups, set aside and free, by currency.
async def _free(world: _World, user: User) -> dict[str, tuple]:
    await world.s.commit()
    async with world.reader(user) as session:
        today = await settings_service.get_user_today(session, user.id)
        rows = await free_money_service.get_free_money(session, user.id, today=today)
    return {row.currency: (row.cash, row.card_debt, row.owed_to_groups, row.set_aside, row.free) for row in rows}


class TestFreeMoney:
    # Everything in one currency and nothing the two are meant to see differently: the same three figures.
    @pytest.mark.asyncio
    async def test_is_made_of_the_dashboards_own_figures(self, world):
        user = await world.user("plain")
        account = await world.account("USD", "1000.10", user=user)
        await world.income(user, "USD", "500.05", account=account)
        await world.expense(user, "USD", "120.33", account=account)
        await world.card(user, USD="80.25")
        group, mine, theirs = await world.group(user)
        await world.debt(group, "USD", "45.50", owes=mine, paid=theirs)
        await world.account("USD", "300.01", pot=await world.pot(group, {mine: "60", theirs: "40"}))
        await world.s.commit()
        async with world.reader(user) as session:
            await _goal(session, user, "200")
        [(cash, card_debt, owed, set_aside, free)] = (await _free(world, user)).values()

        async with world.reader(user) as session:
            overview = await dashboard_service.get_overview(session, user.id)
        assert (cash, card_debt, owed) == (overview.cash_total, overview.credit_card_balance, overview.shared_payable)
        assert (cash, card_debt, owed, set_aside) == (D("1559.83"), D("80.25"), D("45.50"), D("200"))
        assert free == D("1234.08") and overview.net_worth == free + set_aside

    # The awkward rows at once, in two currencies, each next to the dashboard's figure for the same one.
    @pytest.mark.asyncio
    async def test_keeps_every_debt_and_every_currency_apart(self, world):
        user = await world.user("apart")
        await world.account("USD", "1000", user=user)
        await world.account("USD", "-150", user=user)
        await world.account("USD", "700", user=user, active=False)
        await world.account("ARS", "90000", user=user)
        # Credit on one card and debt on another, and on one card credit in one currency and debt in the other.
        await world.card(user, USD="-400", ARS="5000")
        await world.card(user, USD="90")
        await world.card(user, active=False, USD="10")
        # One group owes them in the currency they owe the other in.
        first, second = await world.group(user), await world.group(user)
        await world.debt(first[0], "USD", "250", owes=first[2], paid=first[1])
        await world.debt(second[0], "USD", "60", owes=second[1], paid=second[2])
        await world.debt(second[0], "ARS", "700", owes=second[1], paid=second[2])
        await world.s.commit()
        async with world.reader(user) as session:
            await _goal(session, user, "100")
        rows = await _free(world, user)
        assert rows == {"ARS": (90000, 5000, 700, 0, 84300), "USD": (850, 100, 60, 100, 590)}

        async with world.reader(user) as session:
            accounts = await account_repository.list_by_user(session, user.id, active_only=False)
            balances = await account_service.get_account_balances(session, accounts, user.id)
            cards = await credit_card_repository.list_by_user(session, user.id, active_only=False)
            by_month = await credit_card_service.get_card_bucket_series(session, [card.id for card in cards], user.id)
            context = await shared_worth_service.load_context(session, user.id)
            worth = await shared_worth_service.get_shared_worth(session, context, currency=None, lookup=None, as_of_date=date.today())
        for currency, archived, credit in (("USD", 700, 400), ("ARS", 0, 0)):
            total, _ = dashboard_service.compute_cash_total([one for one in accounts if one.currency == currency], balances, None, None)
            assert rows[currency][0] == total - archived
            buckets = {month: {key: owed for key, owed in found.items() if key[1] == currency} for month, found in by_month.items()}
            [liability], _ = dashboard_service.compute_monthly_card_balances(buckets, [(_LONG_AGO.year, _LONG_AGO.month)], None, None)
            assert rows[currency][1] == liability + credit
        assert (sum(row[2] for row in rows.values()), worth.receivable) == (worth.payable, 250)

    # An account in a pot counts in its own currency, and in the part its owner has.
    @pytest.mark.asyncio
    async def test_counts_their_share_of_each_shared_account(self, world):
        user = await world.user("pots")
        group, mine, theirs = await world.group(user)
        divided = await world.pot(group, {mine: "1", theirs: "2"}, currency="ARS")
        await world.account("USD", "100", pot=divided)
        await world.account("USD", "50.50", pot=divided)
        await world.account("EUR", "-30", pot=divided)
        await world.account("USD", "999", pot=divided, active=False)
        # No value for it, so the pot's own is unknown, and no cash either.
        await world.run("INSERT INTO investments (pot_id, name, category, base_currency) VALUES (:p, 'i', 'stocks', 'USD')", p=divided)
        await world.account("ARS", "4000", pot=await world.pot(group, {mine: "5"}, currency="ARS"))
        await world.account("USD", "800", pot=await world.pot(group, {}))
        await world.account("USD", "800", pot=await world.pot(group, {theirs: "5"}))
        hidden = await world.pot(group, {mine: "1"}, visibility="owners")
        await world.account("USD", "800", pot=hidden)
        rows = await _free(world, user)
        # A third of 100 and of 50.50, each to the cent.
        assert {currency: row[0] for currency, row in rows.items()} == {"ARS": 4000, "EUR": -10, "USD": D("33.33") + D("16.83")}
        assert all(row[4] == row[0] for row in rows.values())

    # One currency and only cash in each pot, where the dashboard's cash segment is the same money.
    @pytest.mark.asyncio
    async def test_a_share_is_the_one_the_dashboard_shows(self, world):
        user = await world.user("share")
        group, mine, theirs = await world.group(user)
        for opening, units in (("100.01", {mine: "1", theirs: "2"}), ("777.77", {mine: "33.333333", theirs: "66.666667"})):
            await world.account("USD", opening, pot=await world.pot(group, units))
        rows = await _free(world, user)
        async with world.reader(user) as session:
            context = await shared_worth_service.load_context(session, user.id)
            worth = await shared_worth_service.get_shared_worth(session, context, currency=None, lookup=None, as_of_date=date.today())
        assert rows["USD"][0] == worth.buckets[pot_service.CASH_BUCKET] > 0

    @pytest.mark.asyncio
    async def test_with_nothing_there_is_no_row_and_a_currency_shows_once_it_has_an_account(self, world):
        user, other = await world.user("empty"), await world.user("other")
        await world.account("USD", "500", user=other)
        await world.card(user)
        assert await _free(world, user) == {}
        await world.account("EUR", "0", user=user)
        assert await _free(world, user) == {"EUR": (0, 0, 0, 0, 0)}

    # The total is only to show, and says what it could not count.
    @pytest.mark.asyncio
    async def test_the_converted_total_names_a_currency_with_no_rate(self, world):
        user = await world.user("total")
        for currency, opening in (("USD", "100"), ("ARS", "50000"), (_NO_RATE, "70"), ("XXX", "0")):
            await world.account(currency, opening, user=user)
        await world.s.commit()
        async with world.reader(user) as session:
            plain = await free_money_service.list_free_money(session, user, currency=None)
            total = await free_money_service.list_free_money(session, user, currency="USD")
            overview = await dashboard_service.get_overview(session, user.id, currency="USD")
        assert (plain.converted_free, plain.currency, plain.skipped_currencies) == (None, None, [])
        assert total.items == plain.items and [row.free for row in plain.items] == [50000, 70, 100, 0]
        assert (total.converted_free, total.skipped_currencies) == (overview.cash_total, [_NO_RATE])
        assert total.converted_free > 100

    # Below 0 is an answer, not a mistake.
    @pytest.mark.asyncio
    async def test_setting_aside_more_than_there_is_is_allowed_and_said(self, world):
        user = await world.user("over")
        await world.account("USD", "100", user=user)
        await world.s.commit()
        async with world.reader(user) as session:
            goal_id = await _goal(session, user)
            result = await savings_goal_service.set_aside(session, goal_id, user, client_id=uuid4(), amount=D("130"), moved_on=None)
        assert (result.free_money.currency, result.free_money.set_aside, result.free_money.free) == ("USD", 130, -30)


# What one percentage goal of a user's gives.
async def _gives(world: _World, user: User, rule: str, percent: str, currency: str = "USD"):
    await world.s.commit()
    async with world.reader(user) as session:
        goal_id = await _goal(session, user, rule=rule, percent=percent, currency=currency)
        progress = (await savings_goal_service.get_goal(session, goal_id, user)).progress
    return progress.gives, progress.skipped_currencies


class TestWhatAPercentageGives:
    # Days of this month and of the three full ones before it, as the person's own calendar has them (UTC here).
    @staticmethod
    async def _months(world: _World, user: User) -> tuple[date, list[date]]:
        today = await settings_service.get_user_today(world.s, user.id)
        return today, [add_months(today.replace(day=1), -back) for back in range(5)]

    @pytest.mark.asyncio
    async def test_is_an_average_of_the_last_three_full_months(self, world):
        user = await world.user("average")
        today, (this, last, second, third, fourth) = await self._months(world, user)
        for on, got, spent in ((this, "9999", "9999"), (last, "1000", "400"), (third, "500", "800"), (fourth, "7777", "0.01")):
            await world.income(user, "USD", got, on=on)
            await world.expense(user, "USD", spent, on=on)
        await world.expense(user, "USD", "50", on=second)
        # 1500 over three months, one of them with no income. Only one of them left anything, 600.
        assert await _gives(world, user, "income_percent", "10") == (D("50.00"), [])
        assert await _gives(world, user, "left_percent", "10") == (D("20.00"), [])

        async with world.reader(user) as session:
            monthly = await finance_metrics_service.get_monthly(session, user.id, date_from=third, date_to=this - timedelta(days=1))
        assert sum(point.income for point in monthly.points) / 3 * D("0.1") == 50
        assert sum(max(D(0), point.income - point.expenses) for point in monthly.points) / 3 * D("0.1") == 20

    @pytest.mark.parametrize(("first_back", "gives"), [(2, "15.00"), (1, "20.00"), (0, "70.00")])
    @pytest.mark.asyncio
    async def test_uses_the_months_there_are(self, world, first_back, gives):
        user = await world.user("short")
        today, months = await self._months(world, user)
        for back, amount in ((0, "700"), (1, "200"), (2, "100")):
            if back <= first_back:
                await world.income(user, "USD", amount, on=months[back])
        # Spending from before the first income makes no month of history.
        await world.expense(user, "USD", "5", on=months[3])
        assert (await _gives(world, user, "income_percent", "10"))[0] == D(gives)

    @pytest.mark.asyncio
    async def test_this_month_counts_up_to_today_and_nothing_at_all_gives_0(self, world):
        user = await world.user("so_far")
        today, _ = await self._months(world, user)
        assert await _gives(world, user, "income_percent", "10") == (0, [])
        await world.income(user, "USD", "100", on=today)
        await world.income(user, "USD", "900", on=today + timedelta(days=1))
        assert await _gives(world, user, "left_percent", "50") == (50, [])

    @pytest.mark.asyncio
    async def test_counts_other_currencies_at_todays_rate_and_names_one_with_none(self, world):
        user = await world.user("rates")
        today, (_, last, second, *_) = await self._months(world, user)
        await world.income(user, "USD", "100", on=last)
        await world.income(user, "ARS", "250000", on=last)
        await world.income(user, _NO_RATE, "40", on=second)
        await world.expense(user, "EUR", "10", on=last)
        await world.s.commit()
        async with world.reader(user) as session:
            rates = (await exchange_rate_service.get_user_rate_lookup(session, user.id)).get_rate_map_at(today)
        got = 100 + quantize(250000 / rates["ARS"], MONEY_PLACES)
        left = got - quantize(10 / rates["EUR"], MONEY_PLACES)
        assert await _gives(world, user, "income_percent", "100") == (quantize(got / 2, MONEY_PLACES), [_NO_RATE])
        assert await _gives(world, user, "left_percent", "100") == (quantize(left / 2, MONEY_PLACES), [_NO_RATE])
        assert await _gives(world, user, "income_percent", "100", _NO_RATE) == (D("20.00"), ["ARS", "USD"])

    # Their part of what a group spent is their spending, as on the finance dashboard.
    @pytest.mark.asyncio
    async def test_counts_their_part_of_a_groups_spending(self, world):
        user = await world.user("group_share")
        _, (_, last, *_) = await self._months(world, user)
        await world.income(user, "USD", "100", on=last)
        group, mine, theirs = await world.group(user)
        await world.debt(group, "USD", "30", owes=mine, paid=theirs, on=last)
        assert (await _gives(world, user, "left_percent", "100"))[0] == 70


class TestTheReadsCostAFixedNumberOfStatements:
    # Several of everything against one of everything, for the list of goals, free money and a movement.
    @pytest.mark.asyncio
    async def test_however_much_there_is(self, world):
        counts = {}
        for many in (1, 6):
            user = await world.user(f"many{many}")
            for _ in range(many):
                await world.account("USD", "10", user=user)
                await world.card(user, USD="5", ARS="7")
                group, mine, theirs = await world.group(user)
                await world.debt(group, "USD", "3", owes=mine, paid=theirs)
                pot = await world.pot(group, {mine: "1", theirs: "1"})
                for currency in ("USD", "EUR"):
                    await world.account(currency, "20", pot=pot)
            await world.s.commit()
            async with world.reader(user) as session:
                for rule in ("income_percent", "left_percent"):
                    for _ in range(many):
                        goal_id = await _goal(session, user, "1", rule=rule, percent="10")
            today = date.today()
            reads = {
                "goals": lambda s, user=user: savings_goal_service.list_goals(s, user, closed=False),
                "free": lambda s, user=user: free_money_service.get_free_money(s, user.id, today=today),
                "movement": lambda s, user=user, goal_id=goal_id: savings_goal_service.set_aside(
                    s, goal_id, user, client_id=uuid4(), amount=D(1), moved_on=None
                ),
            }
            for name, read in reads.items():
                async with world.reader(user) as session:
                    counts.setdefault(name, []).append(await self._count(world.engine, lambda read=read, session=session: read(session)))
        assert {name: found[0] for name, found in counts.items()} == {name: found[1] for name, found in counts.items()}
        assert all(found[0] > 3 for found in counts.values())

    @staticmethod
    async def _count(engine, read) -> int:
        statements = []

        def record(_conn, _cursor, statement, *_args) -> None:
            statements.append(statement)

        exchange_rate_service.invalidate_rates_cache()
        event.listen(engine.sync_engine, "before_cursor_execute", record)
        try:
            await read()
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", record)
        return len(statements)
