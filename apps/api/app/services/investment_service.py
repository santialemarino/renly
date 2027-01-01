from datetime import date
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import CurrencyChangeBlockedError, InvestmentCurrencyMismatchError, InvestmentHasHistoryError, NotFoundError
from app.domain.list_scope import SCOPE_PRIVATE, SCOPE_SHARED, ListScope, build_sections
from app.models.investment import Currency, Investment, InvestmentCategory
from app.models.snapshot import InvestmentSnapshot
from app.models.transaction import Transaction, TransactionType
from app.models.user import User
from app.repositories import (
    collection_repository,
    investment_repository,
    snapshot_repository,
    transaction_repository,
)
from app.repositories.utils import read_back
from app.schemas.investment import InvestmentCollectionInfo, InvestmentListResponse, InvestmentResponse
from app.schemas.snapshot import SnapshotListResponse, SnapshotResponse
from app.schemas.transaction import TransactionListResponse, TransactionResponse
from app.services import pot_service, settings_service
from app.services.utils import pot_sections
from app.utils.pagination import DEFAULT_PAGE_SIZE


# Assembles InvestmentResponse, enriching it with collection info and snapshot and transaction presence.
def _build_response(
    inv: Investment,
    collections_map: dict[int, list[tuple[int, str]]],
    snapshots_set: set[int],
    transactions_set: set[int],
) -> InvestmentResponse:
    collections = [InvestmentCollectionInfo(id=cid, name=cname) for cid, cname in collections_map.get(inv.id or 0, [])]
    return InvestmentResponse(
        id=inv.id or 0,
        name=inv.name,
        category=inv.category,
        base_currency=inv.base_currency,
        ticker=inv.ticker,
        broker=inv.broker,
        notes=inv.notes,
        is_active=inv.is_active,
        has_snapshots=(inv.id or 0) in snapshots_set,
        has_transactions=(inv.id or 0) in transactions_set,
        scope=SCOPE_PRIVATE if inv.pot_id is None else SCOPE_SHARED,
        pot_id=inv.pot_id,
        created_at=inv.created_at,
        updated_at=inv.updated_at,
        collections=collections,
    )


# Loads everything _build_response enriches with, for a batch of investment ids. Both response paths
# (single and list) go through this so a future enrichment cannot reach one and miss the other — which
# is how `collections` came to be correct on the list and hardcoded empty on the single one.
async def _load_response_context(
    session: AsyncSession,
    investment_ids: list[int],
) -> tuple[dict[int, list[tuple[int, str]]], set[int], set[int]]:
    collections_map = await investment_repository.get_collections_by_investment_ids(session, investment_ids)
    snapshots_set = await snapshot_repository.get_ids_with_snapshots(session, investment_ids)
    transactions_set = await transaction_repository.get_ids_with_transactions(session, investment_ids)
    return collections_map, snapshots_set, transactions_set


# Assembles the response for a single investment. An unpersisted model queries no ids at all rather
# than id 0, which would match a different row.
async def build_response(session: AsyncSession, investment: Investment) -> InvestmentResponse:
    inv_ids = [investment.id] if investment.id is not None else []
    collections_map, snapshots_set, transactions_set = await _load_response_context(session, inv_ids)
    return _build_response(investment, collections_map, snapshots_set, transactions_set)


# Lists investments for the user with filters and pagination. Returns InvestmentListResponse.
#
# The list is DUAL-SCOPE (X2): the caller's own holdings plus every holding a pot they may see holds.
# The visible pots are resolved once, before the query, and the same catalogue does three things — it
# bounds which pot rows the query may return, it labels the sections, and it says which of them the
# caller may write. One source, so a row can never arrive under a header that was never drawn.
#
# `filters` is built once and handed to both reads for the reason the two flow unions apply theirs
# through one helper: a filter that reached the rows and missed the counts would make every section
# header disagree with the rows beneath it.
#
# `private` is the default because four other pages read this list as a PICKER of the caller's own
# holdings (see the repository's note), and such a read must cost exactly what it cost before: no pot
# catalogue is resolved, no aggregate is issued, and the page draws the flat table it always drew.
async def list_investments(
    session: AsyncSession,
    user: User,
    *,
    scope: ListScope = ListScope.private,
    search: str | None = None,
    collection_ids: list[int] | None = None,
    category: InvestmentCategory | None = None,
    active_only: bool = True,
    page: int = 1,
    page_size: int = DEFAULT_PAGE_SIZE,
    sort_by: str | None = None,
    sort_order: str = "asc",
) -> InvestmentListResponse:
    scopes = [] if scope == ListScope.private else await pot_service.list_visible_scopes(session, user.id)
    pot_ids = [s.pot_id for s in scopes]
    filters = {
        "scope": scope,
        "search": search,
        "collection_ids": collection_ids,
        "category": category,
        "active_only": active_only,
    }
    items, total = await investment_repository.list_by_user_filtered(
        session,
        user.id,
        pot_ids,
        page=page,
        page_size=page_size,
        sort_by=sort_by,
        sort_order=sort_order,
        **filters,
    )
    # The section aggregate is issued ONLY when a pot is visible, which is also the only time the page
    # draws section headers. A solo user — every user at launch — therefore pays exactly what this list
    # cost before X2, and an empty `sections` is what tells the page to draw a flat table.
    sections = []
    if scopes:
        counts = await investment_repository.count_by_scope(session, user.id, pot_ids, **filters)
        sections = pot_sections(build_sections(counts), scopes)
    inv_ids = [inv.id for inv in items if inv.id is not None]
    collections_map, snapshots_set, transactions_set = await _load_response_context(session, inv_ids)
    return InvestmentListResponse(
        items=[_build_response(inv, collections_map, snapshots_set, transactions_set) for inv in items],
        total=total,
        page=page,
        page_size=page_size,
        sections=sections,
    )


# Fetches one investment by id, in EITHER scope: the user's own private one, or a co-owned one they
# may reach. Raises NotFoundError when it does not exist or is not theirs to see.
#
# Any-scope rather than owner-filtered, because a co-owned investment has user_id NULL and the owner
# filter can never match one — which would leave a holding moved into a pot impossible to snapshot,
# so the pot could never be valued at all. Reachability is RLS's answer (the dual-scope read policy),
# and whether the caller may CHANGE it is settled by the write policy on the row being written, which
# is gated on pot write access. The explicit owner check below only covers the private branch, where
# there is no pot permission to consult.
async def get_investment(
    session: AsyncSession,
    investment_id: int,
    user: User,
) -> Investment:
    inv = await investment_repository.get_by_id_any_scope(session, investment_id)
    if inv is None:
        raise NotFoundError("Investment not found")
    if inv.pot_id is None and inv.user_id != user.id:
        raise NotFoundError("Investment not found")
    return inv


# Fetches an investment the caller may CHANGE: their own private one, or a co-owned one whose pot granted
# them write access (PotWriteRequiredError otherwise). Reading is not enough — RLS would let the write
# through as zero rows, so a delete answered 204 having done nothing and an archive failed with a 500.
async def get_writable_investment(
    session: AsyncSession,
    investment_id: int,
    user: User,
) -> Investment:
    inv = await get_investment(session, investment_id, user)
    if inv.pot_id is not None:
        await pot_service.require_writable(session, inv.pot_id, user)
    return inv


# Creates a new investment for the user.
async def create_investment(
    session: AsyncSession,
    user: User,
    name: str,
    category: InvestmentCategory,
    base_currency: str,
    ticker: str | None = None,
    broker: str | None = None,
    notes: str | None = None,
) -> InvestmentResponse:
    investment = Investment(
        user_id=user.id,
        created_by=user.id,
        name=name,
        category=category,
        base_currency=base_currency,
        ticker=ticker,
        broker=broker,
        notes=notes,
    )
    investment = await investment_repository.create(session, investment)
    # Retire the investments first-run sample once the user has their first investment.
    await settings_service.retire_sample(session, user.id, "investments")
    response = await build_response(session, investment)
    await session.commit()
    return response


# Updates an existing investment. Only provided fields are updated. Returns updated investment.
async def update_investment(
    session: AsyncSession,
    investment_id: int,
    user: User,
    *,
    name: str | None = None,
    category: InvestmentCategory | None = None,
    base_currency: str | None = None,
    ticker: str | None = None,
    broker: str | None = None,
    notes: str | None = None,
    is_active: bool | None = None,
) -> InvestmentResponse:
    inv = await get_writable_investment(session, investment_id, user)
    # Prevent currency change when snapshots exist — would corrupt stored values.
    if base_currency is not None and base_currency != inv.base_currency:
        if await snapshot_repository.has_snapshots(session, investment_id):
            raise CurrencyChangeBlockedError()
    if name is not None:
        inv.name = name
    if category is not None:
        inv.category = category
    if base_currency is not None:
        inv.base_currency = base_currency
    if ticker is not None:
        inv.ticker = ticker
    if broker is not None:
        inv.broker = broker
    if notes is not None:
        inv.notes = notes
    if is_active is not None:
        inv.is_active = is_active
    await investment_repository.save(session, inv)
    await read_back(session, inv)
    response = await build_response(session, inv)
    await session.commit()
    return response


# Deletes an investment that has no history: no snapshot and no transaction. One with history is only
# ever archived (InvestmentHasHistoryError), since returns, the net-worth series and the dashboards are
# built from it. Collection memberships go with the row.
#
# The row is locked BEFORE the history is read: snapshots and transactions cascade with the investment,
# so a snapshot committed between an unlocked check and the DELETE would be removed with it, silently.
async def delete_investment(
    session: AsyncSession,
    investment_id: int,
    user: User,
) -> None:
    inv = await get_writable_investment(session, investment_id, user)
    await investment_repository.lock(session, investment_id)
    if await snapshot_repository.has_snapshots(session, investment_id):
        raise InvestmentHasHistoryError()
    if await transaction_repository.get_ids_with_transactions(session, [investment_id]):
        raise InvestmentHasHistoryError()
    await investment_repository.delete(session, inv)
    await session.commit()


# Archives an investment (sets is_active = False).
async def archive_investment(
    session: AsyncSession,
    investment_id: int,
    user: User,
) -> None:
    await update_investment(session, investment_id, user, is_active=False)


# Unarchives an investment (sets is_active = True).
async def unarchive_investment(
    session: AsyncSession,
    investment_id: int,
    user: User,
) -> None:
    await update_investment(session, investment_id, user, is_active=True)


# Sets which collections this investment belongs to. Validates collection ownership. Raises NotFoundError.
async def set_investment_collections(
    session: AsyncSession,
    investment_id: int,
    user: User,
    collection_ids: list[int],
) -> None:
    await get_investment(session, investment_id, user)
    if collection_ids:
        user_collections = await collection_repository.list_by_user(session, user.id)
        user_collection_ids = {c.id for c in user_collections}
        invalid = set(collection_ids) - user_collection_ids
        if invalid:
            raise NotFoundError(f"Collections not found: {sorted(invalid)}")
    await collection_repository.set_collections_for_investment(session, investment_id, collection_ids)
    await session.commit()


# Lists one page of an investment's snapshots. Raises 404 if investment not found or not owned.
async def list_snapshots(
    session: AsyncSession,
    investment_id: int,
    user: User,
    *,
    page: int = 1,
    page_size: int = DEFAULT_PAGE_SIZE,
) -> SnapshotListResponse:
    await get_investment(session, investment_id, user)
    snapshots, total = await snapshot_repository.list_by_investment(session, investment_id, page=page, page_size=page_size)
    return SnapshotListResponse(
        items=[SnapshotResponse.model_validate(s) for s in snapshots],
        total=total,
        page=page,
        page_size=page_size,
    )


# Creates or updates a snapshot for the given investment and date. One per (investment, date).
async def upsert_snapshot(
    session: AsyncSession,
    investment_id: int,
    user: User,
    *,
    snapshot_date: date,
    value: Decimal,
    quantity: Decimal | None = None,
    currency: Currency,
    notes: str | None = None,
) -> InvestmentSnapshot:
    inv = await get_investment(session, investment_id, user)
    # A snapshot valued in a different currency than the investment's base corrupts every
    # metric downstream — reject instead of silently storing (fail-loud, no auto-convert).
    if currency != inv.base_currency:
        raise InvestmentCurrencyMismatchError(str(currency), str(inv.base_currency))
    existing = await snapshot_repository.get_by_investment_and_date(session, investment_id, snapshot_date)
    if existing is not None:
        existing.value = value
        existing.quantity = quantity
        existing.currency = currency
        existing.notes = notes
        await snapshot_repository.save(session, existing)
        await read_back(session, existing)
        await session.commit()
        return existing
    # Scope is inherited from the PARENT, never from the caller: a snapshot of a co-owned investment
    # belongs to the pot, and writing user_id=caller would both violate the single-owner CHECK and
    # hide the row from every other member behind a policy that reads the child's own scope.
    snapshot = InvestmentSnapshot(
        investment_id=investment_id,
        user_id=inv.user_id,
        pot_id=inv.pot_id,
        date=snapshot_date,
        value=value,
        quantity=quantity,
        currency=currency,
        notes=notes,
    )
    snapshot = await snapshot_repository.create(session, snapshot)
    await session.commit()
    return snapshot


# Lists transactions for an investment. Raises 404 if investment not found or not owned.
async def list_transactions(
    session: AsyncSession,
    investment_id: int,
    user: User,
    *,
    page: int = 1,
    page_size: int = DEFAULT_PAGE_SIZE,
) -> TransactionListResponse:
    await get_investment(session, investment_id, user)
    transactions, total = await transaction_repository.list_by_investment(session, investment_id, page=page, page_size=page_size)
    return TransactionListResponse(
        items=[TransactionResponse.model_validate(t) for t in transactions],
        total=total,
        page=page,
        page_size=page_size,
    )


# Fetches one transaction by id. Raises NotFoundError if investment/transaction not found/owned.
async def get_transaction(
    session: AsyncSession,
    investment_id: int,
    transaction_id: int,
    user: User,
) -> Transaction:
    await get_investment(session, investment_id, user)
    tx = await transaction_repository.get_by_id(session, transaction_id)
    if tx is None or tx.investment_id != investment_id:
        raise NotFoundError("Transaction not found")
    return tx


# Creates a new transaction for the investment.
async def create_transaction(
    session: AsyncSession,
    investment_id: int,
    user: User,
    *,
    transaction_date: date,
    amount: Decimal,
    quantity: Decimal | None = None,
    currency: Currency,
    tx_type: TransactionType,
    notes: str | None = None,
) -> Transaction:
    inv = await get_investment(session, investment_id, user)
    # A transaction valued in a currency other than the investment's base corrupts every
    # metric downstream — reject instead of silently storing (fail-loud, no auto-convert).
    if currency != inv.base_currency:
        raise InvestmentCurrencyMismatchError(str(currency), str(inv.base_currency))
    # Same inheritance as the snapshot above, and for the same two reasons.
    transaction = Transaction(
        investment_id=investment_id,
        user_id=inv.user_id,
        pot_id=inv.pot_id,
        date=transaction_date,
        amount=amount,
        quantity=quantity,
        currency=currency,
        type=tx_type,
        notes=notes,
    )
    transaction = await transaction_repository.create(session, transaction)
    await session.commit()
    return transaction


# Updates an existing transaction. Only provided fields are updated. Returns updated transaction.
async def update_transaction(
    session: AsyncSession,
    investment_id: int,
    transaction_id: int,
    user: User,
    *,
    transaction_date: date | None = None,
    amount: Decimal | None = None,
    quantity: Decimal | None = None,
    currency: Currency | None = None,
    tx_type: TransactionType | None = None,
    notes: str | None = None,
) -> Transaction:
    tx = await get_transaction(session, investment_id, transaction_id, user)
    if currency is not None:
        inv = await get_investment(session, investment_id, user)
        if currency != inv.base_currency:
            raise InvestmentCurrencyMismatchError(str(currency), str(inv.base_currency))
    if transaction_date is not None:
        tx.date = transaction_date
    if amount is not None:
        tx.amount = amount
    if quantity is not None:
        tx.quantity = quantity
    if currency is not None:
        tx.currency = currency
    if tx_type is not None:
        tx.type = tx_type
    if notes is not None:
        tx.notes = notes
    await transaction_repository.save(session, tx)
    await read_back(session, tx)
    await session.commit()
    return tx


# Deletes a transaction.
async def delete_transaction(
    session: AsyncSession,
    investment_id: int,
    transaction_id: int,
    user: User,
) -> None:
    tx = await get_transaction(session, investment_id, transaction_id, user)
    await transaction_repository.delete(session, tx)
    await session.commit()
