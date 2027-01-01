# The rules a repeating task follows: which day comes after this one. No database and no clock in here.

from dataclasses import dataclass, replace
from datetime import date as date_type
from datetime import timedelta

from app.models.task import Task, TaskRepeatFrom, TaskRepeatMonthBy, TaskRepeatUnit
from app.utils.dates import add_months, resolve_day_in_month

_MONTHS_IN_YEAR = 12


# How a task repeats, as the person chose it. Two equal choices are the same settings; weekdays are in order.
@dataclass(frozen=True)
class RepeatChoice:
    every: int
    unit: TaskRepeatUnit
    weekdays: tuple[int, ...] | None
    month_by: TaskRepeatMonthBy | None
    counted_from: TaskRepeatFrom
    until: date_type | None
    times: int | None


# Reads the choice a task was saved with. Returns: None for a one-off.
def repeat_choice_of(task: Task) -> RepeatChoice | None:
    if task.repeat_unit is None:
        return None
    return RepeatChoice(
        every=task.repeat_every,
        unit=task.repeat_unit,
        weekdays=None if task.repeat_weekdays is None else tuple(sorted(task.repeat_weekdays)),
        month_by=task.repeat_month_by,
        counted_from=task.repeat_from,
        until=task.repeat_until,
        times=task.repeat_times,
    )


# Whether two choices fall on the same days, however each of them ends.
def same_pattern(one: RepeatChoice, other: RepeatChoice) -> bool:
    return replace(one, until=None, times=None) == replace(other, until=None, times=None)


# Finds the day of the time after this one, were it done today; `remaining` counts the times left, this one
# included. Returns: None when this is the last.
#
# Counted from the planned day, it is the first day of the pattern after both `repeat_on`, the pattern's own
# day this time stands for, and `today`, so days missed never pile up. The day this time was moved to does not
# count: brought forward, it would come back on its own day, and put off, it could skip the one after.
def next_repeat_day(choice: RepeatChoice, *, anchor: date_type, remaining: int | None, repeat_on: date_type, today: date_type) -> date_type | None:
    if remaining is not None and remaining <= 1:
        return None
    try:
        if choice.counted_from == TaskRepeatFrom.done:
            day = _step(choice, today)
        else:
            day = _first_match_after(choice, anchor, max(repeat_on, today))
    except (OverflowError, ValueError):
        # Past the year 9999, the last a date can hold: there is no next day.
        return None
    return None if choice.until is not None and day > choice.until else day


# Moves a day by the chosen number of units.
def _step(choice: RepeatChoice, day: date_type) -> date_type:
    match choice.unit:
        case TaskRepeatUnit.day:
            return day + timedelta(days=choice.every)
        case TaskRepeatUnit.week:
            return day + timedelta(weeks=choice.every)
        case TaskRepeatUnit.month:
            return add_months(day, choice.every)
        case TaskRepeatUnit.year:
            return add_months(day, choice.every * _MONTHS_IN_YEAR)


# Finds the first day of the pattern after `after`, which is never before the anchor. It is computed from the
# anchor in one jump, so a month end never drifts and a task forgotten for years costs no more.
def _first_match_after(choice: RepeatChoice, anchor: date_type, after: date_type) -> date_type:
    match choice.unit:
        case TaskRepeatUnit.day:
            return after + timedelta(days=choice.every - (after - anchor).days % choice.every)
        case TaskRepeatUnit.week:
            return _first_weekday_after(choice, anchor, after)
        case TaskRepeatUnit.month:
            step = choice.every
        case TaskRepeatUnit.year:
            step = choice.every * _MONTHS_IN_YEAR
    passed = (after.year - anchor.year) * _MONTHS_IN_YEAR + after.month - anchor.month
    reached = passed // step * step
    day = _month_match(choice, anchor, reached)
    return day if day > after else _month_match(choice, anchor, reached + step)


# Finds the next chosen weekday in a week the rule lands on. Weeks start on Monday and are counted from the
# anchor's own, so "every 2 weeks" keeps to the same weeks whichever weekday was done last.
def _first_weekday_after(choice: RepeatChoice, anchor: date_type, after: date_type) -> date_type:
    first_monday = anchor - timedelta(days=anchor.weekday())
    weeks = (after - first_monday).days // 7
    monday = first_monday + timedelta(weeks=weeks // choice.every * choice.every)
    days = (monday + timedelta(days=weekday - 1) for weekday in choice.weekdays)
    in_this_week = next((day for day in days if day > after), None)
    return in_this_week or monday + timedelta(weeks=choice.every, days=choice.weekdays[0] - 1)


# The day of the pattern in the month that many months after the anchor's: the anchor's day number, or the
# last day of a shorter month; or its weekday, first to fourth, where a fifth is the last of the month.
def _month_match(choice: RepeatChoice, anchor: date_type, months: int) -> date_type:
    first = add_months(anchor.replace(day=1), months)
    if choice.month_by != TaskRepeatMonthBy.weekday:
        return resolve_day_in_month(anchor.day, first.year, first.month)
    offset = (anchor.weekday() - first.weekday()) % 7
    day = first + timedelta(days=offset + (anchor.day - 1) // 7 * 7)
    return day if day.month == first.month else day - timedelta(weeks=1)
