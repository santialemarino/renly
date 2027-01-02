from datetime import date, datetime
from decimal import Decimal
from uuid import uuid4

import pytest

from app.domain.goal_progress import SavingsGoalState, asking_months, month_number, progress_of, share_of
from app.models.goal import Goal
from app.models.savings_goal import GoalGroup, SavingsGoal, SavingsGoalKind, SavingsGoalRule

# How a savings goal is going: which months it asks in, its state, and the ways out of being behind, which have
# to work when they are taken.

_TODAY = date(2027, 1, 20)
_STATE = SavingsGoalState


# A goal and what saving for it adds, neither stored. With no rule given it has none.
def _goal(*, target=None, due_on=None, rule="none", **fields) -> tuple[Goal, SavingsGoal]:
    goal = Goal(id=1, user_id=1, client_id=uuid4(), name="goal", currency="USD", due_on=due_on, target=None if target is None else Decimal(target))
    schedule = {} if rule == "none" or "months" in fields else {"every_months": 1}
    for name in ("rule_amount", "rule_percent"):
        if name in fields:
            fields[name] = Decimal(fields[name])
    values = {"group_key": GoalGroup.room, "position": 0, "kind": SavingsGoalKind.ending, "rule": SavingsGoalRule(rule), **schedule, **fields}
    return goal, SavingsGoal(goal_id=1, user_id=1, **values)


def _fixed(amount, **fields) -> tuple[Goal, SavingsGoal]:
    return _goal(rule="fixed", rule_amount=amount, **fields)


def _progress(goal: tuple[Goal, SavingsGoal], saved="0", *, share=None, today=_TODAY):
    return progress_of(*goal, saved=Decimal(saved), share=None if share is None else Decimal(share), today=today)


class TestWhenItAsks:
    # The month numbers a goal asks in, walked one by one and said the long way.
    @staticmethod
    def _walked(savings: SavingsGoal, today: date, last: int) -> list[int]:
        found = []
        for number in range(month_number(today), last + 1):
            if savings.starts_on is not None and number < month_number(savings.starts_on):
                continue
            if savings.months is not None:
                asks = number % 12 + 1 in savings.months
            elif savings.every_months is None or savings.every_months == 1:
                asks = True
            else:
                asks = (number - month_number(savings.starts_on)) % savings.every_months == 0
            if asks:
                found.append(number)
        return found

    @pytest.mark.parametrize("today", [date(2027, 1, 1), date(2027, 6, 30), date(2027, 12, 31)])
    @pytest.mark.parametrize("starts_on", [date(2025, 11, 30), date(2027, 1, 1), date(2027, 6, 15), date(2029, 3, 1)])
    @pytest.mark.parametrize(
        "schedule",
        [
            *({"every_months": every} for every in range(1, 13)),
            {"months": [1]},
            {"months": [6, 12]},
            {"months": [2, 3, 11]},
            {"months": [*range(1, 13)]},
        ],
        ids=str,
    )
    def test_counts_the_months_a_walk_finds(self, schedule, starts_on, today):
        _, savings = _fixed(1, starts_on=starts_on, **{"every_months": None, **schedule})
        months = asking_months(savings, today)
        last = month_number(today) + 60
        walked = self._walked(savings, today, last)
        assert walked
        assert [months.nth(times) for times in range(1, len(walked) + 1)] == walked
        for month in range(month_number(today) - 1, last + 1):
            assert months.count_until(month) == sum(number <= month for number in walked), month

    @pytest.mark.parametrize("schedule", [{}, {"every_months": 1}, {"months": [6, 12]}])
    def test_with_no_start_it_asks_from_today(self, schedule):
        goal = _goal() if not schedule else _fixed(1, **{"every_months": None, **schedule})
        months = asking_months(goal[1], _TODAY)
        walked = self._walked(goal[1], _TODAY, month_number(_TODAY) + 40)
        assert [months.nth(times) for times in range(1, len(walked) + 1)] == walked


class TestItsState:
    _DUE = date(2027, 3, 1)  # Three times left: January, February and March.

    @pytest.mark.parametrize(
        ("goal", "saved", "state"),
        [
            pytest.param(_fixed(100), "50", _STATE.no_target, id="no target"),
            pytest.param(_fixed(100, due_on=date(2026, 1, 1)), "50", _STATE.no_target, id="no target and a day gone by"),
            pytest.param(_fixed(100, target=300, due_on=_DUE), "300", _STATE.reached, id="exactly there"),
            pytest.param(_fixed(1, target=300, due_on=date(2026, 1, 1)), "301", _STATE.reached, id="there, with its day gone by"),
            pytest.param(_fixed(100, target=300, due_on=_DUE), "0", _STATE.on_track, id="exactly enough"),
            pytest.param(_fixed("99.99", target=300, due_on=_DUE), "0", _STATE.behind, id="a cent short each time"),
            pytest.param(_fixed(100, target=300, due_on=_DUE, every_months=2, starts_on=date(2026, 12, 1)), "0", _STATE.behind, id="only February"),
            pytest.param(_fixed(100, target=300, kind=SavingsGoalKind.lasting), "0", _STATE.on_track, id="lasting, with no day"),
            pytest.param(_goal(target=300), "0", _STATE.on_track, id="no rule and no day"),
            pytest.param(_goal(target=300, due_on=_DUE), "0", _STATE.on_track, id="no rule promises nothing to miss"),
            pytest.param(_goal(target=300, due_on=_TODAY), "0", _STATE.on_track, id="its day is today"),
            pytest.param(_goal(target=300, due_on=date(2027, 1, 19)), "299", _STATE.behind, id="no rule and its day was yesterday"),
            pytest.param(_goal(rule="by_date", target=300, due_on=_DUE), "0", _STATE.on_track, id="by date"),
            pytest.param(_goal(rule="by_date", target=300, due_on=date(2027, 1, 19)), "0", _STATE.behind, id="by date, and it passed"),
            pytest.param(_goal(rule="by_date", target=300, due_on=_DUE, months=[12]), "0", _STATE.behind, id="by date, asking only after it"),
        ],
    )
    def test_is(self, goal, saved, state):
        assert _progress(goal, saved).state == state
        paused = (goal[0], goal[1].model_copy(update={"paused_at": datetime(2026, 1, 1)}))
        assert _progress(paused, saved).state == _STATE.paused

    @pytest.mark.parametrize(("share", "state"), [("100", _STATE.on_track), ("99.99", _STATE.behind), ("0", _STATE.behind)])
    def test_a_percentage_is_held_to_what_it_gives(self, share, state):
        progress = _progress(_goal(rule="income_percent", rule_percent=10, target=300, due_on=self._DUE), share=share)
        assert (progress.state, progress.gives) == (state, Decimal(share))

    # Three times 333.34 is enough for 1000, though 334 is what is shown as needed.
    def test_a_rounded_up_need_does_not_make_it_behind(self):
        progress = _progress(_fixed("333.34", target=1000, due_on=self._DUE))
        assert (progress.state, progress.needed) == (_STATE.on_track, Decimal(334))

    def test_a_day_gone_by_is_told_apart(self):
        late, short = (_progress(_fixed(1, target=300, due_on=day)) for day in (date(2027, 1, 19), self._DUE))
        assert (late.state, late.date_passed, short.state, short.date_passed) == (_STATE.behind, True, _STATE.behind, False)


class TestWhatItNeeds:
    @pytest.mark.parametrize(
        ("goal", "saved", "needed", "times_left"),
        [
            pytest.param(_fixed(1, target=300, due_on=date(2027, 1, 31)), "0", 300, 1, id="this month counts"),
            pytest.param(_fixed(1, target=301, due_on=date(2027, 3, 1)), "0", 101, 3, id="rounded up to a whole unit"),
            pytest.param(_fixed(1, target=300, due_on=date(2027, 3, 1)), "150.50", 50, 3, id="only what is missing"),
            pytest.param(_fixed(1, target=300, due_on=date(2027, 12, 31), months=[6, 12], every_months=None), "0", 150, 2, id="two chosen months"),
            pytest.param(_fixed(1, target=300, due_on=date(2027, 3, 1), starts_on=date(2027, 2, 9)), "0", 150, 2, id="from the month it starts"),
            pytest.param(_goal(target=300, due_on=date(2027, 3, 1)), "0", 100, 3, id="with no rule too"),
            pytest.param(_fixed(1, target=300, due_on=date(2027, 3, 1)), "400", 0, 3, id="nothing once it is there"),
            pytest.param(_fixed(1, target=300), "0", None, None, id="no day"),
            pytest.param(_fixed(1, due_on=date(2027, 3, 1)), "0", None, 3, id="no target"),
            pytest.param(_fixed(1, target=300, due_on=date(2027, 1, 19)), "0", None, 0, id="no time left"),
        ],
    )
    def test_each_time(self, goal, saved, needed, times_left):
        progress = _progress(goal, saved)
        assert (progress.needed, progress.times_left) == (needed, times_left)

    def test_by_date_gives_it_and_no_rule_gives_nothing(self):
        day = {"target": 301, "due_on": date(2027, 3, 1)}
        assert [_progress(goal).gives for goal in (_goal(rule="by_date", **day), _goal(**day), _fixed("7.50", **day))] == [101, None, Decimal("7.50")]

    @pytest.mark.parametrize(("average", "percent", "gives"), [("1000", "12.5", "125.00"), ("0.10", "5", "0.01"), ("-50", "10", "0.00")])
    def test_a_share_is_in_cents_and_never_below_0(self, average, percent, gives):
        assert share_of(Decimal(average), Decimal(percent)) == Decimal(gives)


class TestTheWaysOut:
    def test_only_one_that_is_behind_has_them(self):
        others = [_fixed(100), _fixed(100, target=100, due_on=date(2027, 3, 1)), _goal(target=300, due_on=date(2027, 3, 1))]
        assert [_progress(goal).ways_out for goal in others] == [None] * 3

    @pytest.mark.parametrize(
        ("goal", "saved", "ways"),
        [
            pytest.param(_fixed(100, target=1000, due_on=date(2027, 3, 9)), "200", (267, date(2027, 8, 31), 500), id="monthly"),
            pytest.param(_fixed("33.40", target=1000, due_on=date(2027, 3, 9)), "0", (334, date(2029, 6, 30), Decimal("100.20")), id="with cents"),
            pytest.param(
                _fixed(100, target=500, due_on=date(2027, 7, 1), months=[6, 12], every_months=None),
                "0",
                (500, date(2029, 6, 30), 100),
                id="in June",
            ),
            pytest.param(_goal(rule="left_percent", rule_percent=5, target=300, due_on=date(2027, 3, 9)), "0", (100, None, None), id="gives nothing"),
            pytest.param(_fixed(100, target=300, due_on=date(2027, 1, 19)), "50", (None, date(2027, 3, 31), 50), id="its day has passed"),
            pytest.param(_goal(target=300, due_on=date(2027, 1, 19)), "50", (None, None, 50), id="passed, with no rule"),
            pytest.param(_goal(target=300, due_on=date(2027, 1, 19)), "0", (None, None, None), id="passed, with nothing at all"),
            pytest.param(_goal(rule="by_date", target=300, due_on=date(2027, 1, 19)), "50", (None, date(2027, 1, 31), 50), id="passed, by date"),
            pytest.param(
                _goal(rule="by_date", target=300, due_on=date(2027, 3, 1), months=[12]), "50", (None, date(2027, 12, 31), 50), id="asks only after it"
            ),
            pytest.param(_fixed("0.01", target="3e15", due_on=date(2027, 3, 1)), "0", (10**15, None, Decimal("0.03")), id="never"),
        ],
    )
    def test_are(self, goal, saved, ways):
        out = _progress(goal, saved).ways_out
        assert (out.each_time, out.due_on, out.target) == ways

    # Each one alone leaves the goal no longer behind, and a little less than it would not.
    @pytest.mark.parametrize("saved", ["0", "123.45", "600"])
    @pytest.mark.parametrize("amount", ["0.37", "10", "33.33", "79.99"])
    @pytest.mark.parametrize(
        "schedule",
        [{}, {"every_months": 3, "starts_on": date(2026, 12, 5)}, {"months": [2], "every_months": None}, {"starts_on": date(2027, 2, 1)}],
    )
    def test_each_one_is_enough_alone(self, schedule, amount, saved):
        plan = {"target": 1000, "due_on": date(2027, 4, 3), **schedule}
        before = _progress(_fixed(amount, **plan), saved)
        assert before.state == _STATE.behind
        out = before.ways_out
        taken = [_fixed(out.each_time, **plan), _fixed(amount, **{**plan, "due_on": out.due_on}), _fixed(amount, **{**plan, "target": out.target})]
        assert {_progress(goal, saved).state for goal in taken} <= {_STATE.on_track, _STATE.reached}
        assert out.target >= Decimal(saved) and out.due_on > plan["due_on"]
        month_before = date(out.due_on.year, out.due_on.month, 1) - (date(2027, 1, 2) - date(2027, 1, 1))
        for less in ({"target": out.target + Decimal("0.01")}, {"due_on": month_before}):
            assert _progress(_fixed(amount, **{**plan, **less}), saved).state == _STATE.behind
        assert _progress(_fixed(out.each_time - 1, **plan), saved).state == _STATE.behind
