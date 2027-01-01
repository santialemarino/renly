from datetime import date as date_type
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import (
    CardBucketBalance,
    HasLinkedExpensesError,
    NotFoundError,
    SettlementAccountAmountRequiredError,
    SettlementAccountAmountWithoutAccountError,
    SettlementAmountsMustMatchError,
    SettlementBeforeAccountOpenedError,
)
from app.models.account import Account
from app.models.card_settlement import CardSettlement
from app.models.credit_card import CreditCard
from app.models.user import User
from app.repositories import (
    account_repository,
    card_settlement_repository,
    credit_card_repository,
    expense_repository,
    installment_repository,
    payment_obligation_repository,
    shared_expense_repository,
    subscription_repository,
)
from app.repositories.utils import read_back
from app.schemas.card_settlement import CardSettlementListResponse, CardSettlementResponse
from app.schemas.credit_card import CardBucketBalanceResponse, CreditCardResponse
from app.services import account_service, card_reconciliation_service
from app.utils.pagination import DEFAULT_PAGE_SIZE, MAX_LIST_ROWS

ZERO = Decimal(0)

# --- Credit cards ---


# List credit cards for a user with optional search, sorting, and archive filtering.
async def list_cards(
    session: AsyncSession,
    user: User,
    *,
    search: str | None = None,
    sort_by: str | None = None,
    sort_order: str = "asc",
    active_only: bool = True,
) -> list[CreditCard]:
    return await credit_card_repository.list_by_user(
        session,
        user.id,
        search=search,
        sort_by=sort_by,
        sort_order=sort_order,
        active_only=active_only,
        limit=MAX_LIST_ROWS,
    )


# Get a single credit card by id. Raises NotFoundError if not found.
async def get_card(session: AsyncSession, card_id: int, user: User) -> CreditCard:
    card = await credit_card_repository.get_by_id(session, card_id, user.id)
    if card is None:
        raise NotFoundError("Credit card not found.")
    return card


# Pure computation: returns one CardBucketBalance per currency that has activity
# on a card. Each bucket's balance is sum(expenses) - sum(settlements) in that
# currency — no cross-currency conversion. The card's primary currency always
# appears even with zero activity so newly-created cards still surface a bucket.
# Buckets are ordered primary first, then remaining currencies alphabetically.
def compute_card_balances(
    card_ids: list[int],
    card_currencies: dict[int, str],
    expense_grouped: dict[int, dict[str, Decimal]],
    settlement_grouped: dict[int, dict[str, Decimal]],
) -> dict[int, list[CardBucketBalance]]:
    result: dict[int, list[CardBucketBalance]] = {}
    for card_id in card_ids:
        primary = card_currencies.get(card_id)
        expense_by_cur = expense_grouped.get(card_id, {})
        settlement_by_cur = settlement_grouped.get(card_id, {})
        active = set(expense_by_cur) | set(settlement_by_cur)
        if primary:
            active.add(primary)
        ordered = ([primary] if primary else []) + sorted(c for c in active if c != primary)
        buckets: list[CardBucketBalance] = []
        for cur in ordered:
            expenses = expense_by_cur.get(cur, ZERO)
            settlements = settlement_by_cur.get(cur, ZERO)
            buckets.append(CardBucketBalance(currency=cur, balance=expenses - settlements))
        result[card_id] = buckets
    return result


# Returns per-bucket balances for the given cards. {card_id: [CardBucketBalance, ...]}.
async def get_card_balances(
    session: AsyncSession,
    card_ids: list[int],
    card_currencies: dict[int, str],
    user_id: int,
) -> dict[int, list[CardBucketBalance]]:
    if not card_ids:
        return {}
    expense_grouped = await expense_repository.sum_by_credit_card_ids_grouped(session, card_ids, user_id)
    # A group's shared expense charged to this card raises the same liability a private one does: the
    # whole amount hit the card, whoever ends up owing whom for it. No user filter — the rows belong to
    # the group and RLS scopes them, and a card only ever carries its own owner's charges anyway.
    shared_grouped = await shared_expense_repository.sum_by_credit_card_ids_grouped(session, card_ids)
    # Merged BUCKET by bucket, not card by card: both sides are {card_id: {currency: total}}, so
    # replacing a card's inner dict would drop whichever side had fewer currencies, and adding the
    # outer dicts would not add anything at all.
    for card_id, by_currency in shared_grouped.items():
        card_buckets = expense_grouped.setdefault(card_id, {})
        for currency, total in by_currency.items():
            card_buckets[currency] = card_buckets.get(currency, ZERO) + total
    settlement_grouped = await card_settlement_repository.sum_by_card_ids_grouped(session, card_ids)
    return compute_card_balances(card_ids, card_currencies, expense_grouped, settlement_grouped)


# Pure computation: the cumulative bucket balances at the end of every month that MOVED.
# {(year, month): {(card_id, currency): balance}} — each balance in its OWN currency and never
# converted, because the caller decides the rate and the evolution chart's answer is one rate per
# month rather than one per row.
#
# The over-time sibling of compute_card_balances, and both exist rather than one because the current
# figure is a single grouped query per source while a series needs those sources bucketed by month.
# What stops the two drifting is that they read the SAME three sources and apply the same subtraction,
# which tests/unit/test_card_bucket_series.py pins by asserting this function's last entry IS what
# compute_card_balances says the buckets are — the sibling of the parity assertion
# tests/unit/test_account_balance_series.py makes for the cash side.
#
# Keyed by (card_id, currency) rather than by currency alone, and that is not bookkeeping: convert_value
# quantizes to the minor unit, so converting two cards' USD buckets separately and adding is not always
# converting their sum. The headline converts one bucket at a time, so this converts one bucket at a
# time, and the two figures agree to the cent rather than to a rounding. Measured: folding the peso
# buckets of two cards into one conversion put the chart's last point 0.01 USD away from the headline.
# The zero-activity primary bucket compute_card_balances always emits has no counterpart here — a month
# in which nothing moved is not a month this series has an entry for, and a zero adds nothing anyway.
def compute_card_bucket_series(
    expense_monthly: list[tuple[int, int, int, str, Decimal]],
    settlement_monthly: list[tuple[int, int, int, str, Decimal]],
) -> dict[tuple[int, int], dict[tuple[int, str], Decimal]]:
    deltas: dict[tuple[int, int], dict[tuple[int, str], Decimal]] = {}
    for rows, sign in ((expense_monthly, 1), (settlement_monthly, -1)):
        for card_id, year, month, currency, total in rows:
            per_month = deltas.setdefault((year, month), {})
            bucket = (card_id, currency)
            per_month[bucket] = per_month.get(bucket, ZERO) + total * sign
    running: dict[tuple[int, str], Decimal] = {}
    series: dict[tuple[int, int], dict[tuple[int, str], Decimal]] = {}
    for year_month in sorted(deltas):
        for bucket, delta in deltas[year_month].items():
            running[bucket] = running.get(bucket, ZERO) + delta
        # Copied per month: the running map keeps mutating, and every later month would otherwise
        # share the final one.
        series[year_month] = dict(running)
    return series


# Returns the cumulative (card, currency) bucket balances at each month that moved, for the given cards.
# The dated loader of get_card_balances, reading the SAME three sources: the owner's own charges, a
# group's charges on the same card (whose whole amount is the owner's liability whoever consumed what
# it bought), and the settlements that cleared the buckets.
async def get_card_bucket_series(
    session: AsyncSession,
    card_ids: list[int],
    user_id: int,
) -> dict[tuple[int, int], dict[tuple[int, str], Decimal]]:
    if not card_ids:
        return {}
    expense_monthly = await expense_repository.sum_by_credit_card_ids_monthly(session, card_ids, user_id)
    expense_monthly = expense_monthly + await shared_expense_repository.sum_by_credit_card_ids_monthly(session, card_ids)
    settlement_monthly = await card_settlement_repository.sum_by_card_ids_monthly(session, card_ids)
    return compute_card_bucket_series(expense_monthly, settlement_monthly)


# Returns {card_id: [what still names it]} — the kinds of row that block deleting each card, in the
# order the refusal names them, one batch query per kind. The single source for both the delete guard
# and the `has_expenses` flag, so the flag can never offer a delete the guard then refuses.
async def card_delete_blockers(session: AsyncSession, card_ids: list[int], user_id: int) -> dict[int, list[str]]:
    counts = (
        ("expenses", await expense_repository.count_by_credit_card_ids(session, card_ids, user_id)),
        ("shared expenses", await shared_expense_repository.count_by_credit_card_ids(session, card_ids)),
        ("subscriptions", await subscription_repository.count_by_credit_card_ids(session, card_ids, user_id)),
        ("installment plans", await installment_repository.count_by_credit_card_ids(session, card_ids, user_id)),
        ("payment obligations", await payment_obligation_repository.count_by_credit_card_ids(session, card_ids, user_id)),
    )
    return {card_id: [noun for noun, by_card in counts if by_card.get(card_id, 0) > 0] for card_id in card_ids}


# Returns {card_id: whether anything blocks deleting it} — the `has_expenses` flag a client reads to
# offer Archive instead of Delete.
async def cards_have_expenses(session: AsyncSession, card_ids: list[int], user_id: int) -> dict[int, bool]:
    blockers = await card_delete_blockers(session, card_ids, user_id)
    return {card_id: bool(linked) for card_id, linked in blockers.items()}


# One card as the API returns it, with its per-currency bucket balances and the has_expenses flag. A card
# with no buckets, such as one just created, shows a zero in its own currency.
def to_response(card: CreditCard, buckets: list[CardBucketBalance], has_expenses: bool = False) -> CreditCardResponse:
    balances = [CardBucketBalanceResponse(currency=b.currency, balance=b.balance) for b in buckets]
    if not balances:
        balances = [CardBucketBalanceResponse(currency=card.currency, balance=ZERO)]
    return CreditCardResponse(**{**card.model_dump(), "balances": balances, "has_expenses": has_expenses})


# Cards as the API returns them, their balances and flags read in one query each for the whole list.
async def to_responses(session: AsyncSession, cards: list[CreditCard], user: User) -> list[CreditCardResponse]:
    card_ids = [card.id for card in cards if card.id is not None]
    balances = await get_card_balances(session, card_ids, {card.id: card.currency for card in cards if card.id is not None}, user.id)
    has_expenses = await cards_have_expenses(session, card_ids, user.id)
    return [to_response(card, balances.get(card.id, []), has_expenses.get(card.id, False)) for card in cards]


# Commits a changed card and answers with it, read before the commit: once it releases the row, a waiting
# deletion can take the card and the payments its balance is summed from.
async def _commit_with_response(session: AsyncSession, card: CreditCard, user: User) -> CreditCardResponse:
    await read_back(session, card)
    [response] = await to_responses(session, [card], user)
    await session.commit()
    return response


# Create a new credit card. A default funding account must be owned but may name ANY currency: a
# settlement can now pay a bucket from an account denominated differently, recording what left that
# account, so a peso account funding a USD card — the most common Argentine arrangement — is exactly the
# case the default exists for. Only ownership is checked (a plan's default still must match, because a
# plan's charge has no second amount to record).
async def create_card(
    session: AsyncSession,
    user: User,
    *,
    name: str,
    closing_day: int,
    due_day: int,
    currency: str,
    monthly_payment: Decimal | None = None,
    default_account_id: int | None = None,
) -> CreditCard:
    await account_service.load_linked_account(session, user, default_account_id)
    card = CreditCard(
        user_id=user.id,
        name=name,
        closing_day=closing_day,
        due_day=due_day,
        currency=currency,
        monthly_payment=monthly_payment,
        default_account_id=default_account_id,
    )
    card = await credit_card_repository.create(session, card)
    await session.commit()
    return card


# Update an existing credit card. Only provided fields are changed. A newly-named default funding account
# is checked for ownership only — its currency is free, so changing the card's currency can no longer
# invalidate the default and nothing has to be re-validated against the merged pair. Validated only when
# the account actually MOVES, so an unrelated edit (a rename, an archive) never re-touches a stored
# default; `fields.get` falls back to the stored id so absence means "unchanged", not "clear".
async def update_card(
    session: AsyncSession,
    card_id: int,
    user: User,
    **fields: object,
) -> CreditCardResponse:
    card = await get_card(session, card_id, user)
    new_account_id = fields.get("default_account_id", card.default_account_id)
    if new_account_id != card.default_account_id:
        await account_service.load_linked_account(session, user, new_account_id)
    for key, value in fields.items():
        setattr(card, key, value)
    await credit_card_repository.save(session, card)
    return await _commit_with_response(session, card, user)


# Delete a credit card. Rejects with 409 when any expense or plan still references the card,
# naming the blocking entity kinds so the user knows what to detach or archive first.
async def delete_card(session: AsyncSession, card_id: int, user: User) -> None:
    card = await get_card(session, card_id, user)
    linked = (await card_delete_blockers(session, [card_id], user.id))[card_id]
    if linked:
        raise HasLinkedExpensesError(f"Cannot delete a credit card that has linked {', '.join(linked)}. Archive it instead.")
    await credit_card_repository.delete(session, card)
    await session.commit()


# Archive a credit card (set is_active = false).
async def archive_card(session: AsyncSession, card_id: int, user: User) -> CreditCardResponse:
    card = await get_card(session, card_id, user)
    card.is_active = False
    await credit_card_repository.save(session, card)
    return await _commit_with_response(session, card, user)


# Unarchive a credit card (set is_active = true).
async def unarchive_card(session: AsyncSession, card_id: int, user: User) -> CreditCardResponse:
    card = await get_card(session, card_id, user)
    card.is_active = True
    await credit_card_repository.save(session, card)
    return await _commit_with_response(session, card, user)


# --- Settlements ---


# Maps a settlement to its response, denormalizing the funding account's name and currency so a client
# renders which account paid, and in what denomination, without a second lookup — and so an archived
# account still reads by name. The currency is what lets a client tell a cross-currency row apart
# without comparing against its own accounts list, which can fail to load.
def _to_settlement_response(settlement: CardSettlement, account: Account | None) -> CardSettlementResponse:
    resp = CardSettlementResponse.model_validate(settlement)
    resp.account_name = account.name if account is not None else None
    resp.account_currency = account.currency if account is not None else None
    return resp


# Resolves the cash leg of a settlement, returning what to STORE in account_amount. None means "no
# conversion happened", which is what keeps every pre-existing row correct and lets the cash sums read
# coalesce(account_amount, amount).
#
# Mirrors transfer_service._resolve_to_amount, and for the same reason in both directions: across
# currencies only the user knows the blended rate the bank charged (the "dólar tarjeta" already contains
# the ~30% perception, so it is never a clean multiple of anything Renly can look up), while within one
# currency no conversion happened at all, so the account must be debited exactly what came off the
# bucket. A redundant-but-equal amount normalizes to None rather than being stored twice, so
# "account_amount IS NOT NULL" always means "these currencies differ".
# Rejects a settlement dated before the funding account existed. Every cash sum is bounded below by that
# account's opening_date, so the cash leg would be dropped while the card leg still cleared the bucket —
# a settlement that reduces debt and moves no money. Mirrors transfer_service._ensure_both_accounts_open;
# an UNLINKED settlement has no account to be open, so there is nothing to check.
def _ensure_account_open(account: Account | None, date: date_type) -> None:
    if account is not None and date < account.opening_date:
        raise SettlementBeforeAccountOpenedError(account.opening_date)


def _resolve_account_amount(account: Account | None, currency: str, amount: Decimal, account_amount: Decimal | None) -> Decimal | None:
    if account is None:
        if account_amount is not None:
            raise SettlementAccountAmountWithoutAccountError()
        return None
    if account.currency == currency:
        if account_amount is not None and account_amount != amount:
            raise SettlementAmountsMustMatchError()
        return None
    if account_amount is None:
        raise SettlementAccountAmountRequiredError(currency, account.currency)
    return account_amount


# List settlements for a credit card (verifies card ownership first), each carrying its funding
# account's name. Accounts are batch-loaded once for the whole list rather than per row.
async def list_settlements(
    session: AsyncSession,
    card_id: int,
    user: User,
    *,
    page: int = 1,
    page_size: int = DEFAULT_PAGE_SIZE,
) -> CardSettlementListResponse:
    await get_card(session, card_id, user)
    settlements, total = await card_settlement_repository.list_by_card(session, card_id, page=page, page_size=page_size)
    referenced = sorted({s.account_id for s in settlements if s.account_id is not None})
    accounts = {a.id: a for a in await account_repository.get_by_ids(session, referenced, user.id) if a.id is not None}
    return CardSettlementListResponse(
        items=[_to_settlement_response(s, accounts.get(s.account_id) if s.account_id is not None else None) for s in settlements],
        total=total,
        page=page,
        page_size=page_size,
    )


# Record a new card settlement. The funding account may be denominated differently from the bucket being
# cleared, in which case account_amount records what actually left it. Marks any reconciliation covering
# the settlement date stale (Phase 3, Step 5) — keyed on the CARD leg's currency, which is what moves the
# bucket a reconciliation reconciles.
async def create_settlement(
    session: AsyncSession,
    card_id: int,
    user: User,
    *,
    date: date_type,
    amount: Decimal,
    currency: str,
    account_id: int | None = None,
    account_amount: Decimal | None = None,
    notes: str | None = None,
) -> CardSettlementResponse:
    await get_card(session, card_id, user)
    account = await account_service.load_linked_account(session, user, account_id)
    _ensure_account_open(account, date)
    resolved_account_amount = _resolve_account_amount(account, currency, amount, account_amount)
    settlement = CardSettlement(
        credit_card_id=card_id,
        user_id=user.id,
        date=date,
        amount=amount,
        currency=currency,
        account_id=account_id,
        account_amount=resolved_account_amount,
        notes=notes,
    )
    settlement = await card_settlement_repository.create(session, settlement)
    await card_reconciliation_service.mark_stale_for_date(session, card_id, currency, date)
    await session.commit()
    return _to_settlement_response(settlement, account)


# Delete a settlement (verifies card ownership first). Marks any reconciliation covering the settlement date stale.
async def delete_settlement(session: AsyncSession, card_id: int, settlement_id: int, user: User) -> None:
    await get_card(session, card_id, user)
    settlement = await card_settlement_repository.get_by_id(session, settlement_id, card_id)
    if settlement is None:
        raise NotFoundError("Settlement not found.")
    old_currency = settlement.currency
    old_date = settlement.date
    await card_settlement_repository.delete(session, settlement)
    await card_reconciliation_service.mark_stale_for_date(session, card_id, old_currency, old_date)
    await session.commit()
