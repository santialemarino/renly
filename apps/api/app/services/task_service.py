# Business logic for tasks.
#
# Moving a task and doing it are one owner-scoped statement, then a read of the row inside the same
# transaction, so a task deleted meanwhile is a 404 and never a failed update. Whatever depends on how a
# task repeats locks its row first, so the rule read is still the rule when it is written.
#
# A series has one task to do at a time, which the table checks per statement: the one leaving that place
# is always written before the one taking it.

from dataclasses import asdict
from datetime import UTC, datetime
from datetime import date as date_type
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import (
    NotFoundError,
    RepeatChoice,
    TaskRepeatEndsBeforeStartError,
    TaskRepeatLockedError,
    TaskRepeatNeedsDayError,
    next_repeat_day,
    repeat_choice_of,
    same_pattern,
)
from app.models.task import Task, TaskRepeatFrom
from app.models.user import User
from app.repositories import task_repository
from app.schemas.task import TaskDeleteScope, TaskDoneResponse, TaskRepeatResponse, TaskResponse
from app.services import settings_service

# What a time of a repeating task has of its own; everything else it was given by the one before it.
_OWN_FIELDS = {"id", "client_id", "done_at", "created_at", "updated_at"}


# Lists one page of the user's tasks, to do or done. Returns: the page and the total.
async def list_tasks(session: AsyncSession, user: User, *, done: bool, page: int, page_size: int) -> tuple[list[TaskResponse], int]:
    tasks, total = await task_repository.list_by_user(session, user.id, done=done, page=page, page_size=page_size)
    return await _to_responses(session, user, tasks), total


# Saves a task once per client id: another attempt returns the task already saved, as it is now.
# One deleted just after it stopped the insert is saved again, by a second insert.
# Raises TaskRepeatEndsBeforeStartError if it would stop repeating before its first day.
async def create_task(
    session: AsyncSession, user: User, *, client_id: UUID, title: str, due_on: date_type | None, repeat: RepeatChoice | None
) -> TaskResponse:
    task = None
    if repeat is not None:
        due_on = due_on or await settings_service.get_user_today(session, user.id)
        if _ends_early(repeat, due_on):
            # A late retry of a save with no day can get here: today was still in time when it was saved.
            task = await task_repository.get_by_client_id(session, client_id, user.id)
            if task is None:
                raise TaskRepeatEndsBeforeStartError()
    for _attempt in range(2):
        if task is None:
            await task_repository.insert_once(session, user.id, client_id, title=title, due_on=due_on, repeat=repeat, series=uuid4())
            task = await task_repository.get_by_client_id(session, client_id, user.id)
    [response] = await _to_responses(session, user, [task])
    await session.commit()
    return response


# Replaces a task's title, day and how it repeats. The same settings again leave the pattern where it is, so
# another day moves only this time. Another end alone leaves it there too, and the task keeps its place among
# the times. Any other settings start it again from the task's day, with every time left.
# Raises NotFoundError if not found or not owned, TaskRepeatLockedError for new settings on a done task, and
# TaskRepeatEndsBeforeStartError if they would end before the task's day, or before its place.
async def update_task(
    session: AsyncSession, task_id: int, user: User, *, title: str, due_on: date_type | None, repeat: RepeatChoice | None
) -> TaskResponse:
    task = await _get_locked(session, task_id, user)
    if repeat is not None and due_on is None:
        due_on = await settings_service.get_user_today(session, user.id)
    current = repeat_choice_of(task)
    if repeat == current:
        await task_repository.update_details(session, task_id, user.id, title=title, due_on=due_on)
        return await _commit_written(session, task_id, user)

    if task.done_at is not None:
        raise TaskRepeatLockedError()
    if repeat is not None and _ends_early(repeat, due_on):
        raise TaskRepeatEndsBeforeStartError()
    if repeat is not None and current is not None and same_pattern(repeat, current):
        remaining = None if repeat.times is None else repeat.times - (_position(task) or 1) + 1
        if remaining is not None and remaining < 1:
            raise TaskRepeatEndsBeforeStartError()
        await task_repository.update_with_end(
            session, task_id, user.id, title=title, due_on=due_on, until=repeat.until, times=repeat.times, remaining=remaining
        )
        return await _commit_written(session, task_id, user)

    series = task.repeat_series or uuid4()
    await task_repository.update_with_repeat(session, task_id, user.id, title=title, due_on=due_on, repeat=repeat, series=series)
    return await _commit_written(session, task_id, user)


# Moves a task to another day, or to none, leaving its title and its pattern alone. Raises NotFoundError if not
# found or not owned, and TaskRepeatNeedsDayError when a repeating one would be left with no day.
async def move_task(session: AsyncSession, task_id: int, user: User, *, due_on: date_type | None) -> TaskResponse:
    if due_on is None and (await _get_locked(session, task_id, user)).repeat_unit is not None:
        raise TaskRepeatNeedsDayError()
    await task_repository.update_day(session, task_id, user.id, due_on)
    return await _commit_written(session, task_id, user)


# Deletes a task. A repeating one still to do is replaced by its next time, unless it was the last or `scope`
# asks for all of them. Raises NotFoundError if not found or not owned.
async def delete_task(session: AsyncSession, task_id: int, user: User, *, scope: TaskDeleteScope) -> None:
    task = await _get_locked(session, task_id, user)
    next_task = None
    if scope == "this" and task.done_at is None and task.repeat_unit is not None:
        today = await settings_service.get_user_today(session, user.id)
        if task.repeat_from == TaskRepeatFrom.done:
            # Skipped rather than done, so it is counted from its own day when that is still to come.
            today = max(task.due_on, today)
        next_task = _next_time(task, today)
    await task_repository.delete(session, task)
    if next_task is not None:
        # It comes from the time before the deleted one, which no longer exists.
        next_task.follows_client_id = task.follows_client_id
        await task_repository.create(session, next_task)
    await session.commit()


# Marks a task done; one already done keeps its first done_at. Of several simultaneous requests only the one
# that marked it adds the next time of a repeating task. Raises NotFoundError if not found or not owned.
async def mark_done(session: AsyncSession, task_id: int, user: User) -> TaskDoneResponse:
    now = datetime.now(UTC)
    marked = await task_repository.mark_done(session, task_id, user.id, now.replace(tzinfo=None))
    task = await task_repository.get_by_id(session, task_id, user.id)
    if task is None:
        raise NotFoundError("Task not found")
    next_task = None
    if task.repeat_unit is not None and marked:
        next_task = _next_time(task, await settings_service.get_user_today(session, user.id, now))
        if next_task is not None:
            await task_repository.create(session, next_task)
    elif task.repeat_unit is not None:
        to_do = await task_repository.get_by_series(session, task.repeat_series, user.id)
        if to_do is not None and to_do.follows_client_id == task.client_id:
            next_task = to_do
    response, *following = await _to_responses(session, user, [task, next_task] if next_task is not None else [task])
    await session.commit()
    return TaskDoneResponse(**dict(response), next=following[0] if following else None)


# Puts a done task back among the ones to do. A repeating one takes the place of its next time, if that is
# still to do and exactly as it was created. Otherwise the series went on without it, and it comes back as a
# one-off. Raises NotFoundError if not found or not owned.
async def put_back(session: AsyncSession, task_id: int, user: User) -> TaskResponse:
    task = await _get_locked(session, task_id, user)
    as_one_off = False
    if task.done_at is not None and task.repeat_unit is not None:
        created = _next_time(task, await settings_service.get_user_today(session, user.id, task.done_at))
        to_do = await task_repository.get_by_series(session, task.repeat_series, user.id, for_update=True)
        if created is not None and to_do is not None and _is_untouched(to_do, created):
            await task_repository.delete(session, to_do)
        else:
            # With neither, it was the last time and nothing came after it.
            as_one_off = created is not None or to_do is not None
    await task_repository.put_back(session, task_id, user.id, as_one_off=as_one_off)
    return await _commit_written(session, task_id, user)


# Whether a rule ends before the first day of its task.
def _ends_early(repeat: RepeatChoice, due_on: date_type) -> bool:
    return repeat.until is not None and repeat.until < due_on


# Which of its times a repeating task is, from 1. Returns: None when it has no number of them.
def _position(task: Task) -> int | None:
    return None if task.repeat_times is None else task.repeat_times - task.repeat_remaining + 1


# Builds the time after a repeating task done on `today`, not saved: planned for the day of the pattern it
# stands for. Returns: None when it was the last.
def _next_time(task: Task, today: date_type) -> Task | None:
    due_on = next_repeat_day(
        repeat_choice_of(task), anchor=task.repeat_anchor, remaining=task.repeat_remaining, repeat_on=task.repeat_on, today=today
    )
    if due_on is None:
        return None
    given = task.model_dump(exclude=_OWN_FIELDS)
    remaining = None if task.repeat_remaining is None else task.repeat_remaining - 1
    changes = {"due_on": due_on, "repeat_on": due_on, "repeat_remaining": remaining, "follows_client_id": task.client_id}
    return Task(**{**given, **changes, "client_id": uuid4()})


# Whether a task still says what it did when it was created. Its values are compared and not its updated_at,
# which also moves when it is saved with nothing changed and which a restored backup sets anew.
def _is_untouched(task: Task, created: Task) -> bool:
    return task.model_dump(exclude=_OWN_FIELDS) == created.model_dump(exclude=_OWN_FIELDS)


# Gets a task and locks it until the transaction ends. Raises NotFoundError if not found or not owned.
async def _get_locked(session: AsyncSession, task_id: int, user: User) -> Task:
    task = await task_repository.get_by_id(session, task_id, user.id, for_update=True)
    if task is None:
        raise NotFoundError("Task not found")
    return task


# Reads back the task an update just reached and commits. Raises NotFoundError when it reached none.
async def _commit_written(session: AsyncSession, task_id: int, user: User) -> TaskResponse:
    task = await task_repository.get_by_id(session, task_id, user.id)
    if task is None:
        raise NotFoundError("Task not found")
    [response] = await _to_responses(session, user, [task])
    await session.commit()
    return response


# Builds the response of each task. The person's today is read once, and only when a task needs it.
async def _to_responses(session: AsyncSession, user: User, tasks: list[Task]) -> list[TaskResponse]:
    today = None
    if any(task.repeat_unit is not None and task.done_at is None for task in tasks):
        today = await settings_service.get_user_today(session, user.id)
    return [TaskResponse(**task.model_dump(), repeat=_to_repeat_response(task, today)) for task in tasks]


# Builds the repeating part of a response. Returns: None for a one-off.
def _to_repeat_response(task: Task, today: date_type | None) -> TaskRepeatResponse | None:
    choice = repeat_choice_of(task)
    if choice is None:
        return None
    next_time = _next_time(task, today) if task.done_at is None else None
    return TaskRepeatResponse(
        **asdict(choice),
        anchor_on=task.repeat_anchor,
        stands_on=task.repeat_on,
        position=_position(task),
        next_on=None if next_time is None else next_time.due_on,
    )
