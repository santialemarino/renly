# How a savings goal is going: what its rule gives each time, what it needs, and the ways out when the two
# don't meet. Worked out on every read and never stored. No database in here.
#
# Months are counted as one number (year x 12 + month, January 0), so the distance between two is a
# subtraction.

import calendar
from dataclasses import dataclass
from datetime import date as date_type
from decimal import ROUND_CEILING, Decimal
from enum import StrEnum

from app.domain.money import MONEY_PLACES, ONE_HUNDRED, quantize
from app.models.goal import Goal
from app.models.savings_goal import SavingsGoal, SavingsGoalRule

ZERO = Decimal(0)
_MONTHS_A_YEAR = 12


# How an open goal is going. When more than one could be said, the first of paused, no_target and reached is.
class SavingsGoalState(StrEnum):
    on_track = "on_track"
    behind = "behind"
    reached = "reached"
    paused = "paused"
    no_target = "no_target"


# Three ways a goal that is behind can still be reached, each one enough alone. None for one that can't work.
@dataclass(frozen=True)
class WaysOut:
    each_time: Decimal | None
    due_on: date_type | None
    target: Decimal | None


# What `gives` and `needed` are of each time the goal asks, and `times_left` how many of those are left up to
# its day, this month's included.
@dataclass(frozen=True)
class GoalProgress:
    state: SavingsGoalState
    gives: Decimal | None
    needed: Decimal | None
    times_left: int | None
    date_passed: bool
    ways_out: WaysOut | None


# The months a goal asks in from some month on: `base` is the first that could be one, and the pattern in
# `offsets` from it comes round every `period` months. Counting through the pattern rather than month by month
# keeps a goal for the year 9999 as cheap as any other.
@dataclass(frozen=True)
class AskingMonths:
    base: int
    period: int
    offsets: tuple[int, ...]

    # How many of them there are up to a month, that one included.
    def count_until(self, month: int) -> int:
        span = month - self.base + 1
        if span <= 0:
            return 0
        rounds, rest = divmod(span, self.period)
        return rounds * len(self.offsets) + sum(offset < rest for offset in self.offsets)

    # The one that comes `times`th, from 1.
    def nth(self, times: int) -> int:
        rounds, rest = divmod(times - 1, len(self.offsets))
        return self.base + rounds * self.period + self.offsets[rest]


# The number of a day's month.
def month_number(day: date_type) -> int:
    return day.year * _MONTHS_A_YEAR + day.month - 1


# The months a goal asks in from today's on. One with no rule is counted every month, which is how often the
# person could set something aside.
def asking_months(savings: SavingsGoal, today: date_type) -> AskingMonths:
    start = None if savings.starts_on is None else month_number(savings.starts_on)
    now = month_number(today)
    base = now if start is None else max(now, start)
    if savings.months is not None:
        offsets = tuple(offset for offset in range(_MONTHS_A_YEAR) if (base + offset) % _MONTHS_A_YEAR + 1 in savings.months)
        return AskingMonths(base, _MONTHS_A_YEAR, offsets)
    every = savings.every_months or 1
    # Every second month or more is counted from the month it starts in; every month needs no start.
    return AskingMonths(base, every, (0 if start is None else (start - base) % every,))


# The last day of a month by its number, or None past the last year a date can have.
def _month_end(number: int) -> date_type | None:
    year, month = divmod(number, _MONTHS_A_YEAR)
    if year > date_type.max.year:
        return None
    return date_type(year, month + 1, calendar.monthrange(year, month + 1)[1])


# What a percentage rule gives of an average month's money, never below 0.
def share_of(average: Decimal, percent: Decimal) -> Decimal:
    return quantize(max(ZERO, average) * percent / ONE_HUNDRED, MONEY_PLACES)


# How an open goal is going. `share` is what a percentage rule gives each time; the other rules are worked
# out here.
#
# Behind is decided with the exact figures. What is needed is then rounded up to a whole unit, because it is
# shown as an amount to set aside, and comparing the rounded one would call a goal behind over a few cents.
def progress_of(goal: Goal, savings: SavingsGoal, *, saved: Decimal, share: Decimal | None, today: date_type) -> GoalProgress:
    months = asking_months(savings, today)
    missing = None if goal.target is None else max(ZERO, goal.target - saved)
    has_passed = goal.due_on is not None and goal.due_on < today
    times_left = None
    if goal.due_on is not None:
        times_left = 0 if has_passed else months.count_until(month_number(goal.due_on))
    # With no time left nothing can be set aside by the day, so there is no amount to name.
    needed = None
    if missing == ZERO:
        needed = ZERO
    elif missing is not None and times_left:
        needed = (missing / times_left).to_integral_value(ROUND_CEILING)

    gives = {SavingsGoalRule.fixed: savings.rule_amount, SavingsGoalRule.by_date: needed, SavingsGoalRule.none: None}.get(savings.rule, share)
    state = _state_of(savings, missing=missing, gives=gives, times_left=times_left, has_passed=has_passed)
    is_behind = state == SavingsGoalState.behind
    return GoalProgress(
        state=state,
        gives=gives,
        needed=needed,
        times_left=times_left,
        date_passed=is_behind and has_passed,
        ways_out=_ways_out(savings, months, saved=saved, missing=missing, gives=gives, needed=needed, times_left=times_left) if is_behind else None,
    )


# The state of an open goal. `missing` is None when it has no target, and `times_left` when it has no day.
def _state_of(savings: SavingsGoal, *, missing: Decimal | None, gives: Decimal | None, times_left: int | None, has_passed: bool) -> SavingsGoalState:
    if savings.paused_at is not None:
        return SavingsGoalState.paused
    if missing is None:
        return SavingsGoalState.no_target
    if missing == ZERO:
        return SavingsGoalState.reached
    if has_passed:
        return SavingsGoalState.behind
    # No day to miss, or no rule whose amount could fall short of it.
    if times_left is None or savings.rule == SavingsGoalRule.none:
        return SavingsGoalState.on_track
    return SavingsGoalState.behind if (gives or ZERO) * times_left < missing else SavingsGoalState.on_track


# The ways out of a goal that is behind, which has a target and a day.
#   * More each time: what is needed, while it still asks before its day.
#   * A later day: the end of the month its rule gets there in. One that goes by its date gives whatever is
#     needed, so for it that is the next month it asks in.
#   * A smaller target: what it will have by its day, which is never less than it has now. None when that is
#     nothing, because a target is above 0.
def _ways_out(
    savings: SavingsGoal,
    months: AskingMonths,
    *,
    saved: Decimal,
    missing: Decimal,
    gives: Decimal | None,
    needed: Decimal | None,
    times_left: int,
) -> WaysOut:
    due_on = None
    if savings.rule == SavingsGoalRule.by_date:
        due_on = _month_end(months.nth(1))
    elif gives:
        due_on = _month_end(months.nth(int((missing / gives).to_integral_value(ROUND_CEILING))))
    return WaysOut(each_time=needed, due_on=due_on, target=(saved + (gives or ZERO) * times_left) or None)
