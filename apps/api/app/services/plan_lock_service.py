# The one place a recurring plan's row (payment obligation, subscription, installment) is locked before it
# is changed. Three kinds of writer move the same row: an edit of the plan, an expense linked to it (Mark
# Paid included), and the scheduler. Each of them reads the row, decides, and writes it back, so without
# the lock the second one decides from what the first has already replaced.
#
# ▸ The row-lock order. Every path that changes a plan takes its locks in this order, which is what keeps
# any two of them from waiting on each other:
#
#   1. the USER, then the ACCOUNTS — held against deletion only (FOR KEY SHARE);
#   2. the PLANS — obligations, subscriptions, installments, each in id order (FOR NO KEY UPDATE);
#   3. the EXPENSE being edited or deleted (FOR UPDATE);
#   4. whatever the write itself touches: new expenses, then the card statements it flags as out of date,
#      once per transaction, by card, currency and period (card_reconciliation_service.mark_stale_for_buckets).
#
# Step 1 takes nothing the write would not take anyway through its foreign keys, only earlier. Deleting a
# user or an account locks that row and then, by the cascade, its plans and expenses; a writer that held
# the plan and reached for the account only at its insert would deadlock with it. Deleting a plan locks the
# plan and then unlinks its expenses, which is steps 2 and 3 in the same order. Credit cards are left out:
# a card that any plan or expense uses cannot be deleted.
#
# The scheduler charges subscriptions and then installments in one transaction, and goes through steps 1 and
# 2 once for both before it writes anything. Taking them per kind would reach for an installment while
# holding the card statement a subscription's charge has just flagged, which a payment of that installment
# wants next, and for a second account after a higher one, which a transfer locks in id order. The accounts
# are the ones the plans named when the tick scanned them: one a plan was moved to in the moment before its
# lock is only taken at the insert.

from collections.abc import Iterable

from sqlalchemy.ext.asyncio import AsyncSession

from app.repositories import (
    account_repository,
    installment_repository,
    payment_obligation_repository,
    subscription_repository,
    user_repository,
)


# Steps 1 and 2 for ONE user's plans: after this the plans the session holds are the stored ones, and stay
# so until the transaction ends. Ids of None are skipped, so a caller passes its optional links as they are,
# and with no plan named nothing is locked. An id that is missing or somebody else's locks nothing: the
# caller's own lookup is what answers not found.
async def lock_plans(
    session: AsyncSession,
    user_id: int,
    *,
    obligation_ids: Iterable[int | None] = (),
    subscription_ids: Iterable[int | None] = (),
    installment_ids: Iterable[int | None] = (),
    account_ids: Iterable[int | None] = (),
) -> None:
    obligations, subscriptions, installments, accounts = (
        [i for i in ids if i is not None] for ids in (obligation_ids, subscription_ids, installment_ids, account_ids)
    )
    if not (obligations or subscriptions or installments):
        return
    await hold_parents(session, [user_id], accounts)
    if obligations:
        await payment_obligation_repository.lock_by_ids(session, obligations, user_id=user_id)
    if subscriptions:
        await subscription_repository.lock_by_ids(session, subscriptions, user_id=user_id)
    if installments:
        await installment_repository.lock_by_ids(session, installments, user_id=user_id)


# Step 1 on its own, for the scheduler, which locks many users' plans at once.
async def hold_parents(session: AsyncSession, user_ids: Iterable[int], account_ids: Iterable[int | None]) -> None:
    await user_repository.lock_against_deletion(session, user_ids)
    accounts = [i for i in account_ids if i is not None]
    if accounts:
        await account_repository.lock_against_deletion(session, accounts)
