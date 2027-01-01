from dataclasses import dataclass, replace
from datetime import date as date_type
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import (
    AccountCardExclusivityError,
    AdvanceResult,
    CycleAdvanceDecision,
    EditConflictError,
    ExpenseCycleObligationGoneError,
    ExpenseCycleObligationNotRecurringError,
    ExpenseCyclesOutOfRangeError,
    NotFoundError,
    PaymentMethod,
    PaymentPairingError,
    ReverseResult,
    ensure_not_reconciliation_owned,
)
from app.domain.list_scope import ListScope, build_sections
from app.models.expense_entry import ExpenseCategory, ExpenseEntry
from app.models.payment_obligation import PaymentObligation
from app.models.user import User
from app.repositories import (
    credit_card_repository,
    expense_repository,
    group_repository,
    installment_repository,
    payment_obligation_repository,
    subscription_repository,
)
from app.repositories.expense_repository import ExpenseListRow
from app.repositories.utils import read_back
from app.schemas.expense import ExpenseListResponse, ExpenseResponse
from app.services import (
    account_service,
    card_reconciliation_service,
    exchange_rate_service,
    installment_service,
    payment_obligation_service,
    plan_lock_service,
    settings_service,
    subscription_service,
)
from app.services.utils import group_names_by_id, group_sections
from app.utils.dates import OBLIGATION_MONTH_STEP
from app.utils.metrics import RateLookup, convert_optional

# Match window (± days) for the manual-dupe expense warning (Phase 3, Step D). The only copy:
# the web asks the auto-charge-match endpoint and never applies a window of its own.
DUPE_MATCH_WINDOW_DAYS = 15

# Cap for the multi-cycle Mark Paid path (Phase 3, follow-up Item 2). Mirrors the web
# constant MAX_CYCLES_TO_ADVANCE in apps/web/app/(protected)/expenses/expenses-form-schema.ts.
# Enforced at the schema layer via `Field(le=...)` on ExpenseCreate.cycles_to_advance; the
# service references this constant for defensive guards.
MAX_CYCLES_PER_MARK_PAID = 12


# Result of an auto-charge match lookup. Returned by find_auto_charge_match and
# shaped by the router into AutoChargeMatchResponse.
@dataclass(frozen=True)
class AutoChargeMatchResult:
    expense_id: int
    date: date_type
    source: str
    source_plan_id: int
    source_plan_name: str


# Maps an entry to its response, converting at the entry's historical date (Phase 3, Step C).
# Expenses are records of past events — the display value reflects the rate in effect when the
# expense actually happened, so re-opening the page on a different day shows the same number.
def _to_response(entry: ExpenseEntry, currency: str | None, lookup: RateLookup | None) -> ExpenseResponse:
    resp = ExpenseResponse.model_validate(entry)
    resp.converted_amount = convert_optional(entry.amount, entry.currency, currency, lookup, entry.date)
    return resp


# Maps one row of the UNIONED list — a private expense of the caller's own, or their share of a shared
# one — to the same response shape, converted at the row's own date exactly as above.
#
# `scope` is what tells the two apart, and it is half the identity as well: the ids are unique within
# each table and not across them, so a client acting on a row needs both.
def _list_row_to_response(row: ExpenseListRow, currency: str | None, lookup: RateLookup | None) -> ExpenseResponse:
    return ExpenseResponse(
        id=row.id,
        scope=row.scope,
        date=row.date,
        amount=row.amount,
        currency=row.currency,
        converted_amount=convert_optional(row.amount, row.currency, currency, lookup, row.date),
        category=row.category,
        notes=row.notes,
        payment_method=row.payment_method,
        credit_card_id=row.credit_card_id,
        account_id=row.account_id,
        source=row.source,
        payment_obligation_id=row.payment_obligation_id,
        subscription_id=row.subscription_id,
        installment_id=row.installment_id,
        reconciliation_id=row.reconciliation_id,
        account_reconciliation_id=row.account_reconciliation_id,
        group_id=row.group_id,
        group_name=None,
        full_amount=row.full_amount,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


# Lists the user's expenses — their own, plus their SHARE of every shared expense their groups record
# — as one filtered, sorted, paginated list with display-currency conversion.
#
# One list rather than two because that is the whole point: "what did I spend" has one answer, and a
# share of a group dinner is spending exactly as much as a solo one. The share is read from the shared
# tables at query time and never mirrored into expense_entries, so an edit to the group's expense has
# nothing to chase.
#
# `scope` defaults to `all`, and the asymmetry with `/investments` and `/accounts` — which default to
# `private` — is deliberate. Those two have never returned a co-owned row, so widening their default
# would silently change nine pickers elsewhere in the app; this list has unioned each member's share
# since 5a, so `all` IS its existing behaviour and `private` would silently take shared spending out of
# everyone's expense list. In both cases the default is the one that changes nothing.
async def list_expenses(
    session: AsyncSession,
    user: User,
    *,
    scope: ListScope = ListScope.all,
    search: str | None = None,
    category: ExpenseCategory | None = None,
    payment_method: str | None = None,
    date_from: date_type | None = None,
    date_to: date_type | None = None,
    sort_by: str | None = None,
    sort_order: str = "asc",
    currency: str | None = None,
    page: int = 1,
    page_size: int = 25,
) -> ExpenseListResponse:
    # The caller's own active seats, resolved before the union rather than joined inside it: an
    # `IN (seat ids)` predicate uses the splits' member index, while the join makes Postgres scan every
    # split in the database — measured at roughly twice the time on a 55,000-row list. An empty list
    # also means the shared branch is not built at all, so a user in no group pays nothing for it.
    #
    # A private-only read needs no seats at all, so it does not pay for the query either.
    member_ids = [] if scope == ListScope.private else await group_repository.list_active_member_ids(session, user.id)
    filters = {
        "scope": scope,
        "search": search,
        "category": category,
        "payment_method": payment_method,
        "date_from": date_from,
        "date_to": date_to,
    }
    rows, total = await expense_repository.list_by_user_filtered(
        session,
        user.id,
        member_ids,
        sort_by=sort_by,
        sort_order=sort_order,
        page=page,
        page_size=page_size,
        **filters,
    )
    # The section aggregate is issued ONLY when a shared side exists, which is also the only time the
    # page renders section headers. A solo user — every user at launch — therefore pays exactly what
    # this list cost before X2, and an empty `sections` is what tells the page to draw a flat table.
    sections = build_sections(await expense_repository.sum_by_scope(session, user.id, member_ids, **filters)) if member_ids else []
    lookup = await exchange_rate_service.get_user_rate_lookup(session, user.id) if currency else None
    # One query for both consumers: a shared ROW names its group, and so does a shared SECTION, and the
    # section keys are not a subset of the page's rows — a group whose expenses all sit on page 2 still
    # has a header to draw on page 1.
    group_names = await group_names_by_id(
        session,
        {row.group_id for row in rows if row.group_id is not None} | {s.key for s in sections if s.key is not None},
    )
    items: list[ExpenseResponse] = []
    skipped: set[str] = set()
    for row in rows:
        resp = _list_row_to_response(row, currency, lookup)
        resp.group_name = group_names.get(row.group_id)
        # A requested conversion that yielded null means the rate was missing — flag the row's currency.
        if currency and row.currency != currency and resp.converted_amount is None:
            skipped.add(row.currency)
        items.append(resp)
    return ExpenseListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        display_currency=currency,
        skipped_currencies=sorted(skipped),
        sections=group_sections(sections, group_names),
    )


# Get a single expense by id. Raises NotFoundError if not found.
async def get_expense(session: AsyncSession, expense_id: int, user: User) -> ExpenseEntry:
    entry = await expense_repository.get_by_id(session, expense_id, user.id)
    if entry is None:
        raise NotFoundError("Expense not found.")
    return entry


# The expense about to be edited or deleted, read again with every plan the change can move already locked:
# the one it is linked to and, on an edit, the one `fields` links it to. "Is this the plan's most recent
# expense?" is then answered from rows nobody else can move before the commit, so a payment recorded at the
# same moment is either seen or waits. Its link has to be read before the lock, to know what to lock; when
# another tab moved the expense to a different plan in between, that plan is not held and EditConflictError
# (409) is raised rather than locking it out of order. Raises NotFoundError if not found.
async def _lock_for_change(session: AsyncSession, expense_id: int, user: User, fields: dict[str, object] | None = None) -> ExpenseEntry:
    fields = fields or {}
    entry = await get_expense(session, expense_id, user)
    obligation_ids = {entry.payment_obligation_id, fields.get("payment_obligation_id")}
    subscription_ids = {entry.subscription_id, fields.get("subscription_id")}
    installment_ids = {entry.installment_id, fields.get("installment_id")}
    await plan_lock_service.lock_plans(
        session,
        user.id,
        obligation_ids=obligation_ids,
        subscription_ids=subscription_ids,
        installment_ids=installment_ids,
        account_ids={entry.account_id, fields.get("account_id")},
    )
    entry = await expense_repository.get_by_id(session, expense_id, user.id, for_update=True)
    if entry is None:
        raise NotFoundError("Expense not found.")
    held = (
        entry.payment_obligation_id in obligation_ids | {None}
        and entry.subscription_id in subscription_ids | {None}
        and entry.installment_id in installment_ids | {None}
    )
    if not held:
        raise EditConflictError()
    return entry


# Get a single expense as its response schema, converted when a display currency is requested.
async def get_expense_response(
    session: AsyncSession,
    expense_id: int,
    user: User,
    *,
    currency: str | None = None,
) -> ExpenseResponse:
    entry = await get_expense(session, expense_id, user)
    lookup = await exchange_rate_service.get_user_rate_lookup(session, user.id) if currency else None
    return _to_response(entry, currency, lookup)


# Inserts the expense row. Extracted (Phase 3, follow-up Item 2) so create_expense and
# create_expenses_for_obligation_cycles can share the per-row insert pattern without
# duplication. Does NOT commit, does NOT advance any plan cursor, and does NOT stage the
# reconciliation-stale mark — caller owns the transaction boundary and is responsible for
# the stale-mark (only needed once per (card, currency, date) regardless of how many rows
# the caller inserts). Mirrors the field shape of ExpenseEntry / ExpenseCreate.
async def _insert_expense_row(
    session: AsyncSession,
    user: User,
    *,
    date: date_type,
    amount: Decimal,
    currency: str,
    category: ExpenseCategory | None = None,
    notes: str | None = None,
    payment_method: str | None = None,
    credit_card_id: int | None = None,
    account_id: int | None = None,
    source: str = "manual",
    payment_obligation_id: int | None = None,
    subscription_id: int | None = None,
    installment_id: int | None = None,
) -> ExpenseEntry:
    entry = ExpenseEntry(
        user_id=user.id,
        date=date,
        amount=amount,
        currency=currency,
        category=category,
        notes=notes,
        payment_method=payment_method,
        credit_card_id=credit_card_id,
        account_id=account_id,
        source=source,
        payment_obligation_id=payment_obligation_id,
        subscription_id=subscription_id,
        installment_id=installment_id,
    )
    return await expense_repository.create(session, entry)


# Validates that every provided FK belongs to the user, raising NotFoundError (router -> 404) for
# any that don't. Stops an expense from being attached to — or stale-marking — another user's
# credit card / payment obligation / subscription / installment (SEC-4). Returns the payment obligation
# it loaded (None when no payment_obligation_id was given), so a caller can check its cursor without a
# second read.
async def _validate_owned_fks(
    session: AsyncSession,
    user: User,
    *,
    credit_card_id: int | None = None,
    payment_obligation_id: int | None = None,
    subscription_id: int | None = None,
    installment_id: int | None = None,
) -> PaymentObligation | None:
    if credit_card_id is not None and await credit_card_repository.get_by_id(session, credit_card_id, user.id) is None:
        raise NotFoundError("Credit card not found")
    obligation: PaymentObligation | None = None
    if payment_obligation_id is not None:
        obligation = await payment_obligation_repository.get_by_id(session, payment_obligation_id, user.id)
        if obligation is None:
            raise NotFoundError("Payment obligation not found")
    if subscription_id is not None and await subscription_repository.get_by_id(session, subscription_id, user.id) is None:
        raise NotFoundError("Subscription not found")
    if installment_id is not None and await installment_repository.get_by_id(session, installment_id, user.id) is None:
        raise NotFoundError("Installment not found")
    return obligation


# Refuses advancing a recurring obligation `cycles` times when the last step would move its cursor past
# the last representable date (year 9999). next_due_date has no upper bound, and the date math raises on
# such a step — a 500 — after the expense row is already written. Counted in months, before any write.
# One-off and unknown recurrences never move the date, so they pass. Raises ExpenseCyclesOutOfRangeError.
def _ensure_cursor_stays_a_date(obligation: PaymentObligation, cycles: int) -> None:
    step = OBLIGATION_MONTH_STEP.get(obligation.recurrence) if obligation.recurrence is not None else None
    if step is None:
        return
    due = obligation.next_due_date
    last_month = due.year * 12 + due.month - 1 + cycles * step
    if last_month // 12 > date_type.max.year:
        raise ExpenseCyclesOutOfRangeError(MAX_CYCLES_PER_MARK_PAID)


# Create a new expense entry. Marks any reconciliation covering the entry's date stale (Phase 3, Step 5).
# When payment_obligation_id is set, advances or archives the linked obligation atomically (Phase 3, Step E).
# When subscription_id or installment_id is set, advances the plan's cursor past the matched cycle
# when the matched cycle equals the current cursor (Phase 3, follow-up 3b, revised by Item 9);
# multi-jump / back-dated entries are persisted with the FK but leave the cursor untouched.
# Returns (entry, advance_result) — advance_result is None unless one of the three plan branches
# actually moved the cursor (Phase 3, follow-up Item 7); the router includes it in the response
# so the frontend toast can announce the schedule change. Mutual exclusivity at the schema layer
# means at most one branch fires per save. A recurring obligation whose next step would pass year 9999
# is refused with ExpenseCyclesOutOfRangeError (400) before the row is written, as the multi-cycle walk is.
async def create_expense(
    session: AsyncSession,
    user: User,
    *,
    date: date_type,
    amount: Decimal,
    currency: str,
    category: ExpenseCategory | None = None,
    notes: str | None = None,
    payment_method: str | None = None,
    credit_card_id: int | None = None,
    account_id: int | None = None,
    source: str = "manual",
    payment_obligation_id: int | None = None,
    subscription_id: int | None = None,
    installment_id: int | None = None,
) -> tuple[ExpenseEntry, AdvanceResult | None]:
    # Held from before the insert until the commit, so two writers never move one plan from the same date.
    await plan_lock_service.lock_plans(
        session,
        user.id,
        obligation_ids=[payment_obligation_id],
        subscription_ids=[subscription_id],
        installment_ids=[installment_id],
        account_ids=[account_id],
    )
    obligation = await _validate_owned_fks(
        session,
        user,
        credit_card_id=credit_card_id,
        payment_obligation_id=payment_obligation_id,
        subscription_id=subscription_id,
        installment_id=installment_id,
    )
    if obligation is not None:
        _ensure_cursor_stays_a_date(obligation, 1)
    await account_service.validate_account_link(session, user, account_id, currency)
    entry = await _insert_expense_row(
        session,
        user,
        date=date,
        amount=amount,
        currency=currency,
        category=category,
        notes=notes,
        payment_method=payment_method,
        credit_card_id=credit_card_id,
        account_id=account_id,
        source=source,
        payment_obligation_id=payment_obligation_id,
        subscription_id=subscription_id,
        installment_id=installment_id,
    )
    if credit_card_id is not None:
        await card_reconciliation_service.mark_stale_for_date(session, credit_card_id, currency, date)
    advance_result: AdvanceResult | None = None
    if payment_obligation_id is not None:
        advance_result = await payment_obligation_service.advance_or_archive(session, payment_obligation_id, user)
    elif subscription_id is not None:
        advance_result = await subscription_service.advance_for_manual_entry(session, subscription_id, user, date)
    elif installment_id is not None:
        advance_result = await installment_service.advance_for_manual_entry(session, installment_id, user, date)
    # Retire the expenses first-run sample once the user has their first expense.
    await settings_service.retire_sample(session, user.id, "expenses")
    await session.commit()
    return entry, advance_result


# Pre-pays N obligation cycles atomically in one Mark Paid click (Phase 3, follow-up Item 2).
# Inserts `cycles` expense rows all dated `date` and advances next_due_date `cycles` times
# before a single session.commit() — all-or-nothing. Returns (last_entry, advance_result) where
# advance_result spans the full walk: previous_cursor is the obligation's cursor BEFORE the
# loop, new_cursor is where it ended after the final advance. The session's framework-level
# context manager (db.py:get_session) rolls back on any raised exception, so the function
# doesn't need its own try/except — any in-loop raise discards every pending insert + cursor
# mutation. The reconciliation stale mark fires ONCE after the loop (idempotent regardless of
# how many rows landed). Raises:
#   - NotFoundError when the obligation can't be found / isn't owned (router → 404 via global handler)
#   - ExpenseCyclesOutOfRangeError when cycles is outside [1, MAX_CYCLES_PER_MARK_PAID] or the
#     walk would step the cursor past the last representable date (year 9999),
#     ExpenseCycleObligationNotRecurringError when the obligation isn't recurring with a known
#     recurrence pattern, and ExpenseCycleObligationGoneError when a concurrent transaction deletes
#     the obligation mid-loop — each its own code, mapped by the global DomainError handler
#     (409 for the concurrent delete, 400 for the other two).
# Sub/installment IDs are forbidden by the schema validator on the multi-cycle path so they're
# not threaded through.
async def create_expenses_for_obligation_cycles(
    session: AsyncSession,
    user: User,
    *,
    cycles: int,
    date: date_type,
    amount: Decimal,
    currency: str,
    payment_obligation_id: int,
    category: ExpenseCategory | None = None,
    notes: str | None = None,
    payment_method: str | None = None,
    credit_card_id: int | None = None,
    source: str = "manual",
) -> tuple[ExpenseEntry, AdvanceResult]:
    # Defensive cycles bound. The schema enforces 1..MAX_CYCLES_PER_MARK_PAID on the HTTP
    # path; this guard catches internal callers and survives `python -O` (`assert` would not).
    if cycles < 1 or cycles > MAX_CYCLES_PER_MARK_PAID:
        raise ExpenseCyclesOutOfRangeError(MAX_CYCLES_PER_MARK_PAID)

    # SEC-4: get_obligation below validates the obligation FK, but the card FK has no other
    # owner check before its post-loop stale-mark, so validate it here.
    await _validate_owned_fks(session, user, credit_card_id=credit_card_id)
    await plan_lock_service.lock_plans(session, user.id, obligation_ids=[payment_obligation_id])
    obligation = await payment_obligation_service.get_obligation(session, payment_obligation_id, user)
    # Recurrence must be a known cycle value — None is one-off, any string not in
    # OBLIGATION_MONTH_STEP would otherwise pass the `is None` check but produce N
    # rows with a frozen cursor (compute_obligation_advance returns the date unchanged
    # for unrecognised recurrence values).
    if obligation.recurrence is None or obligation.recurrence not in OBLIGATION_MONTH_STEP:
        raise ExpenseCycleObligationNotRecurringError()
    _ensure_cursor_stays_a_date(obligation, cycles)

    first_previous_cursor: str | None = None
    last_entry: ExpenseEntry | None = None
    last_advance: AdvanceResult | None = None
    for _ in range(cycles):
        last_entry = await _insert_expense_row(
            session,
            user,
            date=date,
            amount=amount,
            currency=currency,
            category=category,
            notes=notes,
            payment_method=payment_method,
            credit_card_id=credit_card_id,
            source=source,
            payment_obligation_id=payment_obligation_id,
        )
        advance = await payment_obligation_service.advance_or_archive(session, payment_obligation_id, user)
        # advance_or_archive returns None only when the obligation can't be found —
        # a concurrent delete between the initial get_obligation and this lookup. Surface
        # explicitly rather than silently dropping the cursor change from the response
        # toast (which would also leave dangling FK rows in the partial batch).
        if advance is None:
            raise ExpenseCycleObligationGoneError()
        last_advance = advance
        if first_previous_cursor is None:
            first_previous_cursor = advance.previous_cursor

    # Stale-mark fires once for the whole batch (idempotent + every row shares card+currency+date).
    if credit_card_id is not None:
        await card_reconciliation_service.mark_stale_for_date(session, credit_card_id, currency, date)

    # Coalesce so the toast reads "before loop -> after N advances" instead of "step N-1 -> step N".
    # last_entry / last_advance / first_previous_cursor are all guaranteed non-None at this point
    # because cycles >= 1 and the loop body raises rather than yielding None.
    assert last_entry is not None and last_advance is not None and first_previous_cursor is not None
    coalesced = replace(last_advance, previous_cursor=first_previous_cursor)
    # Retire the expenses first-run sample once the user has their first expense.
    await settings_service.retire_sample(session, user.id, "expenses")
    await session.commit()
    return last_entry, coalesced


# Update an existing expense entry. Only provided fields are changed. Rejects a reconciliation's
# adjustment row with ReconciliationOwnedEntryError (409) — change it via its reconciliation.
# Marks stale on both the prior and the new (card, currency, date) when either has credit_card_id.
# Commitment FK transitions trigger the symmetric advance / reverse model (Phase 3, follow-up
# Items 10 + symmetric edit, audit round 2). For each FK type independently:
#   - X -> None (clear)          : reverse OLD plan if this expense was its most-recent linked.
#   - None -> Y (add)            : advance NEW plan (subject to Item 9's matched-equals-current rule).
#   - X -> Y (swap, same type)   : reverse OLD plan + advance NEW plan.
#   - cross-type swap            : reverse OLD plan + advance NEW plan (different plan types).
#   - unchanged FK, date moved   : reverse OLD date + advance NEW date on the SAME sub/installment
#                                  (self-gating primitives → inert unless this expense governs the
#                                  cursor top; obligations exempt — they archive with no cursor).
#   - unchanged FK + same date   : no-op.
# Mutual exclusivity at the row level (at most one OLD FK set) + the Pydantic validator
# (at most one NEW FK set) means at most one reverse target and at most one advance target
# fire per FK transition; the same-plan date edit points both at one plan. The response carries
# at most one of each. Returns (entry, advance_result, reverse_result) so the router can populate
# the response's advance_change + reverse_change fields for the frontend toast.
async def update_expense(
    session: AsyncSession,
    expense_id: int,
    user: User,
    **fields: object,
) -> tuple[ExpenseEntry, AdvanceResult | None, ReverseResult | None]:
    entry = await _lock_for_change(session, expense_id, user, fields)
    # A reconciliation's adjustment is derived — its amount IS the recorded difference. Refuse before
    # anything is read or mutated, so a rejected request writes nothing.
    ensure_not_reconciliation_owned(entry.reconciliation_id, entry.account_reconciliation_id)
    old_card_id = entry.credit_card_id
    old_currency = entry.currency
    old_date = entry.date
    old_amount = entry.amount
    old_obligation_id = entry.payment_obligation_id
    old_subscription_id = entry.subscription_id
    old_installment_id = entry.installment_id

    # New FK values: if the client set the field, take their value; otherwise hold the
    # prior value (no change). Preserves the JSON Merge Patch convention (omitted = unchanged).
    new_obligation_id = fields["payment_obligation_id"] if "payment_obligation_id" in fields else old_obligation_id
    new_subscription_id = fields["subscription_id"] if "subscription_id" in fields else old_subscription_id
    new_installment_id = fields["installment_id"] if "installment_id" in fields else old_installment_id
    new_card_id = fields["credit_card_id"] if "credit_card_id" in fields else old_card_id
    new_date = fields["date"] if "date" in fields else old_date

    # Effective payment pairing after the merge: a kept-or-set card id requires the
    # effective method to be credit_card (the schema validator only sees same-request pairs).
    new_payment_method = fields["payment_method"] if "payment_method" in fields else entry.payment_method
    if new_card_id is not None and new_payment_method != PaymentMethod.credit_card:
        raise PaymentPairingError()

    # Reverse target: OLD plan that loses this expense. At most one fires (mutual exclusivity
    # on the row guarantees at most one old FK is set). Resolve most-recent BEFORE mutation
    # so the check sees the row still linked.
    reverse_target: tuple[str, int] | None = None
    if old_obligation_id is not None and new_obligation_id != old_obligation_id:
        if await expense_repository.is_most_recent_linked_obligation_expense(session, user.id, old_obligation_id, entry.id):
            reverse_target = ("obligation", old_obligation_id)
    elif old_subscription_id is not None and new_subscription_id != old_subscription_id:
        if await expense_repository.is_most_recent_linked_subscription_expense(session, user.id, old_subscription_id, entry.id):
            reverse_target = ("subscription", old_subscription_id)
    elif old_installment_id is not None and new_installment_id != old_installment_id:
        if await expense_repository.is_most_recent_linked_installment_expense(session, user.id, old_installment_id, entry.id):
            reverse_target = ("installment", old_installment_id)

    # Advance target: NEW plan that gains this expense. At most one fires (Pydantic validator
    # caps NEW FKs at one set value). Fires on add (None -> Y) and on swap (X -> Y where Y
    # differs from X across same or different FK types).
    advance_target: tuple[str, int] | None = None
    if new_obligation_id is not None and new_obligation_id != old_obligation_id:
        advance_target = ("obligation", new_obligation_id)
    elif new_subscription_id is not None and new_subscription_id != old_subscription_id:
        advance_target = ("subscription", new_subscription_id)
    elif new_installment_id is not None and new_installment_id != old_installment_id:
        advance_target = ("installment", new_installment_id)

    # Same-plan date edit: the subscription/installment link stays but its date moved, so model it
    # as unlink-at-old-date + relink-at-new-date to keep the cursor consistent with delete+create.
    # The reverse fires only when this row is the most-recent link for the plan — the same
    # is_most_recent gate the FK-swap (above) and delete paths use, since only the newest link's
    # date can govern the cursor top — AND its old date actually advanced the cursor (reverse_for_unlink
    # recomputes that). The advance re-claims the cursor cycle when the new date lands on it
    # (advance_for_manual_entry self-gates), mirroring create. So an edit that is below the cursor
    # OR is not the most-recent link is inert. Obligations archive once and carry no cursor, so
    # they're exempt. (A date edit on a non-most-recent link that DID over-subscribe the cursor
    # cycle is the locked recompute-from-all-linked residual, shared with delete+create.)
    if reverse_target is None and advance_target is None and new_date != old_date:
        if new_subscription_id is not None:
            if await expense_repository.is_most_recent_linked_subscription_expense(session, user.id, new_subscription_id, entry.id):
                reverse_target = ("subscription", new_subscription_id)
            advance_target = ("subscription", new_subscription_id)
        elif new_installment_id is not None:
            if await expense_repository.is_most_recent_linked_installment_expense(session, user.id, new_installment_id, entry.id):
                reverse_target = ("installment", new_installment_id)
            advance_target = ("installment", new_installment_id)

    # SEC-4: validate any newly-set or changed FK belongs to the user before mutating the row or
    # stale-marking a card. Unchanged FKs were already validated when first attached.
    new_obligation = await _validate_owned_fks(
        session,
        user,
        credit_card_id=new_card_id if new_card_id != old_card_id else None,
        payment_obligation_id=new_obligation_id if new_obligation_id != old_obligation_id else None,
        subscription_id=new_subscription_id if new_subscription_id != old_subscription_id else None,
        installment_id=new_installment_id if new_installment_id != old_installment_id else None,
    )
    # A newly linked obligation is advanced below; refuse the edit up front, as create does, when that
    # advance would move its cursor past year 9999.
    if new_obligation is not None:
        _ensure_cursor_stays_a_date(new_obligation, 1)

    # Effective account link (request field over stored) must be owned + currency-matched, and a
    # credit-card expense never draws an account directly. The schema validator only sees same-request
    # pairs, so enforce the effective account rule here too (mirrors the card-pairing guard above).
    new_account_id = fields["account_id"] if "account_id" in fields else entry.account_id
    new_currency = fields["currency"] if "currency" in fields else entry.currency
    if new_account_id is not None and new_payment_method == PaymentMethod.credit_card:
        raise AccountCardExclusivityError()
    await account_service.validate_account_link(session, user, new_account_id, new_currency)

    for key, value in fields.items():
        setattr(entry, key, value)
    await expense_repository.save(session, entry)

    # Only an edit that actually moves a bucket balance invalidates a statement. Notes, category and
    # the plan links do not, and flagging on those is not harmless: staleness reaches every statement
    # from the row's date forward, so a typo fix on an old charge would turn years of reconciled
    # statements amber and demand a manual re-run of each.
    moved = entry.credit_card_id != old_card_id or entry.currency != old_currency or entry.date != old_date
    balance_changed = moved or entry.amount != old_amount
    touched = []
    if old_card_id is not None and balance_changed:
        touched.append((old_card_id, old_currency, old_date))
    if entry.credit_card_id is not None and moved:
        touched.append((entry.credit_card_id, entry.currency, entry.date))
    await card_reconciliation_service.mark_stale_for_buckets(session, touched)

    reverse_result: ReverseResult | None = None
    if reverse_target is not None:
        plan_type, plan_id = reverse_target
        if plan_type == "obligation":
            reverse_result = await payment_obligation_service.reverse_for_unlink(session, plan_id, user)
        elif plan_type == "subscription":
            # Pass the row's pre-edit date: the reverse fires only if that link's advance
            # decision (recomputed) actually moved the cursor.
            reverse_result = await subscription_service.reverse_for_unlink(session, plan_id, user, old_date)
        elif plan_type == "installment":
            reverse_result = await installment_service.reverse_for_unlink(session, plan_id, user, old_date)

    advance_result: AdvanceResult | None = None
    if advance_target is not None:
        plan_type, plan_id = advance_target
        if plan_type == "obligation":
            advance_result = await payment_obligation_service.advance_or_archive(session, plan_id, user)
        elif plan_type == "subscription":
            advance_result = await subscription_service.advance_for_manual_entry(session, plan_id, user, entry.date)
        elif plan_type == "installment":
            advance_result = await installment_service.advance_for_manual_entry(session, plan_id, user, entry.date)

    await read_back(session, entry)
    await session.commit()
    return entry, advance_result, reverse_result


# Delete an expense entry. Marks any reconciliation covering the entry's date stale. Rejects a
# reconciliation's adjustment row with ReconciliationOwnedEntryError (409) — delete the
# reconciliation to drop its adjustment.
# When the deleted row had a commitment FK AND was the most-recent linked expense for that FK,
# the plan's cursor walks back one step (Phase 3, follow-up Item 10). Returns the reverse_result
# so the router can include the cursor delta in the response body for Item 7's toast.
async def delete_expense(session: AsyncSession, expense_id: int, user: User) -> ReverseResult | None:
    entry = await _lock_for_change(session, expense_id, user)
    # Deleting the adjustment would orphan its reconciliation: the reverse pointer is ON DELETE SET
    # NULL, so the reconciliation survives still claiming a difference it no longer applies while the
    # balance snaps back. Only deleting the reconciliation cascades cleanly.
    ensure_not_reconciliation_owned(entry.reconciliation_id, entry.account_reconciliation_id)
    old_card_id = entry.credit_card_id
    old_currency = entry.currency
    old_date = entry.date
    old_obligation_id = entry.payment_obligation_id
    old_subscription_id = entry.subscription_id
    old_installment_id = entry.installment_id

    # Resolve most-recent-linked BEFORE delete — once the row is gone, the check would see
    # the next-newest row as "most recent" and reverse wouldn't fire when it should.
    reverse_target: tuple[str, int] | None = None
    if old_obligation_id is not None:
        if await expense_repository.is_most_recent_linked_obligation_expense(session, user.id, old_obligation_id, entry.id):
            reverse_target = ("obligation", old_obligation_id)
    elif old_subscription_id is not None:
        if await expense_repository.is_most_recent_linked_subscription_expense(session, user.id, old_subscription_id, entry.id):
            reverse_target = ("subscription", old_subscription_id)
    elif old_installment_id is not None:
        if await expense_repository.is_most_recent_linked_installment_expense(session, user.id, old_installment_id, entry.id):
            reverse_target = ("installment", old_installment_id)

    await expense_repository.delete(session, entry)
    if old_card_id is not None:
        await card_reconciliation_service.mark_stale_for_date(session, old_card_id, old_currency, old_date)

    reverse_result: ReverseResult | None = None
    if reverse_target is not None:
        plan_type, plan_id = reverse_target
        if plan_type == "obligation":
            reverse_result = await payment_obligation_service.reverse_for_unlink(session, plan_id, user)
        elif plan_type == "subscription":
            reverse_result = await subscription_service.reverse_for_unlink(session, plan_id, user, old_date)
        elif plan_type == "installment":
            reverse_result = await installment_service.reverse_for_unlink(session, plan_id, user, old_date)

    await session.commit()
    return reverse_result


# Looks up the most recent scheduler-generated expense (source IN subscription/installment)
# that matches the candidate manual entry on card/currency/amount within ±DUPE_MATCH_WINDOW_DAYS.
# `exclude_expense_id` is passed from the edit flow so the row being edited doesn't match
# itself when it happens to be auto-tagged. Returns None when nothing matches.
async def find_auto_charge_match(
    session: AsyncSession,
    user: User,
    *,
    credit_card_id: int,
    currency: str,
    amount: Decimal,
    target_date: date_type,
    exclude_expense_id: int | None = None,
) -> AutoChargeMatchResult | None:
    match = await expense_repository.find_auto_charge_match(
        session,
        user.id,
        credit_card_id=credit_card_id,
        currency=currency,
        amount=amount,
        target_date=target_date,
        window_days=DUPE_MATCH_WINDOW_DAYS,
        exclude_expense_id=exclude_expense_id,
    )
    if match is None:
        return None
    if match.source == "subscription" and match.subscription_id is not None:
        plan = await subscription_repository.get_by_id(session, match.subscription_id, user.id)
    elif match.source == "installment" and match.installment_id is not None:
        plan = await installment_repository.get_by_id(session, match.installment_id, user.id)
    else:
        return None
    if plan is None:
        return None
    return AutoChargeMatchResult(
        expense_id=match.id,
        date=match.date,
        source=match.source,
        source_plan_id=plan.id,
        source_plan_name=plan.name,
    )


# Returns the preview decision for a manual entry's effect on the linked plan's cursor
# (Phase 3, follow-up 3b). The frontend calls this from the expense form to decide whether
# to show the soft-confirm dialog before save. Exactly one of subscription_id / installment_id
# must be provided; raises NotFoundError when the referenced plan doesn't belong to the user.
# The "neither set" branch is defensive — the router enforces mutual exclusivity with 400 —
# and is unreachable in practice via the HTTP path.
async def find_cycle_advance_decision(
    session: AsyncSession,
    user: User,
    *,
    subscription_id: int | None = None,
    installment_id: int | None = None,
    entry_date: date_type,
) -> CycleAdvanceDecision:
    if subscription_id is not None:
        sub = await subscription_repository.get_by_id(session, subscription_id, user.id)
        if sub is None:
            raise NotFoundError("Subscription not found.")
        return subscription_service.compute_subscription_advance_for_manual_entry(sub, entry_date)
    if installment_id is not None:
        inst = await installment_repository.get_by_id(session, installment_id, user.id)
        if inst is None:
            raise NotFoundError("Installment not found.")
        return installment_service.compute_installment_advance_for_manual_entry(inst, entry_date)
    raise NotFoundError("Either subscription_id or installment_id is required.")
