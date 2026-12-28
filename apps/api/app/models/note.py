from datetime import datetime
from uuid import UUID

from sqlmodel import Field, SQLModel, UniqueConstraint

from app.models.utils import utcnow

# The longest note the table accepts, in characters. The notes_body_length CHECK holds the same number.
NOTE_BODY_MAX_LENGTH = 10_000


# Something a person wrote down to find later. It is on their list until done_at is set, and putting it
# back clears done_at again. Only its owner ever reads or writes it.
class Note(SQLModel, table=True):
    __tablename__ = "notes"
    __table_args__ = (UniqueConstraint("user_id", "client_id", name="notes_client_id_once"),)

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", description="Owner.")
    client_id: UUID = Field(description="Id the client gives the note before saving it, so a retried save is stored once.")
    body: str = Field(max_length=NOTE_BODY_MAX_LENGTH, description="The text, never blank.")
    done_at: datetime | None = Field(default=None, description="When it was marked done; NULL while it is on the list.")
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
