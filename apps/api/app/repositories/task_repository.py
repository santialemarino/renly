from datetime import date
from uuid import UUID

from sqlalchemy import func, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.models.task import Task
from app.models.utils import utcnow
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


# Get the task a user already saved under this client id, so a retried save finds it.
async def get_by_client_id(session: AsyncSession, client_id: UUID, user_id: int) -> Task | None:
    result = await session.execute(select(Task).where(Task.client_id == client_id, Task.user_id == user_id))
    return result.scalar_one_or_none()


# Insert a task, unless one is already saved under this client id: that one is left exactly as it is.
# One statement, so two simultaneous attempts both succeed and the first one's title and day stay.
async def insert_once(session: AsyncSession, user_id: int, client_id: UUID, *, title: str, due_on: date | None) -> None:
    stmt = insert(Task).values(user_id=user_id, client_id=client_id, title=title, due_on=due_on)
    await session.execute(stmt.on_conflict_do_nothing(constraint="tasks_client_id_once"))


# Replace a task's title and day, scoped to its owner.
async def update_details(session: AsyncSession, task_id: int, user_id: int, *, title: str, due_on: date | None) -> None:
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id).values(title=title, due_on=due_on))


# Replace a task's day alone, scoped to its owner.
async def update_day(session: AsyncSession, task_id: int, user_id: int, due_on: date | None) -> None:
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id).values(due_on=due_on))


# Mark a task done, scoped to its owner. One already done keeps the moment it was first marked.
async def mark_done(session: AsyncSession, task_id: int, user_id: int) -> None:
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id, Task.done_at.is_(None)).values(done_at=utcnow()))


# Put a done task back among its owner's ones to do. One already there is left as it is.
async def put_back(session: AsyncSession, task_id: int, user_id: int) -> None:
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id, Task.done_at.is_not(None)).values(done_at=None))


# Delete a task.
async def delete(session: AsyncSession, task: Task) -> None:
    await session.delete(task)


# Namespace to call repository functions (e.g. task_repository.list_by_user).
class TaskRepository:
    delete = staticmethod(delete)
    get_by_client_id = staticmethod(get_by_client_id)
    get_by_id = staticmethod(get_by_id)
    insert_once = staticmethod(insert_once)
    list_by_user = staticmethod(list_by_user)
    mark_done = staticmethod(mark_done)
    put_back = staticmethod(put_back)
    update_day = staticmethod(update_day)
    update_details = staticmethod(update_details)


# Singleton used by services to access task persistence.
task_repository = TaskRepository()
