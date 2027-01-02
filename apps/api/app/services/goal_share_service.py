# What the percentage rules of savings goals give: a share of an average month's income, or of what is left of
# it once the month's spending is taken.

from collections.abc import Callable
from datetime import date as date_type
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import share_of
from app.models.savings_goal import SavingsGoalRule
from app.repositories import group_repository, income_repository
from app.repositories.expense_repository import expense_repository
from app.services import exchange_rate_service
from app.utils.dates import add_months
from app.utils.metrics import convert_value

ZERO = Decimal(0)

# How many full months the average is taken from.
MONTHS_AVERAGED = 3

# What one month had, per currency.
_MonthTotals = dict[date_type, dict[str, Decimal]]


# Works out what a percentage rule gives, in a currency. Returns: the amount, and the currencies that have no
# rate and so were left out of it.
GoalShares = Callable[[SavingsGoalRule, Decimal, str], tuple[Decimal, list[str]]]


# Reads what every percentage rule of a user needs, once for all their goals, and returns the function that
# works each one out.
#
# The months averaged are the last three full ones, or as many of them as there have been since the month of the
# first income: a month before it says nothing about what the person earns, while one with no income after it
# does. With no full month yet it is this one up to today. Money in another currency counts at today's rate.
async def load_shares(session: AsyncSession, user_id: int, *, today: date_type) -> GoalShares:
    member_ids = await group_repository.list_active_member_ids(session, user_id)
    this_month = today.replace(day=1)
    first_income = await income_repository.get_first_income_date(session, user_id, member_ids)
    full_months = [add_months(this_month, -back) for back in range(MONTHS_AVERAGED, 0, -1)]
    months = [month for month in full_months if first_income is not None and month >= first_income.replace(day=1)] or [this_month]
    window = {"date_from": months[0], "date_to": today}
    income = _by_month(await income_repository.sum_by_user_daily(session, user_id, member_ids, **window))
    spending = _by_month(await expense_repository.sum_by_user_daily(session, user_id, member_ids, **window))
    rate_map = (await exchange_rate_service.get_user_rate_lookup(session, user_id)).get_rate_map_at(today) or {}

    def total(amounts: dict[str, Decimal], currency: str, skipped: set[str]) -> Decimal:
        converted = {code: convert_value(amount, code, currency, rate_map) for code, amount in amounts.items() if amount}
        skipped.update(code for code, amount in converted.items() if amount is None)
        return sum((amount for amount in converted.values() if amount is not None), ZERO)

    def share(rule: SavingsGoalRule, percent: Decimal, currency: str) -> tuple[Decimal, list[str]]:
        skipped: set[str] = set()
        had = [total(income.get(month, {}), currency, skipped) for month in months]
        if rule == SavingsGoalRule.left_percent:
            # Each month on its own: one that spent more than it earned left nothing, and takes nothing from the others.
            had = [max(ZERO, got - total(spending.get(month, {}), currency, skipped)) for got, month in zip(had, months, strict=True)]
        return share_of(sum(had, ZERO) / len(months), percent), sorted(skipped)

    return share


# Adds daily totals up by month, keyed by its first day, each currency apart.
def _by_month(rows: list[tuple[date_type, str, str, Decimal]]) -> _MonthTotals:
    months: _MonthTotals = {}
    for day, _category, currency, amount in rows:
        month = months.setdefault(day.replace(day=1), {})
        month[currency] = month.get(currency, ZERO) + amount
    return months
