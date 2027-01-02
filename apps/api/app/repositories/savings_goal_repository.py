from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import BigInteger, any_, cast, func, update
from sqlalchemy import delete as sa_delete
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.domain import SavingsGoalPlan
from app.models.goal import Goal, GoalClosedAs
from app.models.savings_goal import GoalGroup, SavingsGoal
from app.utils.pagination import apply_limit, capped


# List a user's savings goals, each with its goal: the open ones by place inside each group, or the closed
# ones, last closed first.
async def list_by_user(session: AsyncSession, user_id: int, *, closed: bool = False, limit: int | None = None) -> list[tuple[Goal, SavingsGoal]]:
    stmt = select(Goal, SavingsGoal).join(SavingsGoal, SavingsGoal.goal_id == Goal.id).where(SavingsGoal.user_id == user_id)
    if closed:
        stmt = stmt.where(Goal.closed_at.is_not(None)).order_by(Goal.closed_at.desc(), Goal.id.desc())
    else:
        stmt = stmt.where(Goal.closed_at.is_(None)).order_by(SavingsGoal.group_key, SavingsGoal.position, Goal.id)
    result = await session.execute(apply_limit(stmt, limit))
    return capped([(goal, savings) for goal, savings in result.all()], limit, "savings goals")


# List the ids of the open goals of one group, in order.
async def list_open_ids(session: AsyncSession, user_id: int, group: GoalGroup) -> list[int]:
    stmt = select(SavingsGoal.goal_id).join(Goal, Goal.id == SavingsGoal.goal_id)
    stmt = stmt.where(SavingsGoal.user_id == user_id, SavingsGoal.group_key == group, Goal.closed_at.is_(None))
    result = await session.execute(stmt.order_by(SavingsGoal.position, SavingsGoal.goal_id))
    return list(result.scalars().all())


# Get a savings goal with its goal, scoped to its owner, as the rows are now even if the session read them
# before.
async def get_by_id(session: AsyncSession, goal_id: int, user_id: int) -> tuple[Goal, SavingsGoal] | None:
    return await _get_one(session, user_id, Goal.id == goal_id)


# Get the savings goal a user already saved under this client id, so a retried save finds it.
async def get_by_client_id(session: AsyncSession, client_id: UUID, user_id: int) -> tuple[Goal, SavingsGoal] | None:
    return await _get_one(session, user_id, Goal.client_id == client_id)


# The one savings goal of a user that meets a condition, with its goal.
async def _get_one(session: AsyncSession, user_id: int, condition: Any) -> tuple[Goal, SavingsGoal] | None:
    stmt = select(Goal, SavingsGoal).join(SavingsGoal, SavingsGoal.goal_id == Goal.id).where(SavingsGoal.user_id == user_id, condition)
    row = (await session.execute(stmt.execution_options(populate_existing=True))).one_or_none()
    return None if row is None else (row[0], row[1])


# The columns of `goals` a plan sets.
def _goal_columns(plan: SavingsGoalPlan) -> dict[str, Any]:
    return {"name": plan.name, "target": plan.target, "currency": plan.currency, "due_on": plan.due_on}


# The columns of `savings_goals` a plan sets.
def _savings_columns(plan: SavingsGoalPlan) -> dict[str, Any]:
    return {
        "kind": plan.kind,
        "rule": plan.rule,
        "rule_amount": plan.rule_amount,
        "rule_percent": plan.rule_percent,
        "every_months": plan.every_months,
        "months": plan.months,
        "starts_on": plan.starts_on,
    }


# Insert a savings goal at the end of a group, past its closed goals too: call renumber to put it right after
# the open ones. Returns: its id.
async def create(session: AsyncSession, user_id: int, client_id: UUID, group: GoalGroup, plan: SavingsGoalPlan) -> int:
    goal = Goal(user_id=user_id, client_id=client_id, **_goal_columns(plan))
    session.add(goal)
    await session.flush()
    savings = SavingsGoal(
        goal_id=goal.id, user_id=user_id, group_key=group, position=await _next_position(session, user_id, group), **_savings_columns(plan)
    )
    session.add(savings)
    await session.flush()
    return goal.id


# The first place after every goal of a group, open or closed.
async def _next_position(session: AsyncSession, user_id: int, group: GoalGroup) -> int:
    stmt = select(func.coalesce(func.max(SavingsGoal.position) + 1, 0))
    return (await session.execute(stmt.where(SavingsGoal.user_id == user_id, SavingsGoal.group_key == group))).scalar_one()


# Replace everything a plan holds, scoped to its owner. The goal's row is always written, so its updated_at
# moves whichever of the two rows changed.
async def update_plan(session: AsyncSession, goal_id: int, user_id: int, plan: SavingsGoalPlan) -> None:
    await session.execute(update(Goal).where(Goal.id == goal_id, Goal.user_id == user_id).values(**_goal_columns(plan)))
    owned = update(SavingsGoal).where(SavingsGoal.goal_id == goal_id, SavingsGoal.user_id == user_id)
    await session.execute(owned.values(**_savings_columns(plan)))


# Put goals in a group in the order given, scoped to their owner. Every open goal of the group has to be
# named; call renumber after it, which moves its closed ones out of the way.
async def set_order(session: AsyncSession, user_id: int, group: GoalGroup, goal_ids: list[int]) -> None:
    # One array parameter, however many goals there are.
    ids = cast(goal_ids, ARRAY(BigInteger))
    stmt = update(SavingsGoal).where(SavingsGoal.user_id == user_id, SavingsGoal.goal_id == any_(ids))
    place = func.array_position(ids, SavingsGoal.goal_id) - 1
    await session.execute(stmt.values(group_key=group, position=place).execution_options(synchronize_session=False))


# Number the places of a user's goals again, in every group: the open ones from 0 in the order they have,
# then the closed ones. Goals from `added_from_id` on go after the open ones that were there, which is how
# restored ones join. Only a goal whose place changes is written.
async def renumber(session: AsyncSession, user_id: int, *, added_from_id: int | None = None) -> None:
    order = [Goal.closed_at.is_not(None), SavingsGoal.position, SavingsGoal.goal_id]
    if added_from_id is not None:
        order.insert(1, SavingsGoal.goal_id >= added_from_id)
    place = func.row_number().over(partition_by=SavingsGoal.group_key, order_by=order) - 1
    places = select(SavingsGoal.goal_id, place.label("place")).join(Goal, Goal.id == SavingsGoal.goal_id)
    places = places.where(SavingsGoal.user_id == user_id).subquery()
    stmt = update(SavingsGoal).where(SavingsGoal.user_id == user_id, SavingsGoal.goal_id == places.c.goal_id, SavingsGoal.position != places.c.place)
    await session.execute(stmt.values(position=places.c.place).execution_options(synchronize_session=False))


# Move a goal to the end of another group, past its closed goals too, scoped to its owner. Call renumber
# after it, as with create.
async def set_group(session: AsyncSession, goal_id: int, user_id: int, group: GoalGroup) -> None:
    position = await _next_position(session, user_id, group)
    stmt = update(SavingsGoal).where(SavingsGoal.goal_id == goal_id, SavingsGoal.user_id == user_id)
    await session.execute(stmt.values(group_key=group, position=position))


# Move on a goal's updated_at, scoped to its owner, so an edit opened before this change is refused.
async def mark_edited(session: AsyncSession, goal_id: int, user_id: int, at: datetime) -> None:
    await session.execute(update(Goal).where(Goal.id == goal_id, Goal.user_id == user_id).values(updated_at=at))


# Pause a goal, scoped to its owner, or go on with it when `paused_at` is None. One already paused keeps the
# moment it was first paused.
async def set_paused(session: AsyncSession, goal_id: int, user_id: int, paused_at: datetime | None) -> None:
    value = None if paused_at is None else func.coalesce(SavingsGoal.paused_at, paused_at)
    stmt = update(SavingsGoal).where(SavingsGoal.goal_id == goal_id, SavingsGoal.user_id == user_id)
    await session.execute(stmt.values(paused_at=value).execution_options(synchronize_session=False))


# Close a goal, scoped to its owner, or open it again when both values are None. One already closed keeps the
# moment it was first closed.
async def set_closed(session: AsyncSession, goal_id: int, user_id: int, closed_at: datetime | None, closed_as: GoalClosedAs | None) -> None:
    value = None if closed_at is None else func.coalesce(Goal.closed_at, closed_at)
    stmt = update(Goal).where(Goal.id == goal_id, Goal.user_id == user_id)
    await session.execute(stmt.values(closed_at=value, closed_as=closed_as).execution_options(synchronize_session=False))


# Delete a goal, scoped to its owner; what saving for it adds goes with it.
async def delete(session: AsyncSession, goal_id: int, user_id: int) -> None:
    await session.execute(sa_delete(Goal).where(Goal.id == goal_id, Goal.user_id == user_id))


# Namespace to call repository functions (e.g. savings_goal_repository.list_by_user).
class SavingsGoalRepository:
    create = staticmethod(create)
    delete = staticmethod(delete)
    get_by_client_id = staticmethod(get_by_client_id)
    get_by_id = staticmethod(get_by_id)
    list_by_user = staticmethod(list_by_user)
    list_open_ids = staticmethod(list_open_ids)
    mark_edited = staticmethod(mark_edited)
    renumber = staticmethod(renumber)
    set_closed = staticmethod(set_closed)
    set_group = staticmethod(set_group)
    set_order = staticmethod(set_order)
    set_paused = staticmethod(set_paused)
    update_plan = staticmethod(update_plan)


# Singleton used by services to access savings goal persistence.
savings_goal_repository = SavingsGoalRepository()
