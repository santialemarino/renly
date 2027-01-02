# The money a person has that no savings goal has, one figure per currency. Nothing is converted to work it
# out: dollars can't pay for a goal in pesos.
#
# Every part is read where the dashboard reads it, and two of them count less than net worth does: an archived
# account's money is not there to be set aside, and what a group or a card owes the person is not cash yet.

from datetime import date as date_type
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import FreeMoney
from app.models.user import User
from app.repositories import account_repository, credit_card_repository, goal_movement_repository
from app.schemas.savings_goal import FreeMoneyListResponse, FreeMoneyResponse
from app.services import account_service, credit_card_service, exchange_rate_service, pot_service, settings_service, shared_worth_service
from app.utils.metrics import RateLookup, convert_optional

ZERO = Decimal(0)


# The user's free money, by currency code. A currency is there when they have an active account in it, private
# or shared, or when any part of its figure is not 0. `lookup` is the request's own, when it built one.
async def get_free_money(session: AsyncSession, user_id: int, *, today: date_type, lookup: RateLookup | None = None) -> list[FreeMoney]:
    context = await shared_worth_service.load_context(session, user_id, lookup=lookup)
    cash = await _own_cash(session, user_id)
    for currency, mine in (await pot_service.get_member_cash(session, context.pots, as_of_date=today)).items():
        cash[currency] = cash.get(currency, ZERO) + mine
    card_debt = await _card_debt(session, user_id)
    owed = shared_worth_service.owed_to_groups(context)
    set_aside = await goal_movement_repository.sum_by_currency(session, user_id)
    lowered_by = {currency for part in (card_debt, owed, set_aside) for currency, amount in part.items() if amount}
    return [
        FreeMoney(
            currency=currency,
            cash=cash.get(currency, ZERO),
            card_debt=card_debt.get(currency, ZERO),
            owed_to_groups=owed.get(currency, ZERO),
            set_aside=set_aside.get(currency, ZERO),
        )
        for currency in sorted(set(cash) | lowered_by)
    ]


# The user's free money in every currency and, when a display currency is asked for, what it all comes to in it
# at today's rates. That total is only to be shown: one currency's money never covers another's.
async def list_free_money(session: AsyncSession, user: User, *, currency: str | None) -> FreeMoneyListResponse:
    lookup = await exchange_rate_service.get_user_rate_lookup(session, user.id) if currency else None
    today = await settings_service.get_user_today(session, user.id)
    rows = await get_free_money(session, user.id, today=today, lookup=lookup)
    converted = {row.currency: convert_optional(row.free, row.currency, currency, lookup, today) for row in rows if currency and row.free}
    return FreeMoneyListResponse(
        items=[to_response(row) for row in rows],
        currency=currency,
        converted_free=sum((amount for amount in converted.values() if amount is not None), ZERO) if currency else None,
        skipped_currencies=[code for code, amount in converted.items() if amount is None],
    )


# Builds the response of one currency.
def to_response(money: FreeMoney) -> FreeMoneyResponse:
    return FreeMoneyResponse.model_validate(money)


# What the user's own active accounts hold, per currency. One that is overdrawn lowers it.
async def _own_cash(session: AsyncSession, user_id: int) -> dict[str, Decimal]:
    accounts = await account_repository.list_by_user(session, user_id, active_only=True)
    balances = await account_service.get_account_balances(session, accounts, user_id)
    cash: dict[str, Decimal] = {}
    for account in accounts:
        cash[account.currency] = cash.get(account.currency, ZERO) + balances[account.id]
    return cash


# What the user owes on their cards, per currency. Each card's balance in each currency counts alone, so credit
# on one never pays for another. Archived cards count: archiving one doesn't pay it.
async def _card_debt(session: AsyncSession, user_id: int) -> dict[str, Decimal]:
    cards = await credit_card_repository.list_by_user(session, user_id, active_only=False)
    balances = await credit_card_service.get_card_balances(session, [card.id for card in cards], {card.id: card.currency for card in cards}, user_id)
    debt: dict[str, Decimal] = {}
    for bucket in (bucket for buckets in balances.values() for bucket in buckets):
        debt[bucket.currency] = debt.get(bucket.currency, ZERO) + max(ZERO, bucket.balance)
    return debt
