# Business logic for pots: the container co-ownership attaches to, its per-member permissions, and
# its value (NAV).
#
# The two governing rules from the group layer hold here unchanged, and the permission checks are
# shaped by them:
#   * ownership is a property of the record, never of the login — nothing is filtered by user_id; the
#     dual-scope RLS policies do the scoping;
#   * administration never grants visibility — a group admin manages a pot's settings and permissions
#     and gains no additional access to any member's data. `role` appears in no read path here.
#
# Visibility and write access are checked in two distinct steps, never one. `require_visible`
# answers "may you see this pot at all" and maps invisible to NotFoundError, so probing ids cannot
# distinguish a pot that is hidden from one that does not exist. `require_writable` answers "may you
# change it" and is a 403, which is safe precisely because it is only ever reached by someone who
# already passed the first check.
#
# create_pot is the one function that takes the privileged session, for the same reason create_group
# does: a pot's first permission row is exactly what app_can_view_pot reads, so the insert cannot
# satisfy its own predicate. Widening the policy with an author escape hatch would outlive the
# author's own membership, so the bootstrap runs on the admin session (renly_admin) instead.

import logging
from dataclasses import dataclass
from datetime import date as date_type
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import (
    AccountHasLinkedEntriesError,
    AccountOwnsPotError,
    ExchangeRateUnavailableError,
    GroupMemberOwnsPotError,
    GroupMemberPotChangePendingError,
    NotFoundError,
    NotificationDispatch,
    PotAlreadyDividedError,
    PotDollarRateAlreadyAgreedError,
    PotDollarRateNotYoursError,
    PotDollarRateOwnerRequiredError,
    PotDollarRateProposalPendingError,
    PotDollarRateUnchangedError,
    PotHasHoldingsError,
    PotHoldingAddDividedError,
    PotHoldingInactiveError,
    PotHoldingNotPositiveError,
    PotHoldingUnvaluedError,
    PotValuation,
    PotWriteRequiredError,
    dollar_rate_consent,
    is_valuation_overdue,
    ownership_percentages,
    period_ends,
    replay_units,
    series_interval,
    share_values,
    total_units,
    unit_price,
    units_for_amount,
)
from app.models.account import Account
from app.models.exchange_rate import DollarRate
from app.models.group import Group, GroupMember, GroupMemberRole
from app.models.investment import Investment
from app.models.notification import NotificationEvent
from app.models.pot import OwnershipEventType, Pot, PotCadence, PotMemberPermission, PotVisibility
from app.models.shared_audit import AuditAction, AuditEntityType
from app.models.snapshot import InvestmentSnapshot
from app.models.user import User
from app.repositories import (
    account_repository,
    card_settlement_repository,
    expense_repository,
    group_money_settings_repository,
    group_repository,
    group_settlement_repository,
    income_repository,
    investment_repository,
    metrics_repository,
    pot_ownership_repository,
    pot_repository,
    shared_expense_repository,
    shared_income_repository,
    snapshot_repository,
    transfer_repository,
)
from app.repositories.utils import read_back
from app.schemas.pot import (
    PotDollarRateProposalResponse,
    PotDollarRateResponse,
    PotHoldingResponse,
    PotHoldingsResponse,
    PotMemberShareResponse,
    PotPermissionResponse,
    PotResponse,
    PotValueSeriesPoint,
    PotValueSeriesResponse,
)
from app.services import account_service, exchange_rate_service, notification_service, shared_audit_service
from app.utils.metrics import RateLookup, convert_value
from app.utils.pagination import MAX_LIST_ROWS

logger = logging.getLogger(__name__)

ZERO = Decimal(0)

# The composition segment a pot's cash accounts contribute to — the same 'cash' label the dashboard
# already gives a private account, so a member's share of a jointly-held bank account lands in the
# slice they would look for it in. Investments contribute under their own category instead.
CASH_BUCKET = "cash"


# Whether a seat may see a pot, resolved exactly as the app_can_view_pot SQL helper does: an explicit
# permission row if there is one, otherwise the pot's visibility default. Kept in one function for the
# same reason the helper is one function — two copies of a permission rule are two things that can
# disagree, and here the second copy would disagree with the database itself.
def _may_view(pot: Pot, permission: PotMemberPermission | None) -> bool:
    if permission is not None:
        return permission.can_view
    return pot.visibility == PotVisibility.members


# Whether a seat may write to a pot. Unlike viewing, there is no visibility-style default: write is
# granted per member and nowhere else, so a pot with no permission rows is readable by its group and
# writable by nobody.
#
# Public, unlike its viewing sibling, because the ownership ledger has exactly ONE act that is not
# gated on write access — a named counterparty deleting the re-agreement that moved their own units —
# and it still has to ask this same question about every OTHER act. A second copy of the rule there is
# the copy that eventually disagrees with this one.
def may_write(permission: PotMemberPermission | None) -> bool:
    return permission is not None and permission.can_write


# The payload every pot notification carries, plus whatever the specific event adds. One function
# because the four keys are a CONTRACT with the web's feed renderer and with the email/push templates,
# and a second producer spelling them out inline is a second copy of that contract.
#
# `pot` is the pot's raw name and may be NULL — a group's default pot has none — and it is left NULL
# rather than filled in here, because the label a nameless pot reads under is LOCALIZED while this
# payload is shared by every recipient whatever language each of them uses. Each renderer applies its
# own fallback in the reader's own language: `notification_templates._readable` for email and push, and
# `notificationRow`'s `potFallback` on the web for the feed.
def notification_payload(pot: Pot, group: Group | None, extra: dict) -> dict:
    return {"group_id": pot.group_id, "group": group.name if group else None, "pot_id": pot.id, "pot": pot.name, **extra}


# The accounts that should hear about something happening to a pot.
#
# The group's own rule (`group_service.list_notifiable_user_ids`) is not enough here, because a pot is
# not necessarily visible to the whole group: an 'owners' pot, or a member with can_view false, must not
# be told about a movement in something they cannot see — the notification would disclose exactly what
# the policy hides. So this asks the pot's own predicate, through the SAME `_may_view` / `may_write`
# functions require_visible and require_writable use. Reusing them keeps the count of copies of that
# rule at two (this Python one and the app_can_view_pot SQL helper, which test_rls_pot_scope pins
# together) rather than adding a third.
#
# `require_write` picks which question is asked, and the reminder is the reason it exists: only a member
# with write access can snapshot a shared holding, so a nudge to re-value a pot is addressed to the
# people who can act on it. Every other pot event goes to everyone who can see it.
#
# One roster query and one permissions query, both batched — never a permission lookup per member.
async def list_notifiable_user_ids(session: AsyncSession, pot: Pot, *, require_write: bool = False, exclude_user_id: int | None = None) -> list[int]:
    members = await group_repository.list_members(session, pot.group_id)
    permissions = {p.member_id: p for p in await pot_repository.list_permissions(session, pot.id)}

    def allowed(member: GroupMember) -> bool:
        permission = permissions.get(member.id)
        return may_write(permission) if require_write else _may_view(pot, permission)

    return [
        member.user_id
        for member in members
        if member.is_active and member.user_id is not None and member.user_id != exclude_user_id and allowed(member)
    ]


# The batch counterpart of list_notifiable_user_ids, for a caller that has already loaded the roster
# and the permission rows — the hourly overdue reminder, which considers every pot in the database and
# must not pay two queries per pot to find out nobody is due.
#
# It lives here rather than in that job so the write rule stays behind `may_write`: the module comment
# above says there are meant to be exactly two copies of it (this Python side and the app_can_write_pot
# SQL helper), and a third one reached from a background job is precisely the copy nobody would notice
# had drifted.
def writer_user_ids(pot: Pot, members: list[GroupMember], permissions: list[PotMemberPermission]) -> list[int]:
    by_member = {permission.member_id: permission for permission in permissions}
    return [member.user_id for member in members if member.is_active and member.user_id is not None and may_write(by_member.get(member.id))]


# Resolves the caller's active seat in the pot's group plus their permission row, or raises
# NotFoundError. Used as the visibility gate: a non-member, a former member and a member without view
# permission all get the same 404 as a pot that does not exist.
async def require_visible(session: AsyncSession, pot_id: int, user: User) -> tuple[Pot, GroupMember, PotMemberPermission | None]:
    pot = await pot_repository.get_by_id(session, pot_id)
    if pot is None:
        raise NotFoundError("Pot not found")
    member = await group_repository.get_member_by_user(session, pot.group_id, user.id)
    if member is None or not member.is_active:
        raise NotFoundError("Pot not found")
    permission = await pot_repository.get_permission(session, pot.id, member.id)
    if not _may_view(pot, permission):
        raise NotFoundError("Pot not found")
    return (pot, member, permission)


# Resolves the caller's seat and requires write access to the pot. Separate from require_visible on
# purpose: "can you see it" and "can you change it" are different questions, and collapsing them is
# how a write-only rule ends up gating a read.
# Public because pot_ownership_service gates every ledger write on the same rule, and two copies of a
# permission check are two things that can disagree.
async def require_writable(session: AsyncSession, pot_id: int, user: User) -> tuple[Pot, GroupMember]:
    pot, member, permission = await require_visible(session, pot_id, user)
    if not may_write(permission):
        raise PotWriteRequiredError()
    return (pot, member)


# One figure restated in the pot's base currency, or None when it cannot be stated there at all.
#
# One function because the NAV sum and the holdings read must agree about what a holding is worth;
# what they do with a None is where they deliberately differ. The NAV abandons the whole sum (an
# under-stated NAV would misprice every unit issued against it), while the holdings read leaves that
# one row's base figure unknown and still lists the holding.
def _to_base_currency(value: Decimal, currency: str, base_currency: str, rate_map) -> Decimal | None:
    if currency == base_currency:
        return value
    if rate_map is None:
        return None
    return convert_value(value, currency, base_currency, rate_map)


# The rates a pot's own figures convert at: the stored rates read under the POT's dollar rate, whoever
# is asking. Every shared figure goes through here — the NAV, the unit price derived from it, a
# contribution's value and the value series — so two members with different personal preferences see
# the same pot in its base currency and units are issued at one rate whoever contributes. `lookup` is
# any RateLookup the request already built; only its loaded rates are reused, never its preference.
# The one conversion that follows the READER's preference is the step out of the base currency into
# their own display currency, which happens in the caller (shared_worth_service) and never here.
def _pot_rates(pot: Pot, lookup: RateLookup) -> RateLookup:
    return lookup.for_dollar_preference(pot.dollar_rate)


# Adds a set of holdings' figures to a running total in the pot's base currency, or answers None the
# moment the total stops being statable in full. A `None` figure is a holding nobody has valued.
#
# THE one place the NAV's refusal rule lives, shared by the point-in-time valuation and the value
# series — because a series whose points were computed by a second copy of this rule is a second
# algorithm that has to agree with the first at every date, and the shape to watch for (§18) is
# exactly a sum that drops a term instead of refusing.
#
# Each figure arrives labelled with the BUCKET it contributes to — an investment's category, or `cash`
# for an account — so the dashboard's composition can attribute a member's share of the pot across the
# same segments a private holding lands in. Returns (total, per-bucket additions); the value series
# ignores the second element, and it is returned rather than accumulated through a mutable argument so
# a refusal leaves the caller with nothing partial to mistake for an answer.
def _add_holdings(
    total: Decimal,
    figures: list[tuple[str, tuple[Decimal, str] | None]],
    base_currency: str,
    rate_map,
) -> tuple[Decimal, dict[str, Decimal]] | None:
    buckets: dict[str, Decimal] = {}
    for bucket, figure in figures:
        if figure is None:
            return None
        converted = _to_base_currency(figure[0], figure[1], base_currency, rate_map)
        if converted is None:
            return None
        total += converted
        buckets[bucket] = buckets.get(bucket, ZERO) + converted
    return (total, buckets)


# What a pot HOLDS at a date, and how current that is — the half of a valuation that needs no
# conversion, no rate lookup and no balance arithmetic.
#
# Extracted so freshness has exactly one implementation. Two things ask it: every surface that shows a
# pot's "as of" date (through get_valuation), and the overdue reminder, which runs over every pot in
# the database hourly and must not pay for a NAV to learn a date. §20 made the same move for the value
# series, and for the same reason — two ways to compute one figure is the shape that goes wrong quietly.
@dataclass(frozen=True)
class _Holdings:
    investments: list[Investment]
    snapshots: dict[int, InvestmentSnapshot]
    accounts: list[Account]
    # The OLDEST of the latest snapshots, because the pot's value is only as current as its stalest
    # term — one holding nobody has touched since March makes the whole figure a March figure, however
    # fresh the rest are. None when any investment has no snapshot at all.
    valued_as_of: date_type | None
    holds_anything: bool


async def _holdings_at(session: AsyncSession, pot: Pot, *, as_of_date: date_type) -> _Holdings:
    investments = await pot_repository.list_active_investments(session, pot.id)
    investment_ids = [investment.id for investment in investments]
    # Bounded by the date, not filtered after the fact — see the repository comment. Without the
    # bound, valuing a pot at a past date silently omits every investment snapshotted since, and
    # a back-dated ownership event would be priced against that understated NAV.
    snapshots = await snapshot_repository.get_latest_by_investments(session, investment_ids, as_of_date=as_of_date) if investment_ids else {}
    accounts = await pot_repository.list_accounts(session, pot.id)
    return _assemble_holdings(investments, snapshots, accounts, as_of_date=as_of_date)


# What each of several pots holds at one date, keyed by pot id, for a FIXED number of queries however
# many pots there are — the dashboard values every pot the caller can see, and the per-pot read costs
# three queries a pot before a single balance is summed (U17). Same three reads, each over every pot
# at once, assembled by the same function, so the batch and the single read cannot disagree.
async def _holdings_at_many(session: AsyncSession, pots: list[Pot], *, as_of_date: date_type) -> dict[int, _Holdings]:
    pot_ids = [pot.id for pot in pots]
    investments_by_pot = await pot_repository.list_active_investments_by_pots(session, pot_ids)
    investment_ids = [investment.id for investments in investments_by_pot.values() for investment in investments]
    snapshots = await snapshot_repository.get_latest_by_investments(session, investment_ids, as_of_date=as_of_date) if investment_ids else {}
    accounts_by_pot = await pot_repository.list_accounts_by_pots(session, pot_ids)
    return {
        pot.id: _assemble_holdings(investments_by_pot.get(pot.id, []), snapshots, accounts_by_pot.get(pot.id, []), as_of_date=as_of_date)
        for pot in pots
    }


# One pot's holdings from rows already loaded. `snapshots` may carry other pots' investments too (the
# batch read loads them all at once); only this pot's own are kept, so a pot's _Holdings is the same
# value whichever read produced it.
def _assemble_holdings(
    investments: list[Investment],
    snapshots: dict[int, InvestmentSnapshot],
    accounts: list[Account],
    *,
    as_of_date: date_type,
) -> _Holdings:
    investment_ids = [investment.id for investment in investments]
    own = {investment_id: snapshots[investment_id] for investment_id in investment_ids if investment_id in snapshots}
    valued_as_of: date_type | None = None
    if investment_ids:
        valued_as_of = min(snapshot.date for snapshot in own.values()) if len(own) == len(investment_ids) else None
    # An account's balance is DERIVED at the date asked about, so it is current by construction and
    # never pulls valued_as_of backwards; only a snapshot can. A pot holding accounts alone is
    # therefore known as of the date itself.
    if accounts and not investment_ids:
        valued_as_of = as_of_date
    return _Holdings(
        investments=investments,
        snapshots=own,
        accounts=accounts,
        valued_as_of=valued_as_of,
        holds_anything=bool(investments or accounts),
    )


# The pot's value on a date, in its base currency: every holding it carries, converted at that date.
# Investments contribute their latest snapshot on or before the date; accounts contribute their
# derived balance. Both reuse the existing engines unchanged, which is the whole point of co-owning
# stock in place rather than duplicating a metrics layer for shared money.
#
# Returns (nav, buckets, holdings) — `buckets` being what each composition segment contributed, in the
# pot's base currency, so a member's share of the pot can be attributed across the same segments a
# private holding lands in. It is empty whenever the NAV is None, because there is nothing to
# attribute. The NAV is None — never a partial total — in every case
# where the figure cannot be stated in full:
#
#   * a holding whose currency cannot be converted. The repo's standing fail-loud rule.
#   * a holding with no valuation at all (an investment nobody has snapshotted on or before the date).
#     Omitting it would report a complete-looking figure for an incomplete pot, and the harm is not
#     cosmetic: a contribution priced against it issues units against a value that is not the pot's,
#     which moves real value between owners. Same failure as bounding the snapshot query wrongly,
#     reached from the other direction.
#   * nothing to value at all. A NAV is a valuation OF something, and an empty sum is not "worth
#     nothing" — a pot cannot be valued at <= 0 for ownership purposes anyway (spec 5.4), so zero was
#     never a usable answer. Null is also what PotResponse documents for a pot with no holdings.
#
# An ARCHIVED holding is not counted by either query and so cannot make the NAV unknown: it
# contributes nothing to the pot's value by design, which is a different thing from being unvalued.
async def _value_pot(
    session: AsyncSession,
    pot: Pot,
    *,
    as_of_date: date_type,
    lookup: RateLookup,
) -> tuple[Decimal | None, dict[str, Decimal], _Holdings]:
    held = await _holdings_at(session, pot, as_of_date=as_of_date)
    return (await _value_holdings(session, [(pot, held)], as_of_date=as_of_date, lookup=lookup))[pot.id]


# _value_pot for several pots at once, keyed by pot id: a fixed number of queries whatever the pot
# count, which is what keeps a dashboard load from growing by fourteen statements per pot (U17).
async def _value_pots(
    session: AsyncSession,
    pots: list[Pot],
    *,
    as_of_date: date_type,
    lookup: RateLookup,
) -> dict[int, tuple[Decimal | None, dict[str, Decimal], _Holdings]]:
    held_by_pot = await _holdings_at_many(session, pots, as_of_date=as_of_date)
    return await _value_holdings(session, [(pot, held_by_pot[pot.id]) for pot in pots], as_of_date=as_of_date, lookup=lookup)


# THE valuation engine behind both reads above, over pots whose holdings are already loaded: the
# investment half per pot, then ONE balance union over every account of every pot still standing,
# then the account half per pot. Pot accounts carry no owner (`accounts_single_owner`), so one union
# over all of them resolves the same NULL owner each per-pot union would.
async def _value_holdings(
    session: AsyncSession,
    held_by_pot: list[tuple[Pot, _Holdings]],
    *,
    as_of_date: date_type,
    lookup: RateLookup,
) -> dict[int, tuple[Decimal | None, dict[str, Decimal], _Holdings]]:
    # One entry per pot: a pot listed twice would reuse its started total and have its accounts summed
    # into it twice. No caller passes one (a caller holds one seat per pot), so this only keeps it so.
    held_by_pot = list({pot.id: (pot, held) for pot, held in held_by_pot}.values())
    # Per pot, because each pot converts at its own dollar rate.
    rate_maps = {pot.id: _pot_rates(pot, lookup).get_rate_map_at(as_of_date) for pot, _ in held_by_pot}
    started: dict[int, tuple[Decimal, dict[str, Decimal]]] = {}
    for pot, held in held_by_pot:
        if not held.holds_anything:
            continue
        added = _add_holdings(ZERO, _investment_figures(held), pot.base_currency, rate_maps[pot.id])
        # Dropped here so an unconvertible investment never costs a BALANCE query — the expensive
        # read, eleven sums over every account it is handed.
        if added is not None:
            started[pot.id] = added

    # No missing case here: an account always has a balance — its opening figure at worst.
    accounts = [account for pot, held in held_by_pot if pot.id in started for account in held.accounts]
    balances = await account_service.compute_account_balances_at(session, accounts, as_of_date=as_of_date) if accounts else {}

    valued: dict[int, tuple[Decimal | None, dict[str, Decimal], _Holdings]] = {}
    for pot, held in held_by_pot:
        if pot.id not in started:
            valued[pot.id] = (None, {}, held)
            continue
        total, buckets = started[pot.id]
        if held.accounts:
            figures = [(CASH_BUCKET, (balances.get(a.id, ZERO), a.currency)) for a in held.accounts]
            added = _add_holdings(total, figures, pot.base_currency, rate_maps[pot.id])
            if added is None:
                valued[pot.id] = (None, {}, held)
                continue
            total, cash_buckets = added
            # Added rather than merged. No investment category is called `cash` today, so the two maps
            # are disjoint and a mutation sweep confirms this is UNREACHABLE — reverting it to
            # `{**a, **b}` leaves the whole suite green, and no fixture can distinguish the two without
            # inventing an enum member that does not exist. It stays for the reason `_CASH_STATUSES`
            # stays in group_settlement_repository: it is correct about MEANING rather than about
            # today's enum, and a merge would silently DROP one side's money on a collision instead of
            # summing it.
            for bucket, value in cash_buckets.items():
                buckets[bucket] = buckets.get(bucket, ZERO) + value
        valued[pot.id] = (total, buckets, held)
    return valued


# Each held investment's figure, labelled with the composition bucket it contributes to. A `None`
# figure is an investment nobody has snapshotted on or before the date, which is what makes the whole
# NAV unknown rather than smaller.
def _investment_figures(held: _Holdings) -> list[tuple[str, tuple[Decimal, str] | None]]:
    return [
        (
            investment.category.value,
            None if investment.id not in held.snapshots else (held.snapshots[investment.id].value, held.snapshots[investment.id].currency),
        )
        for investment in held.investments
    ]


# Whether the pot is behind on its own cadence. THE one call site of the rule, so the point-in-time
# valuation, the value series and the overdue reminder cannot answer it three different ways.
def _is_overdue(pot: Pot, held: _Holdings, today: date_type) -> bool:
    return is_valuation_overdue(
        cadence=pot.snapshot_cadence,
        valued_as_of=held.valued_as_of,
        holds_anything=held.holds_anything,
        today=today,
    )


# The pot's value on a date plus how current that value is: see PotValuation for what each null means.
#
# Freshness is measured against `as_of_date` rather than against the wall clock, so a pot valued at a
# past date answers "was it up to date then" instead of mixing two frames in one response. Every
# surface that shows freshness asks about today, which is the parameter's default at every caller.
async def get_valuation(
    session: AsyncSession,
    pot: Pot,
    *,
    as_of_date: date_type,
    lookup: RateLookup,
) -> PotValuation:
    nav, _, held = await _value_pot(session, pot, as_of_date=as_of_date, lookup=lookup)
    return PotValuation(nav=nav, valued_as_of=held.valued_as_of, is_stale=_is_overdue(pot, held, as_of_date))


# get_valuation for several pots at one date, keyed by pot id, for a fixed number of queries — the list
# page values every pot it shows.
async def get_valuations(
    session: AsyncSession,
    pots: list[Pot],
    *,
    as_of_date: date_type,
    lookup: RateLookup,
) -> dict[int, PotValuation]:
    valued = await _value_pots(session, pots, as_of_date=as_of_date, lookup=lookup)
    valuations: dict[int, PotValuation] = {}
    for pot in pots:
        nav, _, held = valued[pot.id]
        valuations[pot.id] = PotValuation(nav=nav, valued_as_of=held.valued_as_of, is_stale=_is_overdue(pot, held, as_of_date))
    return valuations


# How current each of several pots' value is at one date, keyed by pot id, WITHOUT computing what it is.
#
# It exists for the overdue reminder, which runs hourly over every pot in the database and needs no
# figure at all — and a NAV is the expensive half (seven sums per account, times every account). This
# is not a second freshness rule: it shares `_holdings_at_many` and `_is_overdue` with the valuations,
# so the reminder and the badge on the pot page are the same answer by construction rather than by
# agreement. That is §20's own lesson about the value series applied a second time.
#
# Batched because an Argentina-facing app puts nearly every pot due on the SAME tick (U20): a fixed
# number of queries however many there are. It also needs no RateLookup, which is what makes it usable
# from a background job: freshness is a question about DATES, and only the NAV depends on a rate — so
# the reminder cannot be made wrong by whose currency preference it happened to run under.
async def get_freshnesses(session: AsyncSession, pots: list[Pot], *, as_of_date: date_type) -> dict[int, tuple[date_type | None, bool]]:
    held_by_pot = await _holdings_at_many(session, pots, as_of_date=as_of_date)
    return {pot.id: (held_by_pot[pot.id].valued_as_of, _is_overdue(pot, held_by_pot[pot.id], as_of_date)) for pot in pots}


# The pot's value on a date, for a caller that needs only the figure — the ownership ledger prices
# every movement against it. A thin read over get_valuation so there is one valuation engine.
async def get_nav(
    session: AsyncSession,
    pot: Pot,
    *,
    as_of_date: date_type,
    lookup: RateLookup,
) -> Decimal | None:
    return (await get_valuation(session, pot, as_of_date=as_of_date, lookup=lookup)).nav


# Builds a pot response from rows the caller already loaded, so the list path can batch-load
# permissions and ledgers once for every pot instead of per row.
# `my_percentage` is deliberately derived from the same breakdown the response carries rather than
# computed separately: a headline that disagreed with the rows beneath it is worse than either
# figure being wrong on its own.
def _build_response(
    pot: Pot,
    *,
    valuation: PotValuation,
    events,
    members_by_id: dict[int, GroupMember],
    viewer_member_id: int,
    permissions: list[PotMemberPermission],
    can_write: bool,
) -> PotResponse:
    nav = valuation.nav
    balances = replay_units([e for e in _as_entries(events)])
    percentages = ownership_percentages(balances)
    values = share_values(balances, nav) if nav is not None else {}
    outstanding = total_units(balances)
    price = unit_price(nav, outstanding) if nav is not None else None

    shares = [
        PotMemberShareResponse(
            member_id=member_id,
            display_name=members_by_id[member_id].display_name if member_id in members_by_id else "",
            units=units,
            percentage=percentages.get(member_id, ZERO),
            value=values.get(member_id),
            is_self=member_id == viewer_member_id,
        )
        for member_id, units in sorted(balances.items(), key=lambda item: (-item[1], item[0]))
    ]
    return PotResponse(
        id=pot.id,
        group_id=pot.group_id,
        name=pot.name,
        base_currency=pot.base_currency,
        snapshot_cadence=pot.snapshot_cadence,
        visibility=pot.visibility,
        dollar_rate=pot.dollar_rate,
        dollar_rate_proposal=_proposal_response(pot, balances, members_by_id, viewer_member_id),
        can_change_dollar_rate=_may_propose_rate(balances, members_by_id, viewer_member_id) and pot.dollar_rate_proposal is None,
        is_default=pot.is_default,
        nav=nav,
        valued_as_of=valuation.valued_as_of,
        is_stale=valuation.is_stale,
        unit_price=price,
        total_units=outstanding,
        my_percentage=next((s.percentage for s in shares if s.is_self), ZERO),
        can_write=can_write,
        shares=shares,
        permissions=[
            PotPermissionResponse(
                member_id=p.member_id,
                display_name=members_by_id[p.member_id].display_name if p.member_id in members_by_id else "",
                can_view=p.can_view,
                can_write=p.can_write,
            )
            for p in sorted(permissions, key=lambda p: p.member_id)
        ],
        created_at=pot.created_at,
        updated_at=pot.updated_at,
    )


# Turns ledger rows into the replay entries the unit math consumes, so the domain never imports a
# model and the math stays testable without a database.
def _as_entries(events):
    from app.domain import OwnershipEntry

    return [OwnershipEntry(member_id=e.member_id, units=e.units, counterparty_member_id=e.counterparty_member_id) for e in events]


# Lists every pot the caller may see, each with its ownership breakdown. Permissions, ledgers and
# rosters and valuations are batch-loaded for all pots at once, so the response cost does not grow
# with pot count.
async def list_pots(session: AsyncSession, user: User, *, group_id: int | None = None) -> list[PotResponse]:
    # Capped on BOTH branches: the ceiling belongs to this endpoint's read, and the two other callers
    # of list_by_group resolve a group's pots for a computation and must keep reading every row.
    pots = (
        await pot_repository.list_by_group(session, group_id, limit=MAX_LIST_ROWS)
        if group_id is not None
        else await pot_repository.list_visible(session, limit=MAX_LIST_ROWS)
    )
    if not pots:
        return []
    pot_ids = [p.id for p in pots if p.id is not None]
    permissions_by_pot = await pot_repository.list_permissions_by_pots(session, pot_ids)
    events_by_pot = await pot_ownership_repository.list_by_pots(session, pot_ids)
    members_by_group = await group_repository.list_members_by_groups(session, sorted({p.group_id for p in pots}))
    # No preference of the caller's: each pot is valued at its own dollar rate (see _pot_rates).
    lookup = await exchange_rate_service.build_rate_lookup(session)
    valuations = await get_valuations(session, pots, as_of_date=date_type.today(), lookup=lookup)

    responses = []
    for pot in pots:
        members = members_by_group.get(pot.group_id, [])
        viewer = next((m for m in members if m.user_id == user.id and m.is_active), None)
        # RLS returns only pots the user may see, so a missing viewer seat means the policy and this
        # service disagree. Skip rather than raise: under-reporting is the fail-closed direction, and
        # a 500 on a list page would hide every other pot the user legitimately owns.
        if viewer is None:
            continue
        permissions = permissions_by_pot.get(pot.id, [])
        mine = next((p for p in permissions if p.member_id == viewer.id), None)
        responses.append(
            _build_response(
                pot,
                valuation=valuations[pot.id],
                events=events_by_pot.get(pot.id, []),
                members_by_id={m.id: m for m in members},
                viewer_member_id=viewer.id,
                permissions=permissions,
                can_write=may_write(mine),
            )
        )
    return responses


# One visible pot paired with the caller's own seat in it and its ownership ledger.
#
# The walk that produces these is shared by the dashboard's two reads — the headline needs each pot
# valued today, the evolution chart needs each pot's share series over a month grid — so that neither
# holds its own copy of "which pots can this person see, and as whom".
@dataclass(frozen=True)
class PotSeat:
    pot: Pot
    member_id: int
    events: list


# One member's stake in one pot, plus what the pot's value is made of.
#
# `value` is that member's share in the POT's base currency. It is None while nothing has been divided:
# before the baseline nobody owns any share of anything (the rule ownership_percentages already
# applies), so there is no figure to state — and None again whenever the NAV is, because a share of an
# unknown total is unknown.
#
# `weights` is what each composition bucket contributed to the WHOLE pot, in the same currency. The
# member's own attribution is pro-rata of those and is computed by the caller AFTER converting to a
# display currency, so the converted parts sum to the converted share exactly instead of to a
# re-rounded approximation of it.
@dataclass(frozen=True)
class PotShare:
    nav: Decimal | None
    value: Decimal | None
    weights: dict[str, Decimal]
    holds_anything: bool


# One visible pot as a LIST PAGE sees it: what to call it, whose group it belongs to, and whether the
# caller may change what it holds.
#
# Deliberately not a PotSeat: a seat carries the ownership ledger because the dashboard values a share
# from it, and a list page needs a label and a permission instead. Two projections of one walk, which is
# the same split list_visible_seats and list_pots already keep.
@dataclass(frozen=True)
class PotScope:
    pot_id: int
    name: str | None
    group_id: int
    group_name: str
    can_write: bool
    # The pot's re-valuation cadence, which the snapshots grid measures each shared row's freshness
    # against (§8.2). Carried here rather than re-read per row: it is a property of the pot, and this
    # catalogue is already the one read that resolves those.
    cadence: PotCadence


# Every visible pot paired with the caller's own seat in it — the walk both projections below need, and
# which neither should own a copy of.
#
# The fail-closed skip is the load-bearing part: RLS returns only pots the user may see, so a missing
# seat means the policy and this service disagree, and under-reporting is the safe direction. A pot the
# caller may see but owns none of IS returned — the rule is that visibility never inflates net worth,
# not that it hides the pot.
async def _visible_pots_with_seat(session: AsyncSession, user_id: int) -> list[tuple[Pot, int]]:
    pots = await pot_repository.list_visible(session)
    if not pots:
        return []
    members_by_group = await group_repository.list_members_by_groups(session, sorted({p.group_id for p in pots}))
    pairs: list[tuple[Pot, int]] = []
    for pot in pots:
        viewer = next((m for m in members_by_group.get(pot.group_id, []) if m.user_id == user_id and m.is_active), None)
        if viewer is None:
            continue
        pairs.append((pot, viewer.id))
    return pairs


# Every pot the caller may see, as their own seat in it — the dashboard's input, and deliberately not
# list_pots: that one builds a full response per pot (every member's row, every permission row) for a
# page that shows them, and the dashboard needs one figure per pot.
async def list_visible_seats(session: AsyncSession, user_id: int) -> list[PotSeat]:
    pairs = await _visible_pots_with_seat(session, user_id)
    if not pairs:
        return []
    events_by_pot = await pot_ownership_repository.list_by_pots(session, [pot.id for pot, _ in pairs])
    return [PotSeat(pot=pot, member_id=member_id, events=events_by_pot.get(pot.id, [])) for pot, member_id in pairs]


# Every pot the caller may see, as a list page's section: its label, its group's name, and whether the
# caller may write it. Sorted by pot id ascending, which is the order the list queries put the rows in
# (`pot_id` NULLS FIRST) — so the sections and the rows they label cannot disagree about which is first.
#
# A pot whose GROUP did not resolve is dropped, and the drop is deliberate rather than defensive: the
# copy reads "{pot} · {group}", and a null interpolated into it fails by printing rather than by
# raising. It is also unreachable by construction — app_can_view_pot requires an active seat in the
# pot's group, which is the same predicate app_is_group_member applies to the group row — so the caller
# filtering its rows to exactly these pot ids keeps a row from ever appearing under a header that
# could not be drawn.
async def list_visible_scopes(session: AsyncSession, user_id: int) -> list[PotScope]:
    pairs = await _visible_pots_with_seat(session, user_id)
    if not pairs:
        return []
    permissions_by_pot = await pot_repository.list_permissions_by_pots(session, [pot.id for pot, _ in pairs])
    groups = {g.id: g for g in await group_repository.get_by_ids(session, sorted({pot.group_id for pot, _ in pairs}))}
    scopes: list[PotScope] = []
    for pot, member_id in pairs:
        group = groups.get(pot.group_id)
        if group is None:
            continue
        mine = next((p for p in permissions_by_pot.get(pot.id, []) if p.member_id == member_id), None)
        scopes.append(
            PotScope(
                pot_id=pot.id,
                name=pot.name,
                group_id=pot.group_id,
                group_name=group.name,
                can_write=may_write(mine),
                cadence=pot.snapshot_cadence,
            )
        )
    return sorted(scopes, key=lambda scope: scope.pot_id)


# What one seat's share of its pot is worth on a date, and what the pot's value is made of.
#
# Bounded by the date in Python rather than in SQL: list_visible_seats fetched every pot's ledger in one
# query, and re-reading per pot to apply a bound would cost a query per pot to answer the same question.
async def get_member_share(session: AsyncSession, seat: PotSeat, *, as_of_date: date_type, lookup: RateLookup) -> PotShare:
    nav, weights, held = await _value_pot(session, seat.pot, as_of_date=as_of_date, lookup=lookup)
    return _member_share(seat, nav, weights, held, as_of_date=as_of_date)


# get_member_share for every seat at once, in the seats' order — the dashboard headline's read, for a
# fixed number of queries however many pots the caller can see (U17).
async def get_member_shares(session: AsyncSession, seats: list[PotSeat], *, as_of_date: date_type, lookup: RateLookup) -> list[PotShare]:
    valued = await _value_pots(session, [seat.pot for seat in seats], as_of_date=as_of_date, lookup=lookup)
    return [_member_share(seat, *valued[seat.pot.id], as_of_date=as_of_date) for seat in seats]


# What each seat's share of the cash in its pots comes to, per ACCOUNT currency: every active account of every
# pot, its balance at the date split as the pot's units are. A pot nobody has divided yet gives nothing.
#
# Not a part of get_member_shares, whose figure is in the pot's base currency and is unknown as soon as one
# investment has no value: an account's balance and who owns how much of it are known without either, and
# nothing is converted here. A fixed number of queries however many pots there are.
async def get_member_cash(session: AsyncSession, seats: list[PotSeat], *, as_of_date: date_type) -> dict[str, Decimal]:
    accounts_by_pot = await pot_repository.list_accounts_by_pots(session, [seat.pot.id for seat in seats])
    accounts = [account for held in accounts_by_pot.values() for account in held]
    balances = await account_service.compute_account_balances_at(session, accounts, as_of_date=as_of_date)
    cash: dict[str, Decimal] = {}
    for seat in seats:
        units = _units_at(seat, as_of_date)
        for account in accounts_by_pot.get(seat.pot.id, []):
            mine = share_values(units, balances[account.id]).get(seat.member_id, ZERO)
            cash[account.currency] = cash.get(account.currency, ZERO) + mine
    return cash


# The pot's units each member holds on a date.
def _units_at(seat: PotSeat, as_of_date: date_type) -> dict[int, Decimal]:
    return replay_units(_as_entries([e for e in seat.events if e.date <= as_of_date]))


# One seat's share from a valuation already made, so the single and the batch read split it one way.
def _member_share(seat: PotSeat, nav: Decimal | None, weights: dict[str, Decimal], held: _Holdings, *, as_of_date: date_type) -> PotShare:
    balances = _units_at(seat, as_of_date)
    value = None if nav is None or total_units(balances) <= 0 else share_values(balances, nav).get(seat.member_id, ZERO)
    return PotShare(nav=nav, value=value, weights=weights, holds_anything=held.holds_anything)


# Fetches one pot with its ownership breakdown. Raises NotFoundError when it does not exist or the
# caller may not see it — the same answer for both.
async def get_pot(session: AsyncSession, pot_id: int, user: User, *, as_of_date: date_type | None = None) -> PotResponse:
    pot, viewer, permission = await require_visible(session, pot_id, user)
    members = await group_repository.list_members(session, pot.group_id)
    permissions = await pot_repository.list_permissions(session, pot.id)
    events = await pot_ownership_repository.list_by_pot(session, pot.id, as_of_date=as_of_date)
    lookup = await exchange_rate_service.build_rate_lookup(session, pot.dollar_rate)
    valuation = await get_valuation(session, pot, as_of_date=as_of_date or date_type.today(), lookup=lookup)
    return _build_response(
        pot,
        valuation=valuation,
        events=events,
        members_by_id={m.id: m for m in members},
        viewer_member_id=viewer.id,
        permissions=permissions,
        can_write=may_write(permission),
    )


# One holding's response row: its own figure, plus that figure restated in the pot's base currency.
# `value is None` means nobody has valued it yet, so there is nothing to restate either — null both
# ways rather than a zero that would read as "worth nothing".
def _holding_response(
    holding_id: int,
    name: str,
    currency: str,
    value: Decimal | None,
    is_active: bool,
    *,
    pot: Pot,
    rate_map,
    valued_on: date_type | None,
) -> PotHoldingResponse:
    return PotHoldingResponse(
        id=holding_id,
        name=name,
        currency=currency,
        value=value,
        base_value=None if value is None else _to_base_currency(value, currency, pot.base_currency, rate_map),
        is_active=is_active,
        valued_on=valued_on,
    )


# One investment's row, valued at its latest snapshot on or before today.
# The figure is read in the SNAPSHOT's currency, not the investment's `base_currency`: the NAV
# converts from that same column, and the two must not be able to disagree about which currency a
# figure is in. They are enforced equal on write, which is not the same as being one column. With no
# snapshot there is no value to state at all, and the investment's own currency says which currency it
# would have been in.
def _investment_holding(investment: Investment, snapshot: InvestmentSnapshot | None, *, pot: Pot, rate_map) -> PotHoldingResponse:
    currency = investment.base_currency if snapshot is None else snapshot.currency
    value = None if snapshot is None else snapshot.value
    return _holding_response(
        investment.id,
        investment.name,
        currency,
        value,
        investment.is_active,
        pot=pot,
        rate_map=rate_map,
        valued_on=None if snapshot is None else snapshot.date,
    )


# One account's row, valued at its derived balance today. An account always has a balance — its
# opening figure at worst — so unlike an investment it is never unvalued.
# `valued_on` is null for the same reason: the balance is DERIVED at the date it is asked for rather
# than recorded on a date, so there is no valuation date to state and one would be an invented fact.
def _account_holding(account: Account, balance: Decimal, *, pot: Pot, rate_map) -> PotHoldingResponse:
    return _holding_response(account.id, account.name, account.currency, balance, account.is_active, pot=pot, rate_map=rate_map, valued_on=None)


# Lists everything a pot holds, with each holding's own figure and the same figure in the pot's base
# currency. Visible to whoever may see the pot at all, including a member holding 0% of it — partial
# visibility of something you co-own is not a feature (V5).
#
# Reuses the same two engines the NAV does — the latest snapshot on or before today, and the derived
# account balance — so a holding's figure here and its contribution to the NAV cannot disagree.
# Archived holdings are included and flagged: one still points at the pot, so it still blocks deleting
# it and still has to be movable back out.
async def list_holdings(session: AsyncSession, pot_id: int, user: User) -> PotHoldingsResponse:
    pot, _, _ = await require_visible(session, pot_id, user)
    investments, accounts = await pot_repository.list_holdings(session, pot.id)
    lookup = await exchange_rate_service.build_rate_lookup(session, pot.dollar_rate)
    today = date_type.today()
    rate_map = _pot_rates(pot, lookup).get_rate_map_at(today)

    # Both batched: one snapshot query for every investment and one balance query set for every
    # account, so a pot holding twenty things costs the same as one holding two.
    snapshots = await snapshot_repository.get_latest_by_investments(session, [i.id for i in investments if i.id is not None], as_of_date=today)
    balances = await account_service.compute_account_balances_at(session, accounts, as_of_date=today)

    return PotHoldingsResponse(
        investments=[_investment_holding(i, snapshots.get(i.id), pot=pot, rate_map=rate_map) for i in investments],
        accounts=[_account_holding(a, balances.get(a.id, ZERO), pot=pot, rate_map=rate_map) for a in accounts],
    )


# The caller's own private holdings that could be contributed to this pot right now, each with its own
# figure and that figure in the pot's base currency.
#
# Every row here is one the contribution endpoint will accept, and that is the point rather than a
# convenience: U6's rule is that a guided flow must not offer what it will then refuse, and none of the
# reasons a holding cannot be contributed is visible on a picker built from the generic lists. The
# write refuses SEVEN conditions and all seven are applied here as filters, in three groups:
#
#   * not the caller's own private row, and archived — both already excluded by the two lists
#     themselves, which are owner-scoped and active-only by construction;
#   * an account carrying movements — the same enumeration the move guard raises on, asked about the
#     whole candidate set at once;
#   * the four in contribution_refusal — unvalued, worth nothing, unconvertible, or worth nothing once
#     converted.
#
# Deliberately NOT the generic private lists the move-in dialog reads. Those carry no value at all, so
# a picker built on them could neither state what a contribution is worth nor know which rows qualify.
#
# Write access, not merely visibility: the whole surface behind this is a write.
async def list_contributable_holdings(session: AsyncSession, pot_id: int, user: User) -> PotHoldingsResponse:
    pot, _ = await require_writable(session, pot_id, user)
    # The pot's rate, not the caller's: these figures are what the contribution would be credited.
    lookup = await exchange_rate_service.build_rate_lookup(session, pot.dollar_rate)
    today = date_type.today()
    rate_map = _pot_rates(pot, lookup).get_rate_map_at(today)

    # The pot's own unit price, because the last of the shared rule's conditions is about it: a figure
    # small enough that dividing it by the price rounds to zero units buys nothing at all. With no
    # price there is nothing to contribute against and the write would refuse every row here for that
    # reason first (pot_not_opened or pot_valuation_required), so an empty picker is the honest answer
    # rather than a list where every row 400s.
    events = await pot_ownership_repository.list_by_pot(session, pot.id, as_of_date=today)
    valuation = await get_valuation(session, pot, as_of_date=today, lookup=lookup)
    price = None if valuation.nav is None else unit_price(valuation.nav, total_units(replay_units(_as_entries(events))))
    if price is None:
        return PotHoldingsResponse(investments=[], accounts=[])

    # A shared holding cannot appear in either list, so nothing here can offer somebody else's money,
    # or a pot's own holding back to the pot that already holds it.
    investments = await metrics_repository.list_active_investments(session, user.id)
    accounts = await account_repository.list_by_user(session, user.id)

    # Batched, all three: one snapshot query for every candidate investment, one balance query set for
    # every candidate account, and one pass of the movement enumeration over every candidate account.
    snapshots = await snapshot_repository.get_latest_by_investments(session, [i.id for i in investments if i.id is not None], as_of_date=today)
    balances = await account_service.compute_account_balances_at(session, accounts, as_of_date=today)
    linked = await _accounts_with_movements(session, [a.id for a in accounts if a.id is not None], user)

    # Built by the SAME two functions list_holdings uses, so a holding's figure on the picker and its
    # contribution to the NAV after it lands cannot disagree — and then filtered by the same rule the
    # write raises, so an offered row is an accepted one.
    investment_rows = [_investment_holding(i, snapshots.get(i.id), pot=pot, rate_map=rate_map) for i in investments]
    account_rows = [_account_holding(a, balances.get(a.id, ZERO), pot=pot, rate_map=rate_map) for a in accounts if a.id not in linked]
    return PotHoldingsResponse(
        investments=_contributable(investment_rows, pot.base_currency, price),
        accounts=_contributable(account_rows, pot.base_currency, price),
    )


# The rows a contribution could be priced from, by name.
def _contributable(rows: list[PotHoldingResponse], base_currency: str, price: Decimal) -> list[PotHoldingResponse]:
    return sorted((row for row in rows if contribution_refusal(row, base_currency, price) is None), key=lambda row: (row.name, row.id))


# Why a holding cannot be contributed, or None when it can — returned rather than raised, which is what
# makes it usable in both directions.
#
# THE rule and the one place it exists. The picker FILTERS on it and the write RAISES it, so a row that
# is offered is a row that will be accepted — U6's "never offer what you will refuse" enforced by
# construction rather than by two lists agreeing. Two copies of four conditions is four chances to
# disagree, and every disagreement is a picker row that 400s.
#
# The four are ordered so each names the real cause: no value at all is a different problem from a
# value of zero, and a currency with no rate on file is a different problem from one whose figure buys
# nothing once converted. The last is the quiet one — a holding genuinely worth something whose base
# figure buys less than a millionth of a unit at this pot's price would hand over an asset and issue
# nothing for it.
#
# Two things about the pair of non-positive checks. The FIRST is not redundant even though a negative
# figure converts to a negative one: it is what names the figure in the currency the person recognises,
# and a mutation dropping it is only lethal against a cross-currency fixture, which is what the test
# uses. A separate `base_value <= 0` check WAS redundant and is gone — a non-positive figure divided by
# a positive price is non-positive by construction, so the units test below already covers it, and a
# mutation proved the extra clause could be deleted with the whole suite green.
#
# `price` is always positive: both callers take it from `unit_price`, which answers None rather than
# zero for an unvalued or unopened pot, and each refuses before reaching here.
def contribution_refusal(holding: PotHoldingResponse, base_currency: str, price: Decimal) -> Exception | None:
    if holding.value is None:
        return PotHoldingUnvaluedError()
    if holding.value <= ZERO:
        return PotHoldingNotPositiveError(holding.value, holding.currency)
    if holding.base_value is None:
        return ExchangeRateUnavailableError(base_currency)
    if units_for_amount(holding.base_value, price) <= ZERO:
        return PotHoldingNotPositiveError(holding.base_value, base_currency)
    return None


# The pot's value at each point of its cadence's grid, plus what the caller's own share was worth at
# each — the monitoring surface's whole subject (V5/X4).
#
# THE COST is the design. Valuing a pot at one date is ten queries (two holdings reads, one snapshot
# read and the seven-way account-balance union), so calling get_valuation once per point would make a
# twelve-point series a hundred-and-twenty-query page — §12's O3, arrived at from the read side. Every
# one of those reads is hoisted out of the loop instead: the holdings do not change per date, the
# snapshots come back for the whole window in one query, and the balances are accumulated per account
# over the window by compute_account_balance_series. The series therefore costs the same ten queries
# as a single valuation, whatever `periods` is.
#
# What it does NOT do is re-implement the valuation rule. Each point folds its figures through
# _add_holdings, the same function get_valuation uses, so a point is null in exactly the cases the NAV
# is null — which is legitimately most of the early points on a pot whose newest holding was
# snapshotted recently, and saying "we do not know" there is the whole reason that rule exists.
#
# Two bounds worth stating:
#   * the holdings are TODAY's holdings. There is no membership history for what a pot held when, so
#     the honest reading of an earlier point is "what the pot's current contents were worth then" —
#     the same reading GET /pots/{id}?as_of_date= already carries.
#   * the series starts at the pot's ANCHOR — its earliest ownership event, or its creation when the
#     ledger is empty — because a shared investment brings its whole snapshot history with it, and
#     without the bound a pot created yesterday would report years of "the pot's value" for a pot that
#     did not exist. A back-dated opening moves the anchor earlier, which is right: that is the date
#     the co-owners agreed their division began.
#
# `my_value` is null rather than zero while no units are outstanding. Before the baseline nobody owns
# any share of anything, and a zero would assert something the ledger has not said — the same rule
# ownership_percentages already applies to an undivided pot.
async def get_value_series(session: AsyncSession, pot_id: int, user: User, *, periods: int) -> PotValueSeriesResponse:
    pot, viewer, _ = await require_visible(session, pot_id, user)
    interval = series_interval(pot.snapshot_cadence)
    today = date_type.today()
    events = await pot_ownership_repository.list_by_pot(session, pot.id)
    anchor = min(events[0].date, pot.created_at.date(), today) if events else min(pot.created_at.date(), today)
    dates = [d for d in period_ends(today, interval, periods) if d >= anchor]
    lookup = await exchange_rate_service.build_rate_lookup(session, pot.dollar_rate)
    points = await compute_share_series(session, pot, viewer.id, dates=dates, events=events, lookup=lookup)
    return PotValueSeriesResponse(interval=interval, points=points)


# The same series over an ARBITRARY set of dates, which is what makes the dashboard's monthly net-worth
# grid and the pot page's cadence grid one engine rather than two. Everything above this line is the
# pot page's framing — which grid, how far back, and the anchor bound; everything below is the
# valuation itself, and neither caller may hold its own copy of that.
#
# `dates` must be ascending, and `events` is passed in because both callers have already read the
# ledger for their own reasons.
async def compute_share_series(
    session: AsyncSession,
    pot: Pot,
    viewer_member_id: int,
    *,
    dates: list[date_type],
    events: list,
    lookup: RateLookup,
) -> list[PotValueSeriesPoint]:
    if not dates:
        return []
    investments = await pot_repository.list_active_investments(session, pot.id)
    accounts = [a for a in await pot_repository.list_accounts(session, pot.id) if a.id is not None]
    snapshots = await snapshot_repository.list_by_investments(session, [investment.id for investment in investments], until=dates[-1])
    balances = await account_service.compute_account_balance_series(session, accounts, dates=dates)
    return _share_points(
        pot,
        viewer_member_id,
        dates=dates,
        events=events,
        investments=investments,
        snapshots=snapshots,
        accounts=accounts,
        balances=balances,
        lookup=lookup,
    )


# compute_share_series for every seat at once, in the seats' order, each over its own ledger — the
# dashboard evolution chart's read. The same four reads as the single series, each over every pot at
# once, so a request costs a fixed number of queries however many pots there are (U17).
async def compute_share_series_many(
    session: AsyncSession,
    seats: list[PotSeat],
    *,
    dates: list[date_type],
    lookup: RateLookup,
) -> list[list[PotValueSeriesPoint]]:
    if not dates or not seats:
        return [[] for _ in seats]
    pot_ids = [seat.pot.id for seat in seats]
    investments_by_pot = await pot_repository.list_active_investments_by_pots(session, pot_ids)
    accounts_by_pot = await pot_repository.list_accounts_by_pots(session, pot_ids)
    investment_ids = [investment.id for investments in investments_by_pot.values() for investment in investments]
    snapshots = await snapshot_repository.list_by_investments(session, investment_ids, until=dates[-1])
    accounts = [a for pot_accounts in accounts_by_pot.values() for a in pot_accounts if a.id is not None]
    balances = await account_service.compute_account_balance_series(session, accounts, dates=dates)

    snapshots_by_investment: dict[int, list[InvestmentSnapshot]] = {}
    for snapshot in snapshots:
        snapshots_by_investment.setdefault(snapshot.investment_id, []).append(snapshot)
    series = []
    for seat in seats:
        investments = investments_by_pot.get(seat.pot.id, [])
        series.append(
            _share_points(
                seat.pot,
                seat.member_id,
                dates=dates,
                events=seat.events,
                investments=investments,
                snapshots=[row for investment in investments for row in snapshots_by_investment.get(investment.id, [])],
                accounts=[a for a in accounts_by_pot.get(seat.pot.id, []) if a.id is not None],
                balances=balances,
                lookup=lookup,
            )
        )
    return series


# The series walk itself over rows already loaded, shared by the single and the batch read so the two
# cannot compute a point differently. `snapshots` are this pot's own, ordered by (investment_id, date);
# `balances` may carry other pots' accounts too and is read by id.
def _share_points(
    pot: Pot,
    viewer_member_id: int,
    *,
    dates: list[date_type],
    events: list,
    investments: list[Investment],
    snapshots: list[InvestmentSnapshot],
    accounts: list[Account],
    balances: dict[int, list[Decimal]],
    lookup: RateLookup,
) -> list[PotValueSeriesPoint]:
    investment_ids = [investment.id for investment in investments]
    bucket_by_investment = {investment.id: investment.category.value for investment in investments}
    holds_anything = bool(investment_ids or accounts)

    # Both walks are merges over already-sorted inputs — snapshots by (investment_id, date), events by
    # (date, id) — so each row is visited once across the whole series rather than once per point.
    snapshots_by_investment: dict[int, list[InvestmentSnapshot]] = {investment_id: [] for investment_id in investment_ids}
    for snapshot in snapshots:
        snapshots_by_investment[snapshot.investment_id].append(snapshot)
    cursors = dict.fromkeys(investment_ids, 0)
    latest: dict[int, InvestmentSnapshot | None] = dict.fromkeys(investment_ids)
    # Converted once for the whole series rather than per point: the ledger does not change between
    # dates, only how much of it has happened yet.
    entries = _as_entries(events)
    event_cursor = 0
    replayed: list = []
    pot_rates = _pot_rates(pot, lookup)

    points = []
    for index, point_date in enumerate(dates):
        for investment_id in investment_ids:
            rows = snapshots_by_investment[investment_id]
            cursor = cursors[investment_id]
            while cursor < len(rows) and rows[cursor].date <= point_date:
                latest[investment_id] = rows[cursor]
                cursor += 1
            cursors[investment_id] = cursor
        while event_cursor < len(events) and events[event_cursor].date <= point_date:
            replayed.append(entries[event_cursor])
            event_cursor += 1

        rate_map = pot_rates.get_rate_map_at(point_date)
        nav: Decimal | None = None
        if holds_anything:
            figures: list[tuple[str, tuple[Decimal, str] | None]] = [
                (
                    bucket_by_investment[investment_id],
                    None if latest[investment_id] is None else (latest[investment_id].value, latest[investment_id].currency),
                )
                for investment_id in investment_ids
            ]
            added = _add_holdings(ZERO, figures, pot.base_currency, rate_map)
            if added is not None:
                added = _add_holdings(added[0], [(CASH_BUCKET, (balances[a.id][index], a.currency)) for a in accounts], pot.base_currency, rate_map)
            nav = None if added is None else added[0]

        unit_balances = replay_units(replayed)
        my_value = None if nav is None or total_units(unit_balances) <= 0 else share_values(unit_balances, nav).get(viewer_member_id, ZERO)
        points.append(PotValueSeriesPoint(date=point_date, nav=nav, my_value=my_value))

    return points


# How an audit entry names the access one seat was given. Named constants rather than inline strings
# because they are translation keys on the other side, and a typo here is a line that renders its own
# key path to the reader.
_ACCESS_WRITE = "write"
_ACCESS_VIEW = "view"
_ACCESS_NONE = "none"


# Which of the three the pair (can_view, can_write) is. can_write implies can_view — a CHECK on the
# table enforces it too — so there are three levels rather than four states.
def _access_variant(can_view: bool, can_write: bool) -> str:
    if can_write:
        return _ACCESS_WRITE
    return _ACCESS_VIEW if can_view else _ACCESS_NONE


# One pot-scoped audit entry, with the two fields every pot action shares already filled in.
#
# `pot_id` is set on every entry this writes, which is what makes the entry as hidden as the pot: an
# entry naming a pot nobody outside its owners may see must not surface on the group's activity feed
# for everyone else. The one action that deliberately does NOT go through here is deletion — see
# delete_pot for why that entry names no pot at all.
async def _audit(session: AsyncSession, pot: Pot, user: User, action: AuditAction, **payload) -> None:
    await shared_audit_service.record(
        session,
        group_id=pot.group_id,
        actor=user,
        entity_type=AuditEntityType.pot,
        action=action,
        entity_id=pot.id,
        pot_id=pot.id,
        payload={"pot": pot.name, **payload},
    )


# Creates a pot and seats its creator with full access, in one transaction. Runs on the PRIVILEGED
# session — see the module comment: the permission row this needs is the one the RLS policy reads.
# The creator always gets an explicit row rather than relying on the visibility default, because a
# pot created with visibility='owners' would otherwise be immediately invisible to everyone including
# the person who just made it, and there would be no one left able to grant access.
#
# With no dollar rate named, the pot starts on the rate its GROUP settles at: the two figures most
# members read side by side — what the pot is worth and what they owe each other — then convert alike
# until somebody deliberately sets them apart. Copied at creation only; each changes on its own
# agreement afterwards, because a pot's owners and a group's members are different sets of people.
async def create_pot(
    admin_session: AsyncSession,
    group_id: int,
    user: User,
    *,
    base_currency: str,
    name: str | None = None,
    snapshot_cadence: PotCadence = PotCadence.monthly,
    visibility: PotVisibility = PotVisibility.members,
    dollar_rate: DollarRate | None = None,
) -> PotResponse:
    from app.services import group_service

    group, member = await group_service.require_admin(admin_session, group_id, user)
    existing = await pot_repository.list_by_group(admin_session, group.id)
    if dollar_rate is None:
        settings = await group_money_settings_repository.get_by_group_id(admin_session, group.id)
        dollar_rate = settings.dollar_rate if settings is not None else DollarRate.mep
    pot = Pot(
        group_id=group.id,
        name=name,
        base_currency=base_currency,
        snapshot_cadence=snapshot_cadence,
        visibility=visibility,
        dollar_rate=dollar_rate,
        # The first pot in a group is its default and needs no name; a second one always does.
        is_default=not existing,
    )
    pot = await pot_repository.create(admin_session, pot)
    await pot_repository.save_permission(admin_session, PotMemberPermission(pot_id=pot.id, member_id=member.id, can_view=True, can_write=True))
    await _audit(admin_session, pot, user, AuditAction.created)
    # Read back before the commit: once it releases the locks, a waiting deletion can take the rows.
    await read_back(admin_session, pot)
    response = await get_pot(admin_session, pot.id, user)
    await admin_session.commit()
    return response


# Renames a pot, or changes how often it is expected to be re-valued or who may see it by default.
# Only provided fields are updated; base_currency is deliberately not among them, because it is the
# unit of every figure already recorded in the ledger, and neither is the dollar rate, which takes every
# owner's agreement (propose_dollar_rate).
# Group admin only — all three are configuration, not money movement, so they follow the membership
# rules rather than the pot's own write permission. Returns: None when the change hid the pot from
# the admin who made it (_commit_access_change).
async def update_pot(
    session: AsyncSession,
    pot_id: int,
    user: User,
    *,
    name: str | None = None,
    snapshot_cadence: PotCadence | None = None,
    visibility: PotVisibility | None = None,
) -> PotResponse | None:
    from app.services import group_service

    pot, _, _ = await require_visible(session, pot_id, user)
    await group_service.require_admin(session, pot.group_id, user)
    # The pot's own lock before its row changes, the order every ledger write takes it in: a write
    # holding the pot then inserts rows that reference the pot and its group, so an edit that changed the
    # row without it would hold the pot's row while it waited on theirs.
    await pot_repository.lock(session, pot.id)
    if name is not None:
        pot.name = name
    if snapshot_cadence is not None:
        pot.snapshot_cadence = snapshot_cadence
    await pot_repository.save(session, pot)
    # Recorded BEFORE the visibility changes, per the audit service's one ordering rule: an admin with no
    # permission row of their own who leaves the pot to its owners has just hidden it from themselves, and
    # the entry's own policy would then refuse the record of them doing it.
    await _audit(session, pot, user, AuditAction.updated)
    if visibility is not None:
        pot.visibility = visibility
        await pot_repository.save(session, pot)
    return await _commit_access_change(session, pot, user)


# --- The dollar rate, changed by the owners' agreement ---
#
# A pot's dollar rate decides what every owner's share is worth and what units are issued at, so it
# changes the way the split does: by the OWNERS, not by whoever administers the group or holds write
# access. One owner proposes, every other owner agrees, and nothing changes until all of them have; the
# proposer may withdraw it meanwhile. With a single owner there is nobody to wait for and it applies at
# once, and while no owner can answer — nobody owns anything yet, or every unit sits with seats that
# cannot act — a group admin sets it, as they did when they created the pot.
#
# Who the owners are is asked of the ledger every time, never stored with the proposal: a buy-out or a
# contribution while one is pending changes who has a stake, and the agreement that counts is that of
# whoever owns the pot when it would apply. `after_ledger_change` is what keeps a pending proposal in step
# with those changes.
#
# An owner's say does NOT depend on seeing the pot. Visibility is set per member and an owner can be
# hidden from a pot they hold units in — an explicit can_view false, or an 'owners' pot with no row of
# their own — and a rule that waited for them while refusing them the proposal would freeze the rate for
# good. So everything here runs on the PRIVILEGED session, with the rule stated in Python instead of by
# the row policies: a member may see and act on the rate of a pot they can see OR own, and a hidden
# owner reads the rate and its proposal through this surface alone — nothing else about the pot.


# The seats a dollar-rate change waits for: every member holding units who can answer.
#
# A seat that cannot act — a name-only seat with no account, or one that has left the group — is not
# waited for, the same posture a change of split takes: such a seat can never confirm one, and the
# change of split stays open to the seats that can rather than locked forever. Waiting on a seat that
# can never answer would make the pot's rate unchangeable for good. Visibility plays no part: an owner
# hidden from the pot still has a stake, and is asked like any other.
def _rate_agreers(balances: dict[int, Decimal], members_by_id: dict[int, GroupMember]) -> set[int]:
    return {
        member_id
        for member_id, units in balances.items()
        if units > ZERO and member_id in members_by_id and members_by_id[member_id].is_active and members_by_id[member_id].user_id is not None
    }


# The proposal as the reader sees it, or None when nothing is pending. Resolved from the same
# _rate_agreers the writes ask, so a button offered is an act accepted.
def _proposal_response(
    pot: Pot, balances: dict[int, Decimal], members_by_id: dict[int, GroupMember], viewer_member_id: int
) -> PotDollarRateProposalResponse | None:
    if pot.dollar_rate_proposal is None:
        return None
    agreers = _rate_agreers(balances, members_by_id)
    agreed = set(pot.dollar_rate_agreed_by)
    proposer = members_by_id.get(pot.dollar_rate_proposed_by)
    return PotDollarRateProposalResponse(
        dollar_rate=pot.dollar_rate_proposal,
        proposed_by=proposer.display_name if proposer is not None else "",
        waiting_on=sorted(members_by_id[member_id].display_name for member_id in dollar_rate_consent.waiting_on(agreers, agreed)),
        can_agree=dollar_rate_consent.may_agree(viewer_member_id, agreers, agreed),
        can_withdraw=_may_withdraw_rate(pot, viewer_member_id, agreers, members_by_id),
    )


# Whether the reader may propose a new rate: an owner who can answer, or a group admin while no owner can.
def _may_propose_rate(balances: dict[int, Decimal], members_by_id: dict[int, GroupMember], viewer_member_id: int) -> bool:
    agreers = _rate_agreers(balances, members_by_id)
    if viewer_member_id in agreers:
        return True
    viewer = members_by_id.get(viewer_member_id)
    return not agreers and viewer is not None and viewer.role == GroupMemberRole.admin


# Whether a seat may withdraw the pending proposal: its proposer — or, once the proposer can never
# withdraw it (they left the group, or deleted the account behind their seat), any owner it waits for, so
# a stale proposal cannot block the pot.
def _may_withdraw_rate(pot: Pot, member_id: int, agreers: set[int], members_by_id: dict[int, GroupMember]) -> bool:
    proposer = members_by_id.get(pot.dollar_rate_proposed_by)
    proposer_can_act = proposer is not None and proposer.is_active and proposer.user_id is not None
    return dollar_rate_consent.may_withdraw(member_id, pot.dollar_rate_proposed_by, agreers, proposer_can_act=proposer_can_act)


# The pot's members and current balances, read under the pot's lock so nothing moves between the read
# and the decision taken on it.
async def _rate_context(session: AsyncSession, pot: Pot) -> tuple[dict[int, GroupMember], dict[int, Decimal]]:
    members_by_id = {member.id: member for member in await group_repository.list_members(session, pot.group_id)}
    balances = replay_units(_as_entries(await pot_ownership_repository.list_by_pot(session, pot.id)))
    return (members_by_id, balances)


# One member's footing on a pot's dollar rate, resolved on the privileged session.
@dataclass(frozen=True)
class _RateParty:
    pot: Pot
    group: Group | None
    member: GroupMember
    members_by_id: dict[int, GroupMember]
    balances: dict[int, Decimal]


# Resolves the caller's footing on a pot's dollar rate: an active seat in its group that may SEE the pot
# or OWNS part of it. Anybody else gets the same 404 as a pot that does not exist, exactly as
# require_visible answers — an owner's say on the rate is the one thing ownership adds, and a member who
# neither sees nor owns the pot learns nothing about it here.
#
# On the privileged session, because a hidden owner is exactly who the row policies would refuse; the
# visibility rule is asked through `_may_view`, the same function require_visible uses. Access is decided
# BEFORE `lock` takes the pot's row lock for the writes, so a member who would get the 404 never holds
# the lock at all; the members and the ledger are then read again under it, because the writes act on
# them and the lock may have waited.
async def _require_rate_party(admin_session: AsyncSession, pot_id: int, user: User, *, lock: bool) -> _RateParty:
    pot = await pot_repository.get_by_id(admin_session, pot_id)
    if pot is None:
        raise NotFoundError("Pot not found")
    member = await group_repository.get_member_by_user(admin_session, pot.group_id, user.id)
    if member is None or not member.is_active:
        raise NotFoundError("Pot not found")
    members_by_id, balances = await _rate_context(admin_session, pot)
    if balances.get(member.id, ZERO) <= ZERO and not _may_view(pot, await pot_repository.get_permission(admin_session, pot.id, member.id)):
        raise NotFoundError("Pot not found")
    if lock:
        await pot_repository.lock(admin_session, pot.id)
        members_by_id, balances = await _rate_context(admin_session, pot)
    group = await group_repository.get_by_id(admin_session, pot.group_id)
    return _RateParty(pot=pot, group=group, member=member, members_by_id=members_by_id, balances=balances)


# What the rate surface answers: the pot's name and group, its rate, the pending proposal and what the
# reader may do. Nothing else about the pot, because a hidden owner reads exactly this.
#
# Built from the party alone, so a write answers from what it read under the pot's lock: a change of rate
# moves no units and no seats, and after its commit a waiting deletion can take the pot.
def _rate_response(party: _RateParty) -> PotDollarRateResponse:
    return PotDollarRateResponse(
        pot_id=party.pot.id,
        name=party.pot.name,
        group_id=party.pot.group_id,
        group_name=party.group.name if party.group is not None else "",
        dollar_rate=party.pot.dollar_rate,
        dollar_rate_proposal=_proposal_response(party.pot, party.balances, party.members_by_id, party.member.id),
        can_change_dollar_rate=_may_propose_rate(party.balances, party.members_by_id, party.member.id) and party.pot.dollar_rate_proposal is None,
    )


# Reads a pot's dollar rate and any pending change of it, for a member who may see the pot or owns part
# of it.
async def get_dollar_rate(admin_session: AsyncSession, pot_id: int, user: User) -> PotDollarRateResponse:
    return _rate_response(await _require_rate_party(admin_session, pot_id, user, lock=False))


# Proposes a new dollar rate, or sets it outright when there is nobody else to ask.
#
# Applies at once when the caller is the only owner whose agreement counts, or when no owner can answer
# and the caller is a group admin; otherwise it waits, with the caller's own agreement already given,
# and every other owner is told it needs theirs.
async def propose_dollar_rate(admin_session: AsyncSession, pot_id: int, user: User, *, dollar_rate: DollarRate) -> PotDollarRateResponse:
    from app.services import group_service

    party = await _require_rate_party(admin_session, pot_id, user, lock=True)
    pot, member = party.pot, party.member
    if pot.dollar_rate_proposal is not None:
        raise PotDollarRateProposalPendingError()
    if dollar_rate == pot.dollar_rate:
        raise PotDollarRateUnchangedError()
    agreers = _rate_agreers(party.balances, party.members_by_id)
    if member.id not in agreers:
        if agreers:
            raise PotDollarRateOwnerRequiredError()
        await group_service.require_admin(admin_session, pot.group_id, user)

    if agreers <= {member.id}:
        await _apply_dollar_rate(admin_session, pot, user, rate=dollar_rate, proposer=member, agreers=agreers, members_by_id=party.members_by_id)
    else:
        pot.dollar_rate_proposal = dollar_rate
        pot.dollar_rate_proposed_by = member.id
        pot.dollar_rate_agreed_by = [member.id]
        await pot_repository.save(admin_session, pot)
        await _audit(
            admin_session, pot, user, AuditAction.updated, variant=_RATE_PROPOSED, from_rate=pot.dollar_rate.value, to_rate=dollar_rate.value
        )
        await admin_session.commit()
        await notification_service.dispatch(
            NotificationEvent.ownership_changed,
            _owner_user_ids(agreers - {member.id}, party.members_by_id),
            notification_payload(pot, party.group, {"variant": "dollar_rate_proposed_to_you", "actor": member.display_name}),
        )
    return _rate_response(party)


# Gives the caller's agreement to the pending change, and applies it once every owner has.
#
# An owner who already agreed may still call this when nobody is left to wait for — the backstop for a
# proposal after_ledger_change could not settle (its own transaction failed after the ledger write).
async def agree_dollar_rate(admin_session: AsyncSession, pot_id: int, user: User) -> PotDollarRateResponse:
    party = await _require_rate_party(admin_session, pot_id, user, lock=True)
    pot, member = party.pot, party.member
    if pot.dollar_rate_proposal is None:
        raise NotFoundError("Dollar rate proposal not found")
    agreers = _rate_agreers(party.balances, party.members_by_id)
    if member.id not in agreers:
        raise PotDollarRateOwnerRequiredError()
    agreed = set(pot.dollar_rate_agreed_by)
    if not dollar_rate_consent.may_agree(member.id, agreers, agreed):
        raise PotDollarRateAlreadyAgreedError()
    if member.id not in agreed:
        pot.dollar_rate_agreed_by = [*pot.dollar_rate_agreed_by, member.id]
        agreed.add(member.id)
        await _audit(
            admin_session,
            pot,
            user,
            AuditAction.confirmed,
            from_rate=pot.dollar_rate.value,
            to_rate=pot.dollar_rate_proposal.value,
        )
    if dollar_rate_consent.is_agreed(agreers, agreed):
        await _apply_proposal(admin_session, pot, user, agreers=agreers, members_by_id=party.members_by_id)
    else:
        await pot_repository.save(admin_session, pot)
        await admin_session.commit()
    return _rate_response(party)


# Withdraws the pending change. Nothing had changed, so nothing is undone; the owners who were asked to
# agree are told there is nothing left to agree to.
async def withdraw_dollar_rate(admin_session: AsyncSession, pot_id: int, user: User) -> PotDollarRateResponse:
    party = await _require_rate_party(admin_session, pot_id, user, lock=True)
    pot, member = party.pot, party.member
    if pot.dollar_rate_proposal is None:
        raise NotFoundError("Dollar rate proposal not found")
    agreers = _rate_agreers(party.balances, party.members_by_id)
    if not _may_withdraw_rate(pot, member.id, agreers, party.members_by_id):
        raise PotDollarRateNotYoursError()
    proposed = pot.dollar_rate_proposal
    _clear_rate_proposal(pot)
    await pot_repository.save(admin_session, pot)
    await _audit(admin_session, pot, user, AuditAction.updated, variant=_RATE_WITHDRAWN, from_rate=pot.dollar_rate.value, to_rate=proposed.value)
    await admin_session.commit()
    await notification_service.dispatch(
        NotificationEvent.ownership_changed,
        _owner_user_ids(agreers - {member.id}, party.members_by_id),
        notification_payload(pot, party.group, {"variant": "dollar_rate_withdrawn_to_you", "actor": member.display_name}),
    )
    return _rate_response(party)


# Keeps a pending proposal in step with a ledger write that just committed, on the writer's session.
#
# A write can change who the owners are while a proposal waits, in two directions, and each needs an
# answer the owners hear about:
#   * the last owner still being waited for stops owning anything (a take-out, a buy-out, a deleted
#     entry) — then everyone left has agreed, and the change applies now rather than waiting for nobody;
#   * a member becomes an owner (a contribution, a buy-in) — then the change now waits for them too, and
#     they are asked, exactly as the owners were when it was proposed.
#
# `units_before` is the ledger replayed BEFORE the write, which the writer already holds. A separate
# transaction from the write itself, so a failure here can never undo the movement — and it never
# RAISES either: the movement has committed, and a 500 for it would invite a retry that records it twice.
# A failure is logged (an ERROR log reaches Sentry through its logging integration) and rolled back, so
# no proposal is left half-applied; agree_dollar_rate is the backstop that applies one nobody is left to
# wait for.
async def after_ledger_change(session: AsyncSession, pot: Pot, user: User, *, units_before: dict[int, Decimal]) -> None:
    try:
        await _after_ledger_change(session, pot, user, units_before=units_before)
    except Exception:
        logger.exception("Settling the dollar-rate proposal of pot %s after a ledger write failed.", pot.id)
        await session.rollback()


# after_ledger_change's work, unguarded.
async def _after_ledger_change(session: AsyncSession, pot: Pot, user: User, *, units_before: dict[int, Decimal]) -> None:
    if pot.dollar_rate_proposal is None:
        return
    await pot_repository.lock(session, pot.id)
    if pot.dollar_rate_proposal is None:
        await session.commit()
        return
    members_by_id, balances = await _rate_context(session, pot)
    agreers = _rate_agreers(balances, members_by_id)
    if dollar_rate_consent.is_agreed(agreers, set(pot.dollar_rate_agreed_by)):
        await _apply_proposal(session, pot, user, agreers=agreers, members_by_id=members_by_id)
        return
    joined = agreers - set(pot.dollar_rate_agreed_by) - _rate_agreers(units_before, members_by_id)
    group = await group_repository.get_by_id(session, pot.group_id)
    proposer = members_by_id.get(pot.dollar_rate_proposed_by)
    await session.commit()
    if joined:
        await notification_service.dispatch(
            NotificationEvent.ownership_changed,
            _owner_user_ids(joined, members_by_id),
            notification_payload(
                pot, group, {"variant": "dollar_rate_proposed_to_you", "actor": proposer.display_name if proposer is not None else None}
            ),
        )


# How an audit entry names each step of a dollar-rate change. Translation keys on the other side, like
# the access levels above.
_RATE_PROPOSED = "dollar_rate_proposed"
_RATE_WITHDRAWN = "dollar_rate_withdrawn"
_RATE_APPLIED = "dollar_rate"


# Forgets the pending proposal, whole: the CHECK on the table refuses a rate without its proposer.
def _clear_rate_proposal(pot: Pot) -> None:
    pot.dollar_rate_proposal = None
    pot.dollar_rate_proposed_by = None
    pot.dollar_rate_agreed_by = []


# Applies the pending proposal, naming its proposer to the owners.
async def _apply_proposal(session: AsyncSession, pot: Pot, user: User, *, agreers: set[int], members_by_id: dict[int, GroupMember]) -> None:
    proposer = members_by_id.get(pot.dollar_rate_proposed_by)
    await _apply_dollar_rate(session, pot, user, rate=pot.dollar_rate_proposal, proposer=proposer, agreers=agreers, members_by_id=members_by_id)


# Applies a new dollar rate: records the change from the old rate to the new one, clears any proposal,
# commits, and tells the owners — the proposer that everyone agreed to theirs, the others that the pot
# now uses it. FUTURE figures only: every ledger row keeps the base_amount and units it was priced at.
async def _apply_dollar_rate(
    session: AsyncSession,
    pot: Pot,
    user: User,
    *,
    rate: DollarRate,
    proposer: GroupMember | None,
    agreers: set[int],
    members_by_id: dict[int, GroupMember],
) -> None:
    previous = pot.dollar_rate
    pot.dollar_rate = rate
    _clear_rate_proposal(pot)
    await pot_repository.save(session, pot)
    await _audit(session, pot, user, AuditAction.updated, variant=_RATE_APPLIED, from_rate=previous.value, to_rate=rate.value)
    group = await group_repository.get_by_id(session, pot.group_id)
    await session.commit()

    recipients = [user_id for user_id in _owner_user_ids(agreers, members_by_id) if user_id != user.id]
    proposer_user_id = proposer.user_id if proposer is not None else None
    payload = notification_payload(pot, group, {"actor": proposer.display_name if proposer is not None else None})
    await notification_service.dispatch_many(
        NotificationEvent.ownership_changed,
        [
            NotificationDispatch([u for u in recipients if u == proposer_user_id], {**payload, "variant": "dollar_rate_applied_from_you"}),
            NotificationDispatch([u for u in recipients if u != proposer_user_id], {**payload, "variant": "dollar_rate_applied_to_you"}),
        ],
    )


# The accounts behind a set of owner seats, in seat order. Owners rather than every viewer, and
# WHATEVER the pot's visibility: it is their agreement the change is about, and an owner hidden from the
# pot is asked like any other.
def _owner_user_ids(member_ids: set[int], members_by_id: dict[int, GroupMember]) -> list[int]:
    return [members_by_id[member_id].user_id for member_id in sorted(member_ids) if members_by_id[member_id].user_id is not None]


# Deletes a pot. Refused while it still holds anything: the database refuses it too (every pot_id
# foreign key is ON DELETE RESTRICT), and this turns that into a real message rather than an
# integrity error. Group admin only.
async def delete_pot(session: AsyncSession, pot_id: int, user: User) -> None:
    from app.services import group_service

    pot, _, _ = await require_visible(session, pot_id, user)
    await group_service.require_admin(session, pot.group_id, user)
    holdings = await pot_repository.count_holdings(session, pot.id)
    if holdings:
        raise PotHasHoldingsError(holdings)
    # The ONE pot entry written with no pot_id, so it stays readable after the pot is gone. Everything
    # else about the pot goes dark with it — app_can_view_pot cannot answer for a pot that no longer
    # exists — and that is the fail-closed direction. What this one entry discloses is a name and an
    # actor, which is group administration, and by here the pot provably held nothing.
    await shared_audit_service.record(
        session,
        group_id=pot.group_id,
        actor=user,
        entity_type=AuditEntityType.pot,
        action=AuditAction.deleted,
        entity_id=pot.id,
        payload={"pot": pot.name},
    )
    await pot_repository.delete(session, pot)
    await session.commit()


# Commits a change of somebody's access and answers with the pot, read before the commit: once it releases
# the locks, a waiting deletion can take the rows. Returns: None when an admin has just taken away their
# OWN view. That change stands, and the answer carries nothing of a pot they no longer see.
#
# Only for a caller already past require_visible: to anybody else, None would confirm that a pot they
# cannot see exists, where the 404 they get says nothing.
#
# The pot is read again from the database, whose row policy is what decides here: it hides the admin's own
# permission row along with the pot, so a pot still in memory would read as one everybody may see.
async def _commit_access_change(session: AsyncSession, pot: Pot, user: User) -> PotResponse | None:
    pot_id = pot.id
    await session.flush()
    session.expire(pot)
    try:
        response = await get_pot(session, pot_id, user)
    except NotFoundError:
        response = None
    await session.commit()
    return response


# Grants or changes one member's access to a pot. Group admin only, per V4/V6 — and note that being
# an admin is what lets you SET this, never what lets you read anything: an admin with can_view false
# sees nothing of the pot, which is the whole content of "administration never grants visibility".
# Returns: None when the admin took away their own view (_commit_access_change).
async def set_permission(
    session: AsyncSession,
    pot_id: int,
    member_id: int,
    user: User,
    *,
    can_view: bool,
    can_write: bool,
) -> PotResponse | None:
    from app.services import group_service

    pot, _, _ = await require_visible(session, pot_id, user)
    await group_service.require_admin(session, pot.group_id, user)
    member = await group_repository.get_member(session, pot.group_id, member_id)
    if member is None:
        raise NotFoundError("Group member not found")
    # Recorded BEFORE the permission row is saved, per the audit service's one ordering rule: an admin
    # may be revoking their OWN view of an 'owners' pot, and the entry's own policy would then refuse
    # the record of them doing it. `record` flushes, so calling it first is enough.
    await shared_audit_service.record(
        session,
        group_id=pot.group_id,
        actor=user,
        entity_type=AuditEntityType.pot,
        action=AuditAction.permission_set,
        entity_id=pot.id,
        pot_id=pot.id,
        # The access LEVEL as a variant rather than two booleans, because that is what the entry is
        # for: "changed somebody's access" says nothing, and an access change is the act an audit trail
        # most exists to record. Three levels rather than four states — can_write implies can_view, so
        # write-without-view is not a state this product has.
        payload={"pot": pot.name, "member": member.display_name, "variant": _access_variant(can_view, can_write)},
    )
    await pot_repository.save_permission(
        session,
        # can_write implies can_view, enforced by a CHECK on the table as well: writing something you
        # cannot see is not a state this product has a meaning for.
        PotMemberPermission(pot_id=pot.id, member_id=member.id, can_view=can_view or can_write, can_write=can_write),
    )
    return await _commit_access_change(session, pot, user)


# Removes a member's explicit permission row, dropping them back to the pot's visibility default.
# Group admin only. Returns: None when that hid the pot from the admin (_commit_access_change).
async def clear_permission(session: AsyncSession, pot_id: int, member_id: int, user: User) -> PotResponse | None:
    from app.services import group_service

    pot, _, _ = await require_visible(session, pot_id, user)
    await group_service.require_admin(session, pot.group_id, user)
    permission = await pot_repository.get_permission(session, pot.id, member_id)
    if permission is None:
        raise NotFoundError("Pot permission not found")
    member = await group_repository.get_member(session, pot.group_id, member_id)
    # Before the delete, for the same reason set_permission records before its save: dropping your own
    # row on an 'owners' pot revokes your own view, and an entry written afterwards would be refused.
    await shared_audit_service.record(
        session,
        group_id=pot.group_id,
        actor=user,
        entity_type=AuditEntityType.pot,
        action=AuditAction.permission_cleared,
        entity_id=pot.id,
        pot_id=pot.id,
        payload={"pot": pot.name, "member": member.display_name if member is not None else None},
    )
    await pot_repository.delete_permission(session, permission)
    return await _commit_access_change(session, pot, user)


# Moves holdings into a pot, or back out of it into the caller's private scope.
#
# Two guards, and neither is optional:
#
#   * Moving IN requires the holding to be the caller's own private one. Without that, naming
#     someone else's id would co-opt their money into a pot they never agreed to share.
#
#   * An ACCOUNT with linked entries cannot move in at all. Its balance derives from expenses,
#     income, settlements and transfers that are owned by ONE user, so a shared account carrying them
#     would report a different balance to every member depending on whose rows they can see — a
#     figure that changes with the reader is worse than one that is merely wrong. A transfer is the
#     sharpest case: it would end up with one leg in each scope, which §4.1 forbids outright.
#     The remedy is a fresh account, which is also what U5 means by scope being fixed at creation.
#
# Investments need no such guard: their snapshots and transactions belong to the investment rather
# than to a user, so they move with it and the repository re-points them in the same statement set.
async def move_holdings(
    session: AsyncSession,
    pot_id: int,
    user: User,
    *,
    investment_ids: list[int] | None = None,
    account_ids: list[int] | None = None,
    into: bool = True,
) -> PotResponse:
    pot, member = await require_writable(session, pot_id, user)
    investment_ids = investment_ids or []
    account_ids = account_ids or []
    # Locked before the ledger is read, because what follows is a decision taken on it: without this a
    # move-out and an opening recorded at the same moment each see a world the other is about to leave,
    # and the move lands on a pot that is divided by the time it commits.
    await pot_repository.lock(session, pot.id)

    # Neither direction is free once ownership is agreed, and the two are refused for opposite reasons.
    #
    # Taking a holding OUT drops the pot's value by the whole of it while nobody's units change — so
    # every co-owner's share falls pro-rata and the holding lands wholly in one person's private scope.
    # That is one member taking joint assets, with no cap on the amount, and it is the same violation
    # §4.1 refuses for a cross-scope transfer. Afterwards it is a withdrawal or a buy-out, which redeem
    # units.
    #
    # Putting one IN is the mirror image: the pot's value RISES with nobody's units changing, so value
    # that came wholly out of one person's private scope is handed to every owner pro-rata — a gift,
    # made silently, by an action whose name says nothing about giving. What is refused here is the
    # UNPRICED move, not the act: contribute_holding does the same thing paired with the units that pay
    # for it, and the error points at it. This endpoint stays the plain move precisely so a client
    # cannot issue units by accident from a call whose name says only "add".
    #
    # Before the baseline exists nothing has been divided, so both directions are free — which is also
    # what keeps "undo a mistaken move-in" possible.
    if await pot_ownership_repository.list_by_pot(session, pot.id):
        raise PotHoldingAddDividedError() if into else PotAlreadyDividedError()

    if investment_ids:
        found = await investment_repository.get_by_ids_any_scope(session, investment_ids)
        _ensure_all_present(found, investment_ids, pot, user, into=into)
    if account_ids:
        accounts = await account_repository.get_by_ids_any_scope(session, account_ids)
        _ensure_all_present(accounts, account_ids, pot, user, into=into)
        await _ensure_account_carries_no_movements(session, account_ids, user)

    await investment_repository.move_to_scope(session, investment_ids, pot_id=pot.id if into else None, user_id=None if into else user.id)
    await account_repository.move_to_scope(session, account_ids, pot_id=pot.id if into else None, user_id=None if into else user.id)
    await _audit(
        session,
        pot,
        user,
        AuditAction.holdings_added if into else AuditAction.holdings_removed,
        # No names and no counts. A holding's name is the caller's own private label until the move
        # lands, and private again after a move OUT, so an entry every member reads must not carry it —
        # and a count is a value no sentence interpolates, which is the other half of the rule this
        # payload follows: it holds exactly what the copy renders.
    )
    # Read back before the commit: once it releases the locks, a waiting deletion can take the rows.
    response = await get_pot(session, pot.id, user)
    await session.commit()
    return response


# Resolves ONE private holding the caller may contribute, or raises the refusal it earns.
#
# Three checks, and each refuses something different:
#
#   * it must be the CALLER's own, and private. Naming someone else's id would co-opt their money into
#     a pot they never agreed to share, and naming a pot's own holding would move it sideways while
#     issuing units for value that pot already counts. Both answer NotFoundError rather than a specific
#     refusal, so an id cannot be probed for which of the two it is.
#   * it must not be ARCHIVED. Both NAV queries filter on is_active, so an archived holding raises
#     nobody's value — units issued against it would dilute every other owner for nothing.
#   * an ACCOUNT must carry no movements, the same rule and the same enumeration a plain move applies.
#     Its balance derives from rows owned by one user, so a shared one would report a different figure
#     to every member depending on whose rows they can see.
#
# Takes the pot nowhere: this is entirely a question about the caller's own holding.
async def require_contributable_holding(
    session: AsyncSession, user: User, *, investment_id: int | None, account_id: int | None
) -> Investment | Account:
    if investment_id is not None:
        holding = await investment_repository.get_by_id_any_scope(session, investment_id)
    else:
        holding = await account_repository.get_by_id_any_scope(session, account_id)
    # Both halves of the ownership test, not one. `investments_single_owner` (and its accounts twin)
    # makes a row with both set impossible in the database, so in practice the user_id half already
    # refuses everything the pot_id half would — which is exactly why it is stated rather than
    # inherited, the same pair and the same reason _ensure_all_present carries. A test constructs the
    # impossible row so the clause is a rule rather than dead code.
    if holding is None or holding.pot_id is not None or holding.user_id != user.id:
        raise NotFoundError("Holding not found")
    if not holding.is_active:
        raise PotHoldingInactiveError()
    if account_id is not None:
        await _ensure_account_carries_no_movements(session, [account_id], user)
    return holding


# What a holding about to be contributed is worth, in its own currency and in the pot's — or the
# refusal that stops it.
#
# Built by the SAME two functions the pot's own holdings list and its NAV are built by, which is what
# makes the arithmetic work: the units issued are `base_value / unit_price`, and the pot's value rises
# by the very figure this returns because the NAV will read that holding exactly this way a moment
# later. A second valuation rule here would be a second answer to "what is this worth", and the one it
# got wrong is the one that moves value between owners.
async def value_contributed_holding(
    session: AsyncSession, pot: Pot, holding: Investment | Account, *, as_of_date: date_type, lookup: RateLookup, price: Decimal
) -> PotHoldingResponse:
    rate_map = _pot_rates(pot, lookup).get_rate_map_at(as_of_date)
    if isinstance(holding, Investment):
        snapshots = await snapshot_repository.get_latest_by_investments(session, [holding.id], as_of_date=as_of_date)
        row = _investment_holding(holding, snapshots.get(holding.id), pot=pot, rate_map=rate_map)
    else:
        balances = await account_service.compute_account_balances_at(session, [holding], as_of_date=as_of_date)
        row = _account_holding(holding, balances.get(holding.id, ZERO), pot=pot, rate_map=rate_map)
    refusal = contribution_refusal(row, pot.base_currency, price)
    if refusal is not None:
        raise refusal
    return row


# Re-points one already-resolved holding into a pot.
#
# The DIVIDED guard deliberately does NOT live here, and that is the whole reason this is separate from
# move_holdings: on a divided pot the move is legal exactly when it is paired with the contribution that
# prices it, and the ledger entry is what pays for the value it adds. Nothing else may call this — a
# caller reaching for it to skip move_holdings' guard would be re-creating the silent gift that guard
# exists to refuse.
async def attach_holding(session: AsyncSession, pot: Pot, holding: Investment | Account) -> None:
    if isinstance(holding, Investment):
        await investment_repository.move_to_scope(session, [holding.id], pot_id=pot.id, user_id=None)
    else:
        await account_repository.move_to_scope(session, [holding.id], pot_id=pot.id, user_id=None)


# WHICH of these accounts anything already references — the enumerated list of every table that can
# move an account's balance, and the one place it exists.
#
# The question is asked in BOTH directions, which is the correction: guarding only the way in leaves
# the way out open, and the way out is where the damage is worse. An account's balance derives from expenses,
# income, settlements and transfers, so a shared one carrying rows owned by one person would report a
# different figure to every member depending on whose rows they can see — a figure that changes with
# the reader is worse than one that is merely wrong. Leaving a pot is the mirror image: a transfer
# between two pot accounts would end up with one leg in each scope, which no transfer may have, and
# the balance union would silently stop counting it.
#
# Four checks, because none of them sees what the others do:
#   * linked_account_ids across the four PRIVATE movement tables — filtered by user_id, so it sees a
#     private account's own history and is the right question on the way in;
#   * linked_account_ids across the three GROUP-scoped ones — shared expenses, shared income and
#     settlements. Scope-free by construction: a group's row is nobody's private property, so there is
#     no user_id to filter by, and the caller can always see the ones that matter here because the
#     account being moved is their own and any group row naming it belongs to a group they are in.
#     Without these the hole is live and reachable: an account carrying ONLY shared rows passes every
#     private check, so moving it into a divided pot lands the whole of a distributed row's money in
#     the pot — raising every owner's share pro-rata while the splits still say the collector owes
#     each of them their share, so the same money is credited twice — and NULLs the user_id the row's
#     own edit path checks, which leaves a row the user can see and can no longer save;
#   * transfer_repository.linked_account_ids_any_scope — scope-FREE, because the user_id filter above
#     is structurally blind to a pot-scoped transfer, which is exactly the row that matters on the way
#     out;
#   * pot_ownership_repository.linked_account_ids — an ownership event names a private account on
#     one leg and a pot account on the other, so moving either would put both ends in one scope:
#     money that left the pot and arrived back in it.
#
# Returning the ids rather than raising is what lets the contribution picker ask the same question
# about a SET and keep the accounts that answer no. A second copy of this list, written to answer
# that, is the copy that would miss the eighth table.
async def _accounts_with_movements(session: AsyncSession, account_ids: list[int], user: User) -> set[int]:
    return (
        await income_repository.linked_account_ids(session, account_ids, user.id)
        | await expense_repository.linked_account_ids(session, account_ids, user.id)
        | await card_settlement_repository.linked_account_ids(session, account_ids, user.id)
        | await transfer_repository.linked_account_ids(session, account_ids, user.id)
        | await shared_expense_repository.linked_account_ids(session, account_ids)
        | await shared_income_repository.linked_account_ids(session, account_ids)
        | await group_settlement_repository.linked_account_ids(session, account_ids)
        | await transfer_repository.linked_account_ids_any_scope(session, account_ids)
        | await pot_ownership_repository.linked_account_ids(session, account_ids)
    )


# Refuses the move outright while any named account is referenced, naming the ones that are.
async def _ensure_account_carries_no_movements(session: AsyncSession, account_ids: list[int], user: User) -> None:
    linked = await _accounts_with_movements(session, account_ids, user)
    if linked:
        raise AccountHasLinkedEntriesError(sorted(linked))


# Refuses the whole move when any named holding is missing, rather than moving the ones that were
# found. A partial move is the worst outcome available here: the caller is told nothing failed while
# some of what they named stayed where it was.
# `into=False` additionally requires each holding to already belong to THIS pot, so an id from
# another pot cannot be pulled into the caller's private scope by guessing.
def _ensure_all_present(found: list, requested: list[int], pot: Pot, user: User, *, into: bool) -> None:
    if into:
        # The owner check is belt-and-braces over RLS, which already returns a private row only to its
        # owner — but this is the one place where getting it wrong co-opts someone else's money, so it
        # is stated rather than inherited.
        eligible = {h.id for h in found if h.pot_id is None and h.user_id == user.id}
    else:
        eligible = {h.id for h in found if h.pot_id == pot.id}
    if set(requested) - eligible:
        raise NotFoundError("Holding not found")


# Refuses an operation that would make a seat inactive while it still owns part of a pot — removing a
# member, leaving a group, deleting the account behind a seat. Inactive or account-less seats are
# skipped by every agreement a pot asks for (a change of split, a change of dollar rate), so units left
# on one would let the remaining owners reshape a pot that is still partly that person's, with no way
# for them to object. The share leaves first, through a buy-out or a take-out.
#
# A change of split naming the seat that is still waiting to be confirmed refuses it too: until it is
# confirmed it can be deleted, which would hand the units straight back to the seat that has gone. (A
# take-out has no confirmation, so it can always be deleted; delete_event refuses that one instead.)
#
# `for_account` is the account-deletion wording: that person is told which of their groups still hold
# a share, where a removal names no pot, since the remover may be an admin the pot is hidden from.
#
# On the PRIVILEGED session: the caller may be an admin removing somebody, and a pot hidden from the
# admin still holds the removed member's units. The callers hold each seat's lock while this reads
# (group_repository.lock_members), which is what keeps a ledger write from landing in between. Two
# queries for any number of seats and pots, three when it names groups.
async def ensure_no_units(admin_session: AsyncSession, members: list[GroupMember], *, for_account: bool = False) -> None:
    if not members:
        return
    pot_ids = await pot_repository.list_ids_by_groups(admin_session, sorted({member.group_id for member in members}))
    events_by_pot = await pot_ownership_repository.list_by_pots(admin_session, pot_ids)
    seat_ids = {member.id for member in members}
    owning: set[int] = set()
    pending: set[int] = set()
    for events in events_by_pot.values():
        balances = replay_units(_as_entries(events))
        owning |= {seat_id for seat_id in seat_ids if balances.get(seat_id, ZERO) > ZERO}
        for event in events:
            if event.type == OwnershipEventType.reagreement and event.confirmed_at is None:
                pending |= {event.member_id, event.counterparty_member_id} & seat_ids
    if for_account:
        group_ids = sorted({member.group_id for member in members if member.id in owning | pending})
        if group_ids:
            raise AccountOwnsPotError([group.name for group in await group_repository.get_by_ids(admin_session, group_ids)])
        return
    if owning:
        raise GroupMemberOwnsPotError()
    if pending:
        raise GroupMemberPotChangePendingError()


# Re-points every holding in a group's pots to one user as private. Called only from account deletion,
# when the leaving account holds the group's last active linked seat: at that moment the placeholders
# have no way to ever see the money again, so the honest reading is that it was always this user's.
# Runs BEFORE the account row goes, for the same ordering reason the orphan-group read does — and it
# has to, because afterwards there is no user id left to assign.
#
# The move is the one move_to_scope performs for a move OUT of a pot, so the scope-denormalized
# children travel with their parents in the same statement set, parent first: the investments' snapshots
# and transactions, the accounts' reconciliations and transfers. Moving only the parents would leave
# that history scoped to a pot its owner no longer holds anything in — readable by whoever can view the
# pot — and the pot undeletable, since every pot_id foreign key is ON DELETE RESTRICT.
#
# A fixed number of queries however many groups, pots or holdings the leaver shared: one pots read, two
# locked id reads, and at most six UPDATEs.
async def absorb_group_pots(session: AsyncSession, group_ids: list[int], user_id: int) -> int:
    pot_ids = await pot_repository.list_ids_by_groups(session, group_ids)
    if not pot_ids:
        return 0
    investment_ids = await investment_repository.list_ids_by_pots_for_update(session, pot_ids)
    account_ids = await account_repository.list_ids_by_pots_for_update(session, pot_ids)
    moved = await investment_repository.move_to_scope(session, investment_ids, pot_id=None, user_id=user_id)
    return moved + await account_repository.move_to_scope(session, account_ids, pot_id=None, user_id=user_id)
