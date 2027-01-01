import calendar
import json
import random
from datetime import date, timedelta
from pathlib import Path

import pytest

from app.domain import RepeatChoice, next_repeat_day
from app.models.task import TaskRepeatFrom, TaskRepeatMonthBy, TaskRepeatUnit

# Which day comes after each time of a repeating task. The expected days are read off a calendar (6 July 2026
# is a Monday), and a second, slow implementation that walks one day at a time checks thousands more.
#
# The cases are in one file because the web works the next day out too, before a task is saved:
# `task-repeat.cross-app.test.ts` there reads the same list.
_CASES = json.loads((Path(__file__).parent / "fixtures" / "task_repeat_days.json").read_text())


# A choice, complete for its unit unless told otherwise.
def _choice(unit: str, every: int = 1, **fields) -> RepeatChoice:
    counted_from = TaskRepeatFrom(fields.pop("counted_from", "due"))
    month_by = fields.pop("month_by", "day" if unit == "month" else None)
    return RepeatChoice(
        **{
            "every": every,
            "unit": TaskRepeatUnit(unit),
            "weekdays": None,
            "month_by": month_by and TaskRepeatMonthBy(month_by),
            "counted_from": counted_from,
            "until": None,
            "times": None,
            **fields,
        }
    )


# The day after the time that stands for `repeat_on`, done on that same day unless told otherwise.
def _next(choice: RepeatChoice, anchor: date, repeat_on: date | None = None, today: date | None = None, remaining: int | None = None) -> date | None:
    repeat_on = repeat_on or anchor
    return next_repeat_day(choice, anchor=anchor, remaining=remaining, repeat_on=repeat_on, today=today or repeat_on)


# The rule of a case as the API takes it, read into a choice. A weekly or monthly one names all its parts.
def _case_choice(rule: dict) -> RepeatChoice:
    fields = {name: value for name, value in rule.items() if name not in ("every", "unit", "from")}
    if "weekdays" in fields:
        fields["weekdays"] = tuple(fields["weekdays"])
    if "until" in fields:
        fields["until"] = date.fromisoformat(fields["until"])
    return _choice(rule["unit"], rule["every"], counted_from=rule["from"], **fields)


@pytest.mark.parametrize("case", _CASES, ids=lambda case: case["name"])
def test_the_next_day_of_every_shared_case(case):
    anchor, stands_on, today = (date.fromisoformat(case[name]) for name in ("anchor_on", "stands_on", "today"))
    day = _next(_case_choice(case["rule"]), anchor, stands_on, today, case.get("remaining"))
    assert (day and day.isoformat()) == case["next_on"]


# A list that lost a kind of rule would leave it unchecked on both sides.
def test_the_shared_cases_cover_every_kind_of_rule():
    kinds = {(case["rule"]["unit"], case["rule"].get("month_by"), case["rule"]["from"]) for case in _CASES}
    planned = {("day", None), ("week", None), ("month", "day"), ("month", "weekday"), ("year", None)}
    assert kinds == {(*kind, "due") for kind in planned} | {(*kind, "done") for kind in planned if kind[1] != "weekday"}
    assert {"until", "times"} <= {name for case in _CASES for name in case["rule"]}


# Whether a day belongs to the pattern, asked of that day alone.
def _belongs(choice: RepeatChoice, anchor: date, day: date) -> bool:
    if choice.unit == TaskRepeatUnit.day:
        return (day - anchor).days % choice.every == 0
    if choice.unit == TaskRepeatUnit.week:
        weeks = (day - timedelta(days=day.isoweekday()) - (anchor - timedelta(days=anchor.isoweekday()))).days // 7
        return weeks % choice.every == 0 and day.isoweekday() in choice.weekdays
    months = (day.year * 12 + day.month) - (anchor.year * 12 + anchor.month)
    if months % (choice.every * (12 if choice.unit == TaskRepeatUnit.year else 1)):
        return False
    if choice.month_by == TaskRepeatMonthBy.weekday:
        same = [w[anchor.weekday()] for w in calendar.monthcalendar(day.year, day.month) if w[anchor.weekday()]]
        place = sum(1 for d in range(1, anchor.day + 1) if anchor.replace(day=d).weekday() == anchor.weekday())
        return day.day == (same[-1] if place == 5 else same[place - 1])
    return day.day == min(anchor.day, calendar.monthrange(day.year, day.month)[1])


def test_it_agrees_with_walking_one_day_at_a_time():
    rng = random.Random(20260706)
    seen = {}
    for _ in range(4000):
        unit = rng.choice(["day", "week", "month", "year"])
        weekdays = tuple(sorted(rng.sample(range(1, 8), rng.randint(1, 7)))) if unit == "week" else None
        month_by = rng.choice(["day", "weekday"]) if unit == "month" else None
        anchor = date(2026, 1, 1) + timedelta(days=rng.randrange(1500))
        if rng.random() < 0.3:
            anchor = anchor.replace(day=calendar.monthrange(anchor.year, anchor.month)[1])
        until = anchor + timedelta(days=rng.randrange(600)) if rng.random() < 0.3 else None
        choice = _choice(unit, rng.randint(1, 3 if unit == "year" else 14), weekdays=weekdays, month_by=month_by, until=until)
        # The first time stands for the anchor, whether or not the pattern would reach it; later ones for a day of it.
        repeat_on = anchor + timedelta(days=rng.randrange(500))
        while repeat_on != anchor and not _belongs(choice, anchor, repeat_on):
            repeat_on -= timedelta(days=1)
        today = anchor + timedelta(days=rng.randrange(-20, 500))

        expected = max(repeat_on, today) + timedelta(days=1)
        while not _belongs(choice, anchor, expected):
            expected += timedelta(days=1)
        if until is not None and expected > until:
            expected = None

        assert _next(choice, anchor, repeat_on, today) == expected, (choice, anchor, repeat_on, today)
        seen[unit, month_by, expected is None] = seen.get((unit, month_by, expected is None), 0) + 1
    # Every kind of rule was asked for both a next day and an end.
    assert len(seen) == 10 and min(seen.values()) > 50, seen
