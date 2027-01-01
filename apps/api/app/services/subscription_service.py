from datetime import date as date_type
from datetime import datetime
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import (
    AdvanceResult,
    CycleAdvanceDecision,
    NotFoundError,
    PaymentMethod,
    PaymentPairingError,
    ReverseResult,
    closest_subscription_cycle,
    ensure_not_edited_since,
    subscription_link_advanced_cursor,
)
from app.models.subscription import Subscription
from app.models.user import User
from app.repositories import credit_card_repository, subscription_repository
from app.repositories.utils import read_back
from app.schemas.subscription import SubscriptionResponse
from app.services import account_service, exchange_rate_service, plan_lock_service
from app.utils.dates import advance_by_cycle, step_back_by_cycle
from app.utils.metrics import RateLookup, convert_optional
from app.utils.pagination import MAX_LIST_ROWS


# Maps a subscription to its response, converting the amount at today's rate when a display
# currency is requested (plans are current-state rows, not historical events).
def _to_response(
    subscription: Subscription,
    currency: str | None,
    lookup: RateLookup | None,
    today: date_type,
) -> SubscriptionResponse:
    resp = SubscriptionResponse.model_validate(subscription)
    resp.converted_amount = convert_optional(subscription.amount, subscription.currency, currency, lookup, today)
    return resp


# List subscriptions for a user with optional search, sorting, archive filtering, and conversion.
# `include_ids` lets callers widen an active-only listing with specific archived plans
# so the expense edit dialog can still render the plan name of a since-archived link.
async def list_subscriptions(
    session: AsyncSession,
    user: User,
    *,
    search: str | None = None,
    sort_by: str | None = None,
    sort_order: str = "asc",
    active_only: bool = True,
    include_ids: list[int] | None = None,
    currency: str | None = None,
) -> list[SubscriptionResponse]:
    subscriptions = await subscription_repository.list_by_user(
        session,
        user.id,
        search=search,
        sort_by=sort_by,
        sort_order=sort_order,
        active_only=active_only,
        include_ids=include_ids,
        limit=MAX_LIST_ROWS,
    )
    lookup = await exchange_rate_service.get_user_rate_lookup(session, user.id) if currency else None
    # Rate anchor for the converted_* display fields: deliberately server-date, not the user's local
    # today. It only selects which daily FX map values a current-state amount; rates are never
    # future-dated, so server-date always bisects to the freshest stored rate, whereas a user-local
    # anchor (for a user behind UTC) could only pick a staler one. Not a period boundary.
    today = date_type.today()
    return [_to_response(s, currency, lookup, today) for s in subscriptions]


# Get a single subscription by id. Raises NotFoundError if not found.
async def get_subscription(session: AsyncSession, subscription_id: int, user: User) -> Subscription:
    subscription = await subscription_repository.get_by_id(session, subscription_id, user.id)
    if subscription is None:
        raise NotFoundError("Subscription not found.")
    return subscription


# Get a single subscription as its response schema, converted when a display currency is requested.
async def get_subscription_response(
    session: AsyncSession,
    subscription_id: int,
    user: User,
    *,
    currency: str | None = None,
) -> SubscriptionResponse:
    subscription = await get_subscription(session, subscription_id, user)
    lookup = await exchange_rate_service.get_user_rate_lookup(session, user.id) if currency else None
    # Rate anchor for the converted_* display fields: deliberately server-date, not the user's local
    # today. It only selects which daily FX map values a current-state amount; rates are never
    # future-dated, so server-date always bisects to the freshest stored rate, whereas a user-local
    # anchor (for a user behind UTC) could only pick a staler one. Not a period boundary.
    today = date_type.today()
    return _to_response(subscription, currency, lookup, today)


# Create a new subscription.
# anchor_day is auto-derived from next_billing_date so the scheduler can preserve
# the user's intended day-of-month across short-month clamps.
async def create_subscription(
    session: AsyncSession,
    user: User,
    *,
    name: str,
    amount: Decimal,
    currency: str,
    billing_cycle: str,
    next_billing_date: date_type,
    payment_method: str | None = None,
    credit_card_id: int | None = None,
    default_account_id: int | None = None,
) -> Subscription:
    # SEC-4: a plan must not reference another user's card (FK bypasses RLS).
    if credit_card_id is not None and await credit_card_repository.get_by_id(session, credit_card_id, user.id) is None:
        raise NotFoundError("Credit card not found")
    # The default funding account must be owned and match the plan's currency — the scheduler links it
    # onto every emitted charge, and every account-linked row must be in that account's currency.
    await account_service.validate_account_link(session, user, default_account_id, currency)
    subscription = Subscription(
        user_id=user.id,
        name=name,
        amount=amount,
        currency=currency,
        billing_cycle=billing_cycle,
        next_billing_date=next_billing_date,
        anchor_day=next_billing_date.day,
        payment_method=payment_method,
        credit_card_id=credit_card_id,
        default_account_id=default_account_id,
    )
    subscription = await subscription_repository.create(session, subscription)
    await session.commit()
    return subscription


# Update an existing subscription. Only provided fields are changed.
# When next_billing_date is updated, anchor_day re-syncs to its day-of-month —
# the user is implicitly redeclaring their billing day.
#
# The row is locked first. `expected_updated_at` is the version the edit started from: when the plan has
# changed since (another tab, a linked expense, the scheduler), EditConflictError (409) is raised and nothing is saved.
# Without it only the fields sent are written, whatever changed around them.
async def update_subscription(
    session: AsyncSession,
    subscription_id: int,
    user: User,
    *,
    expected_updated_at: datetime | None = None,
    **fields: object,
) -> Subscription:
    await plan_lock_service.lock_plans(session, user.id, subscription_ids=[subscription_id], account_ids=[fields.get("default_account_id")])
    subscription = await get_subscription(session, subscription_id, user)
    ensure_not_edited_since(subscription.updated_at, expected_updated_at)
    # Effective payment pairing after the merge + SEC-4 ownership on a newly-set card.
    new_card_id = fields.get("credit_card_id", subscription.credit_card_id)
    new_method = fields.get("payment_method", subscription.payment_method)
    if new_card_id is not None and new_method != PaymentMethod.credit_card:
        raise PaymentPairingError()
    if new_card_id is not None and new_card_id != subscription.credit_card_id:
        if await credit_card_repository.get_by_id(session, new_card_id, user.id) is None:
            raise NotFoundError("Credit card not found")
    # Effective default funding account after the merge: a card-paid plan never draws an account (its
    # cash leg lands at the card settlement), and the account must still match the effective currency —
    # so switching the plan to a card, or to another currency, is refused rather than left inconsistent.
    await account_service.validate_effective_default_link(
        session,
        user,
        fields=fields,
        stored_account_id=subscription.default_account_id,
        stored_currency=subscription.currency,
        effective_method=new_method,
    )
    for key, value in fields.items():
        setattr(subscription, key, value)
    if "next_billing_date" in fields and fields["next_billing_date"] is not None:
        subscription.anchor_day = subscription.next_billing_date.day
    await subscription_repository.save(session, subscription)
    await read_back(session, subscription)
    await session.commit()
    return subscription


# Delete a subscription.
async def delete_subscription(session: AsyncSession, subscription_id: int, user: User) -> None:
    subscription = await get_subscription(session, subscription_id, user)
    await subscription_repository.delete(session, subscription)
    await session.commit()


# Pure helper: decides whether a manual entry on `entry_date` should advance the
# subscription's `next_billing_date` cursor (Phase 3, follow-up 3b, revised by Item 9).
# Per Option C the advance fires ONLY when the matched cycle equals the current cursor
# (`closest == next_billing_date`). When the matched cycle is ahead (pre-pay / mis-click)
# the link is saved but the cursor stays put — the scheduler's back-fill loop + the
# partial UNIQUE INDEX dedup catch up naturally, so intermediate cycles still get
# expense rows instead of being silently skipped. `multi_jump` surfaces that case so
# Item 7's cursor-advance toast can compose the right copy.
def compute_subscription_advance_for_manual_entry(subscription: Subscription, entry_date: date_type) -> CycleAdvanceDecision:
    closest = closest_subscription_cycle(
        subscription.next_billing_date,
        subscription.billing_cycle,
        entry_date,
        anchor_day=subscription.anchor_day,
    )
    distance_days = abs((entry_date - closest).days)
    return CycleAdvanceDecision(
        would_advance=closest == subscription.next_billing_date,
        distance_days=distance_days,
        next_expected_date=closest,
        multi_jump=closest > subscription.next_billing_date,
    )


# Advances `next_billing_date` past the cycle matched by a manual expense entry.
# Caller commits — this stages the change inside the expense-create transaction so the
# advance is atomic with the linked expense insert. Returns an AdvanceResult when the
# cursor moved (Phase 3, follow-up Item 7) so the expense create response can carry
# enough context for the frontend toast; None when no advance fired (matched cycle ahead
# of or behind the cursor — multi-jump / back-dated — or the subscription can't be found
# / doesn't belong to the user). Per the 3b plan: at most one advance per save event.
async def advance_for_manual_entry(session: AsyncSession, subscription_id: int, user: User, entry_date: date_type) -> AdvanceResult | None:
    subscription = await subscription_repository.get_by_id(session, subscription_id, user.id)
    if subscription is None:
        return None
    decision = compute_subscription_advance_for_manual_entry(subscription, entry_date)
    if not decision.would_advance:
        return None
    previous = subscription.next_billing_date
    subscription.next_billing_date = advance_by_cycle(
        decision.next_expected_date,
        subscription.billing_cycle,
        anchor_day=subscription.anchor_day,
    )
    await subscription_repository.save(session, subscription)
    return AdvanceResult(
        plan_type="subscription",
        plan_id=subscription.id,
        plan_name=subscription.name,
        previous_cursor=previous.isoformat(),
        new_cursor=subscription.next_billing_date.isoformat(),
    )


# Walks `next_billing_date` back by one billing cycle when the deleted / unlinked expense
# is the one whose advance moved the cursor there — recomputed from the expense's date via
# the same closest-cycle match the create path uses (Phase 3, follow-up Item 10, hardened
# by the audit's reverse-only-if-advanced fix). Historical back-links and multi-jump
# pre-pays never advanced the cursor, so deleting them is a no-op: no scheduler re-emit of
# an already-paid cycle, no wrong unpaid badge. Caller commits. Returns a ReverseResult
# with the cursor delta for Item 7's toast; None when nothing was reversed or the
# subscription can't be found / doesn't belong to the user.
async def reverse_for_unlink(session: AsyncSession, subscription_id: int, user: User, entry_date: date_type) -> ReverseResult | None:
    subscription = await subscription_repository.get_by_id(session, subscription_id, user.id)
    if subscription is None:
        return None
    if not subscription_link_advanced_cursor(
        subscription.next_billing_date,
        subscription.billing_cycle,
        entry_date,
        anchor_day=subscription.anchor_day,
    ):
        return None
    previous = subscription.next_billing_date
    subscription.next_billing_date = step_back_by_cycle(
        subscription.next_billing_date,
        subscription.billing_cycle,
        anchor_day=subscription.anchor_day,
    )
    await subscription_repository.save(session, subscription)
    return ReverseResult(
        plan_type="subscription",
        plan_id=subscription.id,
        plan_name=subscription.name,
        previous_cursor=previous.isoformat(),
        new_cursor=subscription.next_billing_date.isoformat(),
    )
