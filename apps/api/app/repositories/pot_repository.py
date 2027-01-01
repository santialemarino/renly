# Data access for pots and their per-member permissions.
#
# Like group_repository and unlike every other repository here, these queries are NOT filtered by
# user_id: a pot's rows belong to the pot, and the dual-scope RLS policies (app_can_view_pot /
# app_can_write_pot) are what scope them to the requesting user. So a lookup returning None may mean
# "does not exist" OR "not visible to you", indistinguishable by design, and the service maps both to
# NotFoundError so neither answer leaks the other.
#
# Creating a pot runs on the privileged session: its first permission row is exactly what the policy
# reads, so the insert cannot satisfy its own predicate — the same bootstrap group creation has.

from collections import defaultdict

from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import func, select

from app.models.account import Account
from app.models.group import Group
from app.models.investment import Investment
from app.models.pot import Pot, PotMemberPermission
from app.repositories.utils import chunked
from app.utils.pagination import apply_limit, capped


# Lists the pots visible to the session, newest first. RLS restricts this to pots the user may see.
async def list_visible(session: AsyncSession, *, limit: int | None = None) -> list[Pot]:
    stmt = select(Pot).order_by(Pot.created_at.desc(), Pot.id.desc())
    result = await session.execute(apply_limit(stmt, limit))
    return capped(list(result.scalars().all()), limit, "pots")


# Every pot in the database, for the privileged scheduler (the overdue-valuation reminder has to
# consider all of them). Deliberately its own function rather than calling list_visible on the
# privileged session: that name promises scoping, and a name promising scoping used where nothing
# scopes it is how a future change to the scoping silently stops applying to a background job.
async def list_all(session: AsyncSession) -> list[Pot]:
    result = await session.execute(select(Pot).order_by(Pot.id))
    return list(result.scalars().all())


# Lists the visible pots belonging to one group.
async def list_by_group(session: AsyncSession, group_id: int, *, limit: int | None = None) -> list[Pot]:
    stmt = select(Pot).where(Pot.group_id == group_id).order_by(Pot.created_at.desc(), Pot.id.desc())
    result = await session.execute(apply_limit(stmt, limit))
    return capped(list(result.scalars().all()), limit, "pots")


# Lists the ids of every pot in the given groups, in one query: account deletion must cost a fixed
# number of queries however many groups the leaver orphans.
async def list_ids_by_groups(session: AsyncSession, group_ids: list[int]) -> list[int]:
    if not group_ids:
        return []
    result = await session.execute(select(Pot.id).where(Pot.group_id.in_(group_ids)).order_by(Pot.id))
    return list(result.scalars().all())


# Fetches a pot by id. Returns None when it does not exist or is not visible to the session.
async def get_by_id(session: AsyncSession, pot_id: int) -> Pot | None:
    return await session.get(Pot, pot_id)


# Persists a new pot and flushes to get the id.
async def create(session: AsyncSession, pot: Pot) -> Pot:
    session.add(pot)
    await session.flush()
    return pot


# Persists changes to an existing pot.
async def save(session: AsyncSession, pot: Pot) -> None:
    session.add(pot)


# Deletes a pot. Refused by the database while any holding still points at it (every pot_id foreign
# key is ON DELETE RESTRICT), which is why the service counts holdings first and raises a real error.
async def delete(session: AsyncSession, pot: Pot) -> None:
    await session.delete(pot)


# Takes an exclusive row lock on the pot for the rest of the transaction, so two writers cannot derive
# the same ledger state and both act on it.
#
# The POT row rather than the ledger, because the ledger rows a writer must not miss are the ones the
# other writer is about to INSERT, and nothing can lock a row that does not exist yet. Every path that
# reads the ledger to decide something — is it already opened, what is a unit worth today, does this
# member hold enough to withdraw, has anything been divided — takes this first, so they serialise per
# pot and nowhere wider.
#
# It also RE-READS the row into the pot the caller already holds (`populate_existing`), because the
# caller loaded it before the lock and the lock may have waited: a writer that committed meanwhile can
# have changed the pot itself — its dollar rate, which every unit price is converted at — and a price
# derived from the copy loaded earlier would be issued at a rate that no longer applies.
#
# RLS applies, and it is the WRITE policy that governs a locking read, not the read policy — so this is
# takeable by anyone the pot is visible AND whose group they belong to (`pots_scope_write`'s USING),
# which deliberately includes a read-only seat: the widened re-agreement delete has no write access and
# still has to serialise against the writer who recorded it.
#
# Second in the app's one row-lock order — group, pot, seat — stated once in group_repository ("The
# row-lock order"): a path that needs a seat's lock as well takes it after this one, never before.
#
# The pot's group is held against deletion first, for every caller: deleting a group locks its row and then,
# by the cascade, its pots, so a write holding the pot and reaching for the group only at its audit entry
# would deadlock with it.
async def lock(session: AsyncSession, pot_id: int) -> None:
    group_id = select(Pot.group_id).where(Pot.id == pot_id).scalar_subquery()
    await session.execute(select(Group.id).where(Group.id == group_id).with_for_update(read=True, key_share=True))
    await session.execute(select(Pot).where(Pot.id == pot_id).with_for_update().execution_options(populate_existing=True))


# The same lock on every pot of several groups, in id order, for an account's deletion: it holds those groups
# already, and nothing may be put into one of their pots between moving the holdings out and deleting it.
async def lock_by_groups(session: AsyncSession, group_ids: list[int]) -> None:
    if not group_ids:
        return
    await session.execute(select(Pot.id).where(Pot.group_id.in_(group_ids)).order_by(Pot.id).with_for_update())


# How many investments and accounts a pot holds. One query per table rather than a union: the two are
# counted separately nowhere else, and a union of two different models buys nothing here.
async def count_holdings(session: AsyncSession, pot_id: int) -> int:
    investments = await session.execute(select(func.count()).select_from(Investment).where(Investment.pot_id == pot_id))
    accounts = await session.execute(select(func.count()).select_from(Account).where(Account.pot_id == pot_id))
    return int(investments.scalar_one()) + int(accounts.scalar_one())


# Everything a pot holds, investments and accounts, ARCHIVED ONES INCLUDED — the read behind the pot
# page's holdings list and the move-out picker.
#
# Deliberately unfiltered where the two NAV queries below filter on is_active. An archived holding
# still points at the pot, so it still blocks deleting the pot (count_holdings counts it) and it still
# has to be movable back out; a read that hid it would show an empty pot that refuses to be deleted,
# with nothing on screen explaining why. It contributes nothing to the NAV either way, which is the
# NAV queries' concern and not this one's.
async def list_holdings(session: AsyncSession, pot_id: int) -> tuple[list[Investment], list[Account]]:
    investments = await session.execute(select(Investment).where(Investment.pot_id == pot_id).order_by(Investment.name, Investment.id))
    accounts = await session.execute(select(Account).where(Account.pot_id == pot_id).order_by(Account.name, Account.id))
    return (list(investments.scalars().all()), list(accounts.scalars().all()))


# The ACTIVE investments a pot holds, for the NAV query. Returns whole rows rather than ids because a
# valuation now also has to say which composition bucket each holding contributes to, and `category`
# comes free in the same query — a second read to fetch it would be a second answer to "what does this
# pot hold".
async def list_active_investments(session: AsyncSession, pot_id: int) -> list[Investment]:
    return (await list_active_investments_by_pots(session, [pot_id])).get(pot_id, [])


# The ACTIVE investments of several pots in one query, keyed by pot id and ordered by id within each,
# so valuing every pot a dashboard shows costs one read rather than one per pot. The single-pot read
# above goes through this one, so "what does a pot hold" has exactly one predicate.
async def list_active_investments_by_pots(session: AsyncSession, pot_ids: list[int]) -> dict[int, list[Investment]]:
    if not pot_ids:
        return {}
    grouped: dict[int, list[Investment]] = defaultdict(list)
    for chunk in chunked(pot_ids):
        result = await session.execute(
            select(Investment).where(Investment.pot_id.in_(chunk), Investment.is_active.is_(True)).order_by(Investment.pot_id, Investment.id)
        )
        for investment in result.scalars().all():
            grouped[investment.pot_id].append(investment)
    return dict(grouped)


# The accounts a pot holds, for the NAV query. Returns whole rows because a balance needs each
# account's currency and opening date, not just its id.
async def list_accounts(session: AsyncSession, pot_id: int) -> list[Account]:
    return (await list_accounts_by_pots(session, [pot_id])).get(pot_id, [])


# The ACTIVE accounts of several pots in one query, keyed by pot id and ordered by id within each — the
# batch sibling of list_accounts, which goes through it for the same one-predicate reason.
async def list_accounts_by_pots(session: AsyncSession, pot_ids: list[int]) -> dict[int, list[Account]]:
    if not pot_ids:
        return {}
    grouped: dict[int, list[Account]] = defaultdict(list)
    for chunk in chunked(pot_ids):
        result = await session.execute(
            select(Account).where(Account.pot_id.in_(chunk), Account.is_active.is_(True)).order_by(Account.pot_id, Account.id)
        )
        for account in result.scalars().all():
            grouped[account.pot_id].append(account)
    return dict(grouped)


# Every permission row for one pot.
async def list_permissions(session: AsyncSession, pot_id: int) -> list[PotMemberPermission]:
    result = await session.execute(select(PotMemberPermission).where(PotMemberPermission.pot_id == pot_id))
    return list(result.scalars().all())


# Permission rows for several pots at once, keyed by pot id, so a list page costs one query rather
# than one per pot.
async def list_permissions_by_pots(session: AsyncSession, pot_ids: list[int]) -> dict[int, list[PotMemberPermission]]:
    if not pot_ids:
        return {}
    grouped: dict[int, list[PotMemberPermission]] = defaultdict(list)
    for chunk in chunked(pot_ids):
        result = await session.execute(select(PotMemberPermission).where(PotMemberPermission.pot_id.in_(chunk)))
        for permission in result.scalars().all():
            grouped[permission.pot_id].append(permission)
    return dict(grouped)


# One member's permission row for one pot, or None when they have none and the pot's visibility
# default applies instead.
async def get_permission(session: AsyncSession, pot_id: int, member_id: int) -> PotMemberPermission | None:
    result = await session.execute(
        select(PotMemberPermission).where(PotMemberPermission.pot_id == pot_id, PotMemberPermission.member_id == member_id)
    )
    return result.scalars().first()


# Persists a permission row, new or existing. session.merge rather than add, because the composite
# primary key means the caller may legitimately hand back a row it just read or one it built fresh.
async def save_permission(session: AsyncSession, permission: PotMemberPermission) -> PotMemberPermission:
    merged = await session.merge(permission)
    await session.flush()
    return merged


# Removes a member's explicit permission row, dropping them back to the pot's visibility default.
async def delete_permission(session: AsyncSession, permission: PotMemberPermission) -> None:
    await session.delete(permission)


# Namespace to call repository functions (e.g. pot_repository.list_visible).
class PotRepository:
    count_holdings = staticmethod(count_holdings)
    create = staticmethod(create)
    delete = staticmethod(delete)
    delete_permission = staticmethod(delete_permission)
    get_by_id = staticmethod(get_by_id)
    get_permission = staticmethod(get_permission)
    list_accounts = staticmethod(list_accounts)
    list_accounts_by_pots = staticmethod(list_accounts_by_pots)
    list_active_investments = staticmethod(list_active_investments)
    list_active_investments_by_pots = staticmethod(list_active_investments_by_pots)
    list_all = staticmethod(list_all)
    list_by_group = staticmethod(list_by_group)
    list_holdings = staticmethod(list_holdings)
    list_ids_by_groups = staticmethod(list_ids_by_groups)
    list_permissions = staticmethod(list_permissions)
    list_permissions_by_pots = staticmethod(list_permissions_by_pots)
    list_visible = staticmethod(list_visible)
    lock = staticmethod(lock)
    lock_by_groups = staticmethod(lock_by_groups)
    save = staticmethod(save)
    save_permission = staticmethod(save_permission)


# Singleton used by services to access pot persistence.
pot_repository = PotRepository()
