# Business logic for savings goals and the three groups they are in.
#
# A goal is two rows: what it is (goals) and what saving for it adds (savings_goals). Every write first locks
# the person's user row, so one person's writes go one after the other. That is what keeps two goals out of
# one place: a move reads the order of a whole group and writes it back, and a new goal has no row yet that
# another write could have locked. The user comes before the goals, which is the order account deletion takes
# them in.
#
# It is also what keeps a goal from having less than nothing: what it has is the sum of its movements, so a
# movement reads that sum and adds its row with no other write of the person's in between.

from dataclasses import asdict, replace
from datetime import date as date_type
from datetime import datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import (
    FreeMoney,
    GoalGroupState,
    NotFoundError,
    SavingsGoalClosedError,
    SavingsGoalCurrencyLockedError,
    SavingsGoalMovementFutureDateError,
    SavingsGoalNotEnoughSavedError,
    SavingsGoalPlan,
    ensure_not_edited_since,
    goal_groups_of,
    progress_of,
)
from app.models.goal import Goal, GoalClosedAs
from app.models.savings_goal import GoalGroup, GoalGroupFill, GoalMovementSource, SavingsGoal
from app.models.user import User
from app.models.utils import utcnow
from app.repositories import goal_group_repository, goal_movement_repository, savings_goal_repository, user_repository
from app.schemas.savings_goal import (
    GoalGroupListResponse,
    GoalGroupResponse,
    GoalMovementListResponse,
    GoalMovementResponse,
    GoalMovementResult,
    GoalProgressResponse,
    SavingsGoalResponse,
)
from app.services import free_money_service, goal_share_service, settings_service
from app.utils.pagination import MAX_LIST_ROWS

ZERO = Decimal(0)


# Lists the user's open goals, by group in their own order and then by place, or the closed ones, last closed
# first.
async def list_goals(session: AsyncSession, user: User, *, closed: bool) -> list[SavingsGoalResponse]:
    rows = await savings_goal_repository.list_by_user(session, user.id, closed=closed, limit=MAX_LIST_ROWS)
    if not closed:
        places = {state.group: state.position for state in await _groups(session, user)}
        rows = sorted(rows, key=lambda row: places[row[1].group_key])
    return await _to_responses(session, user, rows)


# Gets one goal, open or closed. Raises NotFoundError if not found or not owned.
async def get_goal(session: AsyncSession, goal_id: int, user: User) -> SavingsGoalResponse:
    return await _to_response(session, user, await _get(session, goal_id, user))


# Saves a goal at the end of its group, once per client id: another attempt returns the goal already saved,
# as it is now.
async def create_goal(session: AsyncSession, user: User, *, client_id: UUID, group: GoalGroup, plan: SavingsGoalPlan) -> SavingsGoalResponse:
    await user_repository.lock(session, user.id)
    saved = await savings_goal_repository.get_by_client_id(session, client_id, user.id)
    if saved is not None:
        return await _to_response(session, user, saved)
    plan = await _with_start(session, user, plan)
    goal_id = await savings_goal_repository.create(session, user.id, client_id, group, plan)
    await savings_goal_repository.renumber(session, user.id)
    return await _commit_written(session, goal_id, user)


# Replaces what a goal is, how much it asks for and when, and its group. Another group puts it at that one's
# end. Raises NotFoundError if not found or not owned, SavingsGoalClosedError if it is closed,
# EditConflictError if it changed since the edit was opened, and SavingsGoalCurrencyLockedError for another
# currency once it has any movement, whose amounts are in the one it has.
async def update_goal(
    session: AsyncSession, goal_id: int, user: User, *, group: GoalGroup, plan: SavingsGoalPlan, expected_updated_at: datetime | None
) -> SavingsGoalResponse:
    goal, savings = await _get_open_locked(session, goal_id, user)
    ensure_not_edited_since(goal.updated_at, expected_updated_at)
    if plan.currency != goal.currency and await goal_movement_repository.exists_for_goal(session, goal_id, user.id):
        raise SavingsGoalCurrencyLockedError()
    await savings_goal_repository.update_plan(session, goal_id, user.id, await _with_start(session, user, plan))
    if group != savings.group_key:
        await savings_goal_repository.set_group(session, goal_id, user.id, group)
        await savings_goal_repository.renumber(session, user.id)
    return await _commit_written(session, goal_id, user)


# Puts a goal in a place among the open ones of a group, its own or another; a place past the last is the end.
# Raises NotFoundError if not found or not owned, and SavingsGoalClosedError if it is closed.
async def move_goal(session: AsyncSession, goal_id: int, user: User, *, group: GoalGroup, position: int) -> SavingsGoalResponse:
    _, savings = await _get_open_locked(session, goal_id, user)
    order = [one for one in await savings_goal_repository.list_open_ids(session, user.id, group) if one != goal_id]
    order.insert(position, goal_id)
    if savings.group_key != group:
        # An edit carries the group, so one opened before this would put the goal back.
        await savings_goal_repository.mark_edited(session, goal_id, user.id, utcnow())
    await savings_goal_repository.set_order(session, user.id, group, order)
    await savings_goal_repository.renumber(session, user.id)
    return await _commit_written(session, goal_id, user)


# Deletes a goal, open or closed. Raises NotFoundError if not found or not owned.
async def delete_goal(session: AsyncSession, goal_id: int, user: User) -> None:
    await _get_locked(session, goal_id, user)
    await savings_goal_repository.delete(session, goal_id, user.id)
    await savings_goal_repository.renumber(session, user.id)
    await session.commit()


# Pauses a goal; one already paused keeps the moment it was first paused. Raises NotFoundError if not found or
# not owned, and SavingsGoalClosedError if it is closed.
async def pause_goal(session: AsyncSession, goal_id: int, user: User) -> SavingsGoalResponse:
    await _get_open_locked(session, goal_id, user)
    await savings_goal_repository.set_paused(session, goal_id, user.id, utcnow())
    return await _commit_written(session, goal_id, user)


# Goes on with a paused goal; one that is not paused stays as it is. Raises NotFoundError if not found or not
# owned, and SavingsGoalClosedError if it is closed.
async def resume_goal(session: AsyncSession, goal_id: int, user: User) -> SavingsGoalResponse:
    await _get_open_locked(session, goal_id, user)
    await savings_goal_repository.set_paused(session, goal_id, user.id, None)
    return await _commit_written(session, goal_id, user)


# Closes a goal as done or cancelled, takes out everything it has saved, which is free again, and the ones
# after it move up. One already closed keeps the moment it was closed and takes the new outcome. Raises
# NotFoundError if not found or not owned.
async def close_goal(session: AsyncSession, goal_id: int, user: User, *, closed_as: GoalClosedAs) -> SavingsGoalResponse:
    goal, _ = await _get_locked(session, goal_id, user)
    if goal.closed_as != closed_as:
        closed_at = utcnow()
        saved = await _saved(session, goal_id, user)
        if saved > ZERO:
            await goal_movement_repository.create(
                session,
                goal_id,
                user.id,
                client_id=uuid4(),
                amount=-saved,
                moved_on=await settings_service.get_user_today(session, user.id),
                source=GoalMovementSource.closing,
                # The goal's own moment, which is how the movement of the last closing is told from older ones.
                created_at=closed_at,
            )
        await savings_goal_repository.set_closed(session, goal_id, user.id, closed_at, closed_as)
        await savings_goal_repository.renumber(session, user.id)
    return await _commit_written(session, goal_id, user)


# Opens a closed goal again, with nothing saved, at the end of its group and paused if it was; an open one
# stays where it is.
# Raises NotFoundError if not found or not owned.
async def reopen_goal(session: AsyncSession, goal_id: int, user: User) -> SavingsGoalResponse:
    goal, savings = await _get_locked(session, goal_id, user)
    if goal.closed_at is not None:
        # Closed goals come after every open one, so it is the last of them once it is open.
        await savings_goal_repository.set_closed(session, goal_id, user.id, None, None)
        await savings_goal_repository.renumber(session, user.id)
    return await _commit_written(session, goal_id, user)


# Lists a page of a goal's movements, newest first, whether it is open or closed. Raises NotFoundError if not
# found or not owned.
async def list_movements(session: AsyncSession, goal_id: int, user: User, *, page: int, page_size: int) -> GoalMovementListResponse:
    await _get(session, goal_id, user)
    movements, total = await goal_movement_repository.list_by_goal(session, goal_id, user.id, page=page, page_size=page_size)
    items = [GoalMovementResponse.model_validate(movement) for movement in movements]
    return GoalMovementListResponse(items=items, total=total, page=page, page_size=page_size)


# Sets money aside for a goal, a paused one too. It may be more than what is free: the answer carries what is
# left, so the screen can warn. Raises what _move does.
async def set_aside(
    session: AsyncSession, goal_id: int, user: User, *, client_id: UUID, amount: Decimal, moved_on: date_type | None
) -> GoalMovementResult:
    return await _move(session, goal_id, user, client_id=client_id, amount=amount, moved_on=moved_on)


# Takes money out of a goal, which is free again. Raises what _move does.
async def take_out(
    session: AsyncSession, goal_id: int, user: User, *, client_id: UUID, amount: Decimal, moved_on: date_type | None
) -> GoalMovementResult:
    return await _move(session, goal_id, user, client_id=client_id, amount=-amount, moved_on=moved_on)


# Adds a movement by hand, once per client id: another attempt changes nothing and returns the one saved, also
# when the goal was closed since. Raises NotFoundError if the goal is not found or not owned,
# SavingsGoalClosedError if it is closed, SavingsGoalMovementFutureDateError for a day to come, and
# SavingsGoalNotEnoughSavedError if it would take out more than there is.
async def _move(
    session: AsyncSession, goal_id: int, user: User, *, client_id: UUID, amount: Decimal, moved_on: date_type | None
) -> GoalMovementResult:
    goal, savings = await _get_locked(session, goal_id, user)
    today = await settings_service.get_user_today(session, user.id)
    movement = await goal_movement_repository.get_by_client_id(session, client_id, goal_id, user.id)
    if movement is None:
        if goal.closed_at is not None:
            raise SavingsGoalClosedError()
        if moved_on is not None and moved_on > today:
            raise SavingsGoalMovementFutureDateError()
        saved = await _saved(session, goal_id, user)
        if saved + amount < ZERO:
            raise SavingsGoalNotEnoughSavedError(saved, goal.currency)
        movement = await goal_movement_repository.create(
            session,
            goal_id,
            user.id,
            client_id=client_id,
            amount=amount,
            moved_on=moved_on or today,
            source=GoalMovementSource.by_hand,
            created_at=utcnow(),
        )
    everything_free = {row.currency: row for row in await free_money_service.get_free_money(session, user.id, today=today)}
    response = GoalMovementResult(
        movement=GoalMovementResponse.model_validate(movement),
        goal=await _to_response(session, user, (goal, savings)),
        # A currency with no account and nothing in it has no row.
        free_money=free_money_service.to_response(everything_free.get(goal.currency) or FreeMoney(goal.currency, ZERO, ZERO, ZERO, ZERO)),
    )
    await session.commit()
    return response


# What a goal has saved now.
async def _saved(session: AsyncSession, goal_id: int, user: User) -> Decimal:
    return (await goal_movement_repository.sum_by_goal(session, user.id, goal_id=goal_id)).get(goal_id, ZERO)


# Lists the user's three groups, in their order.
async def list_groups(session: AsyncSession, user: User) -> GoalGroupListResponse:
    return _to_group_list(await _groups(session, user))


# Changes the order of the groups. Returns: the three groups.
async def reorder_groups(session: AsyncSession, user: User, groups: list[GoalGroup]) -> GoalGroupListResponse:
    await user_repository.lock(session, user.id)
    if groups != [state.group for state in await _groups(session, user)]:
        await goal_group_repository.set_order(session, user.id, groups)
    return await _commit_groups(session, user)


# Renames a group, or gives it its translated name back with None. Returns: the three groups.
async def rename_group(session: AsyncSession, user: User, group: GoalGroup, name: str | None) -> GoalGroupListResponse:
    return await _change_group(session, user, group, name=name)


# Changes how a group shares its money between its goals. Returns: the three groups.
async def set_group_fill(session: AsyncSession, user: User, group: GoalGroup, fill: GoalGroupFill) -> GoalGroupListResponse:
    return await _change_group(session, user, group, fill=fill)


# Stores one change of a group. A change that leaves it as it is stores nothing, so a group nobody changed
# keeps having no row.
async def _change_group(session: AsyncSession, user: User, group: GoalGroup, **change) -> GoalGroupListResponse:
    await user_repository.lock(session, user.id)
    [current] = [state for state in await _groups(session, user) if state.group == group]
    changed = replace(current, **change)
    if changed != current:
        await goal_group_repository.upsert(session, user.id, group, name=changed.name, fill=changed.fill, position=changed.position)
    return await _commit_groups(session, user)


# The user's groups as they are now, in their order.
async def _groups(session: AsyncSession, user: User) -> list[GoalGroupState]:
    return goal_groups_of(await goal_group_repository.list_by_user(session, user.id))


# Reads the groups back and commits.
async def _commit_groups(session: AsyncSession, user: User) -> GoalGroupListResponse:
    response = _to_group_list(await _groups(session, user))
    await session.commit()
    return response


# Gives a plan that comes round every second month or more a day to be counted from: today, when it has none.
async def _with_start(session: AsyncSession, user: User, plan: SavingsGoalPlan) -> SavingsGoalPlan:
    if plan.every_months is None or plan.every_months == 1 or plan.starts_on is not None:
        return plan
    return replace(plan, starts_on=await settings_service.get_user_today(session, user.id))


# Gets a goal's two rows. Raises NotFoundError if not found or not owned.
async def _get(session: AsyncSession, goal_id: int, user: User) -> tuple[Goal, SavingsGoal]:
    row = await savings_goal_repository.get_by_id(session, goal_id, user.id)
    if row is None:
        raise NotFoundError("Savings goal not found")
    return row


# Gets a goal once every other write of the user's has ended, and holds the next ones until this one does.
async def _get_locked(session: AsyncSession, goal_id: int, user: User) -> tuple[Goal, SavingsGoal]:
    await user_repository.lock(session, user.id)
    return await _get(session, goal_id, user)


# The same for a change only an open goal takes. Raises SavingsGoalClosedError if it is closed.
async def _get_open_locked(session: AsyncSession, goal_id: int, user: User) -> tuple[Goal, SavingsGoal]:
    goal, savings = await _get_locked(session, goal_id, user)
    if goal.closed_at is not None:
        raise SavingsGoalClosedError()
    return goal, savings


# Reads a goal back and commits.
async def _commit_written(session: AsyncSession, goal_id: int, user: User) -> SavingsGoalResponse:
    response = await _to_response(session, user, await _get(session, goal_id, user))
    await session.commit()
    return response


# Builds the response of a goal from its two rows, reading what it has and how it is going.
async def _to_response(session: AsyncSession, user: User, row: tuple[Goal, SavingsGoal]) -> SavingsGoalResponse:
    [response] = await _to_responses(session, user, [row], goal_id=row[0].id)
    return response


# The same for several goals, in the order given and for a fixed number of queries however many there are.
# `goal_id` keeps the sums to the only one there is.
async def _to_responses(
    session: AsyncSession, user: User, rows: list[tuple[Goal, SavingsGoal]], *, goal_id: int | None = None
) -> list[SavingsGoalResponse]:
    if not rows:
        return []
    today = await settings_service.get_user_today(session, user.id)
    saved = await goal_movement_repository.sum_by_goal(session, user.id, goal_id=goal_id)
    at_close: dict[int, Decimal] = {}
    if any(goal.closed_at is not None for goal, _ in rows):
        at_close = await goal_movement_repository.sum_closing_by_goal(session, user.id, goal_id=goal_id)
    shares: dict[int, tuple[Decimal, list[str]]] = {}
    by_percent = [(goal, savings) for goal, savings in rows if goal.closed_at is None and savings.rule_percent is not None]
    if by_percent:
        share_for = await goal_share_service.load_shares(session, user.id, today=today)
        shares = {goal.id: share_for(savings.rule, savings.rule_percent, goal.currency) for goal, savings in by_percent}

    responses = []
    for goal, savings in rows:
        is_open = goal.closed_at is None
        share, skipped = shares.get(goal.id, (None, []))
        has = saved.get(goal.id, ZERO)
        progress = progress_of(goal, savings, saved=has, share=share, today=today) if is_open else None
        values = {
            **savings.model_dump(),
            **goal.model_dump(),
            "group": savings.group_key,
            "position": savings.position if is_open else None,
            "saved": has,
            "saved_at_close": None if is_open else at_close.get(goal.id, ZERO),
            "progress": None if progress is None else GoalProgressResponse(**asdict(progress), skipped_currencies=skipped),
        }
        responses.append(SavingsGoalResponse(**values))
    return responses


# Builds the response of the three groups.
def _to_group_list(states: list[GoalGroupState]) -> GoalGroupListResponse:
    return GoalGroupListResponse(items=[GoalGroupResponse.model_validate(state) for state in states])
