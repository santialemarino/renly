# Request/response schemas for the savings goal endpoints (HTTP contract).

from datetime import date as date_type
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.domain import SavingsGoalPlan
from app.models.goal import GOAL_NAME_MAX_LENGTH, GoalClosedAs
from app.models.savings_goal import GOAL_GROUP_NAME_MAX_LENGTH, GoalGroup, GoalGroupFill, SavingsGoalKind, SavingsGoalRule
from app.schemas.base import DateText, RequestBase, refuse_nul, validate_supported_currency

_PERCENT_RULES = {SavingsGoalRule.income_percent, SavingsGoalRule.left_percent}

# The highest place the column holds.
_POSITION_MAX = 2**31 - 1


# What both bodies that save a goal hold. Each rule takes the values it needs and no other, which is what the
# database refuses too.
class _SavingsGoalBody(RequestBase):
    name: str = Field(min_length=1, max_length=GOAL_NAME_MAX_LENGTH, description="What the goal is, trimmed.")
    target: Decimal | None = Field(gt=0, max_digits=18, decimal_places=2, description="The amount to reach, in the goal's currency; null for none.")
    currency: str = Field(max_length=3, description="Currency (ISO 4217).")
    due_on: DateText | None = Field(description="The day it is wanted by; null for no day, which a lasting goal always has.")
    group: GoalGroup = Field(description="protected, important or room.")
    kind: SavingsGoalKind = Field(description="ending for one that ends, lasting for one that stays.")
    rule: SavingsGoalRule = Field(
        description="How much it asks for each time: fixed, income_percent, left_percent, by_date (needs target and due_on) or none."
    )
    rule_amount: Decimal | None = Field(
        gt=0, max_digits=18, decimal_places=2, description="The amount of a fixed rule. Required by it, refused by any other."
    )
    rule_percent: Decimal | None = Field(
        gt=0, le=100, max_digits=5, decimal_places=2, description="The share of a percentage rule. Required by it, refused by any other."
    )
    every_months: int | None = Field(ge=1, le=12, description="How many months between one time and the next. Exactly one of this and months.")
    months: list[int] | None = Field(description="The months it asks in, 1 January to 12 December, each once. Exactly one of this and every_months.")
    starts_on: DateText | None = Field(
        description="The day it starts asking; null for from the start. Above 1, every_months is counted from it, and null means today."
    )

    _name_storable = field_validator("name")(refuse_nul)
    _validate_currency = field_validator("currency")(validate_supported_currency)

    # Refuses a list that is empty, repeats a month or names one that does not exist, and puts it in order.
    @field_validator("months")
    @classmethod
    def _real_months(cls, value: list[int] | None) -> list[int] | None:
        if value is None:
            return None
        if not value or len(set(value)) != len(value) or not set(value) <= set(range(1, 13)):
            raise ValueError("Choose at least one month, from 1 (January) to 12 (December), each once.")
        return sorted(value)

    # Refuses values that are missing for the rule or the kind chosen, or that belong to another.
    @model_validator(mode="after")
    def _whole_rule(self) -> "_SavingsGoalBody":
        if (self.rule_amount is not None) != (self.rule == SavingsGoalRule.fixed):
            raise ValueError("A fixed rule needs rule_amount, and no other rule has it.")
        if (self.rule_percent is not None) != (self.rule in _PERCENT_RULES):
            raise ValueError("A percentage rule needs rule_percent, and no other rule has it.")
        if self.rule == SavingsGoalRule.by_date and (self.target is None or self.due_on is None):
            raise ValueError("A goal that goes by its date needs target and due_on.")
        if self.kind == SavingsGoalKind.lasting and self.due_on is not None:
            raise ValueError("A lasting goal has no due_on.")
        if self.rule == SavingsGoalRule.none:
            if (self.every_months, self.months, self.starts_on) != (None, None, None):
                raise ValueError("A goal with no rule has no every_months, months or starts_on.")
        elif (self.every_months is None) == (self.months is None):
            raise ValueError("Choose every_months or months, one of the two.")
        return self

    # What was chosen, as the services take it.
    def to_plan(self) -> SavingsGoalPlan:
        return SavingsGoalPlan(**{name: getattr(self, name) for name in SavingsGoalPlan.__dataclass_fields__})


# Body for POST /savings-goals. Only the name and the currency are needed. Repeating a client_id returns the
# goal already saved under it, unchanged.
class SavingsGoalCreate(_SavingsGoalBody):
    client_id: UUID = Field(description="Id the client gives the goal before saving it, so a retried save is stored once.")
    target: Decimal | None = Field(
        default=None, gt=0, max_digits=18, decimal_places=2, description="The amount to reach, in the goal's currency; null or left out for none."
    )
    due_on: DateText | None = Field(default=None, description="The day it is wanted by; null or left out for no day. A lasting goal has none.")
    group: GoalGroup = Field(default=GoalGroup.important, description="protected, important or room. The goal goes at its end.")
    kind: SavingsGoalKind = Field(default=SavingsGoalKind.ending, description="ending for one that ends, lasting for one that stays.")
    rule: SavingsGoalRule = Field(
        default=SavingsGoalRule.none,
        description="How much it asks for each time: fixed, income_percent, left_percent, by_date (needs target and due_on) or none.",
    )
    rule_amount: Decimal | None = Field(
        default=None, gt=0, max_digits=18, decimal_places=2, description="The amount of a fixed rule. Required by it, refused by any other."
    )
    rule_percent: Decimal | None = Field(
        default=None,
        gt=0,
        le=100,
        max_digits=5,
        decimal_places=2,
        description="The share of a percentage rule. Required by it, refused by any other.",
    )
    every_months: int | None = Field(
        default=None, ge=1, le=12, description="How many months between one time and the next. A rule needs exactly one of this and months."
    )
    months: list[int] | None = Field(default=None, description="The months it asks in, 1 January to 12 December, each once.")
    starts_on: DateText | None = Field(
        default=None,
        description="The day it starts asking; null for from the start. Above 1, every_months is counted from it, and null means today.",
    )


# Body for PUT /savings-goals/{id}. Replaces everything it names, and every field but expected_updated_at is
# required, so leaving one out never clears it.
class SavingsGoalUpdate(_SavingsGoalBody):
    expected_updated_at: datetime | None = Field(
        default=None,
        description=(
            "The `updated_at` the edit started from, sent back exactly as it was read. When the goal has changed since, "
            "nothing is saved and the answer is 409 `edit_conflict`. Omit it to save without the check."
        ),
    )


# Body for PUT /savings-goals/{id}/place.
class SavingsGoalMove(RequestBase):
    group: GoalGroup = Field(description="The group to put it in: its own, or another.")
    position: int = Field(ge=0, le=_POSITION_MAX, description="Its place among that group's open goals, from 0. One past the last means the end.")


# Body for POST /savings-goals/{id}/close.
class SavingsGoalClose(RequestBase):
    closed_as: GoalClosedAs = Field(description="done or cancelled.")


# Response for GET one, POST, both PUTs on a goal, pause, resume, close and reopen, and each item of the list.
class SavingsGoalResponse(BaseModel):
    id: int = Field(description="Goal id.")
    client_id: UUID = Field(description="Id the client gave the goal before saving it.")
    name: str = Field(description="What the goal is.")
    target: Decimal | None = Field(description="The amount to reach, in the goal's currency; null for none.", max_digits=18, decimal_places=2)
    currency: str = Field(description="Currency (ISO 4217).")
    due_on: date_type | None = Field(description="The day it is wanted by; null for no day.")
    group: GoalGroup = Field(description="The group it is in.")
    position: int | None = Field(description="Its place among the group's open goals, from 0; null once it is closed.")
    kind: SavingsGoalKind = Field(description="ending or lasting.")
    rule: SavingsGoalRule = Field(description="How much it asks for each time.")
    rule_amount: Decimal | None = Field(description="The amount of a fixed rule; null on any other.", max_digits=18, decimal_places=2)
    rule_percent: Decimal | None = Field(description="The share of a percentage rule; null on any other.", max_digits=5, decimal_places=2)
    every_months: int | None = Field(description="How many months between one time and the next; null with months or no rule.")
    months: list[int] | None = Field(description="The months it asks in, in order; null with every_months or no rule.")
    starts_on: date_type | None = Field(description="The day it starts asking; null for from the start.")
    paused_at: datetime | None = Field(description="When it was paused; null while it is not.")
    closed_at: datetime | None = Field(description="When it was closed; null while it is open.")
    closed_as: GoalClosedAs | None = Field(description="done or cancelled; null while it is open.")
    created_at: datetime = Field(description="Creation timestamp.")
    updated_at: datetime = Field(
        description=(
            "When anything PUT /savings-goals/{id} replaces last changed, or it was closed or reopened. "
            "A new place in the same group and a pause leave it."
        )
    )


# Response for GET /savings-goals.
class SavingsGoalListResponse(BaseModel):
    items: list[SavingsGoalResponse] = Field(
        description="The open goals, by group in the person's order and then by place, or the closed ones, last closed first."
    )


# Body for PUT /savings-goals/groups/order.
class GoalGroupOrder(RequestBase):
    groups: list[GoalGroup] = Field(description="The three groups, each once, in the order money reaches them.")

    # Refuses a list that leaves a group out or repeats one.
    @field_validator("groups")
    @classmethod
    def _every_group_once(cls, value: list[GoalGroup]) -> list[GoalGroup]:
        if sorted(value) != sorted(GoalGroup):
            raise ValueError("Name each of the three groups once.")
        return value


# Body for PUT /savings-goals/groups/{group}/name.
class GoalGroupRename(RequestBase):
    name: str | None = Field(max_length=GOAL_GROUP_NAME_MAX_LENGTH, description="The person's name for it, trimmed; null for the translated one.")

    # Refuses a name the table cannot hold. An empty one is refused rather than read as null.
    @field_validator("name")
    @classmethod
    def _storable(cls, value: str | None) -> str | None:
        if value == "":
            raise ValueError("A name cannot be empty. Send null for the translated one.")
        return None if value is None else refuse_nul(value)


# Body for PUT /savings-goals/groups/{group}/fill.
class GoalGroupFillUpdate(RequestBase):
    fill: GoalGroupFill = Field(description="order to fill one goal before the next, even to share between them.")


# One group, in every response about the groups.
class GoalGroupResponse(BaseModel):
    group: GoalGroup = Field(description="protected, important or room.")
    name: str | None = Field(description="The person's name for it; null for the translated one.")
    position: int = Field(description="Its place among the groups, from 0.")
    fill: GoalGroupFill = Field(description="How it shares its money between its goals.")

    model_config = {"from_attributes": True}


# Response for GET /savings-goals/groups and every PUT on a group.
class GoalGroupListResponse(BaseModel):
    items: list[GoalGroupResponse] = Field(description="The three groups, in the person's order.")
