# Request/response schemas for note endpoints (HTTP contract).

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.models.note import NOTE_BODY_MAX_LENGTH
from app.schemas.base import RequestBase
from app.schemas.pagination import PaginatedResponse


# Refuses the NUL character, which a Postgres text column cannot hold: the save would be a 500 on every retry.
def _refuse_nul(value: str) -> str:
    if "\x00" in value:
        raise ValueError("The text cannot contain a NUL character.")
    return value


# Body for POST /notes. Repeating a client_id returns the note already saved under it, unchanged.
class NoteCreate(RequestBase):
    client_id: UUID = Field(description="Id the client gives the note before saving it, so a retried save is stored once.")
    body: str = Field(min_length=1, max_length=NOTE_BODY_MAX_LENGTH, description="The text. Surrounding whitespace is trimmed.")

    _body_storable = field_validator("body")(_refuse_nul)


# Body for PUT /notes/{id}. Replaces the text.
class NoteUpdate(RequestBase):
    body: str = Field(min_length=1, max_length=NOTE_BODY_MAX_LENGTH, description="The text. Surrounding whitespace is trimmed.")

    _body_storable = field_validator("body")(_refuse_nul)


# Response for POST, PUT, done and put-back, and each item of GET /notes.
class NoteResponse(BaseModel):
    model_config = {"from_attributes": True}

    id: int = Field(description="Note id.")
    client_id: UUID = Field(description="Id the client gave the note before saving it.")
    body: str = Field(description="The text.")
    done_at: datetime | None = Field(default=None, description="When it was marked done; null while it is on the list.")
    created_at: datetime = Field(description="Creation timestamp.")
    updated_at: datetime = Field(description="Last update timestamp.")


# Response for GET /notes.
class NoteListResponse(PaginatedResponse):
    items: list[NoteResponse] = Field(description="Notes on this page: on the list newest first, or done ones last done first.")
