from datetime import date as date_type
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import Column, SmallInteger
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import ARRAY
from sqlmodel import Field, SQLModel, UniqueConstraint

from app.models.utils import utcnow

# The longest title the table accepts, in characters. The tasks_title_length CHECK holds the same number.
TASK_TITLE_MAX_LENGTH = 500


# The step a repeating task moves by; repeat_every says how many of them.
class TaskRepeatUnit(StrEnum):
    day = "day"
    week = "week"
    month = "month"
    year = "year"


# How a monthly task finds its day: the same day number, or the same weekday of the month ("first Monday").
class TaskRepeatMonthBy(StrEnum):
    day = "day"
    weekday = "weekday"


# What the next time is counted from: the day the task was planned for, or the day it was done.
class TaskRepeatFrom(StrEnum):
    due = "due"
    done = "done"


# Something a person has to do, on a day or on no day in particular. It is to do until done_at is set,
# and putting it back clears done_at again. Only its owner ever reads or writes it.
#
# A repeating task is one row per time, all sharing a repeat_series: doing one creates the next, which
# points back at it through follows_client_id. A series never has two tasks to do (the partial unique index
# tasks_one_to_do_per_series). The repeat columns are all NULL on a one-off, and a rule is written whole.
class Task(SQLModel, table=True):
    __tablename__ = "tasks"
    __table_args__ = (UniqueConstraint("user_id", "client_id", name="tasks_client_id_once"),)

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", description="Owner.")
    client_id: UUID = Field(description="Id the client gives the task before saving it, so a retried save is stored once.")
    title: str = Field(max_length=TASK_TITLE_MAX_LENGTH, description="What there is to do, never blank.")
    due_on: date_type | None = Field(default=None, description="The day it is planned for; NULL for no day. Required when it repeats.")
    done_at: datetime | None = Field(default=None, description="When it was marked done; NULL while it is to do.")
    repeat_unit: TaskRepeatUnit | None = Field(
        default=None,
        sa_column=Column(SAEnum(TaskRepeatUnit, name="task_repeat_unit"), nullable=True),
        description="The step it repeats by; NULL for a one-off.",
    )
    repeat_every: int | None = Field(default=None, description="How many units between one time and the next (1-999).")
    repeat_weekdays: list[int] | None = Field(
        default=None,
        sa_column=Column(ARRAY(SmallInteger), nullable=True),
        description="ISO weekdays (1 Monday to 7 Sunday) of a weekly rule counted from the planned day; NULL on any other.",
    )
    repeat_month_by: TaskRepeatMonthBy | None = Field(
        default=None,
        sa_column=Column(SAEnum(TaskRepeatMonthBy, name="task_repeat_month_by"), nullable=True),
        description="How a monthly rule finds its day; NULL on any other.",
    )
    repeat_from: TaskRepeatFrom | None = Field(
        default=None,
        sa_column=Column(SAEnum(TaskRepeatFrom, name="task_repeat_from"), nullable=True),
        description="What the next time is counted from.",
    )
    repeat_anchor: date_type | None = Field(default=None, description="The day the pattern is counted from, unmoved when one time is.")
    repeat_on: date_type | None = Field(
        default=None, description="The pattern's own day this time stands for, which moving it leaves alone; NULL for a one-off."
    )
    repeat_until: date_type | None = Field(default=None, description="The last day it may fall on; never together with repeat_times.")
    repeat_times: int | None = Field(default=None, description="Total times chosen for the series (1-999); set with repeat_remaining or not at all.")
    repeat_remaining: int | None = Field(default=None, description="Times left out of repeat_times, this one included.")
    repeat_series: UUID | None = Field(default=None, description="One id shared by every time of a repeating task; NULL for a one-off.")
    follows_client_id: UUID | None = Field(
        default=None, description="client_id of the task this one came from; NULL for the first. Not a foreign key, so a backup keeps it."
    )
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
