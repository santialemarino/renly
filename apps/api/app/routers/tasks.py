from fastapi import APIRouter, Query, status

from app.deps.auth import CurrentUser
from app.deps.db import SessionDep
from app.deps.pagination import PageQuery
from app.schemas.task import TaskCreate, TaskDayUpdate, TaskDeleteScope, TaskDoneResponse, TaskListResponse, TaskResponse, TaskUpdate
from app.services import task_service

router = APIRouter(prefix="/tasks", tags=["tasks"])


# Lists one page of the user's tasks: the ones to do by default, or the done ones.
@router.get("", response_model=TaskListResponse)
async def list_tasks(
    current_user: CurrentUser,
    session: SessionDep,
    page_query: PageQuery,
    done: bool = Query(default=False, description="Return the done tasks instead of the ones to do."),
) -> TaskListResponse:
    tasks, total = await task_service.list_tasks(session, current_user, done=done, page=page_query.page, page_size=page_query.page_size)
    return TaskListResponse(
        items=tasks,
        total=total,
        page=page_query.page,
        page_size=page_query.page_size,
    )


# Saves a task. Repeating a client_id returns the task already saved, whatever else this request carries.
# Returns 422 if it would stop repeating before its first day.
@router.post("", response_model=TaskResponse, status_code=status.HTTP_201_CREATED)
async def create_task(body: TaskCreate, current_user: CurrentUser, session: SessionDep) -> TaskResponse:
    return await task_service.create_task(
        session,
        current_user,
        client_id=body.client_id,
        title=body.title,
        due_on=body.due_on,
        repeat=body.repeat.to_choice() if body.repeat else None,
    )


# Replaces a task's title, day and how it repeats. Returns 404 if not found or not owned, 409 for new repeat
# settings on a done task, and 422 if they would end before the task's day.
@router.put("/{task_id}", response_model=TaskResponse)
async def update_task(task_id: int, body: TaskUpdate, current_user: CurrentUser, session: SessionDep) -> TaskResponse:
    return await task_service.update_task(
        session,
        task_id,
        current_user,
        title=body.title,
        due_on=body.due_on,
        repeat=body.repeat.to_choice() if body.repeat else None,
    )


# Replaces a task's day alone, so moving it never overwrites a title edited elsewhere.
# Returns 404 if not found or not owned, and 422 when a repeating task would be left with no day.
@router.put("/{task_id}/day", response_model=TaskResponse)
async def move_task(task_id: int, body: TaskDayUpdate, current_user: CurrentUser, session: SessionDep) -> TaskResponse:
    return await task_service.move_task(session, task_id, current_user, due_on=body.due_on)


# Deletes a task: of a repeating one still to do, only this time unless the scope says all. Returns 204.
# Returns 404 if not found or not owned.
@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(
    task_id: int,
    current_user: CurrentUser,
    session: SessionDep,
    scope: TaskDeleteScope = Query(default="this", description="this leaves the next time of a repeating task in its place; all ends the series."),
) -> None:
    await task_service.delete_task(session, task_id, current_user, scope=scope)


# Marks a task done, which takes it off the ones to do and adds the next time of a repeating one. Idempotent.
# Returns 404 if not found or not owned.
@router.post("/{task_id}/done", response_model=TaskDoneResponse)
async def mark_task_done(task_id: int, current_user: CurrentUser, session: SessionDep) -> TaskDoneResponse:
    return await task_service.mark_done(session, task_id, current_user)


# Puts a done task back among the ones to do, in the place of its untouched next time or as a one-off. Idempotent.
# Returns 404 if not found or not owned.
@router.post("/{task_id}/put-back", response_model=TaskResponse)
async def put_task_back(task_id: int, current_user: CurrentUser, session: SessionDep) -> TaskResponse:
    return await task_service.put_back(session, task_id, current_user)
