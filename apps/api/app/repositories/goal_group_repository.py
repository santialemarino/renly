from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.models.savings_goal import GoalGroup, GoalGroupFill, GoalGroupSettings


# List what a user changed about their groups: no row for a group they never changed.
async def list_by_user(session: AsyncSession, user_id: int) -> list[GoalGroupSettings]:
    stmt = select(GoalGroupSettings).where(GoalGroupSettings.user_id == user_id)
    result = await session.execute(stmt.execution_options(populate_existing=True))
    return list(result.scalars().all())


# Store one group's name and fill. `position` is where the group is now, for its first row; a stored one keeps
# its own.
async def upsert(session: AsyncSession, user_id: int, group: GoalGroup, *, name: str | None, fill: GoalGroupFill, position: int) -> None:
    stmt = insert(GoalGroupSettings).values(user_id=user_id, group_key=group, name=name, fill=fill, position=position)
    await session.execute(stmt.on_conflict_do_update(index_elements=["user_id", "group_key"], set_={"name": name, "fill": fill}))


# Store the order of a user's groups, all of them named. A group's first row has the translated name and the
# order fill.
async def set_order(session: AsyncSession, user_id: int, groups: list[GoalGroup]) -> None:
    rows = [{"user_id": user_id, "group_key": group, "position": position} for position, group in enumerate(groups)]
    stmt = insert(GoalGroupSettings).values(rows)
    await session.execute(stmt.on_conflict_do_update(index_elements=["user_id", "group_key"], set_={"position": stmt.excluded.position}))


# Namespace to call repository functions (e.g. goal_group_repository.list_by_user).
class GoalGroupRepository:
    list_by_user = staticmethod(list_by_user)
    set_order = staticmethod(set_order)
    upsert = staticmethod(upsert)


# Singleton used by services to access the settings of the goal groups.
goal_group_repository = GoalGroupRepository()
