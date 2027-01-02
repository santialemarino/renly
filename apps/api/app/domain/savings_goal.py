# What a savings goal is set to, the three groups goals are in, and the money no goal has. No database in here.

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date as date_type
from decimal import Decimal

from app.models.savings_goal import GoalGroup, GoalGroupFill, GoalGroupSettings, SavingsGoalKind, SavingsGoalRule


# Everything a person chooses about a savings goal but its place: what it is for, and how much it asks for
# and when.
@dataclass(frozen=True)
class SavingsGoalPlan:
    name: str
    target: Decimal | None
    currency: str
    due_on: date_type | None
    kind: SavingsGoalKind
    rule: SavingsGoalRule
    rule_amount: Decimal | None
    rule_percent: Decimal | None
    every_months: int | None
    months: list[int] | None
    starts_on: date_type | None


# The money a person has in one currency that no goal has, with what it is made of. `card_debt`, `owed_to_groups`
# and `set_aside` are amounts that lower it. Below 0 means more was spent than what no goal had.
@dataclass(frozen=True)
class FreeMoney:
    currency: str
    cash: Decimal
    card_debt: Decimal
    owed_to_groups: Decimal
    set_aside: Decimal

    @property
    def free(self) -> Decimal:
        return self.cash - self.card_debt - self.owed_to_groups - self.set_aside


# One group as its person has it. `name` is None for the translated one.
@dataclass(frozen=True)
class GoalGroupState:
    group: GoalGroup
    name: str | None
    position: int
    fill: GoalGroupFill


# The person's three groups in their order. One with no stored row is as it comes: the translated name, its
# usual place and the order fill.
def goal_groups_of(stored: Iterable[GoalGroupSettings]) -> list[GoalGroupState]:
    rows = {row.group_key: row for row in stored}
    usual = list(GoalGroup)
    in_order = sorted(usual, key=lambda group: (rows[group].position if group in rows else usual.index(group), usual.index(group)))
    return [
        GoalGroupState(
            group=group,
            name=rows[group].name if group in rows else None,
            position=position,
            fill=rows[group].fill if group in rows else GoalGroupFill.order,
        )
        for position, group in enumerate(in_order)
    ]
