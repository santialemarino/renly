from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.models.task import Task
from app.utils.pagination import DEFAULT_PAGE_SIZE, apply_page


# List one page of a user's tasks: the ones to do, by day with no day last and the oldest first inside a
# day, or the done ones, last done first.
# Returns: the page and the total it was cut from.
async def list_by_user(
    session: AsyncSession,
    user_id: int,
    *,
    done: bool = False,
    page: int = 1,
    page_size: int = DEFAULT_PAGE_SIZE,
) -> tuple[list[Task], int]:
    stmt = select(Task).where(Task.user_id == user_id, Task.done_at.is_not(None) if done else Task.done_at.is_(None))
    order = (Task.done_at.desc(), Task.id.desc()) if done else (Task.due_on.asc().nulls_last(), Task.created_at, Task.id)
    count_result = await session.execute(select(func.count()).select_from(stmt.subquery()))
    result = await session.execute(apply_page(stmt.order_by(*order), page, page_size))
    return list(result.scalars().all()), count_result.scalar_one()


# Get a single task by id, scoped to its owner.
async def get_by_id(session: AsyncSession, task_id: int, user_id: int) -> Task | None:
    result = await session.execute(select(Task).where(Task.id == task_id, Task.user_id == user_id))
    return result.scalar_one_or_none()


# Namespace to call repository functions (e.g. task_repository.list_by_user).
class TaskRepository:
    get_by_id = staticmethod(get_by_id)
    list_by_user = staticmethod(list_by_user)


# Singleton used by services to access task persistence.
task_repository = TaskRepository()
