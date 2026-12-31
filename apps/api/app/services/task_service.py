# Business logic for tasks.
#
# Every write but a delete is one owner-scoped statement, then a read of the row inside the same transaction.
# The row is not loaded before it is updated, so a task deleted meanwhile is a 404 and never a failed update.

from datetime import date
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import NotFoundError
from app.models.task import Task
from app.models.user import User
from app.repositories import task_repository


# Lists one page of the user's tasks, to do or done. Returns: the page and the total.
async def list_tasks(session: AsyncSession, user: User, *, done: bool, page: int, page_size: int) -> tuple[list[Task], int]:
    return await task_repository.list_by_user(session, user.id, done=done, page=page, page_size=page_size)


# Saves a task once per client id: another attempt returns the task already saved, as it is now.
# One deleted just after it stopped the insert is saved again, by a second insert.
async def create_task(session: AsyncSession, user: User, *, client_id: UUID, title: str, due_on: date | None) -> Task:
    await task_repository.insert_once(session, user.id, client_id, title=title, due_on=due_on)
    task = await task_repository.get_by_client_id(session, client_id, user.id)
    if task is None:
        await task_repository.insert_once(session, user.id, client_id, title=title, due_on=due_on)
        task = await task_repository.get_by_client_id(session, client_id, user.id)
    await session.commit()
    return task


# Replaces a task's title and day. Raises NotFoundError if not found or not owned.
async def update_task(session: AsyncSession, task_id: int, user: User, *, title: str, due_on: date | None) -> Task:
    await task_repository.update_details(session, task_id, user.id, title=title, due_on=due_on)
    return await _commit_written(session, task_id, user)


# Moves a task to another day, or to none, leaving its title alone. Raises NotFoundError if not found or not owned.
async def move_task(session: AsyncSession, task_id: int, user: User, *, due_on: date | None) -> Task:
    await task_repository.update_day(session, task_id, user.id, due_on)
    return await _commit_written(session, task_id, user)


# Deletes a task. Raises NotFoundError if not found or not owned.
async def delete_task(session: AsyncSession, task_id: int, user: User) -> None:
    task = await task_repository.get_by_id(session, task_id, user.id)
    if task is None:
        raise NotFoundError("Task not found")
    await task_repository.delete(session, task)
    await session.commit()


# Marks a task done; one already done keeps its first done_at. Raises NotFoundError if not found or not owned.
async def mark_done(session: AsyncSession, task_id: int, user: User) -> Task:
    await task_repository.mark_done(session, task_id, user.id)
    return await _commit_written(session, task_id, user)


# Puts a done task back among the ones to do. Raises NotFoundError if not found or not owned.
async def put_back(session: AsyncSession, task_id: int, user: User) -> Task:
    await task_repository.put_back(session, task_id, user.id)
    return await _commit_written(session, task_id, user)


# Reads back the task an update just reached and commits. Raises NotFoundError when it reached none.
async def _commit_written(session: AsyncSession, task_id: int, user: User) -> Task:
    task = await task_repository.get_by_id(session, task_id, user.id)
    if task is None:
        raise NotFoundError("Task not found")
    await session.commit()
    return task
