"""tasks: the day of its pattern each time of a repeating task stands for

Revision ID: 0038_task_repeat_on
Revises: 0037_tasks
Create Date: 2026-12-31

"""

import sqlalchemy as sa
from alembic import op

revision = "0038_task_repeat_on"
down_revision = "0037_tasks"
branch_labels = None
depends_on = None

_WHOLE_BEFORE = (
    "CASE WHEN repeat_unit IS NULL "
    "THEN num_nonnulls(repeat_every, repeat_weekdays, repeat_month_by, repeat_from, repeat_anchor, "
    "repeat_until, repeat_times, repeat_remaining, repeat_series) = 0 "
    "ELSE num_nulls(repeat_every, repeat_from, repeat_anchor, repeat_series) = 0 END"
)
_WHOLE = (
    "CASE WHEN repeat_unit IS NULL "
    "THEN num_nonnulls(repeat_every, repeat_weekdays, repeat_month_by, repeat_from, repeat_anchor, repeat_on, "
    "repeat_until, repeat_times, repeat_remaining, repeat_series) = 0 "
    "ELSE num_nulls(repeat_every, repeat_from, repeat_anchor, repeat_on, repeat_series) = 0 END"
)


# Adds repeat_on, the pattern's own day that a time of a repeating task stands for. Moving that time changes
# due_on alone, so the next one can be counted from the day it was moved from: a Monday brought forward to
# the Friday before must not come back on that same Monday. A rule requires it and a one-off has none.
#
# A task that already repeats gets its due_on, the only day it has: right unless that time had been moved.
def upgrade() -> None:
    op.add_column("tasks", sa.Column("repeat_on", sa.Date(), nullable=True))
    op.execute("UPDATE tasks SET repeat_on = due_on WHERE repeat_unit IS NOT NULL")
    op.drop_constraint("tasks_repeat_whole", "tasks", type_="check")
    op.create_check_constraint("tasks_repeat_whole", "tasks", _WHOLE)


# Drops the column, after giving the constraint back the shape that does not name it.
def downgrade() -> None:
    op.drop_constraint("tasks_repeat_whole", "tasks", type_="check")
    op.create_check_constraint("tasks_repeat_whole", "tasks", _WHOLE_BEFORE)
    op.drop_column("tasks", "repeat_on")
