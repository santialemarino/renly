from datetime import date as date_type
from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from uuid import UUID

from sqlalchemy import Column
from sqlalchemy import Enum as SAEnum
from sqlmodel import Field, SQLModel, UniqueConstraint

from app.models.utils import utcnow

# The longest name and unit the table accepts, in characters. Its goals_name_length and goals_unit_length
# CHECKs hold the same numbers.
GOAL_NAME_MAX_LENGTH = 255
GOAL_UNIT_MAX_LENGTH = 50


# How a goal ended: it was reached or is no longer needed, or it was given up.
class GoalClosedAs(StrEnum):
    done = "done"
    cancelled = "cancelled"


# Something a person wants to reach. Only the name is needed: the day, the target and what it is measured in
# are all optional. A target is money when it has a currency, and any other number when it has a unit ("km",
# "books") or neither. What saving for one adds lives in savings_goals.
class Goal(SQLModel, table=True):
    __tablename__ = "goals"
    __table_args__ = (UniqueConstraint("user_id", "client_id", name="goals_client_id_once"),)

    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(foreign_key="users.id", description="Owner.")
    client_id: UUID = Field(description="Id the client gives the goal before saving it, so a retried save is stored once.")
    name: str = Field(max_length=GOAL_NAME_MAX_LENGTH, description="What the goal is, never blank.")
    due_on: date_type | None = Field(default=None, description="The day it is wanted by; NULL for no day.")
    target: Decimal | None = Field(default=None, max_digits=18, decimal_places=2, description="The figure to reach; NULL for none.")
    currency: str | None = Field(default=None, max_length=3, description="Currency of the target (ISO 4217); never together with unit.")
    unit: str | None = Field(default=None, max_length=GOAL_UNIT_MAX_LENGTH, description="What a target that isn't money counts, in free text.")
    closed_at: datetime | None = Field(default=None, description="When it was closed; NULL while it is open.")
    closed_as: GoalClosedAs | None = Field(
        default=None,
        sa_column=Column(SAEnum(GoalClosedAs, name="goal_closed_as"), nullable=True),
        description="How it ended; set with closed_at or not at all.",
    )
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
