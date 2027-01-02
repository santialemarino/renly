from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.domain import goal_groups_of
from app.models.savings_goal import GoalGroup, GoalGroupFill, GoalGroupSettings
from app.schemas.savings_goal import SavingsGoalCreate, SavingsGoalMove, SavingsGoalUpdate

# What the two bodies that save a goal refuse before anything reaches the database, and how the groups a person
# never changed are filled in.

_DATED = {"target": "100", "due_on": "2027-07-06"}
_FIXED = {"rule": "fixed", "rule_amount": "10", "every_months": 1}
_SHARE = {"rule": "income_percent", "rule_percent": "10", "every_months": 1}
_BY_DATE = {**_DATED, "rule": "by_date", "every_months": 1}


def _create(**fields) -> SavingsGoalCreate:
    return SavingsGoalCreate(**{"client_id": uuid4(), "name": "goal", "currency": "USD", **fields})


class TestAGoal:
    @pytest.mark.parametrize("fields", [{}, _DATED, _FIXED, _SHARE, _BY_DATE, {**_FIXED, "every_months": None, "months": [12, 1]}])
    def test_each_whole_one_is_accepted_by_both_bodies(self, fields):
        body = _create(**fields)
        update = SavingsGoalUpdate(**body.model_dump(exclude={"client_id"}))
        assert update.to_plan() == body.to_plan()

    def test_the_currency_is_normalized_and_the_months_put_in_order(self):
        body = _create(**{**_FIXED, "every_months": None, "months": [12, 1, 6]}, currency="ars")
        assert (body.currency, body.months) == ("ARS", [1, 6, 12])

    @pytest.mark.parametrize(
        ("fields", "why"),
        [
            ({"name": " "}, "at least 1 character"),
            ({"name": "x" * 256}, "at most 255 characters"),
            ({"name": "a\x00b"}, "NUL"),
            ({"currency": "XXX"}, "Unsupported currency"),
            ({"target": "0"}, "greater than 0"),
            ({"target": "NaN"}, "finite"),
            ({"due_on": 0}, "YYYY-MM-DD"),
            ({"rule": "fixed", "every_months": 1}, "needs rule_amount"),
            ({**_SHARE, "rule_amount": "1"}, "needs rule_amount"),
            ({"rule_amount": "1"}, "needs rule_amount"),
            ({**_FIXED, "rule_amount": "0"}, "greater than 0"),
            ({"rule": "left_percent", "every_months": 1}, "needs rule_percent"),
            ({**_FIXED, "rule_percent": "1"}, "needs rule_percent"),
            ({**_SHARE, "rule_percent": "0"}, "greater than 0"),
            ({**_SHARE, "rule_percent": "100.01"}, "less than or equal to 100"),
            ({**_BY_DATE, "target": None}, "needs target and due_on"),
            ({**_BY_DATE, "due_on": None}, "needs target and due_on"),
            ({**_DATED, "kind": "lasting"}, "lasting goal has no due_on"),
            ({"every_months": 1}, "goal with no rule"),
            ({"months": [1]}, "goal with no rule"),
            ({"starts_on": "2027-07-06"}, "goal with no rule"),
            ({**_FIXED, "every_months": None}, "one of the two"),
            ({**_FIXED, "months": [1]}, "one of the two"),
            ({**_FIXED, "every_months": 0}, "greater than or equal to 1"),
            ({**_FIXED, "every_months": 13}, "less than or equal to 12"),
            ({**_FIXED, "every_months": None, "months": []}, "at least one month"),
            ({**_FIXED, "every_months": None, "months": [1, 1]}, "at least one month"),
            ({**_FIXED, "every_months": None, "months": [0]}, "at least one month"),
            ({**_FIXED, "every_months": None, "months": [13]}, "at least one month"),
        ],
    )
    def test_one_thing_wrong_is_refused(self, fields, why):
        with pytest.raises(ValidationError, match=why):
            _create(**fields)

    # A field left out of an edit must never read as "clear it".
    @pytest.mark.parametrize("field", sorted(set(SavingsGoalUpdate.model_fields) - {"expected_updated_at"}))
    def test_an_edit_names_every_field(self, field):
        body = _create().model_dump(exclude={"client_id", field})
        with pytest.raises(ValidationError, match="Field required"):
            SavingsGoalUpdate(**body)

    @pytest.mark.parametrize(
        ("position", "why"), [(-1, "greater than or equal to 0"), (2**31, "less than or equal to"), (2**63, "less than or equal to")]
    )
    def test_a_place_no_goal_can_have_is_refused(self, position, why):
        with pytest.raises(ValidationError, match=why):
            SavingsGoalMove(group="room", position=position)
        assert SavingsGoalMove(group="room", position=2**31 - 1).position == 2**31 - 1


class TestTheGroups:
    def test_one_never_changed_is_as_it_comes(self):
        states = goal_groups_of([GoalGroupSettings(user_id=1, group_key=GoalGroup.important, position=1, name="Mine", fill=GoalGroupFill.even)])
        assert [(s.group, s.name, s.position, s.fill) for s in states] == [
            ("protected", None, 0, "order"),
            ("important", "Mine", 1, "even"),
            ("room", None, 2, "order"),
        ]

    # Only a hand-made backup can leave a row in the usual place of a group with none.
    def test_two_in_one_place_still_get_one_each(self):
        states = goal_groups_of([GoalGroupSettings(user_id=1, group_key=GoalGroup.room, position=0, fill=GoalGroupFill.order)])
        assert [(s.group, s.position) for s in states] == [("protected", 0), ("room", 1), ("important", 2)]
