from datetime import date as date_type
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.models.goal import Goal
from app.models.savings_goal import GoalMovement, GoalMovementSource
from app.repositories.utils import read_back
from app.utils.pagination import apply_page


# List a page of one goal's movements, newest first, scoped to its owner. Returns: the page and how many
# there are.
async def list_by_goal(session: AsyncSession, goal_id: int, user_id: int, *, page: int, page_size: int) -> tuple[list[GoalMovement], int]:
    stmt = select(GoalMovement).where(GoalMovement.goal_id == goal_id, GoalMovement.user_id == user_id)
    total = (await session.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one()
    result = await session.execute(apply_page(stmt.order_by(GoalMovement.moved_on.desc(), GoalMovement.id.desc()), page, page_size))
    return list(result.scalars().all()), total


# Get the movement already saved on a goal under this client id, scoped to its owner, so a retry finds it.
async def get_by_client_id(session: AsyncSession, client_id: UUID, goal_id: int, user_id: int) -> GoalMovement | None:
    stmt = select(GoalMovement).where(GoalMovement.goal_id == goal_id, GoalMovement.user_id == user_id, GoalMovement.client_id == client_id)
    return (await session.execute(stmt)).scalar_one_or_none()


# Whether a goal has any movement, scoped to its owner.
async def exists_for_goal(session: AsyncSession, goal_id: int, user_id: int) -> bool:
    stmt = select(GoalMovement.id).where(GoalMovement.goal_id == goal_id, GoalMovement.user_id == user_id).limit(1)
    return (await session.execute(stmt)).scalar_one_or_none() is not None


# What each of a user's goals has saved, keyed by goal id, or one goal's when named. A goal with no movement
# is not in it.
async def sum_by_goal(session: AsyncSession, user_id: int, *, goal_id: int | None = None) -> dict[int, Decimal]:
    stmt = select(GoalMovement.goal_id, func.sum(GoalMovement.amount)).where(GoalMovement.user_id == user_id).group_by(GoalMovement.goal_id)
    if goal_id is not None:
        stmt = stmt.where(GoalMovement.goal_id == goal_id)
    return dict((await session.execute(stmt)).tuples().all())


# What all of a user's goals have saved together, per currency.
async def sum_by_currency(session: AsyncSession, user_id: int) -> dict[str, Decimal]:
    stmt = select(Goal.currency, func.sum(GoalMovement.amount)).join(Goal, Goal.id == GoalMovement.goal_id)
    return dict((await session.execute(stmt.where(GoalMovement.user_id == user_id).group_by(Goal.currency))).tuples().all())


# What closing took out of each of a user's closed goals, keyed by goal id, or of one goal when named. Only the
# last closing counts: the movement is written with the moment the goal was closed at, so an earlier one, from
# before it was opened again, is older than that.
async def sum_closing_by_goal(session: AsyncSession, user_id: int, *, goal_id: int | None = None) -> dict[int, Decimal]:
    stmt = select(GoalMovement.goal_id, -func.sum(GoalMovement.amount)).join(Goal, Goal.id == GoalMovement.goal_id)
    stmt = stmt.where(GoalMovement.user_id == user_id, GoalMovement.source == GoalMovementSource.closing)
    stmt = stmt.where(GoalMovement.created_at >= Goal.closed_at).group_by(GoalMovement.goal_id)
    if goal_id is not None:
        stmt = stmt.where(GoalMovement.goal_id == goal_id)
    return dict((await session.execute(stmt)).tuples().all())


# Insert a movement of a goal. Returns: the movement as the table has it, so a retry gets the same answer.
async def create(
    session: AsyncSession,
    goal_id: int,
    user_id: int,
    *,
    client_id: UUID,
    amount: Decimal,
    moved_on: date_type,
    source: GoalMovementSource,
    created_at: datetime,
) -> GoalMovement:
    movement = GoalMovement(
        goal_id=goal_id, user_id=user_id, client_id=client_id, amount=amount, moved_on=moved_on, source=source, created_at=created_at
    )
    session.add(movement)
    await read_back(session, movement)
    return movement


# Namespace to call repository functions (e.g. goal_movement_repository.list_by_goal).
class GoalMovementRepository:
    create = staticmethod(create)
    exists_for_goal = staticmethod(exists_for_goal)
    get_by_client_id = staticmethod(get_by_client_id)
    list_by_goal = staticmethod(list_by_goal)
    sum_by_currency = staticmethod(sum_by_currency)
    sum_by_goal = staticmethod(sum_by_goal)
    sum_closing_by_goal = staticmethod(sum_closing_by_goal)


# Singleton used by services to access the movements of savings goals.
goal_movement_repository = GoalMovementRepository()
