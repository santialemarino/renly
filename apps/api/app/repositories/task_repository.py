from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.domain import RepeatChoice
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


# Get a single task by id, scoped to its owner, as the row is now even if the session read it before.
# With for_update it is locked until the transaction ends, so what is decided from it still holds when written.
async def get_by_id(session: AsyncSession, task_id: int, user_id: int, *, for_update: bool = False) -> Task | None:
    stmt = select(Task).where(Task.id == task_id, Task.user_id == user_id)
    if for_update:
        stmt = stmt.with_for_update()
    result = await session.execute(stmt.execution_options(populate_existing=True))
    return result.scalar_one_or_none()


# Get the task a user already saved under this client id, so a retried save finds it.
async def get_by_client_id(session: AsyncSession, client_id: UUID, user_id: int) -> Task | None:
    result = await session.execute(select(Task).where(Task.client_id == client_id, Task.user_id == user_id))
    return result.scalar_one_or_none()


# Get the one task a series has to do, scoped to its owner. for_update locks it, as in get_by_id.
async def get_by_series(session: AsyncSession, series: UUID, user_id: int, *, for_update: bool = False) -> Task | None:
    stmt = select(Task).where(Task.repeat_series == series, Task.user_id == user_id, Task.done_at.is_(None))
    if for_update:
        stmt = stmt.with_for_update()
    result = await session.execute(stmt.execution_options(populate_existing=True))
    return result.scalar_one_or_none()


# The repeat columns of a task whose pattern starts on its own day, `start`, all NULL for a one-off.
def _repeat_columns(repeat: RepeatChoice | None, start: date | None, series: UUID | None) -> dict[str, Any]:
    return {
        "repeat_unit": repeat and repeat.unit,
        "repeat_every": repeat and repeat.every,
        "repeat_weekdays": repeat and repeat.weekdays and list(repeat.weekdays),
        "repeat_month_by": repeat and repeat.month_by,
        "repeat_from": repeat and repeat.counted_from,
        "repeat_anchor": repeat and start,
        "repeat_on": repeat and start,
        "repeat_until": repeat and repeat.until,
        "repeat_times": repeat and repeat.times,
        "repeat_remaining": repeat and repeat.times,
        "repeat_series": repeat and series,
    }


# Insert a task, unless one is already saved under this client id: that one is left exactly as it is.
# One statement, so two simultaneous attempts both succeed and the first one's title and day stay.
async def insert_once(
    session: AsyncSession,
    user_id: int,
    client_id: UUID,
    *,
    title: str,
    due_on: date | None,
    repeat: RepeatChoice | None = None,
    series: UUID | None = None,
) -> None:
    stmt = insert(Task).values(user_id=user_id, client_id=client_id, title=title, due_on=due_on, **_repeat_columns(repeat, due_on, series))
    await session.execute(stmt.on_conflict_do_nothing(constraint="tasks_client_id_once"))


# Insert the time of a repeating task that comes after another.
async def create(session: AsyncSession, task: Task) -> Task:
    session.add(task)
    await session.flush()
    await session.refresh(task)
    return task


# Replace a task's title and day, scoped to its owner. How it repeats stays, and so does repeat_on.
async def update_details(session: AsyncSession, task_id: int, user_id: int, *, title: str, due_on: date | None) -> None:
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id).values(title=title, due_on=due_on))


# Replace a repeating task's title, day and when it stops, scoped to its owner. Its pattern stays.
async def update_with_end(
    session: AsyncSession,
    task_id: int,
    user_id: int,
    *,
    title: str,
    due_on: date | None,
    until: date | None,
    times: int | None,
    remaining: int | None,
) -> None:
    values = {"title": title, "due_on": due_on, "repeat_until": until, "repeat_times": times, "repeat_remaining": remaining}
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id).values(values))


# Replace a task's title, day and how it repeats, scoped to its owner: the pattern starts again from that
# day, with every time left. One statement, because the table refuses a rule with no day.
async def update_with_repeat(
    session: AsyncSession, task_id: int, user_id: int, *, title: str, due_on: date | None, repeat: RepeatChoice | None, series: UUID | None
) -> None:
    values = {"title": title, "due_on": due_on, **_repeat_columns(repeat, due_on, series)}
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id).values(values))


# Replace a task's day alone, scoped to its owner. A repeating one still stands for its repeat_on.
async def update_day(session: AsyncSession, task_id: int, user_id: int, due_on: date | None) -> None:
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id).values(due_on=due_on))


# Mark a task done, scoped to its owner. One already done keeps the moment it was first marked.
# Returns: whether this call is the one that marked it, which only one of several simultaneous ones is.
async def mark_done(session: AsyncSession, task_id: int, user_id: int, done_at: datetime) -> bool:
    stmt = update(Task).where(Task.id == task_id, Task.user_id == user_id, Task.done_at.is_(None)).values(done_at=done_at)
    result = await session.execute(stmt.returning(Task.id))
    return result.scalar_one_or_none() is not None


# Put a done task back among its owner's ones to do. One already there is left as it is.
# With as_one_off it stops repeating in the same statement, so it never takes its series' one open place.
async def put_back(session: AsyncSession, task_id: int, user_id: int, *, as_one_off: bool = False) -> None:
    values = {"done_at": None, **(_repeat_columns(None, None, None) if as_one_off else {})}
    await session.execute(update(Task).where(Task.id == task_id, Task.user_id == user_id, Task.done_at.is_not(None)).values(values))


# Delete a task, at once: another one may be about to take its series' one open place.
async def delete(session: AsyncSession, task: Task) -> None:
    await session.delete(task)
    await session.flush()


# Namespace to call repository functions (e.g. task_repository.list_by_user).
class TaskRepository:
    create = staticmethod(create)
    delete = staticmethod(delete)
    get_by_client_id = staticmethod(get_by_client_id)
    get_by_id = staticmethod(get_by_id)
    get_by_series = staticmethod(get_by_series)
    insert_once = staticmethod(insert_once)
    list_by_user = staticmethod(list_by_user)
    mark_done = staticmethod(mark_done)
    put_back = staticmethod(put_back)
    update_day = staticmethod(update_day)
    update_details = staticmethod(update_details)
    update_with_end = staticmethod(update_with_end)
    update_with_repeat = staticmethod(update_with_repeat)


# Singleton used by services to access task persistence.
task_repository = TaskRepository()
