from datetime import date as date_type
from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from uuid import UUID

from sqlalchemy import Column, ForeignKeyConstraint, SmallInteger
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import ARRAY
from sqlmodel import Field, SQLModel, UniqueConstraint

from app.models.utils import utcnow

# The longest name a person can give a group. The goal_group_settings_name_length CHECK holds the same number.
GOAL_GROUP_NAME_MAX_LENGTH = 60


# The three places a savings goal can have, in the order money reaches them until the person changes it:
# Protected, Important and When there's room.
class GoalGroup(StrEnum):
    protected = "protected"
    important = "important"
    room = "room"


# How a group shares its money between its goals: one after the other, or in equal parts.
class GoalGroupFill(StrEnum):
    order = "order"
    even = "even"


# A goal that ends (a car), or one that stays (a cushion), which has no day.
class SavingsGoalKind(StrEnum):
    ending = "ending"
    lasting = "lasting"


# How much a goal asks for each time: a fixed amount, a share of the month's income or of what is left of it,
# what its day needs, or nothing.
class SavingsGoalRule(StrEnum):
    fixed = "fixed"
    income_percent = "income_percent"
    left_percent = "left_percent"
    by_date = "by_date"
    none = "none"


# Where a movement of a goal's money came from: the person, the month's list, money taken back to cover what
# was overspent, or the goal being closed.
class GoalMovementSource(StrEnum):
    by_hand = "by_hand"
    monthly = "monthly"
    shortfall = "shortfall"
    closing = "closing"


# What saving for a goal adds to it, one row per goal: its place, and how much it asks for and when. It has no
# updated_at, because goals.updated_at is the version of the two together.
#
# A rule is written whole: each one has the values it needs and no other. Every rule but none comes round
# either every so many months or in chosen months. What a row needs of its goal (a currency, a target and a
# day for by_date, no day for a lasting one) is checked by app_savings_goal_fits_goal when the transaction
# commits, so the two rows may be written in any order.
#
# Places go from 0 without gaps among a group's open goals, and its closed ones come after them.
class SavingsGoal(SQLModel, table=True):
    __tablename__ = "savings_goals"
    # Checked at the commit too, so goals can swap places.
    __table_args__ = (
        UniqueConstraint("user_id", "group_key", "position", name="savings_goals_one_per_place", deferrable=True, initially="DEFERRED"),
        UniqueConstraint("goal_id", "user_id", name="savings_goals_goal_owner"),
    )

    goal_id: int = Field(foreign_key="goals.id", primary_key=True)
    user_id: int = Field(foreign_key="users.id", description="Owner, the same as the goal's.")
    group_key: GoalGroup = Field(sa_column=Column(SAEnum(GoalGroup, name="goal_group"), nullable=False), description="The group it is in.")
    position: int = Field(description="Its place in the group, from 0.")
    kind: SavingsGoalKind = Field(
        sa_column=Column(SAEnum(SavingsGoalKind, name="savings_goal_kind"), nullable=False), description="Whether it ends or stays."
    )
    rule: SavingsGoalRule = Field(
        sa_column=Column(SAEnum(SavingsGoalRule, name="savings_goal_rule"), nullable=False), description="How much it asks for each time."
    )
    rule_amount: Decimal | None = Field(default=None, max_digits=18, decimal_places=2, description="The amount of a fixed rule; NULL on any other.")
    rule_percent: Decimal | None = Field(
        default=None, max_digits=5, decimal_places=2, description="The share of a percentage rule, above 0 and up to 100; NULL on any other."
    )
    every_months: int | None = Field(default=None, description="How many months between one time and the next (1-12); never together with months.")
    months: list[int] | None = Field(
        default=None, sa_column=Column(ARRAY(SmallInteger), nullable=True), description="The months it asks in, 1 January to 12 December."
    )
    starts_on: date_type | None = Field(
        default=None, description="The day it starts asking, which every_months above 1 is counted from and so requires."
    )
    paused_at: datetime | None = Field(default=None, description="When it was paused; NULL while it is not.")
    shortfall_percent: Decimal | None = Field(
        default=None, max_digits=5, decimal_places=2, description="Its own share when money has to be taken back, above 0 and up to 100."
    )


# What a person changed about one of their groups. A group with no row has the translated name, its usual
# place and the order fill.
class GoalGroupSettings(SQLModel, table=True):
    __tablename__ = "goal_group_settings"
    __table_args__ = (UniqueConstraint("user_id", "position", name="goal_group_settings_one_per_place", deferrable=True, initially="DEFERRED"),)

    user_id: int = Field(foreign_key="users.id", primary_key=True, description="Owner.")
    group_key: GoalGroup = Field(sa_column=Column(SAEnum(GoalGroup, name="goal_group"), primary_key=True), description="The group.")
    name: str | None = Field(
        default=None, max_length=GOAL_GROUP_NAME_MAX_LENGTH, description="The person's name for it; NULL for the translated one."
    )
    position: int = Field(description="Its place among the groups, from 0.")
    fill: GoalGroupFill = Field(
        default=GoalGroupFill.order,
        sa_column=Column(SAEnum(GoalGroupFill, name="goal_group_fill"), nullable=False, server_default="order"),
        description="How it shares its money between its goals.",
    )


# Money set aside for a savings goal, or taken out of it. It is a label: no account changes. What a goal has
# saved is the sum of its movements, and a movement is never edited or deleted alone: the opposite one
# corrects it.
class GoalMovement(SQLModel, table=True):
    __tablename__ = "goal_movements"
    __table_args__ = (
        ForeignKeyConstraint(
            ["goal_id", "user_id"], ["savings_goals.goal_id", "savings_goals.user_id"], name="goal_movements_goal_owner_fkey", ondelete="CASCADE"
        ),
        UniqueConstraint("goal_id", "client_id", name="goal_movements_client_id_once"),
        UniqueConstraint("goal_id", "for_month", name="goal_movements_once_a_month"),
    )

    id: int | None = Field(default=None, primary_key=True)
    goal_id: int = Field(description="The savings goal.")
    user_id: int = Field(foreign_key="users.id", description="Owner, the same as the goal's.")
    client_id: UUID = Field(description="Id the client gives the movement before saving it, so a retry is stored once per goal.")
    amount: Decimal = Field(max_digits=18, decimal_places=2, description="Above 0 when set aside, below 0 when taken out, in the goal's currency.")
    moved_on: date_type = Field(description="The day it was set aside or taken out.")
    for_month: date_type | None = Field(default=None, description="First day of the month the monthly list set it aside for; NULL from elsewhere.")
    source: GoalMovementSource = Field(
        sa_column=Column(SAEnum(GoalMovementSource, name="goal_movement_source"), nullable=False), description="Where it came from."
    )
    created_at: datetime = Field(default_factory=utcnow)
