# Request/response schemas for task endpoints (HTTP contract).

from datetime import date as date_type
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.domain import RepeatChoice
from app.models.task import TASK_TITLE_MAX_LENGTH, TaskRepeatFrom, TaskRepeatMonthBy, TaskRepeatUnit
from app.schemas.base import DateText, RequestBase, refuse_nul
from app.schemas.pagination import PaginatedResponse

# The most units between one time and the next, and the most times a task may repeat. The table's
# tasks_repeat_every_range and tasks_repeat_times_range CHECKs hold the same number.
_REPEAT_MAX = 999

# Which times deleting a repeating task takes: this one, or it and every one after it.
TaskDeleteScope = Literal["this", "all"]


# Joins the lines of a title with one space, so pasted text keeps its words on the one line a title has.
# Runs before the length is checked, which is therefore the length of what is stored.
def _on_one_line(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    return " ".join(line.strip() for line in value.splitlines() if line.strip())


# How a task repeats, inside the bodies of POST /tasks and PUT /tasks/{id}. A half rule, or one mixing parts
# that don't go together, is refused here: it is what the table's own CHECKs refuse.
class TaskRepeat(RequestBase):
    every: int = Field(ge=1, le=_REPEAT_MAX, description="How many units between one time and the next.")
    unit: TaskRepeatUnit = Field(description="day, week, month or year.")
    weekdays: list[int] | None = Field(
        default=None,
        description="Weekdays, 1 Monday to 7 Sunday, each once. Required by a weekly rule counted from the planned day, refused by any other.",
    )
    month_by: TaskRepeatMonthBy | None = Field(
        default=None,
        description="day for the same day number, weekday for the same weekday of the month. Required by a monthly rule, refused by any other.",
    )
    counted_from: TaskRepeatFrom = Field(
        default=TaskRepeatFrom.due, alias="from", description="due to count from the planned day, done from the day it was done."
    )
    until: DateText | None = Field(default=None, description="The last day it may fall on. Never together with times.")
    times: int | None = Field(default=None, ge=1, le=_REPEAT_MAX, description="How many times in all, the first included.")

    # Refuses a list that is empty, repeats a day or names one that does not exist, and puts it in order.
    @field_validator("weekdays")
    @classmethod
    def _real_weekdays(cls, value: list[int] | None) -> list[int] | None:
        if value is None:
            return None
        if not value or len(set(value)) != len(value) or not set(value) <= set(range(1, 8)):
            raise ValueError("Choose at least one weekday, from 1 (Monday) to 7 (Sunday), each once.")
        return sorted(value)

    # Refuses parts that are missing for the unit chosen, or that belong to another.
    @model_validator(mode="after")
    def _whole_rule(self) -> "TaskRepeat":
        by_weekdays = self.unit == TaskRepeatUnit.week and self.counted_from == TaskRepeatFrom.due
        if by_weekdays and self.weekdays is None:
            raise ValueError("A weekly task counted from its planned day needs its weekdays.")
        if not by_weekdays and self.weekdays is not None:
            raise ValueError("Only a weekly task counted from its planned day has weekdays.")
        if self.unit == TaskRepeatUnit.month and self.month_by is None:
            raise ValueError("A monthly task needs month_by.")
        if self.unit != TaskRepeatUnit.month and self.month_by is not None:
            raise ValueError("Only a monthly task has month_by.")
        if self.counted_from == TaskRepeatFrom.done and self.month_by == TaskRepeatMonthBy.weekday:
            raise ValueError("A task counted from the day it was done repeats by day, not by weekday.")
        if self.until is not None and self.times is not None:
            raise ValueError("Choose until or times, not both.")
        return self

    # The choice as the domain's rules take it.
    def to_choice(self) -> RepeatChoice:
        return RepeatChoice(**{**self.model_dump(), "weekdays": None if self.weekdays is None else tuple(self.weekdays)})


# Body for POST /tasks. Repeating a client_id returns the task already saved under it, unchanged.
class TaskCreate(RequestBase):
    client_id: UUID = Field(description="Id the client gives the task before saving it, so a retried save is stored once.")
    title: str = Field(min_length=1, max_length=TASK_TITLE_MAX_LENGTH, description="What there is to do, trimmed. Line breaks become spaces.")
    due_on: DateText | None = Field(default=None, description="The day it is planned for; null or left out for no day. A repeating task gets today.")
    repeat: TaskRepeat | None = Field(default=None, description="How it repeats; null or left out for a one-off.")

    _title_on_one_line = field_validator("title", mode="before")(_on_one_line)
    _title_storable = field_validator("title")(refuse_nul)


# Body for PUT /tasks/{id}. Replaces the title, the day and how it repeats; the last two are required so leaving
# one out never clears it.
class TaskUpdate(RequestBase):
    title: str = Field(min_length=1, max_length=TASK_TITLE_MAX_LENGTH, description="What there is to do, trimmed. Line breaks become spaces.")
    due_on: DateText | None = Field(description="The day it is planned for; null for no day. A repeating task gets today.")
    repeat: TaskRepeat | None = Field(
        description="How it repeats; null for a one-off. The same settings, or only another end, leave its pattern as it is."
    )

    _title_on_one_line = field_validator("title", mode="before")(_on_one_line)
    _title_storable = field_validator("title")(refuse_nul)


# Body for PUT /tasks/{id}/day. Replaces the day alone: of a repeating task, only this time moves.
class TaskDayUpdate(RequestBase):
    due_on: DateText | None = Field(description="The day it is planned for; null for no day, which a repeating task refuses.")


# How a task repeats, inside every task a response carries: the choice as it was sent, and where the task is in it.
class TaskRepeatResponse(BaseModel):
    model_config = {"populate_by_name": True}

    every: int = Field(description="How many units between one time and the next.")
    unit: TaskRepeatUnit = Field(description="day, week, month or year.")
    weekdays: list[int] | None = Field(description="Weekdays in order, 1 Monday to 7 Sunday; null when the rule has none.")
    month_by: TaskRepeatMonthBy | None = Field(description="How a monthly rule finds its day; null on any other.")
    counted_from: TaskRepeatFrom = Field(alias="from", description="What the next time is counted from.")
    until: date_type | None = Field(description="The last day it may fall on; null when it does not end on a day.")
    times: int | None = Field(description="How many times in all; null when it does not end after a number of them.")
    anchor_on: date_type = Field(description="The day the pattern is counted from.")
    stands_on: date_type = Field(description="The day of the pattern this time stands for, which due_on leaves when this time is moved.")
    position: int | None = Field(description="Which of those times this one is, from 1; null without times.")
    next_on: date_type | None = Field(description="The day of the next time if this one were done today; null when it is the last, or done.")


# Response for POST, both PUTs and put-back, and each item of GET /tasks.
class TaskResponse(BaseModel):
    id: int = Field(description="Task id.")
    client_id: UUID = Field(description="Id the client gave the task before saving it.")
    title: str = Field(description="What there is to do.")
    due_on: date_type | None = Field(default=None, description="The day it is planned for; null for no day.")
    done_at: datetime | None = Field(default=None, description="When it was marked done; null while it is to do.")
    created_at: datetime = Field(description="Creation timestamp.")
    updated_at: datetime = Field(description="Last update timestamp.")
    repeat: TaskRepeatResponse | None = Field(description="How it repeats; null for a one-off.")


# Response for done. Repeating the call finds the same next one, while it is still to do.
class TaskDoneResponse(TaskResponse):
    next: TaskResponse | None = Field(description="The task to do that followed this one; null for a one-off or the last time.")


# Response for GET /tasks.
class TaskListResponse(PaginatedResponse):
    items: list[TaskResponse] = Field(
        description="Tasks on this page: to do by day, no day last and oldest first inside a day, or done ones last done first."
    )
