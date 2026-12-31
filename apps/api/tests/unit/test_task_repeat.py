import calendar
import random
from datetime import date, timedelta

import pytest

from app.domain import RepeatChoice, next_repeat_day
from app.models.task import TaskRepeatFrom, TaskRepeatMonthBy, TaskRepeatUnit

# Which day comes after each time of a repeating task. The expected days are read off a calendar (6 July 2026
# is a Monday), and a second, slow implementation that walks one day at a time checks thousands more.

_MON = date(2026, 7, 6)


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


class TestEverySoManyDays:
    @pytest.mark.parametrize(
        ("every", "repeat_on", "today", "expected"),
        [
            (1, date(2026, 7, 6), date(2026, 7, 6), date(2026, 7, 7)),
            (3, date(2026, 7, 6), date(2026, 7, 6), date(2026, 7, 9)),
            (3, date(2026, 7, 6), date(2026, 7, 13), date(2026, 7, 15)),
            (3, date(2026, 7, 6), date(2026, 7, 12), date(2026, 7, 15)),
            (3, date(2026, 7, 9), date(2026, 7, 7), date(2026, 7, 12)),
            (3, date(2026, 7, 9), date(2026, 7, 10), date(2026, 7, 12)),
            (999, date(2026, 7, 6), date(2026, 7, 6), date(2029, 3, 31)),
        ],
        ids=["daily", "every 3", "a week late", "late, on a day of the pattern", "done early", "a day late", "the longest step"],
    )
    def test_next(self, every, repeat_on, today, expected):
        assert _next(_choice("day", every), _MON, repeat_on, today) == expected


class TestWeekdays:
    @pytest.mark.parametrize(
        ("every", "weekdays", "anchor", "repeat_on", "today", "expected"),
        [
            (1, (1, 3, 5), _MON, date(2026, 7, 6), None, date(2026, 7, 8)),
            (1, (1, 3, 5), _MON, date(2026, 7, 10), None, date(2026, 7, 13)),
            (1, (1, 2, 3, 4, 5), _MON, date(2026, 7, 10), date(2026, 7, 11), date(2026, 7, 13)),
            (1, (1,), date(2026, 7, 7), date(2026, 7, 7), None, date(2026, 7, 13)),
            # The rule lands on the weeks of 6 July, 20 July and 3 August, whichever weekday it starts on.
            (2, (1, 4), date(2026, 7, 8), date(2026, 7, 8), None, date(2026, 7, 9)),
            (2, (1, 4), date(2026, 7, 8), date(2026, 7, 9), None, date(2026, 7, 20)),
            (2, (1, 4), date(2026, 7, 8), date(2026, 7, 9), date(2026, 7, 14), date(2026, 7, 20)),
            (2, (1, 4), date(2026, 7, 8), date(2026, 7, 9), date(2026, 7, 23), date(2026, 8, 3)),
            # Sunday closes its week: the next one is two weeks on, not the day after tomorrow's Monday.
            (2, (7,), date(2026, 7, 12), date(2026, 7, 12), None, date(2026, 7, 26)),
            (1, (1,), date(2026, 7, 13), date(2026, 7, 13), date(2026, 7, 10), date(2026, 7, 20)),
            (1, (1,), _MON, date(2026, 7, 13), date(2026, 7, 10), date(2026, 7, 20)),
            (1, (1,), _MON, date(2026, 7, 13), date(2026, 7, 15), date(2026, 7, 20)),
        ],
        ids=[
            "later this week",
            "over the weekend",
            "weekdays, done on a Saturday",
            "first day not one of them",
            "every 2, same week",
            "every 2, skips a week",
            "every 2, late in the week between",
            "every 2, late past a whole cycle",
            "every 2, Sundays",
            "the first time, done the Friday before",
            "a later one, done the Friday before",
            "done the Wednesday after",
        ],
    )
    def test_next(self, every, weekdays, anchor, repeat_on, today, expected):
        assert _next(_choice("week", every, weekdays=weekdays), anchor, repeat_on, today) == expected


class TestMonths:
    def test_a_month_end_never_drifts(self):
        days, day = [], date(2026, 1, 31)
        for _ in range(5):
            day = _next(_choice("month"), date(2026, 1, 31), day)
            days.append(day)
        assert days == [date(2026, 2, 28), date(2026, 3, 31), date(2026, 4, 30), date(2026, 5, 31), date(2026, 6, 30)]

    @pytest.mark.parametrize(
        ("every", "anchor", "repeat_on", "today", "expected"),
        [
            (1, date(2026, 1, 31), date(2028, 1, 31), None, date(2028, 2, 29)),
            (3, date(2026, 11, 30), date(2026, 11, 30), None, date(2027, 2, 28)),
            (3, date(2026, 11, 30), date(2027, 2, 28), None, date(2027, 5, 30)),
            (3, date(2026, 11, 30), date(2026, 11, 30), date(2027, 3, 1), date(2027, 5, 30)),
            (1, date(2026, 7, 15), date(2026, 7, 15), date(2026, 8, 14), date(2026, 8, 15)),
            (1, date(2026, 7, 15), date(2026, 7, 15), date(2026, 8, 15), date(2026, 9, 15)),
        ],
        ids=["29 February", "every 3, into February", "every 3, out of it", "every 3, late", "the day before", "late, on the day itself"],
    )
    def test_by_day_number(self, every, anchor, repeat_on, today, expected):
        assert _next(_choice("month", every), anchor, repeat_on, today) == expected

    @pytest.mark.parametrize(
        ("every", "anchor", "repeat_on", "expected"),
        [
            (1, _MON, _MON, date(2026, 8, 3)),
            (1, _MON, date(2026, 8, 3), date(2026, 9, 7)),
            (1, date(2026, 7, 23), date(2026, 7, 23), date(2026, 8, 27)),
            # The fourth Thursday stays the fourth in October 2026, which has five.
            (1, date(2026, 7, 23), date(2026, 9, 24), date(2026, 10, 22)),
            (1, date(2026, 7, 31), date(2026, 7, 31), date(2026, 8, 28)),
            (1, date(2026, 7, 31), date(2026, 8, 28), date(2026, 9, 25)),
            (1, date(2026, 7, 31), date(2026, 9, 25), date(2026, 10, 30)),
            (2, _MON, _MON, date(2026, 9, 7)),
        ],
        ids=[
            "first Monday",
            "and again",
            "fourth Thursday",
            "fourth of five",
            "fifth Friday is the last",
            "still the last",
            "a fifth again",
            "every 2",
        ],
    )
    def test_by_weekday(self, every, anchor, repeat_on, expected):
        assert _next(_choice("month", every, month_by="weekday"), anchor, repeat_on) == expected


class TestYears:
    @pytest.mark.parametrize(
        ("every", "anchor", "repeat_on", "today", "expected"),
        [
            (1, _MON, _MON, None, date(2027, 7, 6)),
            (2, _MON, _MON, date(2027, 7, 6), date(2028, 7, 6)),
            (1, date(2028, 2, 29), date(2028, 2, 29), None, date(2029, 2, 28)),
            (1, date(2028, 2, 29), date(2031, 2, 28), None, date(2032, 2, 29)),
        ],
        ids=["yearly", "every 2, a year late", "29 February in a common year", "and back in a leap one"],
    )
    def test_next(self, every, anchor, repeat_on, today, expected):
        assert _next(_choice("year", every), anchor, repeat_on, today) == expected


class TestCountedFromTheDayItWasDone:
    @pytest.mark.parametrize(
        ("unit", "every", "today", "expected"),
        [
            ("day", 10, date(2026, 7, 25), date(2026, 8, 4)),
            ("week", 3, date(2026, 7, 22), date(2026, 8, 12)),
            ("week", 1, date(2026, 7, 6), date(2026, 7, 13)),
            ("month", 1, date(2027, 1, 31), date(2027, 2, 28)),
            ("year", 1, date(2028, 2, 29), date(2029, 2, 28)),
        ],
        ids=["days", "weeks", "done early", "months", "years"],
    )
    def test_neither_the_plan_nor_the_first_day_counts(self, unit, every, today, expected):
        choice = _choice(unit, every, counted_from="done")
        assert _next(choice, date(2026, 7, 1), date(2026, 7, 20), today) == expected


class TestTheEnd:
    @pytest.mark.parametrize("counted_from", ["due", "done"])
    @pytest.mark.parametrize(("today", "expected"), [(date(2026, 7, 7), date(2026, 7, 8)), (date(2026, 7, 8), None), (date(2026, 9, 1), None)])
    def test_the_last_day_is_included(self, counted_from, today, expected):
        choice = _choice("day", until=date(2026, 7, 8), counted_from=counted_from)
        assert _next(choice, _MON, date(2026, 7, 7), today) == expected

    @pytest.mark.parametrize("counted_from", ["due", "done"])
    @pytest.mark.parametrize(("remaining", "expected"), [(3, date(2026, 7, 7)), (2, date(2026, 7, 7)), (1, None)])
    def test_the_last_of_so_many_times(self, counted_from, remaining, expected):
        assert _next(_choice("day", times=3, counted_from=counted_from), _MON, remaining=remaining) == expected

    @pytest.mark.parametrize("counted_from", ["due", "done"])
    @pytest.mark.parametrize("unit", ["day", "week", "month", "year"])
    def test_there_is_no_day_past_the_last_a_date_can_hold(self, unit, counted_from):
        weekdays = (1,) if unit == "week" and counted_from == "due" else None
        assert _next(_choice(unit, 999, weekdays=weekdays, counted_from=counted_from), date(9999, 12, 31)) is None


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
