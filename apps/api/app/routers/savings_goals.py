from fastapi import APIRouter, Query, status

from app.deps.auth import CurrentUser
from app.deps.currency import DisplayCurrency
from app.deps.db import SessionDep
from app.deps.pagination import PageQuery
from app.models.savings_goal import GoalGroup
from app.schemas.savings_goal import (
    FreeMoneyListResponse,
    GoalGroupFillUpdate,
    GoalGroupListResponse,
    GoalGroupOrder,
    GoalGroupRename,
    GoalMovementCreate,
    GoalMovementListResponse,
    GoalMovementResult,
    SavingsGoalClose,
    SavingsGoalCreate,
    SavingsGoalListResponse,
    SavingsGoalMove,
    SavingsGoalResponse,
    SavingsGoalUpdate,
)
from app.services import free_money_service, savings_goal_service

router = APIRouter(prefix="/savings-goals", tags=["savings-goals"])


# --- Groups ---


# Lists the three groups in the user's order, with what they changed about each.
@router.get("/groups", response_model=GoalGroupListResponse)
async def list_goal_groups(current_user: CurrentUser, session: SessionDep) -> GoalGroupListResponse:
    return await savings_goal_service.list_groups(session, current_user)


# Changes the order of the groups. Returns the three of them.
@router.put("/groups/order", response_model=GoalGroupListResponse)
async def reorder_goal_groups(body: GoalGroupOrder, current_user: CurrentUser, session: SessionDep) -> GoalGroupListResponse:
    return await savings_goal_service.reorder_groups(session, current_user, body.groups)


# Renames a group, or gives it its translated name back with null. Returns the three groups.
@router.put("/groups/{group}/name", response_model=GoalGroupListResponse)
async def rename_goal_group(group: GoalGroup, body: GoalGroupRename, current_user: CurrentUser, session: SessionDep) -> GoalGroupListResponse:
    return await savings_goal_service.rename_group(session, current_user, group, body.name)


# Changes how a group shares its money between its goals. Returns the three groups.
@router.put("/groups/{group}/fill", response_model=GoalGroupListResponse)
async def set_goal_group_fill(group: GoalGroup, body: GoalGroupFillUpdate, current_user: CurrentUser, session: SessionDep) -> GoalGroupListResponse:
    return await savings_goal_service.set_group_fill(session, current_user, group, body.fill)


# --- Free money ---


# Lists the money the user has that no goal has, one row per currency, with what each is made of.
@router.get("/free-money", response_model=FreeMoneyListResponse)
async def list_free_money(current_user: CurrentUser, session: SessionDep, currency: DisplayCurrency) -> FreeMoneyListResponse:
    return await free_money_service.list_free_money(session, current_user, currency=currency)


# --- Goals ---


# Lists the user's goals: the open ones by default, or the closed ones.
@router.get("", response_model=SavingsGoalListResponse)
async def list_savings_goals(
    current_user: CurrentUser,
    session: SessionDep,
    closed: bool = Query(default=False, description="Return the closed goals instead of the open ones."),
) -> SavingsGoalListResponse:
    return SavingsGoalListResponse(items=await savings_goal_service.list_goals(session, current_user, closed=closed))


# Returns one goal, open or closed. Returns 404 if not found or not owned.
@router.get("/{goal_id}", response_model=SavingsGoalResponse)
async def get_savings_goal(goal_id: int, current_user: CurrentUser, session: SessionDep) -> SavingsGoalResponse:
    return await savings_goal_service.get_goal(session, goal_id, current_user)


# Saves a goal at the end of its group. Repeating a client_id returns the goal already saved, whatever else
# this request carries.
@router.post("", response_model=SavingsGoalResponse, status_code=status.HTTP_201_CREATED)
async def create_savings_goal(body: SavingsGoalCreate, current_user: CurrentUser, session: SessionDep) -> SavingsGoalResponse:
    return await savings_goal_service.create_goal(session, current_user, client_id=body.client_id, group=body.group, plan=body.to_plan())


# Replaces everything about a goal but its place in its group. Returns 404 if not found or not owned, and 409
# if it is closed or changed since the edit was opened.
@router.put("/{goal_id}", response_model=SavingsGoalResponse)
async def update_savings_goal(goal_id: int, body: SavingsGoalUpdate, current_user: CurrentUser, session: SessionDep) -> SavingsGoalResponse:
    return await savings_goal_service.update_goal(
        session, goal_id, current_user, group=body.group, plan=body.to_plan(), expected_updated_at=body.expected_updated_at
    )


# Moves a goal to a place in a group, its own or another, and the others make room.
# Returns 404 if not found or not owned, and 409 if it is closed.
@router.put("/{goal_id}/place", response_model=SavingsGoalResponse)
async def move_savings_goal(goal_id: int, body: SavingsGoalMove, current_user: CurrentUser, session: SessionDep) -> SavingsGoalResponse:
    return await savings_goal_service.move_goal(session, goal_id, current_user, group=body.group, position=body.position)


# Deletes a goal for good. Returns 204. Returns 404 if not found or not owned.
@router.delete("/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_savings_goal(goal_id: int, current_user: CurrentUser, session: SessionDep) -> None:
    await savings_goal_service.delete_goal(session, goal_id, current_user)


# Pauses a goal. Idempotent. Returns 404 if not found or not owned, and 409 if it is closed.
@router.post("/{goal_id}/pause", response_model=SavingsGoalResponse)
async def pause_savings_goal(goal_id: int, current_user: CurrentUser, session: SessionDep) -> SavingsGoalResponse:
    return await savings_goal_service.pause_goal(session, goal_id, current_user)


# Goes on with a paused goal. Idempotent. Returns 404 if not found or not owned, and 409 if it is closed.
@router.post("/{goal_id}/resume", response_model=SavingsGoalResponse)
async def resume_savings_goal(goal_id: int, current_user: CurrentUser, session: SessionDep) -> SavingsGoalResponse:
    return await savings_goal_service.resume_goal(session, goal_id, current_user)


# Closes a goal as done or cancelled, and what it had saved is free again. Idempotent. Returns 404 if not found or not owned.
@router.post("/{goal_id}/close", response_model=SavingsGoalResponse)
async def close_savings_goal(goal_id: int, body: SavingsGoalClose, current_user: CurrentUser, session: SessionDep) -> SavingsGoalResponse:
    return await savings_goal_service.close_goal(session, goal_id, current_user, closed_as=body.closed_as)


# Opens a closed goal again, with nothing saved, at the end of its group. Idempotent. Returns 404 if not found or not owned.
@router.post("/{goal_id}/reopen", response_model=SavingsGoalResponse)
async def reopen_savings_goal(goal_id: int, current_user: CurrentUser, session: SessionDep) -> SavingsGoalResponse:
    return await savings_goal_service.reopen_goal(session, goal_id, current_user)


# --- Movements ---


# Lists a goal's movements, newest first, one page at a time. Returns 404 if the goal is not found or not owned.
@router.get("/{goal_id}/movements", response_model=GoalMovementListResponse)
async def list_goal_movements(goal_id: int, current_user: CurrentUser, session: SessionDep, page_query: PageQuery) -> GoalMovementListResponse:
    return await savings_goal_service.list_movements(session, goal_id, current_user, page=page_query.page, page_size=page_query.page_size)


# Sets money aside for a goal, more than what is free too. Repeating a client_id returns the movement already
# saved. Returns 404 if the goal is not found or not owned, 409 if it is closed, and 400 for a day to come.
@router.post("/{goal_id}/set-aside", response_model=GoalMovementResult, status_code=status.HTTP_201_CREATED)
async def set_aside_for_goal(goal_id: int, body: GoalMovementCreate, current_user: CurrentUser, session: SessionDep) -> GoalMovementResult:
    return await savings_goal_service.set_aside(session, goal_id, current_user, client_id=body.client_id, amount=body.amount, moved_on=body.moved_on)


# Takes money out of a goal. The same answers as setting it aside, and 400 for more than the goal has.
@router.post("/{goal_id}/take-out", response_model=GoalMovementResult, status_code=status.HTTP_201_CREATED)
async def take_out_of_goal(goal_id: int, body: GoalMovementCreate, current_user: CurrentUser, session: SessionDep) -> GoalMovementResult:
    return await savings_goal_service.take_out(session, goal_id, current_user, client_id=body.client_id, amount=body.amount, moved_on=body.moved_on)
