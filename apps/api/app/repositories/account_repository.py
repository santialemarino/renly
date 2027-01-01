from collections.abc import Iterable

from sqlalchemy import or_
from sqlalchemy import update as sa_update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.domain.list_scope import ListScope
from app.models.account import Account
from app.models.account_reconciliation import AccountReconciliation
from app.models.transfer import Transfer
from app.repositories.utils import apply_sort, chunked, scope_filter
from app.utils.pagination import apply_limit, capped

_SORT_COLUMNS = {
    "name": Account.name,
    "type": Account.type,
    "currency": Account.currency,
    "opening_date": Account.opening_date,
}


# List accounts for a user with optional search, sorting, archive and scope filtering.
#
# The order is SCOPE-MAJOR (`pot_id` NULLS FIRST) with the caller's chosen sort applied within each
# scope, so the sections a grouped list draws stay contiguous — the same shape the investments list
# takes. No page tie-break is needed on top of it, unlike that list: this one is UNPAGINATED, so no row
# has to stay on a stable page.
#
# It no longer routes through apply_listing_filters, and that is the point: that helper hardcodes the
# owner match, which is exactly the predicate a dual-scope list has to replace. Its other four callers
# are entities with no `pot_id` column at all, so widening it would have offered them a scope argument
# describing a column they do not have.
#
# `private` is the default and every existing caller relies on it: seven other pages read this list as
# a PICKER of the caller's own accounts, and the group hub's own comment says so in as many words
# ("getAccounts is the caller's OWN accounts, and that is the whole point"). Grouped-by-default is a
# property of the LIST PAGE, which asks for it.
async def list_by_user(
    session: AsyncSession,
    user_id: int,
    pot_ids: list[int] | None = None,
    *,
    scope: ListScope = ListScope.private,
    search: str | None = None,
    sort_by: str | None = None,
    sort_order: str = "asc",
    active_only: bool = True,
    limit: int | None = None,
) -> list[Account]:
    stmt = select(Account).where(scope_filter(Account, user_id, pot_ids or [], scope))
    if active_only:
        stmt = stmt.where(Account.is_active.is_(True))
    if search:
        stmt = stmt.where(Account.name.ilike(f"%{search}%"))
    stmt = apply_sort(
        stmt.order_by(Account.pot_id.nulls_first()),
        sort_by,
        sort_order,
        sort_columns=_SORT_COLUMNS,
        default_order=Account.name,
    )
    result = await session.execute(apply_limit(stmt, limit))
    return capped(list(result.scalars().all()), limit, "accounts")


# The ids of every account a set of pots holds, locked, so the rows read cannot leave or change before the
# move (rows inserted into the pots meanwhile are not blocked). The lock also conflicts with the key lock
# a concurrent reconciliation or transfer insert takes on its parent, so such an insert waits and lands after the move.
# Ordered by id so two callers take the locks in the same order.
async def list_ids_by_pots_for_update(session: AsyncSession, pot_ids: list[int]) -> list[int]:
    if not pot_ids:
        return []
    result = await session.execute(select(Account.id).where(Account.pot_id.in_(pot_ids)).order_by(Account.id).with_for_update())
    return list(result.scalars().all())


# Get a single account by id and user_id.
async def get_by_id(session: AsyncSession, account_id: int, user_id: int) -> Account | None:
    result = await session.execute(select(Account).where(Account.id == account_id, Account.user_id == user_id))
    return result.scalar_one_or_none()


# Get a single account by id WITHOUT pre-filtering by owner, for callers that must reach a co-owned
# account (whose user_id is NULL, so get_by_id can never match one). RLS still decides what is
# reachable at all; the caller decides which scope it needed and refuses the rest — which is the only
# safe split, because "is this the right account for this movement" is a question about the movement.
async def get_by_id_any_scope(session: AsyncSession, account_id: int) -> Account | None:
    result = await session.execute(select(Account).where(Account.id == account_id))
    return result.scalar_one_or_none()


# Get multiple accounts by id for a user (batch sibling of get_by_id).
async def get_by_ids(session: AsyncSession, account_ids: list[int], user_id: int) -> list[Account]:
    if not account_ids:
        return []
    result = await session.execute(select(Account).where(Account.id.in_(account_ids), Account.user_id == user_id))
    return list(result.scalars().all())


# Get multiple accounts by id across ALL users. Deliberately unscoped, for the scheduler only: it
# resolves the default funding accounts of many users' plans in one query (the same shape as
# subscription_repository.list_active_due), and its caller re-checks each row's owner (SEC-4).
async def get_by_ids_across_users(session: AsyncSession, account_ids: list[int]) -> list[Account]:
    if not account_ids:
        return []
    accounts: list[Account] = []
    for chunk in chunked(account_ids):
        result = await session.execute(select(Account).where(Account.id.in_(chunk)))
        accounts.extend(result.scalars().all())
    return accounts


# Returns whether the user has any account (cheap existence check for the onboarding checklist;
# counts archived accounts too, so archiving a lone account doesn't un-complete the step).
async def exists_by_user(session: AsyncSession, user_id: int) -> bool:
    result = await session.execute(select(Account.id).where(Account.user_id == user_id).limit(1))
    return result.first() is not None


# Takes an exclusive row lock on a PRIVATE account for the rest of the transaction, so two callers
# cannot derive the same balance and both post a correction against it.
#
# The ACCOUNT row rather than the movements, for the reason pot_repository.lock takes the pot: what a
# reconciliation must not miss is the adjustment the other caller is about to INSERT, and nothing can
# lock a row that does not exist yet. Without it two concurrent reconciliations each read the
# pre-adjustment balance, each compute the same difference and each post it, so the account overshoots
# by the whole drift.
#
# It reads `id` alone rather than the row, so the lock is not confused for a fetch: the caller already
# holds the account, and a second copy here would be the stale one after the lock waited.
#
# ▸ The `_private` suffix is a CONTRACT rather than a description, and a pot's account is serialised on
# its POT instead. A locking read is governed by the UPDATE policy rather than the SELECT one, and
# accounts_scope_write requires pot WRITE access — which reconciling deliberately does not — so a
# read-only co-owner calling this on a shared account would match no row and take NO lock, silently.
# pots_scope_write's USING admits a read-only seat on purpose, so the pot's lock is takeable by
# everybody who may reconcile, and it serialises every account the pot holds rather than only one.
# Pinned in tests/integration, in all four directions.
async def lock_private(session: AsyncSession, account_id: int) -> None:
    await session.execute(select(Account.id).where(Account.id == account_id).with_for_update())


# Holds the accounts' rows against deletion alone, for the rest of the transaction: FOR KEY SHARE, the lock
# a row linking the account would take through its foreign key, only earlier. It waits for an account's
# deletion and for `lock_private`. Returns the ids held.
# See plan_lock_service for why a plan's writer takes it first.
async def lock_against_deletion(session: AsyncSession, account_ids: Iterable[int]) -> list[int]:
    held: list[int] = []
    for ids in chunked(account_ids):
        result = await session.execute(select(Account.id).where(Account.id.in_(ids)).order_by(Account.id).with_for_update(read=True, key_share=True))
        held.extend(result.scalars().all())
    return held


# Insert a new account.
async def create(session: AsyncSession, account: Account) -> Account:
    session.add(account)
    await session.flush()
    return account


# Stage an account for update (caller commits).
async def save(session: AsyncSession, account: Account) -> None:
    session.add(account)


# Delete an account.
async def delete(session: AsyncSession, account: Account) -> None:
    await session.delete(account)


# Moves accounts between scopes, returning how many moved. `pot_id=None` moves them back to the
# caller as private, which is the only direction that needs a user id.
#
# The RLS-denormalized children — account_reconciliations and transfers — are re-pointed in the SAME
# statement set, and that is not tidiness: each carries a copy of its parent's scope precisely so its
# policies do not have to join back to it, so a parent whose children still name the old scope is a row
# its own history has become invisible to, and a pot whose children still name it can never be deleted
# (every pot_id foreign key is ON DELETE RESTRICT). They are updated by PARENT id rather than by their
# own old scope, so a child that had somehow drifted is corrected rather than left behind. The account
# goes FIRST: triggers hold every reconciliation to its account's current scope and every transfer to
# both of its legs', so the children can only follow it.
#
# A transfer follows its legs, matched on EITHER one. That is consistent only because both legs always
# land in one scope: a caller moves either a whole pot's accounts (absorption on account deletion) or
# accounts carrying no transfer at all (move_holdings and contributing a holding refuse them), so on
# those paths the statement matches no row. A caller that moved one leg of a transfer without the other
# would have this statement refused by the transfer trigger, rather than leave the legs disagreeing.
async def move_to_scope(session: AsyncSession, ids: list[int], *, pot_id: int | None, user_id: int | None) -> int:
    if not ids:
        return 0
    values = {"pot_id": pot_id, "user_id": user_id}
    result = await session.execute(sa_update(Account).where(Account.id.in_(ids)).values(**values).execution_options(synchronize_session=False))
    await session.execute(
        sa_update(AccountReconciliation)
        .where(AccountReconciliation.account_id.in_(ids))
        .values(**values)
        .execution_options(synchronize_session=False)
    )
    await session.execute(
        sa_update(Transfer)
        .where(or_(Transfer.from_account_id.in_(ids), Transfer.to_account_id.in_(ids)))
        .values(**values)
        .execution_options(synchronize_session=False)
    )
    return int(result.rowcount or 0)


# Batch sibling of get_by_ids that does NOT pre-filter by owner, for callers that must reach co-owned
# rows (whose user_id is NULL, so the owner-filtered version can never match one). RLS still decides
# what is reachable; the caller checks which scope it actually needed.
async def get_by_ids_any_scope(session: AsyncSession, ids: list[int]) -> list[Account]:
    if not ids:
        return []
    result = await session.execute(select(Account).where(Account.id.in_(ids)))
    return list(result.scalars().all())


# Namespace to call repository functions (e.g. account_repository.list_by_user).
class AccountRepository:
    create = staticmethod(create)
    delete = staticmethod(delete)
    exists_by_user = staticmethod(exists_by_user)
    get_by_id = staticmethod(get_by_id)
    get_by_id_any_scope = staticmethod(get_by_id_any_scope)
    get_by_ids = staticmethod(get_by_ids)
    get_by_ids_across_users = staticmethod(get_by_ids_across_users)
    get_by_ids_any_scope = staticmethod(get_by_ids_any_scope)
    list_by_user = staticmethod(list_by_user)
    list_ids_by_pots_for_update = staticmethod(list_ids_by_pots_for_update)
    lock_private = staticmethod(lock_private)
    lock_against_deletion = staticmethod(lock_against_deletion)
    move_to_scope = staticmethod(move_to_scope)
    save = staticmethod(save)


# Singleton used by services to access account persistence.
account_repository = AccountRepository()
