from uuid import UUID

from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.models.note import Note
from app.utils.pagination import DEFAULT_PAGE_SIZE, apply_page


# List one page of a user's notes, newest first: the ones on their list, or the done ones.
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
    count_result = await session.execute(select(func.count()).select_from(stmt.subquery()))
    result = await session.execute(apply_page(stmt.order_by(Note.created_at.desc(), Note.id.desc()), page, page_size))
    return list(result.scalars().all()), count_result.scalar_one()


# Get a single note by id, scoped to its owner.
async def get_by_id(session: AsyncSession, note_id: int, user_id: int) -> Note | None:
    result = await session.execute(select(Note).where(Note.id == note_id, Note.user_id == user_id))
    return result.scalar_one_or_none()


# Get the note a user already saved under this client id, so a retried save finds it.
async def get_by_client_id(session: AsyncSession, client_id: UUID, user_id: int) -> Note | None:
    result = await session.execute(select(Note).where(Note.client_id == client_id, Note.user_id == user_id))
    return result.scalar_one_or_none()


# Insert a new note.
async def create(session: AsyncSession, note: Note) -> Note:
    session.add(note)
    await session.flush()
    return note


# Stage a note for update (caller commits).
async def save(session: AsyncSession, note: Note) -> None:
    session.add(note)


# Delete a note.
async def delete(session: AsyncSession, note: Note) -> None:
    await session.delete(note)


# Namespace to call repository functions (e.g. note_repository.list_by_user).
class NoteRepository:
    create = staticmethod(create)
    delete = staticmethod(delete)
    get_by_client_id = staticmethod(get_by_client_id)
    get_by_id = staticmethod(get_by_id)
    list_by_user = staticmethod(list_by_user)
    save = staticmethod(save)


# Singleton used by services to access note persistence.
note_repository = NoteRepository()
