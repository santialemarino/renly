from datetime import date as date_type

from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.models.payment_obligation import PaymentObligation
from app.repositories.utils import apply_listing_filters, chunked
from app.utils.pagination import apply_limit, capped

_SORT_COLUMNS = {
    "name": PaymentObligation.name,
    "amount": PaymentObligation.amount,
    "currency": PaymentObligation.currency,
    "next_due_date": PaymentObligation.next_due_date,
    "recurrence": PaymentObligation.recurrence,
    "category": PaymentObligation.category,
}


# List payment obligations for a user with optional search, sorting, and active filtering.
# `include_ids` (only honoured when `active_only=True`) widens the active filter so
# the listed archived obligations pointed to by include_ids are still returned — used
# by the expense form's edit dialog so a row linked to a since-archived obligation can
# still render the plan name in the linked-FK dropdown (Phase 3 audit-round-3 follow-up).
async def list_by_user(
    session: AsyncSession,
    user_id: int,
    *,
    search: str | None = None,
    sort_by: str | None = None,
    sort_order: str = "asc",
    active_only: bool = True,
    include_ids: list[int] | None = None,
    limit: int | None = None,
) -> list[PaymentObligation]:
    stmt = apply_listing_filters(
        select(PaymentObligation),
        PaymentObligation,
        user_id,
        search=search,
        sort_by=sort_by,
        sort_order=sort_order,
        active_only=active_only,
        include_ids=include_ids,
        sort_columns=_SORT_COLUMNS,
        default_order=PaymentObligation.next_due_date,
    )
    result = await session.execute(apply_limit(stmt, limit))
    return capped(list(result.scalars().all()), limit, "payment obligations")


# List every active payment obligation (cluster-wide) whose next_due_date is at or before `cutoff`
# (inclusive). Powers the hourly upcoming-bill reminder: the date bound prunes in SQL instead of loading
# every active obligation into Python each tick. Mirrors subscription_repository.list_active_due.
async def list_active_due(session: AsyncSession, cutoff: date_type) -> list[PaymentObligation]:
    result = await session.execute(
        select(PaymentObligation).where(
            PaymentObligation.is_active.is_(True),
            PaymentObligation.next_due_date <= cutoff,
        )
    )
    return list(result.scalars().all())


# Get a single payment obligation by id and user_id.
async def get_by_id(session: AsyncSession, obligation_id: int, user_id: int) -> PaymentObligation | None:
    result = await session.execute(select(PaymentObligation).where(PaymentObligation.id == obligation_id, PaymentObligation.user_id == user_id))
    return result.scalar_one_or_none()


# Locks payment obligations for the rest of the transaction, in id order so two callers locking overlapping sets
# cannot deadlock against each other, and re-reads them into whatever copies the session already holds.
# Called only through plan_lock_service, which keeps the order with every other row. `user_id` scopes the
# lock to one owner; the scheduler, which works across users, leaves it out.
#
# FOR NO KEY UPDATE (`key_share=True`), the lock an UPDATE of the row takes anyway: an insert that merely
# references the plan does not wait for it.
async def lock_by_ids(session: AsyncSession, obligation_ids: list[int], *, user_id: int | None = None) -> list[PaymentObligation]:
    locked: list[PaymentObligation] = []
    for ids in chunked(obligation_ids):
        stmt = select(PaymentObligation).where(PaymentObligation.id.in_(ids)).order_by(PaymentObligation.id)
        if user_id is not None:
            stmt = stmt.where(PaymentObligation.user_id == user_id)
        result = await session.execute(stmt.with_for_update(key_share=True).execution_options(populate_existing=True))
        locked.extend(result.scalars().all())
    return locked


# Insert a new payment obligation.
async def create(session: AsyncSession, obligation: PaymentObligation) -> PaymentObligation:
    session.add(obligation)
    await session.flush()
    return obligation


# Stage a payment obligation for update (caller commits).
async def save(session: AsyncSession, obligation: PaymentObligation) -> None:
    session.add(obligation)


# Delete a payment obligation.
async def delete(session: AsyncSession, obligation: PaymentObligation) -> None:
    await session.delete(obligation)


# Count payment obligations linked to each credit card. Returns {card_id: count}.
async def count_by_credit_card_ids(session: AsyncSession, credit_card_ids: list[int], user_id: int) -> dict[int, int]:
    if not credit_card_ids:
        return {}
    result = await session.execute(
        select(PaymentObligation.credit_card_id, func.count())
        .where(
            PaymentObligation.credit_card_id.in_(credit_card_ids),
            PaymentObligation.user_id == user_id,
        )
        .group_by(PaymentObligation.credit_card_id)
    )
    return {row[0]: int(row[1]) for row in result.all()}


# Counts the payment obligations naming this account as their default funding account. Backs the currency lock:
# a default whose currency stops matching silently stops applying, so the change is refused instead.
async def count_by_default_account(session: AsyncSession, account_id: int, user_id: int) -> int:
    result = await session.execute(
        select(func.count()).where(
            PaymentObligation.default_account_id == account_id,
            PaymentObligation.user_id == user_id,
        )
    )
    return result.scalar_one()


# Namespace to call repository functions (e.g. payment_obligation_repository.list_by_user).
class PaymentObligationRepository:
    list_by_user = staticmethod(list_by_user)
    list_active_due = staticmethod(list_active_due)
    get_by_id = staticmethod(get_by_id)
    lock_by_ids = staticmethod(lock_by_ids)
    create = staticmethod(create)
    save = staticmethod(save)
    delete = staticmethod(delete)
    count_by_credit_card_ids = staticmethod(count_by_credit_card_ids)
    count_by_default_account = staticmethod(count_by_default_account)


# Singleton used by services to access payment obligation persistence.
payment_obligation_repository = PaymentObligationRepository()
