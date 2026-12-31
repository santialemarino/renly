# Business logic for notes.
#
# Every write but a delete is one owner-scoped statement, then a read of the row inside the same transaction.
# The row is not loaded before it is updated, so a note deleted meanwhile is a 404 and never a failed update.

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import NotFoundError
from app.models.note import Note
from app.models.user import User
from app.repositories import note_repository


# Lists one page of the user's notes, on the list or done. Returns: the page and the total.
async def list_notes(session: AsyncSession, user: User, *, done: bool, page: int, page_size: int) -> tuple[list[Note], int]:
    return await note_repository.list_by_user(session, user.id, done=done, page=page, page_size=page_size)


# Saves a note once per client id: another attempt returns the note already saved, as it is now.
# One deleted just after it stopped the insert is saved again, by a second insert.
async def create_note(session: AsyncSession, user: User, *, client_id: UUID, body: str) -> Note:
    await note_repository.insert_once(session, user.id, client_id, body)
    note = await note_repository.get_by_client_id(session, client_id, user.id)
    if note is None:
        await note_repository.insert_once(session, user.id, client_id, body)
        note = await note_repository.get_by_client_id(session, client_id, user.id)
    await session.commit()
    return note


# Replaces a note's text. Raises NotFoundError if not found or not owned.
async def update_note(session: AsyncSession, note_id: int, user: User, *, body: str) -> Note:
    await note_repository.update_body(session, note_id, user.id, body)
    return await _commit_written(session, note_id, user)


# Marks a note done; one already done keeps its first done_at. Raises NotFoundError if not found or not owned.
async def mark_done(session: AsyncSession, note_id: int, user: User) -> Note:
    await note_repository.mark_done(session, note_id, user.id)
    return await _commit_written(session, note_id, user)


# Puts a done note back on the list. Raises NotFoundError if not found or not owned.
async def put_back(session: AsyncSession, note_id: int, user: User) -> Note:
    await note_repository.put_back(session, note_id, user.id)
    return await _commit_written(session, note_id, user)


# Deletes a note. Raises NotFoundError if not found or not owned.
async def delete_note(session: AsyncSession, note_id: int, user: User) -> None:
    note = await note_repository.get_by_id(session, note_id, user.id)
    if note is None:
        raise NotFoundError("Note not found")
    await note_repository.delete(session, note)
    await session.commit()


# Reads back the note an update just reached and commits. Raises NotFoundError when it reached none.
async def _commit_written(session: AsyncSession, note_id: int, user: User) -> Note:
    note = await note_repository.get_by_id(session, note_id, user.id)
    if note is None:
        raise NotFoundError("Note not found")
    await session.commit()
    return note
