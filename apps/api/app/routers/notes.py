from fastapi import APIRouter, Query, status

from app.deps.auth import CurrentUser
from app.deps.db import SessionDep
from app.deps.pagination import PageQuery
from app.schemas.note import NoteCreate, NoteListResponse, NoteResponse, NoteUpdate
from app.services import note_service

router = APIRouter(prefix="/notes", tags=["notes"])


# Lists one page of the user's notes: the ones on the list by default, or the done ones.
@router.get("", response_model=NoteListResponse)
async def list_notes(
    current_user: CurrentUser,
    session: SessionDep,
    page_query: PageQuery,
    done: bool = Query(default=False, description="Return the done notes instead of the ones on the list."),
) -> NoteListResponse:
    notes, total = await note_service.list_notes(session, current_user, done=done, page=page_query.page, page_size=page_query.page_size)
    return NoteListResponse(
        items=[NoteResponse.model_validate(note) for note in notes],
        total=total,
        page=page_query.page,
        page_size=page_query.page_size,
    )


# Saves a note. Repeating a client_id returns the note already saved, with the text of this request.
@router.post("", response_model=NoteResponse, status_code=status.HTTP_201_CREATED)
async def create_note(body: NoteCreate, current_user: CurrentUser, session: SessionDep) -> NoteResponse:
    note = await note_service.create_note(session, current_user, client_id=body.client_id, body=body.body)
    return NoteResponse.model_validate(note)


# Replaces a note's text. Returns 404 if not found or not owned.
@router.put("/{note_id}", response_model=NoteResponse)
async def update_note(note_id: int, body: NoteUpdate, current_user: CurrentUser, session: SessionDep) -> NoteResponse:
    note = await note_service.update_note(session, note_id, current_user, body=body.body)
    return NoteResponse.model_validate(note)


# Deletes a note. Returns 204. Returns 404 if not found or not owned.
@router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(note_id: int, current_user: CurrentUser, session: SessionDep) -> None:
    await note_service.delete_note(session, note_id, current_user)


# Marks a note done, which takes it off the list. Idempotent. Returns 404 if not found or not owned.
@router.post("/{note_id}/done", response_model=NoteResponse)
async def mark_note_done(note_id: int, current_user: CurrentUser, session: SessionDep) -> NoteResponse:
    note = await note_service.mark_done(session, note_id, current_user)
    return NoteResponse.model_validate(note)


# Puts a done note back on the list. Idempotent. Returns 404 if not found or not owned.
@router.post("/{note_id}/put-back", response_model=NoteResponse)
async def put_note_back(note_id: int, current_user: CurrentUser, session: SessionDep) -> NoteResponse:
    note = await note_service.put_back(session, note_id, current_user)
    return NoteResponse.model_validate(note)
