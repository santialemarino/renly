# Transfers: moving money between two accounts the user owns.
#
# A transfer is the one movement that is neither income nor an expense — net worth does not change,
# the money just leaves one pool and arrives in another. That makes it the missing primitive for an
# ATM withdrawal (bank −X, cash +X) and for buying or selling dollars, both of which would otherwise
# have to be faked as an expense plus an income and would wrongly inflate both flow totals.
#
# Two amounts are stored rather than one. Within a single currency they must match: money moving
# between your own accounts cannot change net worth, so a bank fee is recorded as its own expense
# instead of silently shrinking the transfer. Across currencies the pair IS the record of the rate the
# user actually got (the blue / MEP spread), which no stored rate could reconstruct.

from datetime import date as date_type
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import (
    NotFoundError,
    TransferAmountRequiredError,
    TransferAmountsMustMatchError,
    TransferBeforeAccountOpenedError,
    TransferCrossScopeError,
    TransferSameAccountError,
    ensure_same_scope,
)
from app.models.account import Account
from app.models.transfer import Transfer
from app.models.user import User
from app.repositories import account_repository, pot_repository, transfer_repository
from app.repositories.utils import read_back
from app.schemas.transfer import TransferListResponse, TransferResponse
from app.services import account_service
from app.utils.pagination import DEFAULT_PAGE_SIZE


# Maps a transfer to its response, denormalizing both account names and currencies so a client renders
# the row without a second lookup.
def _to_response(transfer: Transfer, accounts: dict[int, Account]) -> TransferResponse:
    source = accounts[transfer.from_account_id]
    destination = accounts[transfer.to_account_id]
    return TransferResponse(
        id=transfer.id,
        from_account_id=transfer.from_account_id,
        to_account_id=transfer.to_account_id,
        from_account_name=source.name,
        to_account_name=destination.name,
        from_currency=source.currency,
        to_currency=destination.currency,
        date=transfer.date,
        from_amount=transfer.from_amount,
        to_amount=transfer.to_amount,
        notes=transfer.notes,
        created_at=transfer.created_at,
        updated_at=transfer.updated_at,
    )


# Resolves the credited amount against the two accounts' currencies, raising the domain error that
# names the specific problem. Within one currency the credited amount mirrors the debited one, so it
# may be omitted — but a value that disagrees is rejected rather than silently overwritten, since a
# user who typed it meant something by it. Across currencies it is required.
def _resolve_to_amount(source: Account, destination: Account, from_amount: Decimal, to_amount: Decimal | None) -> Decimal:
    if source.currency == destination.currency:
        if to_amount is not None and to_amount != from_amount:
            raise TransferAmountsMustMatchError()
        return from_amount
    if to_amount is None:
        raise TransferAmountRequiredError(source.currency, destination.currency)
    return to_amount


# Rejects a transfer dated before either account existed. The balance union bounds each leg by its own
# account's opening_date, so such a transfer would be counted on one leg and dropped on the other —
# money leaving one account and arriving nowhere, which is the one thing a transfer must never do.
def _ensure_both_accounts_open(source: Account, destination: Account, date: date_type) -> None:
    latest_opening = max(source.opening_date, destination.opening_date)
    if date < latest_opening:
        raise TransferBeforeAccountOpenedError(latest_opening)


# Loads both accounts, verifying ownership (NotFoundError → 404) and that they differ. Returns
# (source, destination).
async def _load_pair(session: AsyncSession, user: User, from_account_id: int, to_account_id: int) -> tuple[Account, Account]:
    if from_account_id == to_account_id:
        raise TransferSameAccountError()
    source = await account_service.get_account_in_scope(session, from_account_id, user)
    destination = await account_service.get_account_in_scope(session, to_account_id, user)
    # Both legs must sit in ONE scope. Checked here rather than by a CHECK constraint because no CHECK
    # can span two FK'd rows, and checked before anything is written because the row's own scope
    # columns are derived from this pair.
    ensure_same_scope(source, destination)
    return source, destination


# Takes the row lock that serialises a transfer's write against a move of its accounts, in the order
# pot_service.move_holdings takes them (the pot, then the accounts). A move that only UPDATEs an account
# takes no lock the transfer's foreign keys would wait for, so without this a private transfer and a move
# of one of its legs into a pot could each commit, the transfer judged against the account's scope from
# before the move and the move's re-point matching no transfer. With it, whichever comes second waits,
# and the scope trigger then judges its row against the scope the first committed.
#
# A pot's transfer is serialised on the POT, as a reconciliation of a pot's account is: a locking read is
# governed by the UPDATE policy, and the pot's row is lockable by every seat that may write a transfer.
# A private transfer locks both of its own accounts, in id order so two transfers between the same pair
# cannot deadlock.
async def _lock_scope(session: AsyncSession, source: Account, destination: Account) -> None:
    if source.pot_id is not None:
        await pot_repository.lock(session, source.pot_id)
        return
    for account_id in sorted({source.id, destination.id}):
        await account_repository.lock_private(session, account_id)


# List a user's transfers, newest first, optionally narrowed to one account (either leg). Accounts are
# batch-loaded once for the whole page rather than per row.
async def list_transfers(
    session: AsyncSession,
    user: User,
    *,
    account_id: int | None = None,
    page: int = 1,
    page_size: int = DEFAULT_PAGE_SIZE,
) -> TransferListResponse:
    transfers, total = await transfer_repository.list_by_user(session, user.id, account_id=account_id, page=page, page_size=page_size)
    referenced = {t.from_account_id for t in transfers} | {t.to_account_id for t in transfers}
    # Any-scope, because a transfer BETWEEN two accounts of the same pot is legal and neither carries
    # a user_id to match on. RLS decides what is reachable; ensure_same_scope decides what is legal.
    accounts = {a.id: a for a in await account_repository.get_by_ids_any_scope(session, sorted(referenced)) if a.id is not None}
    items = [_to_response(t, accounts) for t in transfers if t.from_account_id in accounts and t.to_account_id in accounts]
    # `total` is the query's count rather than len(items), which is what the pager needs: the filter
    # above only drops a row whose accounts this session cannot read, and RLS returns the transfer and
    # its accounts together, so the two agree.
    return TransferListResponse(items=items, total=total, page=page, page_size=page_size)


# Get a single transfer by id. Raises NotFoundError if it doesn't exist or isn't the user's.
async def get_transfer(session: AsyncSession, transfer_id: int, user: User) -> Transfer:
    transfer = await transfer_repository.get_by_id(session, transfer_id, user.id)
    if transfer is None:
        raise NotFoundError("Transfer not found.")
    return transfer


# Get a single transfer as its response schema.
async def get_transfer_response(session: AsyncSession, transfer_id: int, user: User) -> TransferResponse:
    transfer = await get_transfer(session, transfer_id, user)
    source, destination = await _load_pair(session, user, transfer.from_account_id, transfer.to_account_id)
    return _to_response(transfer, {source.id: source, destination.id: destination})


# Create a transfer between two owned accounts.
async def create_transfer(
    session: AsyncSession,
    user: User,
    *,
    from_account_id: int,
    to_account_id: int,
    date: date_type,
    from_amount: Decimal,
    to_amount: Decimal | None = None,
    notes: str | None = None,
) -> TransferResponse:
    source, destination = await _load_pair(session, user, from_account_id, to_account_id)
    _ensure_both_accounts_open(source, destination, date)
    resolved = _resolve_to_amount(source, destination, from_amount, to_amount)
    await _lock_scope(session, source, destination)
    transfer = Transfer(
        # The pair's scope, which _load_pair has already held to one: a private account carries its
        # owner and no pot, a pot's account the pot and no user. A shared transfer therefore carries the
        # pot and no user, so its RLS policy gates it on pot write access — which is what stops a
        # read-only member moving money out of an account they can only see.
        user_id=source.user_id,
        pot_id=source.pot_id,
        from_account_id=from_account_id,
        to_account_id=to_account_id,
        date=date,
        from_amount=from_amount,
        to_amount=resolved,
        notes=notes,
    )
    transfer = await transfer_repository.create(session, transfer)
    await read_back(session, transfer)
    await session.commit()
    return _to_response(transfer, {source.id: source, destination.id: destination})


# Update a transfer. Only provided fields change, and the currency rules are re-checked against the
# EFFECTIVE pair (request fields over the stored row) — moving one leg to an account in another currency
# changes which rule applies, so validating the request alone would let an inconsistent row through.
async def update_transfer(
    session: AsyncSession,
    transfer_id: int,
    user: User,
    **fields: object,
) -> TransferResponse:
    transfer = await get_transfer(session, transfer_id, user)
    new_from_id = fields["from_account_id"] if "from_account_id" in fields else transfer.from_account_id
    new_to_id = fields["to_account_id"] if "to_account_id" in fields else transfer.to_account_id
    source, destination = await _load_pair(session, user, new_from_id, new_to_id)
    # An edit keeps the transfer where it is. The effective pair's scope is derived only to check it:
    # re-pointing a transfer at another scope's accounts would move it out of one owner's history into
    # another's, and a scope changes only by moving the accounts themselves.
    if (source.user_id, source.pot_id) != (transfer.user_id, transfer.pot_id):
        raise TransferCrossScopeError()
    _ensure_both_accounts_open(source, destination, fields["date"] if "date" in fields else transfer.date)

    new_from_amount = fields["from_amount"] if "from_amount" in fields else transfer.from_amount
    new_to_amount = fields["to_amount"] if "to_amount" in fields else None
    # An omitted to_amount is held only when the DESTINATION CURRENCY is unchanged — that is the only
    # thing that can invalidate it, since to_amount is denominated in it. Re-pointing either leg at an
    # account of the same currency leaves the recorded rate perfectly valid, so demanding it again would
    # be busywork. Otherwise it is left None and _resolve_to_amount re-derives: within one currency it
    # must mirror a changed from_amount, and a destination moved to a NEW currency has no rate to reuse.
    previous_destination_currency = (
        destination.currency
        if transfer.to_account_id == new_to_id
        else (await account_service.get_account(session, transfer.to_account_id, user)).currency
    )
    if new_to_amount is None and source.currency != destination.currency and previous_destination_currency == destination.currency:
        new_to_amount = transfer.to_amount

    resolved = _resolve_to_amount(source, destination, new_from_amount, new_to_amount)
    await _lock_scope(session, source, destination)

    for key, value in fields.items():
        setattr(transfer, key, value)
    transfer.to_amount = resolved
    await transfer_repository.save(session, transfer)
    await read_back(session, transfer)
    await session.commit()
    return _to_response(transfer, {source.id: source, destination.id: destination})


# Delete a transfer. Both accounts' balances recompute from the remaining rows — nothing is stored.
async def delete_transfer(session: AsyncSession, transfer_id: int, user: User) -> None:
    transfer = await get_transfer(session, transfer_id, user)
    await transfer_repository.delete(session, transfer)
    await session.commit()
