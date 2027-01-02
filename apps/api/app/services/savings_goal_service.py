# Business logic for savings goals and the three groups they are in.
#
# A goal is two rows: what it is (goals) and what saving for it adds (savings_goals). Every write first locks
# the person's user row, so one person's writes go one after the other. That is what keeps two goals out of
# one place: a move reads the order of a whole group and writes it back, and a new goal has no row yet that
# another write could have locked. The user comes before the goals, which is the order account deletion takes
# them in.

from dataclasses import replace
from datetime import datetime
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import (
    GoalGroupState,
    NotFoundError,
    SavingsGoalClosedError,
    SavingsGoalPlan,
    ensure_not_edited_since,
    goal_groups_of,
)
from app.models.goal import Goal, GoalClosedAs
from app.models.savings_goal import GoalGroup, GoalGroupFill, SavingsGoal
from app.models.user import User
from app.models.utils import utcnow
from app.repositories import goal_group_repository, savings_goal_repository, user_repository
from app.schemas.savings_goal import GoalGroupListResponse, GoalGroupResponse, SavingsGoalResponse
from app.services import settings_service
from app.utils.pagination import MAX_LIST_ROWS


# Lists the user's open goals, by group in their own order and then by place, or the closed ones, last closed
# first.
async def list_goals(session: AsyncSession, user: User, *, closed: bool) -> list[SavingsGoalResponse]:
    rows = await savings_goal_repository.list_by_user(session, user.id, closed=closed, limit=MAX_LIST_ROWS)
    if not closed:
        places = {state.group: state.position for state in await _groups(session, user)}
        rows = sorted(rows, key=lambda row: places[row[1].group_key])
    return [_to_response(goal, savings) for goal, savings in rows]


# Gets one goal, open or closed. Raises NotFoundError if not found or not owned.
async def get_goal(session: AsyncSession, goal_id: int, user: User) -> SavingsGoalResponse:
    return _to_response(*await _get(session, goal_id, user))


# Saves a goal at the end of its group, once per client id: another attempt returns the goal already saved,
# as it is now.
async def create_goal(session: AsyncSession, user: User, *, client_id: UUID, group: GoalGroup, plan: SavingsGoalPlan) -> SavingsGoalResponse:
    await user_repository.lock(session, user.id)
    saved = await savings_goal_repository.get_by_client_id(session, client_id, user.id)
    if saved is not None:
        return _to_response(*saved)
    plan = await _with_start(session, user, plan)
    goal_id = await savings_goal_repository.create(session, user.id, client_id, group, plan)
    await savings_goal_repository.renumber(session, user.id)
    return await _commit_written(session, goal_id, user)


# Replaces what a goal is, how much it asks for and when, and its group. Another group puts it at that one's
# end. Raises NotFoundError if not found or not owned, SavingsGoalClosedError if it is closed, and
# EditConflictError if it changed since the edit was opened.
async def update_goal(
    session: AsyncSession, goal_id: int, user: User, *, group: GoalGroup, plan: SavingsGoalPlan, expected_updated_at: datetime | None
) -> SavingsGoalResponse:
    goal, savings = await _get_open_locked(session, goal_id, user)
    ensure_not_edited_since(goal.updated_at, expected_updated_at)
    # Any currency is accepted, because no money is set aside for a goal yet. This is the place for a rule
    # about changing it (goal.currency against plan.currency): the goal is locked and nothing is written.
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


# Closes a goal as done or cancelled, and the ones after it move up. One already closed keeps the moment it
# was closed and takes the new outcome. Raises NotFoundError if not found or not owned.
async def close_goal(session: AsyncSession, goal_id: int, user: User, *, closed_as: GoalClosedAs) -> SavingsGoalResponse:
    goal, _ = await _get_locked(session, goal_id, user)
    if goal.closed_as != closed_as:
        await savings_goal_repository.set_closed(session, goal_id, user.id, utcnow(), closed_as)
        await savings_goal_repository.renumber(session, user.id)
    return await _commit_written(session, goal_id, user)


# Opens a closed goal again, at the end of its group and paused if it was; an open one stays where it is.
# Raises NotFoundError if not found or not owned.
async def reopen_goal(session: AsyncSession, goal_id: int, user: User) -> SavingsGoalResponse:
    goal, savings = await _get_locked(session, goal_id, user)
    if goal.closed_at is not None:
        # Closed goals come after every open one, so it is the last of them once it is open.
        await savings_goal_repository.set_closed(session, goal_id, user.id, None, None)
        await savings_goal_repository.renumber(session, user.id)
    return await _commit_written(session, goal_id, user)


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
    response = _to_response(*await _get(session, goal_id, user))
    await session.commit()
    return response


# Builds the response of a goal from its two rows.
def _to_response(goal: Goal, savings: SavingsGoal) -> SavingsGoalResponse:
    values = {**savings.model_dump(), **goal.model_dump()}
    return SavingsGoalResponse(**{**values, "group": savings.group_key, "position": savings.position if goal.closed_at is None else None})


# Builds the response of the three groups.
def _to_group_list(states: list[GoalGroupState]) -> GoalGroupListResponse:
    return GoalGroupListResponse(items=[GoalGroupResponse.model_validate(state) for state in states])
