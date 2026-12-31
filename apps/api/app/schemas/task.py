# Request/response schemas for task endpoints (HTTP contract).

from datetime import date as date_type
from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.models.task import TASK_TITLE_MAX_LENGTH
from app.schemas.base import DateText, RequestBase, refuse_nul
from app.schemas.pagination import PaginatedResponse


# Joins the lines of a title with one space, so pasted text keeps its words on the one line a title has.
# Runs before the length is checked, which is therefore the length of what is stored.
def _on_one_line(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    return " ".join(line.strip() for line in value.splitlines() if line.strip())


# Body for POST /tasks. Repeating a client_id returns the task already saved under it, unchanged.
class TaskCreate(RequestBase):
    client_id: UUID = Field(description="Id the client gives the task before saving it, so a retried save is stored once.")
    title: str = Field(min_length=1, max_length=TASK_TITLE_MAX_LENGTH, description="What there is to do, trimmed. Line breaks become spaces.")
    due_on: DateText | None = Field(default=None, description="The day it is planned for; null or left out for no day.")

    _title_on_one_line = field_validator("title", mode="before")(_on_one_line)
    _title_storable = field_validator("title")(refuse_nul)


# Body for PUT /tasks/{id}. Replaces the title and the day; the day is required so leaving it out never clears it.
class TaskUpdate(RequestBase):
    title: str = Field(min_length=1, max_length=TASK_TITLE_MAX_LENGTH, description="What there is to do, trimmed. Line breaks become spaces.")
    due_on: DateText | None = Field(description="The day it is planned for; null for no day.")

    _title_on_one_line = field_validator("title", mode="before")(_on_one_line)
    _title_storable = field_validator("title")(refuse_nul)


# Body for PUT /tasks/{id}/day. Replaces the day alone.
class TaskDayUpdate(RequestBase):
    due_on: DateText | None = Field(description="The day it is planned for; null for no day.")


# Response for POST, both PUTs, done and put-back, and each item of GET /tasks.
class TaskResponse(BaseModel):
    model_config = {"from_attributes": True}

    id: int = Field(description="Task id.")
    client_id: UUID = Field(description="Id the client gave the task before saving it.")
    title: str = Field(description="What there is to do.")
    due_on: date_type | None = Field(default=None, description="The day it is planned for; null for no day.")
    done_at: datetime | None = Field(default=None, description="When it was marked done; null while it is to do.")
    created_at: datetime = Field(description="Creation timestamp.")
    updated_at: datetime = Field(description="Last update timestamp.")


# Response for GET /tasks.
class TaskListResponse(PaginatedResponse):
    items: list[TaskResponse] = Field(
        description="Tasks on this page: to do by day, no day last and oldest first inside a day, or done ones last done first."
    )
