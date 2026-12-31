from datetime import datetime
from uuid import UUID

from sqlalchemy import func, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.models.note import Note
from app.models.utils import utcnow
from app.utils.pagination import DEFAULT_PAGE_SIZE, apply_page


# List one page of a user's notes: the ones on their list, newest first, or the done ones, last done first.
# Returns: the page and the total it was cut from.
async def list_by_user(
    session: AsyncSession,
    user_id: int,
    *,
    done: bool = False,
    page: int = 1,
    page_size: int = DEFAULT_PAGE_SIZE,
) -> tuple[list[Note], int]:
    stmt = select(Note).where(Note.user_id == user_id, Note.done_at.is_not(None) if done else Note.done_at.is_(None))
    newest = Note.done_at if done else Note.created_at
    count_result = await session.execute(select(func.count()).select_from(stmt.subquery()))
    result = await session.execute(apply_page(stmt.order_by(newest.desc(), Note.id.desc()), page, page_size))
    return list(result.scalars().all()), count_result.scalar_one()


# Get a single note by id, scoped to its owner.
async def get_by_id(session: AsyncSession, note_id: int, user_id: int) -> Note | None:
    result = await session.execute(select(Note).where(Note.id == note_id, Note.user_id == user_id))
    return result.scalar_one_or_none()


# Get the note a user already saved under this client id, so a retried save finds it.
async def get_by_client_id(session: AsyncSession, client_id: UUID, user_id: int) -> Note | None:
    result = await session.execute(select(Note).where(Note.client_id == client_id, Note.user_id == user_id))
    return result.scalar_one_or_none()


# Insert a note, unless one is already saved under this client id: that one is left exactly as it is.
# One statement, so two simultaneous attempts both succeed and the first one's text stays.
async def insert_once(session: AsyncSession, user_id: int, client_id: UUID, body: str) -> None:
    stmt = insert(Note).values(user_id=user_id, client_id=client_id, body=body)
    await session.execute(stmt.on_conflict_do_nothing(constraint="notes_client_id_once"))


# Replace a note's text, scoped to its owner.
async def update_body(session: AsyncSession, note_id: int, user_id: int, body: str) -> None:
    await session.execute(update(Note).where(Note.id == note_id, Note.user_id == user_id).values(body=body))


# Mark a note done, scoped to its owner. One already done keeps the moment it was first marked.
async def mark_done(session: AsyncSession, note_id: int, user_id: int, *, now: datetime | None = None) -> None:
    await session.execute(update(Note).where(Note.id == note_id, Note.user_id == user_id, Note.done_at.is_(None)).values(done_at=now or utcnow()))


# Put a done note back on its owner's list. One already there is left as it is.
async def put_back(session: AsyncSession, note_id: int, user_id: int) -> None:
    await session.execute(update(Note).where(Note.id == note_id, Note.user_id == user_id, Note.done_at.is_not(None)).values(done_at=None))


# Delete a note.
async def delete(session: AsyncSession, note: Note) -> None:
    await session.delete(note)


# Namespace to call repository functions (e.g. note_repository.list_by_user).
class NoteRepository:
    delete = staticmethod(delete)
    get_by_client_id = staticmethod(get_by_client_id)
    get_by_id = staticmethod(get_by_id)
    insert_once = staticmethod(insert_once)
    list_by_user = staticmethod(list_by_user)
    mark_done = staticmethod(mark_done)
    put_back = staticmethod(put_back)
    update_body = staticmethod(update_body)


# Singleton used by services to access note persistence.
note_repository = NoteRepository()
