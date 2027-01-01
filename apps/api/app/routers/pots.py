from datetime import date as date_type
from typing import Any

from fastapi import APIRouter, Query, Response, status

from app.deps.auth import CurrentUser
from app.deps.db import AdminSessionDep, SessionDep
from app.deps.pagination import PageQuery
from app.schemas.pot import (
    PotCreate,
    PotDollarRateProposalCreate,
    PotDollarRateResponse,
    PotHoldingContribute,
    PotHoldingsMove,
    PotHoldingsResponse,
    PotMovementCreate,
    PotOpeningCreate,
    PotOwnershipEventListResponse,
    PotOwnershipEventResponse,
    PotPermissionUpdate,
    PotReagreementCreate,
    PotResponse,
    PotUpdate,
    PotValueSeriesResponse,
)
from app.services import pot_ownership_service, pot_service

router = APIRouter(prefix="/pots", tags=["pots"])

# How many points a value series returns by default and at most. Twelve is a year of months or a
# quarter of weeks — enough to read a trend without asking for history the pot may not have. The cap
# bounds the work per request; the series costs a fixed number of queries either way, so what it
# actually bounds is the arithmetic and the payload.
DEFAULT_SERIES_PERIODS = 12
MAX_SERIES_PERIODS = 52

# What the three routes that can change who sees a pot answer when the caller has just hidden it from
# themselves: the change is saved, and there is no pot left to show them. The bare Response goes out as it
# is, past the response_model, which stays what each route declares.
_HIDDEN_FROM_CALLER = {status.HTTP_204_NO_CONTENT: {"description": "Saved. The change hid the pot from the caller, so no pot is returned."}}


def _pot_or_hidden(pot: PotResponse | None) -> Any:
    return Response(status_code=status.HTTP_204_NO_CONTENT) if pot is None else pot


# Lists every pot the user may see, each with its ownership breakdown. Optionally narrowed to one
# group. A pot the user owns 0% of is still listed — membership is not ownership.
@router.get("", response_model=list[PotResponse])
async def list_pots(
    current_user: CurrentUser,
    session: SessionDep,
    group_id: int | None = Query(default=None, description="Only pots in this group."),
) -> list[PotResponse]:
    return await pot_service.list_pots(session, current_user, group_id=group_id)


# Returns one pot with its ownership breakdown, optionally as at a past date. Returns 404 when it
# does not exist or the user may not see it — the same answer for both, so probing ids reveals
# nothing about pots that are merely hidden.
@router.get("/{pot_id}", response_model=PotResponse)
async def get_pot(
    pot_id: int,
    current_user: CurrentUser,
    session: SessionDep,
    as_of_date: date_type | None = Query(default=None, description="Date to value the pot at; defaults to today."),
) -> PotResponse:
    return await pot_service.get_pot(session, pot_id, current_user, as_of_date=as_of_date)


# Returns the pot's value at each point of its cadence's grid, plus the caller's own share value at
# each. Readable by whoever may see the pot at all, including a member holding 0% of it — monitoring
# is not gated on owning any of it (V5). Same 404 as GET /pots/{id} when it is hidden or missing.
@router.get("/{pot_id}/series", response_model=PotValueSeriesResponse)
async def get_value_series(
    pot_id: int,
    current_user: CurrentUser,
    session: SessionDep,
    periods: int = Query(default=DEFAULT_SERIES_PERIODS, ge=1, le=MAX_SERIES_PERIODS, description="How many points to return."),
) -> PotValueSeriesResponse:
    return await pot_service.get_value_series(session, pot_id, current_user, periods=periods)


# Creates a pot in a group and seats its creator with full access. Group admin only (403 otherwise).
# Takes the privileged session because the pot's first permission row is the one its own RLS policy
# reads, so the insert cannot satisfy it — the same bootstrap group creation has.
@router.post("", response_model=PotResponse, status_code=status.HTTP_201_CREATED)
async def create_pot(
    body: PotCreate,
    current_user: CurrentUser,
    admin_session: AdminSessionDep,
) -> PotResponse:
    return await pot_service.create_pot(
        admin_session,
        body.group_id,
        current_user,
        base_currency=body.base_currency,
        name=body.name,
        snapshot_cadence=body.snapshot_cadence,
        visibility=body.visibility,
        dollar_rate=body.dollar_rate,
    )


# Updates a pot's name, snapshot cadence or visibility. Group admin only (403 otherwise). Only
# provided fields change. Cadence is administration rather than money movement, which is why it is
# gated the way name and visibility are: it sets the standard the group holds its custodian to.
@router.put("/{pot_id}", response_model=PotResponse, responses=_HIDDEN_FROM_CALLER)
async def update_pot(
    pot_id: int,
    body: PotUpdate,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotResponse:
    return _pot_or_hidden(
        await pot_service.update_pot(
            session,
            pot_id,
            current_user,
            name=body.name,
            snapshot_cadence=body.snapshot_cadence,
            visibility=body.visibility,
        )
    )


# Deletes a pot. Group admin only; refused with 409 while it still holds anything.
@router.delete("/{pot_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_pot(pot_id: int, current_user: CurrentUser, session: SessionDep) -> None:
    await pot_service.delete_pot(session, pot_id, current_user)


# Grants or changes one member's access to a pot. Group admin only — and being an admin is what lets
# you SET this, never what lets you read anything.
@router.put("/{pot_id}/permissions/{member_id}", response_model=PotResponse, responses=_HIDDEN_FROM_CALLER)
async def set_permission(
    pot_id: int,
    member_id: int,
    body: PotPermissionUpdate,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotResponse:
    pot = await pot_service.set_permission(session, pot_id, member_id, current_user, can_view=body.can_view, can_write=body.can_write)
    return _pot_or_hidden(pot)


# Removes a member's explicit permission row, dropping them back to the pot's visibility default.
# Group admin only.
@router.delete("/{pot_id}/permissions/{member_id}", response_model=PotResponse, responses=_HIDDEN_FROM_CALLER)
async def clear_permission(
    pot_id: int,
    member_id: int,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotResponse:
    return _pot_or_hidden(await pot_service.clear_permission(session, pot_id, member_id, current_user))


# The pot's dollar rate and any pending change of it. Readable by a member who may see the pot or owns
# part of it; 404 for anybody else, the same as a pot that does not exist.
#
# All four dollar-rate routes take the PRIVILEGED session: an owner's say on the rate does not depend on
# seeing the pot, and a hidden owner is exactly who the pot's row policies refuse. The service states the
# rule instead (see pot_service's dollar-rate section) and hands back the rate surface alone.
@router.get("/{pot_id}/dollar-rate", response_model=PotDollarRateResponse)
async def get_dollar_rate(pot_id: int, current_user: CurrentUser, admin_session: AdminSessionDep) -> PotDollarRateResponse:
    return await pot_service.get_dollar_rate(admin_session, pot_id, current_user)


# Proposes a new dollar rate for the pot. An owner only (403 pot_dollar_rate_owner_required), or a group
# admin while no owner can answer. Applies at once when there is nobody else to ask; otherwise it waits
# for every other owner to agree (409 pot_dollar_rate_proposal_pending while one already does).
@router.post("/{pot_id}/dollar-rate", response_model=PotDollarRateResponse)
async def propose_dollar_rate(
    pot_id: int,
    body: PotDollarRateProposalCreate,
    current_user: CurrentUser,
    admin_session: AdminSessionDep,
) -> PotDollarRateResponse:
    return await pot_service.propose_dollar_rate(admin_session, pot_id, current_user, dollar_rate=body.dollar_rate)


# Agrees to the pending dollar-rate change; it applies once every owner has. 404 when none is pending.
@router.post("/{pot_id}/dollar-rate/agree", response_model=PotDollarRateResponse)
async def agree_dollar_rate(pot_id: int, current_user: CurrentUser, admin_session: AdminSessionDep) -> PotDollarRateResponse:
    return await pot_service.agree_dollar_rate(admin_session, pot_id, current_user)


# Withdraws the pending dollar-rate change. Its proposer only (403 pot_dollar_rate_not_yours).
@router.delete("/{pot_id}/dollar-rate", response_model=PotDollarRateResponse)
async def withdraw_dollar_rate(pot_id: int, current_user: CurrentUser, admin_session: AdminSessionDep) -> PotDollarRateResponse:
    return await pot_service.withdraw_dollar_rate(admin_session, pot_id, current_user)


# Lists everything the pot holds, each with its own figure and the same figure in the pot's base
# currency. Readable by whoever may see the pot at all, including a member holding 0% of it — the
# monitoring surface is not gated on owning any of it (V5).
@router.get("/{pot_id}/holdings", response_model=PotHoldingsResponse)
async def list_holdings(pot_id: int, current_user: CurrentUser, session: SessionDep) -> PotHoldingsResponse:
    return await pot_service.list_holdings(session, pot_id, current_user)


# Lists the caller's own private holdings that could be contributed to this pot right now, each with
# its value and that value in the pot's base currency. Needs pot write access (403), and every row it
# returns is one POST /holdings/contribute will accept — the picker never offers what the write refuses.
@router.get("/{pot_id}/holdings/contributable", response_model=PotHoldingsResponse)
async def list_contributable_holdings(pot_id: int, current_user: CurrentUser, session: SessionDep) -> PotHoldingsResponse:
    return await pot_service.list_contributable_holdings(session, pot_id, current_user)


# Moves holdings into the pot. Needs pot write access (403), and every named holding must be the
# caller's own private one (404 otherwise — the whole move is refused rather than partly applied).
# An account with linked entries is refused with 409: its balance derives from one user's rows, so a
# shared one would report a different figure to every member.
@router.post("/{pot_id}/holdings", response_model=PotResponse)
async def add_holdings(
    pot_id: int,
    body: PotHoldingsMove,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotResponse:
    return await pot_service.move_holdings(session, pot_id, current_user, investment_ids=body.investment_ids, account_ids=body.account_ids, into=True)


# Moves holdings back out of the pot into the caller's own private scope. Needs pot write access, and
# every named holding must already belong to THIS pot.
@router.post("/{pot_id}/holdings/remove", response_model=PotResponse)
async def remove_holdings(
    pot_id: int,
    body: PotHoldingsMove,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotResponse:
    return await pot_service.move_holdings(
        session, pot_id, current_user, investment_ids=body.investment_ids, account_ids=body.account_ids, into=False
    )


# Contributes ONE of the caller's private holdings to a DIVIDED pot: it is valued where it stands, the
# caller's seat is issued units worth exactly that at today's unit price, and only then does it move.
# Needs pot write access (403), a holding that is the caller's own, private and active (404/400), a pot
# with an opening baseline and a known value today (400), and — for an account — no linked entries (409).
# Returns the ledger entry it recorded.
@router.post("/{pot_id}/holdings/contribute", response_model=PotOwnershipEventResponse, status_code=status.HTTP_201_CREATED)
async def contribute_holding(
    pot_id: int,
    body: PotHoldingContribute,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotOwnershipEventResponse:
    return await pot_ownership_service.contribute_holding(
        session,
        pot_id,
        current_user,
        investment_id=body.investment_id,
        account_id=body.account_id,
        notes=body.notes,
    )


# Lists one page of the pot's ownership ledger, newest first. Visible to whoever may see the pot at
# all, including a member holding 0% of it.
@router.get("/{pot_id}/ownership", response_model=PotOwnershipEventListResponse)
async def list_ownership_events(
    pot_id: int,
    current_user: CurrentUser,
    session: SessionDep,
    page_query: PageQuery,
) -> PotOwnershipEventListResponse:
    return await pot_ownership_service.list_events(session, pot_id, current_user, page=page_query.page, page_size=page_query.page_size)


# Records the pot's opening baseline: its value and each owner's percentage on a date. Refused with
# 409 once a baseline exists, and with 400 when the percentages do not total 100.
# Returns one event per owner — the baseline is a division, not a single movement.
@router.post("/{pot_id}/ownership/opening", response_model=list[PotOwnershipEventResponse], status_code=status.HTTP_201_CREATED)
async def record_opening(
    pot_id: int,
    body: PotOpeningCreate,
    current_user: CurrentUser,
    session: SessionDep,
) -> list[PotOwnershipEventResponse]:
    return await pot_ownership_service.record_opening(
        session,
        pot_id,
        current_user,
        date=body.date,
        value=body.value,
        shares=body.shares,
        notes=body.notes,
    )


# Records a contribution or a withdrawal: money crossing the scope boundary, priced at the pot's unit
# price on the date. Needs pot write access (403 otherwise) and a known valuation on that date (400).
# A withdrawal may set `whole_share` to redeem the member's balance exactly rather than deriving units
# from the amount — the only way "take all of my share out" lands on zero instead of being refused or
# leaving a residual.
@router.post("/{pot_id}/ownership/movements", response_model=PotOwnershipEventResponse, status_code=status.HTTP_201_CREATED)
async def record_movement(
    pot_id: int,
    body: PotMovementCreate,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotOwnershipEventResponse:
    return await pot_ownership_service.record_movement(
        session,
        pot_id,
        current_user,
        type=body.type,
        date=body.date,
        member_id=body.member_id,
        amount=body.amount,
        amount_currency=body.amount_currency,
        base_amount=body.base_amount,
        from_account_id=body.from_account_id,
        to_account_id=body.to_account_id,
        whole_share=body.whole_share,
        notes=body.notes,
    )


# Records a re-agreement: units moving between two members with no money at all. Taken as a
# percentage of the whole pot, because percentages go in and percentages come out — or as
# `whole_share`, the giver's entire stake, which is the only input that lands on their exact balance.
@router.post("/{pot_id}/ownership/reagreements", response_model=PotOwnershipEventResponse, status_code=status.HTTP_201_CREATED)
async def record_reagreement(
    pot_id: int,
    body: PotReagreementCreate,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotOwnershipEventResponse:
    return await pot_ownership_service.record_reagreement(
        session,
        pot_id,
        current_user,
        date=body.date,
        from_member_id=body.from_member_id,
        to_member_id=body.to_member_id,
        # A null percentage IS the whole stake to the service, and PotReagreementCreate's exactly-one
        # rule is what makes that safe: `whole_share` true forces percentage to be absent, and absent
        # WITHOUT `whole_share` is refused at the boundary rather than read as "all of it". So the body
        # needs no translation here — a mutation sweep proved a conditional on `whole_share` was dead
        # code, because the schema had already established the equivalence.
        percentage=body.percentage,
        notes=body.notes,
    )


# Confirms a re-agreement: the affected seat agreeing to the split recorded for them, which LOCKS the
# entry against deletion by anybody until they take it back. Refused with 403 for any other seat
# (pot_reagreement_not_yours), 409 for an event type that carries no confirmation
# (pot_event_not_confirmable) or one already confirmed (pot_reagreement_confirmed).
# It changes no arithmetic — the entry counted from the moment it was recorded.
@router.post("/{pot_id}/ownership/{event_id}/confirm", response_model=PotOwnershipEventResponse)
async def confirm_ownership_event(
    pot_id: int,
    event_id: int,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotOwnershipEventResponse:
    return await pot_ownership_service.confirm_event(session, pot_id, event_id, current_user)


# Takes a confirmation back, returning the re-agreement to deletable. The seat that gave it only, and
# the only way out of the lock — a confirmed entry cannot be deleted by anyone.
@router.delete("/{pot_id}/ownership/{event_id}/confirm", response_model=PotOwnershipEventResponse)
async def unconfirm_ownership_event(
    pot_id: int,
    event_id: int,
    current_user: CurrentUser,
    session: SessionDep,
) -> PotOwnershipEventResponse:
    return await pot_ownership_service.unconfirm_event(session, pot_id, event_id, current_user)


# Deletes an ownership event. Balances are derived, so the series simply recomputes without it.
# Deleting an OPENING takes the whole baseline with it — it is one act written as one row per owner,
# and half a division is a share nobody agreed to. A CONFIRMED re-agreement is refused with 409 until
# the seat that agreed to it un-confirms.
@router.delete("/{pot_id}/ownership/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_ownership_event(pot_id: int, event_id: int, current_user: CurrentUser, session: SessionDep) -> None:
    await pot_ownership_service.delete_event(session, pot_id, event_id, current_user)
