# Business logic for groups and their member seats (shared money — the people entity).
#
# Two rules govern every function here, and they are the reason the permission checks look the way
# they do:
#   * ownership is a property of the record, never of the login — a group's rows belong to the group,
#     so nothing is filtered by user_id; the membership RLS policies do the scoping;
#   * administration never grants visibility — the admin role gates WRITES to membership, settings and
#     invites, and appears in no read path. An admin sees exactly what any member sees.
#
# Membership is therefore checked in two distinct steps, never one: `require_member` answers "may you
# see this group at all" (and maps invisible to NotFoundError, so a non-member cannot tell an existing
# group from a missing one), while `require_admin` answers "may you change it".
#
# create_group is the one function that takes the privileged session: the group's first membership row
# is exactly what the RLS policy reads, so the insert cannot satisfy its own predicate. Rather than
# widen the policy with an author-based escape hatch — which would outlive the author's membership —
# the bootstrap runs on the admin session (renly_admin), the same posture as the pre-auth invite and
# auth-token flows.

from datetime import datetime
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import GroupAdminRequiredError, GroupLastAdminError, NotFoundError
from app.models.exchange_rate import DollarRate
from app.models.group import Group, GroupKind, GroupMember, GroupMemberRole
from app.models.shared_audit import AuditAction, AuditEntityType
from app.models.user import User
from app.models.utils import utcnow
from app.repositories import group_invite_repository, group_repository
from app.repositories.utils import read_back
from app.schemas.group import GroupMemberResponse, GroupResponse
from app.services import shared_audit_service
from app.utils.pagination import MAX_LIST_ROWS


# Whether an invite is still usable: minted, never claimed, and not past its window. Expiry is derived
# rather than stored, exactly as the platform invite does it, so a resend just restarts the window.
def _is_live(expires_at: datetime, consumed_at: datetime | None, now: datetime) -> bool:
    return consumed_at is None and expires_at > now


# Builds one member response. `is_self` and `is_linked` are deliberately booleans rather than the seat's
# user_id: a client has no use for another member's account id, and exposing it would leak account
# identity across a group for no gain.
# `is_self` compares SEAT ids, not account ids. Comparing `member.user_id == viewer_user_id` would be
# the obvious form and is a trap: every placeholder seat carries user_id NULL, so the moment a caller
# passed a viewer without an account the comparison would mark all of them as the viewer's own. Seat
# ids are never null on a persisted row, so the ambiguity does not exist to be guarded against.
def _member_response(member: GroupMember, viewer_member_id: int, invited_member_ids: set[int]) -> GroupMemberResponse:
    return GroupMemberResponse(
        id=member.id,
        display_name=member.display_name,
        role=member.role,
        is_active=member.is_active,
        is_linked=member.user_id is not None,
        is_self=member.id == viewer_member_id,
        has_pending_invite=member.id in invited_member_ids,
        joined_at=member.joined_at,
        created_at=member.created_at,
        updated_at=member.updated_at,
    )


# Builds a group response from rows already loaded by the caller — so the list path can batch-load
# members and invites once for every group instead of per row.
def _build_response(group: Group, members: list[GroupMember], invited_member_ids: set[int], viewer: GroupMember) -> GroupResponse:
    return GroupResponse(
        id=group.id,
        name=group.name,
        kind=group.kind,
        my_role=viewer.role,
        active_member_count=sum(1 for m in members if m.is_active),
        created_at=group.created_at,
        updated_at=group.updated_at,
        members=[_member_response(m, viewer.id, invited_member_ids) for m in members],
    )


# Resolves the caller's own ACTIVE seat in a group, or raises NotFoundError. Used as the visibility
# gate: a non-member (or a former member) gets the same 404 as a group that does not exist, so
# probing ids reveals nothing. RLS already hides the rows; this keeps the service honest on its own.
# Public for the same reason require_admin is: the shared-expense and settlement services gate on this
# exact rule, and two copies of a permission check are two things that can disagree.
async def require_member(session: AsyncSession, group_id: int, user: User) -> tuple[Group, GroupMember]:
    group = await group_repository.get_by_id(session, group_id)
    if group is None:
        raise NotFoundError("Group not found")
    member = await group_repository.get_member_by_user(session, group_id, user.id)
    if member is None or not member.is_active:
        raise NotFoundError("Group not found")
    return (group, member)


# Resolves the caller's own seat and requires it to be an admin one. Separate from require_member on
# purpose: "can you see it" and "can you change it" are different questions, and collapsing them into
# one check is how an admin-only rule ends up gating a read. Public because group_invite_service gates
# on the same rule, and two copies of a permission check are two things that can disagree.
async def require_admin(session: AsyncSession, group_id: int, user: User) -> tuple[Group, GroupMember]:
    group, member = await require_member(session, group_id, user)
    if member.role != GroupMemberRole.admin:
        raise GroupAdminRequiredError()
    return (group, member)


# Holds the seats a balance write names, shared, until the caller commits, and refuses the write if one
# of them went inactive while it waited. The caller has already checked the ids against the group's
# roster; this is the half that check cannot cover, because a removal may have been in flight when the
# roster was read (group_repository, "The row-lock order"). A write that needs the group's lock takes it
# first; the others hold the group's row against its deletion, which takes the group and then its seats.
# A seat that only lost its account stays usable, as any name-only seat is.
async def lock_active_seats(session: AsyncSession, group_id: int, member_ids: list[int]) -> None:
    await group_repository.lock_against_deletion(session, [group_id])
    await group_repository.lock_members(session, member_ids, shared=True)
    active_ids = {seat.id for seat in await group_repository.list_members(session, group_id) if seat.is_active}
    if not active_ids.issuperset(member_ids):
        raise NotFoundError("Group member not found")


# Refuses a change that would leave the group with no active admin — no other role can promote a
# replacement, so the group would be permanently unadministrable.
async def _ensure_admin_remains(session: AsyncSession, group: Group, member: GroupMember) -> None:
    if member.role != GroupMemberRole.admin or not member.is_active:
        return
    if await group_repository.count_active_admins(session, group.id) <= 1:
        raise GroupLastAdminError()


# The accounts that should hear about something happening in a group — every ACTIVE seat held by a real
# account, minus whoever did it.
#
# It lives here rather than in the notification layer because it IS the group's visibility rule, and the
# notification layer is deliberately entity-agnostic. Three conditions, each load-bearing:
#   * `is_active`, because a former member no longer sees the group's rows and telling them about one
#     would be the notification leaking what the policy hides;
#   * `user_id IS NOT NULL`, because a name-only placeholder is a person with no account to notify;
#   * not the actor, because nobody needs to be told what they just did — and `exclude_user_id` is the
#     ACCOUNT rather than the seat, so a caller who holds seats in the group under no other identity
#     cannot be notified by their own action through a second row.
async def list_notifiable_user_ids(session: AsyncSession, group_id: int, *, exclude_user_id: int | None = None) -> list[int]:
    members = await group_repository.list_members(session, group_id)
    return [m.user_id for m in members if m.is_active and m.user_id is not None and m.user_id != exclude_user_id]


# Lists the groups the user belongs to, each with its full roster. Members and invites are batch-loaded
# for every group at once, so the response costs three queries regardless of how many groups there are.
async def list_groups(session: AsyncSession, user: User) -> list[GroupResponse]:
    groups = await group_repository.list_visible(session, limit=MAX_LIST_ROWS)
    group_ids = [g.id for g in groups if g.id is not None]
    members_by_group = await group_repository.list_members_by_groups(session, group_ids)
    invites_by_group = await group_invite_repository.list_by_groups(session, group_ids)
    now = utcnow()

    responses = []
    for group in groups:
        members = members_by_group.get(group.id, [])
        viewer = next((m for m in members if m.user_id == user.id and m.is_active), None)
        # RLS returns only groups the user actively belongs to, so a missing viewer seat would mean the
        # policy and this service disagree. Skip rather than raise: under-reporting is the fail-closed
        # direction, and a 500 on a list page would hide every other group the user does own.
        if viewer is None:
            continue
        invited = {i.member_id for i in invites_by_group.get(group.id, []) if _is_live(i.expires_at, i.consumed_at, now)}
        responses.append(_build_response(group, members, invited, viewer))
    return responses


# Fetches one group with its roster. Raises NotFoundError when it does not exist or the caller is not
# an active member of it.
async def get_group(session: AsyncSession, group_id: int, user: User) -> GroupResponse:
    group, viewer = await require_member(session, group_id, user)
    members = await group_repository.list_members(session, group.id)
    invites = await group_invite_repository.list_by_group(session, group.id)
    now = utcnow()
    invited = {i.member_id for i in invites if _is_live(i.expires_at, i.consumed_at, now)}
    return _build_response(group, members, invited, viewer)


# Creates a group and seats its creator as the first admin, in one transaction, settling up at the dollar
# rate the creator chose. Runs on the PRIVILEGED session — see the module comment: the membership row
# this needs is the one the RLS policy reads.
async def create_group(
    admin_session: AsyncSession,
    user: User,
    *,
    name: str,
    kind: GroupKind,
    display_name: str | None = None,
    dollar_rate: DollarRate = DollarRate.mep,
) -> GroupResponse:
    group = Group(name=name, kind=kind, created_by=user.id)
    group = await group_repository.create(admin_session, group)
    member = GroupMember(
        group_id=group.id,
        user_id=user.id,
        display_name=display_name or user.name,
        role=GroupMemberRole.admin,
        joined_at=utcnow(),
    )
    member = await group_repository.create_member(admin_session, member)
    # Every group has exactly one money-settings row, so no reader needs an "or the default" branch.
    # Written here on the same privileged session and in the same transaction: the table shares the
    # membership policy, whose row does not exist yet either.
    # Imported inside the function because the money services gate on require_member above — the same
    # cycle pot_service breaks the same way.
    from app.services import group_money_service

    await group_money_service.seed_settings(admin_session, group.id, dollar_rate=dollar_rate)
    await shared_audit_service.record(
        admin_session,
        group_id=group.id,
        actor=user,
        entity_type=AuditEntityType.group,
        action=AuditAction.created,
        entity_id=group.id,
        payload={"group": group.name},
    )
    await admin_session.commit()
    return _build_response(group, [member], set(), member)


# Renames a group or changes what it is for. Only provided fields are updated. Admin only.
async def update_group(
    session: AsyncSession,
    group_id: int,
    user: User,
    *,
    name: str | None = None,
    kind: GroupKind | None = None,
) -> GroupResponse:
    group, _ = await require_admin(session, group_id, user)
    if name is not None:
        group.name = name
    if kind is not None:
        group.kind = kind
    await group_repository.save(session, group)
    await shared_audit_service.record(
        session,
        group_id=group.id,
        actor=user,
        entity_type=AuditEntityType.group,
        action=AuditAction.updated,
        entity_id=group.id,
        payload={"group": group.name},
    )
    # Read back before the commit: once it releases the locks, a waiting deletion can take the rows.
    await read_back(session, group)
    response = await get_group(session, group.id, user)
    await session.commit()
    return response


# Deletes a group with every seat and invite in it (FK CASCADE). Admin only.
#
# The one act on a shared entity that records NO audit entry, and it is not an omission: the trail
# cascades with the group, so an entry written here would be deleted by the same statement that
# provoked it. Nothing is lost by that — app_is_group_member is false for a group that no longer
# exists, so every entry in the trail was already unreadable by everyone the moment the group went.
async def delete_group(session: AsyncSession, group_id: int, user: User) -> None:
    group, _ = await require_admin(session, group_id, user)
    await group_repository.delete(session, group)
    await session.commit()


# Adds a name-only seat: someone tracked in the group who has no Renly account linked yet. Inviting
# them is a separate action on the seat, so a person who will never use Renly still gets a real member
# row their share of everything can attach to. Admin only.
async def add_member(
    session: AsyncSession,
    group_id: int,
    user: User,
    *,
    display_name: str,
    role: GroupMemberRole = GroupMemberRole.member,
) -> GroupResponse:
    group, _ = await require_admin(session, group_id, user)
    member = await group_repository.create_member(session, GroupMember(group_id=group.id, display_name=display_name, role=role))
    await shared_audit_service.record(
        session,
        group_id=group.id,
        actor=user,
        entity_type=AuditEntityType.group_member,
        action=AuditAction.added,
        entity_id=member.id,
        payload={"member": member.display_name},
    )
    # Read back before the commit: once it releases the locks, a waiting deletion can take the rows.
    await read_back(session, member)
    response = await get_group(session, group.id, user)
    await session.commit()
    return response


# Renames a seat, changes its role, or reactivates a former member. Only provided fields are updated.
# Admin only. Demoting the group's last active admin is refused. Removing a member is DELETE, not
# is_active=false here — see GroupMemberUpdate for why that is not merely a style choice.
async def update_member(
    session: AsyncSession,
    group_id: int,
    member_id: int,
    user: User,
    *,
    display_name: str | None = None,
    role: GroupMemberRole | None = None,
    is_active: Literal[True] | None = None,
) -> GroupResponse:
    group, _ = await require_admin(session, group_id, user)
    # Held before the row below it that this writes (group_repository, "The row-lock order").
    await group_repository.lock_against_deletion(session, [group.id])
    member = await group_repository.get_member(session, group.id, member_id)
    if member is None:
        raise NotFoundError("Group member not found")
    # Checked BEFORE mutating, and only when the change actually removes admin rights: demoting the
    # last admin leaves the group unmanageable.
    if role is not None and role != GroupMemberRole.admin:
        await _ensure_admin_remains(session, group, member)
    if display_name is not None:
        member.display_name = display_name
    if role is not None:
        member.role = role
    if is_active:
        member.is_active = True
    await group_repository.save_member(session, member)
    await shared_audit_service.record(
        session,
        group_id=group.id,
        actor=user,
        entity_type=AuditEntityType.group_member,
        action=AuditAction.updated,
        entity_id=member.id,
        payload={"member": member.display_name},
    )
    # Read back before the commit: once it releases the locks, a waiting deletion can take the rows.
    # It brings in the `updated_at` the trigger set, which memory does not have.
    await read_back(session, member)
    response = await get_group(session, group.id, user)
    await session.commit()
    return response


# Removes a member: deactivates the seat and drops any invite outstanding for it. The seat itself stays,
# so the rows that reference it keep a real counterparty and the group's history stays readable.
# A member may always remove THEMSELVES (leaving the group); removing anyone else needs admin rights.
# Either way the last active admin cannot go, or nobody could manage the group afterwards, and neither
# can a seat that still owes, is owed, or owns part of a pot.
#
# `admin_session` is for the pot check alone: an admin removing somebody may not see every pot that
# person owns part of, and the check must not pass because the row policies hid the pot from the remover.
async def remove_member(session: AsyncSession, admin_session: AsyncSession, group_id: int, member_id: int, user: User) -> None:
    group, viewer = await require_member(session, group_id, user)
    member = await group_repository.get_member(session, group.id, member_id)
    if member is None:
        raise NotFoundError("Group member not found")
    if member.id != viewer.id and viewer.role != GroupMemberRole.admin:
        raise GroupAdminRequiredError()
    await _ensure_admin_remains(session, group, member)
    # The group, then the seat — the app's one lock order (group_repository, "The row-lock order").
    #
    # The group before the balances are read, because the answer is acted on: a settle-up or a write-off
    # deciding from the same balances waits for this one, and one that got there first is seen.
    await group_repository.lock(session, group.id)
    # Then the seat, exclusively, which is what keeps both counts below true until it goes: a ledger
    # write that hands a seat units takes that seat's lock (shared) after its pot's, and any row naming
    # the seat — a shared expense's split, a settlement — waits on it too, so nothing can land between
    # the counts and the deactivation.
    await group_repository.lock_members(session, [member.id])
    # A seat with money still owed either way cannot simply be deactivated: the membership policy is
    # what makes the group's rows readable, so the moment the seat goes inactive the person on the
    # other side of that balance loses the record of it. Settle it or write it off first.
    from app.services import group_settlement_service

    await group_settlement_service.ensure_no_outstanding_balance(session, [member])
    # A pot owner cannot go either: every agreement a pot asks for skips an inactive seat, so the other
    # owners could change the split or the pot's dollar rate around a share nobody is left to defend —
    # and an admin could deactivate an owner, push such a change through, and reactivate them. The share
    # leaves the pot first, through a buy-out or a take-out, and a buy-out naming the seat is confirmed.
    from app.services import group_money_service, pot_service

    await pot_service.ensure_no_units(admin_session, [member])
    # Recorded BEFORE the seat goes inactive, per the audit service's one ordering rule. A member may
    # remove THEMSELVES — that is what leaving a group is — and the entry's own policy asks whether the
    # writer is still a member, so an entry written afterwards would be refused and leaving would fail
    # outright. `record` flushes, so being first is enough.
    await shared_audit_service.record(
        session,
        group_id=group.id,
        actor=user,
        entity_type=AuditEntityType.group_member,
        action=AuditAction.removed,
        entity_id=member.id,
        # A VARIANT rather than a name comparison at render time: the reader has no way to know which
        # seat was the actor's, and "Ana left" and "Ana was removed" are different sentences.
        payload={"member": member.display_name, "variant": "self" if member.id == viewer.id else "by_admin"},
    )
    # A pending change of the group's dollar rate stops waiting for this seat; if it was the last one
    # it waited for, it applies now. Before the seat goes inactive, for the same reason the entry above
    # is: a member who leaves can no longer write to the group's rows afterwards.
    applied = await group_money_service.settle_dollar_rate_proposal(session, group.id, user, leaving=frozenset({member.id}))
    member.is_active = False
    await group_repository.save_member(session, member)
    # Dropped in the same transaction: leaving a live link on the seat of someone who was just removed
    # would let it re-seat them, and is_active is what the RLS predicate reads.
    await group_invite_repository.delete_by_member(session, member.id)
    await session.commit()
    if applied is not None:
        await group_money_service.announce_dollar_rate_applied(applied)
