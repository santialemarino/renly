import json
import os
from datetime import date, datetime
from decimal import Decimal
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi.encoders import jsonable_encoder
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models.goal import Goal, GoalClosedAs
from app.models.savings_goal import (
    GoalGroup,
    GoalGroupFill,
    GoalGroupSettings,
    GoalMovement,
    GoalMovementSource,
    SavingsGoal,
    SavingsGoalKind,
    SavingsGoalRule,
)
from app.models.user import User
from app.repositories import export_repository, goal_movement_repository, savings_goal_repository
from app.services import restore_service

# What only a real Postgres can answer about goals: what each of the four tables accepts and refuses, what a
# savings goal needs of its goal when the transaction commits, and that a backup restores all four.
#
# Admin role (renly_admin, BYPASSRLS): who may see a goal is test_rls_isolation.py's question.

DB_URL = os.getenv("LEDGER_TEST_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="set LEDGER_TEST_DATABASE_URL (a real Postgres with the schema applied) to run these",
)

_EMAILS = ("goals_a@test.local", "goals_b@test.local")
_WHEN = datetime(2026, 7, 1, 12, 0)
_DAY = date(2027, 7, 6)

# A savings goal that asks for nothing, and one whole rule of each shape. Each refusal below is one of these
# with a single thing wrong.
_NONE = {"rule": SavingsGoalRule.none}
_FIXED = {"rule": SavingsGoalRule.fixed, "rule_amount": Decimal("100.50"), "every_months": 1}
_SHARE = {"rule": SavingsGoalRule.income_percent, "rule_percent": Decimal("12.5"), "every_months": 1}
_LEFT = {**_SHARE, "rule": SavingsGoalRule.left_percent}
_BY_DATE = {"rule": SavingsGoalRule.by_date, "every_months": 1}
_MONEY = {"currency": "USD"}
_DATED = {**_MONEY, "target": Decimal("3500"), "due_on": _DAY}


# Two users with no goals. Everything the tests write hangs off them and cascades away with them.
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


async def _goal(session: AsyncSession, user_id: int, name: str = "goal", **fields) -> Goal:
    goal = Goal(**{"user_id": user_id, "client_id": uuid4(), "name": name, **fields})
    session.add(goal)
    await session.flush()
    return goal


async def _save_for(session: AsyncSession, goal: Goal, position: int = 0, **fields) -> SavingsGoal:
    values = {"goal_id": goal.id, "user_id": goal.user_id, "group_key": GoalGroup.important, "position": position, "kind": SavingsGoalKind.ending}
    savings = SavingsGoal(**{**values, **_NONE, **fields})
    session.add(savings)
    await session.flush()
    return savings


class TestAGoal:
    @pytest.mark.parametrize(
        "fields",
        [
            pytest.param({}, id="only a name"),
            pytest.param({"currency": "USD", "due_on": _DAY}, id="no amount"),
            pytest.param({"currency": "USD", "target": Decimal("3500")}, id="no date"),
            pytest.param({"target": Decimal("42.5"), "unit": "km"}, id="a number with a unit in free text"),
            pytest.param({"target": Decimal(12)}, id="a number with no unit"),
            pytest.param({**_DATED, "closed_at": _WHEN, "closed_as": GoalClosedAs.cancelled}, id="all of it, closed"),
        ],
    )
    @pytest.mark.asyncio
    async def test_is_valid_with_what_it_has(self, users, fields):
        session = users["session"]
        goal = await _goal(session, users["a"], "  Run a marathon  ", **fields)
        await session.commit()
        await session.refresh(goal)
        unset = dict.fromkeys(("due_on", "target", "currency", "unit", "closed_as"))
        assert {name: getattr(goal, name) for name in unset} == {**unset, **{k: v for k, v in fields.items() if k != "closed_at"}}
        assert goal.name == "  Run a marathon  "

    @pytest.mark.parametrize(
        ("fields", "constraint"),
        [
            ({"currency": "USD", "unit": "km"}, "goals_money_or_unit"),
            ({"unit": " "}, "goals_unit_not_blank"),
            ({"unit": "x" * 51}, "goals_unit_length"),
            ({"target": Decimal(0)}, "goals_target_positive"),
            ({"target": Decimal(-1)}, "goals_target_positive"),
            ({"closed_at": _WHEN}, "goals_closed_whole"),
            ({"closed_as": GoalClosedAs.done}, "goals_closed_whole"),
            ({"name": " \n "}, "goals_name_not_blank"),
            ({"name": "x" * 256}, "goals_name_length"),
        ],
    )
    @pytest.mark.asyncio
    async def test_is_refused_with_one_thing_wrong(self, users, fields, constraint):
        with pytest.raises(IntegrityError, match=f'"{constraint}"'):
            await _goal(users["session"], users["a"], **fields)

    @pytest.mark.asyncio
    async def test_a_client_id_is_used_once_per_person(self, users):
        session, client_id = users["session"], uuid4()
        await _goal(session, users["a"], client_id=client_id)
        await _goal(session, users["b"], client_id=client_id)
        with pytest.raises(IntegrityError, match='"goals_client_id_once"'):
            await _goal(session, users["a"], client_id=client_id)

    # The version an open edit is compared with, so any change of the row has to move it.
    @pytest.mark.asyncio
    async def test_every_change_moves_its_updated_at(self, users):
        session = users["session"]
        goal = await _goal(session, users["a"])
        await session.commit()
        await session.refresh(goal)
        before = goal.updated_at
        await session.execute(text("UPDATE goals SET name = 'changed' WHERE id = :i"), {"i": goal.id})
        await session.commit()
        await session.refresh(goal)
        assert goal.updated_at > before


class TestASavingsGoal:
    @pytest.mark.parametrize(
        ("goal", "fields"),
        [
            pytest.param(_MONEY, _NONE, id="nothing asked"),
            pytest.param(_MONEY, _FIXED, id="fixed"),
            pytest.param(_MONEY, _SHARE, id="a share of the income"),
            pytest.param(_MONEY, {**_LEFT, "rule_percent": Decimal(100)}, id="all that is left"),
            pytest.param(_DATED, _BY_DATE, id="by its date"),
            pytest.param(_MONEY, {**_FIXED, "every_months": 3, "starts_on": _DAY}, id="every third month"),
            pytest.param(_MONEY, {**_FIXED, "every_months": None, "months": [6, 12]}, id="chosen months"),
            pytest.param(_MONEY, {**_FIXED, "every_months": None, "months": list(range(1, 13)), "starts_on": _DAY}, id="every chosen month, later"),
            pytest.param(_MONEY, {**_NONE, "kind": SavingsGoalKind.lasting, "shortfall_percent": Decimal("0.01")}, id="lasting"),
        ],
    )
    @pytest.mark.asyncio
    async def test_each_whole_rule_is_accepted(self, users, goal, fields):
        session = users["session"]
        await _save_for(session, await _goal(session, users["a"], **goal), **fields)
        await session.commit()

    @pytest.mark.parametrize(
        ("fields", "constraint"),
        [
            ({**_FIXED, "rule_amount": None}, "savings_goals_amount_fixed"),
            ({**_SHARE, "rule_amount": Decimal(1)}, "savings_goals_amount_fixed"),
            ({**_BY_DATE, "rule_amount": Decimal(1)}, "savings_goals_amount_fixed"),
            ({**_NONE, "rule_amount": Decimal(1)}, "savings_goals_amount_fixed"),
            ({**_FIXED, "rule_amount": Decimal(0)}, "savings_goals_amount_positive"),
            ({**_SHARE, "rule_percent": None}, "savings_goals_percent_share"),
            ({**_LEFT, "rule_percent": None}, "savings_goals_percent_share"),
            ({**_FIXED, "rule_percent": Decimal(1)}, "savings_goals_percent_share"),
            ({**_BY_DATE, "rule_percent": Decimal(1)}, "savings_goals_percent_share"),
            ({**_SHARE, "rule_percent": Decimal(0)}, "savings_goals_percent_range"),
            ({**_SHARE, "rule_percent": Decimal("100.01")}, "savings_goals_percent_range"),
            ({**_NONE, "shortfall_percent": Decimal(0)}, "savings_goals_shortfall_percent_range"),
            ({**_NONE, "shortfall_percent": Decimal("100.01")}, "savings_goals_shortfall_percent_range"),
            ({**_FIXED, "every_months": None}, "savings_goals_schedule_whole"),
            ({**_FIXED, "months": [1]}, "savings_goals_schedule_whole"),
            ({**_NONE, "every_months": 1}, "savings_goals_schedule_whole"),
            ({**_NONE, "months": [1]}, "savings_goals_schedule_whole"),
            ({**_NONE, "starts_on": _DAY}, "savings_goals_schedule_whole"),
            ({**_FIXED, "every_months": 2}, "savings_goals_every_counted_from"),
            ({**_FIXED, "every_months": 0, "starts_on": _DAY}, "savings_goals_every_months_range"),
            ({**_FIXED, "every_months": 13, "starts_on": _DAY}, "savings_goals_every_months_range"),
            ({**_FIXED, "every_months": None, "months": []}, "savings_goals_months_valid"),
            ({**_FIXED, "every_months": None, "months": [0]}, "savings_goals_months_valid"),
            ({**_FIXED, "every_months": None, "months": [13]}, "savings_goals_months_valid"),
            ({**_FIXED, "every_months": None, "months": [None]}, "savings_goals_months_valid"),
            *(({**_FIXED, "every_months": None, "months": [month, month]}, "savings_goals_months_valid") for month in range(1, 13)),
            ({**_NONE, "position": -1}, "savings_goals_position_range"),
        ],
    )
    @pytest.mark.asyncio
    async def test_is_refused_with_one_thing_wrong(self, users, fields, constraint):
        session = users["session"]
        goal = await _goal(session, users["a"], **_DATED)
        with pytest.raises(IntegrityError, match=f'"{constraint}"'):
            await _save_for(session, goal, **fields)

    # Every other CHECK is about the row itself; this is about its goal, and is asked at the commit.
    @pytest.mark.parametrize(
        ("goal", "fields"),
        [
            pytest.param({}, _NONE, id="no currency"),
            pytest.param({"target": Decimal(5), "unit": "km"}, _NONE, id="a target that is not money"),
            pytest.param({**_DATED, "target": None}, _BY_DATE, id="by date with no amount"),
            pytest.param({**_DATED, "due_on": None}, _BY_DATE, id="by date with no date"),
            pytest.param(_DATED, {**_NONE, "kind": SavingsGoalKind.lasting}, id="lasting with a date"),
        ],
    )
    @pytest.mark.asyncio
    async def test_has_to_fit_its_goal(self, users, goal, fields):
        session = users["session"]
        await _save_for(session, await _goal(session, users["a"], **goal), **fields)
        with pytest.raises(IntegrityError, match="does not fit its goal"):
            await session.commit()

    @pytest.mark.parametrize("change", ["currency = NULL", "target = NULL", "due_on = NULL"])
    @pytest.mark.asyncio
    async def test_its_goal_cannot_stop_fitting_it(self, users, change):
        session = users["session"]
        goal = await _goal(session, users["a"], **_DATED)
        await _save_for(session, goal, **_BY_DATE)
        await session.commit()
        await session.execute(text(f"UPDATE goals SET {change} WHERE id = :i"), {"i": goal.id})  # noqa: S608 (fixed list)
        with pytest.raises(IntegrityError, match="does not fit its goal"):
            await session.commit()

    # Either half alone is refused above, so only a check at the commit lets an edit write one and then the other.
    @pytest.mark.parametrize("goal_first", [True, False])
    @pytest.mark.asyncio
    async def test_the_two_rows_may_change_in_any_order(self, users, goal_first):
        session = users["session"]
        goal = await _goal(session, users["a"], **_DATED)
        await _save_for(session, goal, **_BY_DATE)
        await session.commit()
        statements = [
            text("UPDATE goals SET due_on = NULL WHERE id = :i"),
            text("UPDATE savings_goals SET rule = 'none', every_months = NULL, kind = 'lasting' WHERE goal_id = :i"),
        ]
        for statement in statements if goal_first else reversed(statements):
            await session.execute(statement, {"i": goal.id})
        await session.commit()

    @pytest.mark.parametrize("owner", ["goal", "savings"])
    @pytest.mark.asyncio
    async def test_it_has_the_owner_of_its_goal(self, users, owner):
        session, a, b = users["session"], users["a"], users["b"]
        goal = await _goal(session, a, **_MONEY)
        if owner == "savings":
            await _save_for(session, goal, user_id=b)
        else:
            await _save_for(session, goal)
            await session.commit()
            await session.execute(text("UPDATE goals SET user_id = :b WHERE id = :i"), {"b": b, "i": goal.id})
        with pytest.raises(IntegrityError, match="does not fit its goal"):
            await session.commit()

    @pytest.mark.asyncio
    async def test_two_goals_can_swap_places_and_never_share_one(self, users):
        session, a = users["session"], users["a"]
        for position in (0, 1):
            await _save_for(session, await _goal(session, a, **_MONEY), position)
        # The same place in another group, or of another person, is another place.
        await _save_for(session, await _goal(session, a, **_MONEY), 0, group_key=GoalGroup.room)
        await _save_for(session, await _goal(session, users["b"], **_MONEY), 0)
        await session.commit()
        mine = "WHERE user_id = :u AND group_key = 'important'"
        await session.execute(text(f"UPDATE savings_goals SET position = 1 - position {mine}"), {"u": a})  # noqa: S608
        await session.commit()
        await session.execute(text(f"UPDATE savings_goals SET position = 0 {mine}"), {"u": a})  # noqa: S608
        with pytest.raises(IntegrityError, match='"savings_goals_one_per_place"'):
            await session.commit()


class TestTheGroupSettings:
    @pytest.mark.parametrize(
        ("fields", "constraint"),
        [
            ({"name": " "}, "goal_group_settings_name_not_blank"),
            ({"name": "x" * 61}, "goal_group_settings_name_length"),
            ({"position": -1}, "goal_group_settings_position_range"),
            ({"position": 3}, "goal_group_settings_position_range"),
        ],
    )
    @pytest.mark.asyncio
    async def test_one_thing_wrong_is_refused(self, users, fields, constraint):
        session = users["session"]
        session.add(GoalGroupSettings(**{"user_id": users["a"], "group_key": GoalGroup.room, "position": 2, **fields}))
        with pytest.raises(IntegrityError, match=f'"{constraint}"'):
            await session.flush()

    @pytest.mark.asyncio
    async def test_two_groups_never_share_a_place(self, users):
        session = users["session"]
        for group in (GoalGroup.room, GoalGroup.important):
            session.add(GoalGroupSettings(user_id=users["a"], group_key=group, position=1))
        with pytest.raises(IntegrityError, match='"goal_group_settings_one_per_place"'):
            await session.commit()


# A movement of a goal's money.
async def _moved(session: AsyncSession, goal: Goal, by, **fields) -> GoalMovement:
    values = {"goal_id": goal.id, "user_id": goal.user_id, "client_id": uuid4(), "moved_on": _DAY, "source": GoalMovementSource.by_hand}
    movement = GoalMovement(**{**values, "amount": Decimal(by), **fields})
    session.add(movement)
    await session.flush()
    return movement


_FOR_JULY = {"source": GoalMovementSource.monthly, "for_month": date(2026, 7, 1)}


class TestAMovement:
    @pytest.mark.parametrize(
        ("fields", "constraint"),
        [
            ({"amount": Decimal(0)}, "goal_movements_amount_not_zero"),
            ({"source": GoalMovementSource.closing}, "goal_movements_closing_takes_out"),
            ({"source": GoalMovementSource.monthly}, "goal_movements_month_of_monthly"),
            ({"for_month": date(2026, 7, 1)}, "goal_movements_month_of_monthly"),
            ({**_FOR_JULY, "for_month": date(2026, 7, 2)}, "goal_movements_month_first_day"),
        ],
    )
    @pytest.mark.asyncio
    async def test_is_refused_with_one_thing_wrong(self, users, fields, constraint):
        session = users["session"]
        goal = await _goal(session, users["a"], **_MONEY)
        await _save_for(session, goal)
        with pytest.raises(IntegrityError, match=f'"{constraint}"'):
            await _moved(session, goal, 5, **fields)

    @pytest.mark.parametrize(("again", "constraint"), [("client_id", "goal_movements_client_id_once"), ("for_month", "goal_movements_once_a_month")])
    @pytest.mark.asyncio
    async def test_an_id_and_a_month_are_used_once_per_goal(self, users, again, constraint):
        session = users["session"]
        goals = [await _goal(session, users["a"], **_MONEY) for _ in range(2)]
        for position, goal in enumerate(goals):
            await _save_for(session, goal, position)
        same = {"client_id": uuid4()} if again == "client_id" else _FOR_JULY
        for goal in goals:
            await _moved(session, goal, 5, **same)
        # Any number with no month.
        await _moved(session, goals[0], 5)
        await _moved(session, goals[0], 5)
        with pytest.raises(IntegrityError, match=f'"{constraint}"'):
            await _moved(session, goals[0], 5, **same)

    @pytest.mark.asyncio
    async def test_needs_a_savings_goal_of_the_same_person(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        goal, bare = await _goal(session, a, **_MONEY), await _goal(session, a, **_MONEY)
        await _save_for(session, goal)
        await session.commit()
        for target, owner in ((goal, b), (bare, a)):
            with pytest.raises(IntegrityError, match='"goal_movements_goal_owner_fkey"'):
                await _moved(session, target, 5, user_id=owner)
            await session.rollback()
            for one in (goal, bare):
                await session.refresh(one)


def _user(user_id: int) -> User:
    return User(id=user_id, email="t@test.local", password_hash="x", session_epoch=0)


# A user's export file, from the export's own query and the encoder its endpoint uses.
async def _export_file(session: AsyncSession, user_id: int) -> bytes:
    return json.dumps(jsonable_encoder(await export_repository.dump_user_data(session, user_id))).encode()


# What a restore said about the three tables: rows added and rows skipped, of each.
def _stats(result) -> list[tuple[int, int]]:
    stats = {stat.entity: (stat.restore, stat.skipped_unresolved) for stat in result.entities}
    return [stats[name] for name in ("goals", "savings_goals", "goal_group_settings")]


# The names of a user's open goals of one group, each with its place.
async def _places(session: AsyncSession, user_id: int, group: GoalGroup = GoalGroup.important) -> list[tuple[str, int]]:
    rows = await savings_goal_repository.list_by_user(session, user_id)
    return [(goal.name, savings.position) for goal, savings in rows if savings.group_key == group]


class TestABackupRestores:
    @pytest.mark.asyncio
    async def test_into_another_account_with_every_column_as_it_was(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        second = await _goal(session, a, "2 by date", created_at=_WHEN, **_DATED)
        await _save_for(session, second, 0, **{**_BY_DATE, "every_months": 3, "starts_on": _DAY}, shortfall_percent=Decimal("33.33"))
        third = await _goal(session, a, "3 chosen months", created_at=_WHEN, **_MONEY)
        await _save_for(
            session, third, 0, **{**_SHARE, "every_months": None, "months": [6, 12]}, group_key=GoalGroup.protected, kind="lasting", paused_at=_WHEN
        )
        fourth = await _goal(session, a, "4 closed", created_at=_WHEN, closed_at=_WHEN, closed_as=GoalClosedAs.done, **_MONEY)
        await _save_for(session, fourth, 1, **_FIXED)
        for position, group in enumerate((GoalGroup.room, GoalGroup.important, GoalGroup.protected)):
            session.add(GoalGroupSettings(user_id=a, group_key=group, position=position, name=f"my {group}", fill=GoalGroupFill.even))
        await session.commit()
        content = await _export_file(session, a)

        preview = await restore_service.preview_restore(session, _user(b), "renly-export.json", content)
        result = await restore_service.confirm_restore(session, _user(b), "renly-export.json", content)

        assert (_stats(preview), _stats(result)) == ([(3, 0), (3, 0), (3, 0)],) * 2
        # Every column but the ones a restore gives a new value, so a column added later is compared too.
        rows = text(
            "SELECT to_jsonb(g) - 'id' - 'user_id' - 'updated_at', to_jsonb(s) - 'goal_id' - 'user_id' "
            "FROM goals g JOIN savings_goals s ON s.goal_id = g.id WHERE g.user_id = :u ORDER BY g.name"
        )
        groups = text("SELECT to_jsonb(s) - 'user_id' FROM goal_group_settings s WHERE user_id = :u ORDER BY position")
        for statement, count in ((rows, 3), (groups, 3)):
            original = [tuple(row) for row in (await session.execute(statement, {"u": a})).all()]
            assert len(original) == count
            assert [tuple(row) for row in (await session.execute(statement, {"u": b})).all()] == original

    # The file's goals have places the account's own are in, which the table refuses until they are numbered again.
    @pytest.mark.asyncio
    async def test_after_the_goals_the_account_has(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        for user_id, names in ((a, ("x", "y", "closed in the file")), (b, ("mine", "mine too", "closed here"))):
            for position, name in enumerate(names):
                closed = {"closed_at": _WHEN, "closed_as": GoalClosedAs.done} if "closed" in name else {}
                await _save_for(session, await _goal(session, user_id, name, **_MONEY, **closed), position)
        await session.commit()
        content = await _export_file(session, a)

        await restore_service.confirm_restore(session, _user(b), "renly-export.json", content)

        assert await _places(session, b) == [("mine", 0), ("mine too", 1), ("x", 2), ("y", 3)]
        assert await _places(session, a) == [("x", 0), ("y", 1)]

    @pytest.mark.asyncio
    async def test_over_the_same_account_adding_only_what_is_missing(self, users):
        session, a = users["session"], users["a"]
        for position, name in enumerate(("lost", "kept")):
            await _save_for(session, await _goal(session, a, name, **_MONEY), position)
        session.add(GoalGroupSettings(user_id=a, group_key=GoalGroup.protected, position=0, name="in the file"))
        await session.commit()
        content = await _export_file(session, a)
        await session.execute(text("DELETE FROM goals WHERE user_id = :u AND name = 'lost'"), {"u": a})
        # A whole other order since: with the file's row added to it, two groups would be in place 0.
        await session.execute(text("DELETE FROM goal_group_settings WHERE user_id = :u"), {"u": a})
        session.add(GoalGroupSettings(user_id=a, group_key=GoalGroup.important, position=0, name="mine"))
        await session.commit()

        results = [await restore_service.preview_restore(session, _user(a), "renly-export.json", content)]
        for _ in range(2):
            results.append(await restore_service.confirm_restore(session, _user(a), "renly-export.json", content))

        assert [_stats(r) for r in results] == [[(1, 1), (1, 1), (0, 1)]] * 2 + [[(0, 2), (0, 2), (0, 1)]]
        assert await _places(session, a) == [("kept", 0), ("lost", 1)]
        names = (await session.execute(text("SELECT name FROM goal_group_settings WHERE user_id = :u"), {"u": a})).scalars().all()
        assert names == ["mine"]

    # Alone, a goal is never listed, and its client_id would keep a whole backup from bringing it back.
    @pytest.mark.parametrize(
        ("damage", "skipped"),
        [
            pytest.param(lambda rows: rows.pop(0), 0, id="missing"),
            pytest.param(lambda rows: rows[0].update(kind="other"), 1, id="with an unknown value"),
            pytest.param(lambda rows: rows[0].pop("rule"), 1, id="without a value it needs"),
            pytest.param(lambda rows: rows[0].update(goal_id="x"), 1, id="of no goal"),
            pytest.param(lambda rows: rows.__setitem__(0, "x"), 1, id="not a row"),
        ],
    )
    @pytest.mark.asyncio
    async def test_a_goal_whose_other_half_is_damaged_waits_for_a_whole_backup(self, users, damage, skipped):
        session, a, b = users["session"], users["a"], users["b"]
        for position, name in enumerate(("damaged", "whole")):
            await _save_for(session, await _goal(session, a, name, **_MONEY), position)
        await session.commit()
        content = await _export_file(session, a)
        file = json.loads(content)
        file["savings_goals"].sort(key=lambda row: row["position"])
        damage(file["savings_goals"])
        damaged = json.dumps(file).encode()

        preview = await restore_service.preview_restore(session, _user(b), "renly-export.json", damaged)
        result = await restore_service.confirm_restore(session, _user(b), "renly-export.json", damaged)

        assert (_stats(preview), _stats(result)) == ([(1, 1), (1, skipped), (0, 0)],) * 2
        assert (await session.execute(text("SELECT name FROM goals WHERE user_id = :u"), {"u": b})).scalars().all() == ["whole"]
        assert _stats(await restore_service.confirm_restore(session, _user(b), "renly-export.json", content)) == [(1, 1), (1, 1), (0, 0)]
        assert await _places(session, b) == [("whole", 0), ("damaged", 1)]

    # What a goal had, its history, and what it had when it was closed.
    @pytest.mark.asyncio
    async def test_with_the_money_every_goal_had(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        for position, name in enumerate(("open", "closed", "empty")):
            closed = {"closed_at": _WHEN, "closed_as": GoalClosedAs.done} if name == "closed" else {}
            goal = await _goal(session, a, name, **_MONEY, **closed)
            await _save_for(session, goal, position)
            if name == "open":
                for amount, fields in ((100, _FOR_JULY), ("-30.25", {"source": GoalMovementSource.shortfall}), (7, {"moved_on": date(2026, 1, 1)})):
                    await _moved(session, goal, amount, **fields)
            if name == "closed":
                await _moved(session, goal, 50, created_at=datetime(2026, 6, 1))
                await _moved(session, goal, -50, source=GoalMovementSource.closing, created_at=_WHEN)
        await session.commit()
        content = await _export_file(session, a)

        preview = await restore_service.preview_restore(session, _user(b), "renly-export.json", content)
        result = await restore_service.confirm_restore(session, _user(b), "renly-export.json", content)

        rows = text(
            "SELECT g.name, to_jsonb(m) - 'id' - 'user_id' - 'goal_id' FROM goal_movements m JOIN goals g ON g.id = m.goal_id "
            "WHERE m.user_id = :u AND g.user_id = :u ORDER BY m.id"
        )
        original, restored = [[tuple(row) for row in (await session.execute(rows, {"u": user})).all()] for user in (a, b)]
        assert len(original) == 5 and restored == original
        for answer in (preview, result):
            assert {stat.entity: (stat.restore, stat.skipped_unresolved) for stat in answer.entities}["goal_movements"] == (5, 0)
        saved = await goal_movement_repository.sum_by_goal(session, b)
        assert sorted(saved.values()) == [0, Decimal("76.75")]
        assert list((await goal_movement_repository.sum_closing_by_goal(session, b)).values()) == [50]

        # Over the same account nothing is added: the goals it has keep the money they have.
        again = await restore_service.confirm_restore(session, _user(b), "renly-export.json", content)
        assert {stat.entity: (stat.restore, stat.skipped_unresolved) for stat in again.entities}["goal_movements"] == (0, 5)
        assert await goal_movement_repository.sum_by_goal(session, b) == saved

    # A goal whose money cannot be told waits for a whole backup, and the others come back.
    @pytest.mark.parametrize(
        "damage",
        [
            pytest.param(lambda goal, rows: rows[0].update(amount="x"), id="an amount that is none"),
            pytest.param(lambda goal, rows: rows[0].update(amount="NaN"), id="an amount that is not a number"),
            pytest.param(lambda goal, rows: rows[1].update(source="other"), id="an unknown source"),
            pytest.param(lambda goal, rows: rows[1].pop("moved_on"), id="no day"),
            pytest.param(lambda goal, rows: rows.pop(0), id="less than nothing"),
            pytest.param(lambda goal, rows: goal.update(closed_at="2026-07-01T00:00:00", closed_as="done"), id="money left in a closed one"),
        ],
    )
    @pytest.mark.asyncio
    async def test_a_goal_whose_movements_are_damaged_waits_for_a_whole_backup(self, users, damage):
        session, a, b = users["session"], users["a"], users["b"]
        for position, name in enumerate(("damaged", "whole")):
            goal = await _goal(session, a, name, **_MONEY)
            await _save_for(session, goal, position)
            await _moved(session, goal, 100)
            await _moved(session, goal, -40)
        await session.commit()
        content = await _export_file(session, a)
        file = json.loads(content)
        [goal] = [row for row in file["goals"] if row["name"] == "damaged"]
        of_it = sorted((row for row in file["goal_movements"] if row["goal_id"] == goal["id"]), key=lambda row: row["id"])
        others = [row for row in file["goal_movements"] if row["goal_id"] != goal["id"]]
        damage(goal, of_it)
        file["goal_movements"] = others + of_it
        damaged = json.dumps(file).encode()

        preview = await restore_service.preview_restore(session, _user(b), "renly-export.json", damaged)
        result = await restore_service.confirm_restore(session, _user(b), "renly-export.json", damaged)

        for answer in (preview, result):
            stats = {stat.entity: (stat.restore, stat.skipped_unresolved) for stat in answer.entities}
            assert [stats[name] for name in ("goals", "savings_goals", "goal_movements")] == [(1, 1), (1, 1), (2, len(of_it))]
        assert list((await goal_movement_repository.sum_by_goal(session, b)).values()) == [60]
        await restore_service.confirm_restore(session, _user(b), "renly-export.json", content)
        assert await _places(session, b) == [("whole", 0), ("damaged", 1)]
        assert list((await goal_movement_repository.sum_by_goal(session, b)).values()) == [60, 60]

    @pytest.mark.asyncio
    async def test_two_goals_with_one_id_do_not_share_the_other_half(self, users):
        session, a, b = users["session"], users["a"], users["b"]
        await _save_for(session, await _goal(session, a, "first", **_MONEY))
        await session.commit()
        file = json.loads(await _export_file(session, a))
        file["goals"].append({**file["goals"][0], "client_id": str(uuid4()), "name": "second"})

        result = await restore_service.confirm_restore(session, _user(b), "renly-export.json", json.dumps(file).encode())

        assert _stats(result) == [(1, 1), (1, 0), (0, 0)]
        assert await _places(session, b) == [("first", 0)]


@pytest.mark.asyncio
async def test_deleting_the_person_deletes_all_of_it(users):
    session, a = users["session"], users["a"]
    goal = await _goal(session, a, **_MONEY)
    await _save_for(session, goal)
    await _moved(session, goal, 5)
    session.add(GoalGroupSettings(user_id=a, group_key=GoalGroup.protected, position=0))
    await session.commit()
    count = text(
        "SELECT (SELECT count(*) FROM goals WHERE user_id = :u), (SELECT count(*) FROM savings_goals WHERE user_id = :u), "
        "(SELECT count(*) FROM goal_group_settings WHERE user_id = :u), (SELECT count(*) FROM goal_movements WHERE user_id = :u)"
    )
    assert tuple((await session.execute(count, {"u": a})).one()) == (1, 1, 1, 1)
    await session.execute(text("DELETE FROM users WHERE id = :u"), {"u": a})
    await session.commit()
    assert tuple((await session.execute(count, {"u": a})).one()) == (0, 0, 0, 0)
