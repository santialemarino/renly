"""tasks: what a person has to do, once or repeating

Revision ID: 0037_tasks
Revises: 0036_notes
Create Date: 2026-12-31

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0037_tasks"
down_revision = "0036_notes"
branch_labels = None
depends_on = None


# Creates the tasks table: a title, an optional day, and to do while done_at is NULL.
#
# A repeating task is one row per time, and every time of it carries the same repeat_series. Doing one
# creates the next, and a unique index lets a series have one task to do per user, so neither a task done
# twice at once nor a restored backup can leave two. follows_client_id names the task each one came from.
# It is not a foreign key: a restored backup gives every row a new id, and the client_id it names survives.
#
# The repeat columns are all NULL on a one-off. With a repeat_unit, the CHECKs require every column the
# rule needs, so nothing that reads one has to guess a default:
#   * always repeat_every, repeat_from, repeat_anchor, repeat_series and due_on;
#   * repeat_weekdays exactly when it is weekly and counted from the planned day;
#   * repeat_month_by exactly when it is monthly ('day' only, when counted from the day it was done);
#   * repeat_times and repeat_remaining together or not at all, and never beside repeat_until; none of the
#     three means it never ends.
def upgrade() -> None:
    op.execute("CREATE TYPE task_repeat_unit AS ENUM ('day', 'week', 'month', 'year')")
    op.execute("CREATE TYPE task_repeat_month_by AS ENUM ('day', 'weekday')")
    op.execute("CREATE TYPE task_repeat_from AS ENUM ('due', 'done')")
    op.create_table(
        "tasks",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("user_id", sa.BigInteger(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("client_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("due_on", sa.Date(), nullable=True),
        sa.Column("done_at", sa.TIMESTAMP(timezone=True), nullable=True),
        sa.Column("repeat_unit", postgresql.ENUM(name="task_repeat_unit", create_type=False), nullable=True),
        sa.Column("repeat_every", sa.SmallInteger(), nullable=True),
        sa.Column("repeat_weekdays", postgresql.ARRAY(sa.SmallInteger()), nullable=True),
        sa.Column("repeat_month_by", postgresql.ENUM(name="task_repeat_month_by", create_type=False), nullable=True),
        sa.Column("repeat_from", postgresql.ENUM(name="task_repeat_from", create_type=False), nullable=True),
        sa.Column("repeat_anchor", sa.Date(), nullable=True),
        sa.Column("repeat_until", sa.Date(), nullable=True),
        sa.Column("repeat_times", sa.Integer(), nullable=True),
        sa.Column("repeat_remaining", sa.Integer(), nullable=True),
        sa.Column("repeat_series", sa.Uuid(), nullable=True),
        sa.Column("follows_client_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.text("NOW()")),
        sa.Column("updated_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.text("NOW()")),
        sa.UniqueConstraint("user_id", "client_id", name="tasks_client_id_once"),
        sa.CheckConstraint("char_length(title) <= 500", name="tasks_title_length"),
        # At least one character that is not whitespace, which also refuses the empty string.
        sa.CheckConstraint(r"title ~ '\S'", name="tasks_title_not_blank"),
        sa.CheckConstraint(
            "CASE WHEN repeat_unit IS NULL "
            "THEN num_nonnulls(repeat_every, repeat_weekdays, repeat_month_by, repeat_from, repeat_anchor, "
            "repeat_until, repeat_times, repeat_remaining, repeat_series) = 0 "
            "ELSE num_nulls(repeat_every, repeat_from, repeat_anchor, repeat_series) = 0 END",
            name="tasks_repeat_whole",
        ),
        sa.CheckConstraint("repeat_unit IS NULL OR due_on IS NOT NULL", name="tasks_repeat_has_day"),
        sa.CheckConstraint("repeat_every BETWEEN 1 AND 999", name="tasks_repeat_every_range"),
        sa.CheckConstraint(
            "(repeat_weekdays IS NOT NULL) = (repeat_unit = 'week' AND repeat_from = 'due')",
            name="tasks_repeat_weekdays_weekly",
        ),
        # One flat list, not empty, of days 1 to 7: it is as long as the number of different days in it.
        sa.CheckConstraint(
            "cardinality(repeat_weekdays) >= 1 AND array_ndims(repeat_weekdays) = 1 "
            "AND repeat_weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[] "
            "AND cardinality(repeat_weekdays) = (1 = ANY(repeat_weekdays))::INT + (2 = ANY(repeat_weekdays))::INT "
            "+ (3 = ANY(repeat_weekdays))::INT + (4 = ANY(repeat_weekdays))::INT + (5 = ANY(repeat_weekdays))::INT "
            "+ (6 = ANY(repeat_weekdays))::INT + (7 = ANY(repeat_weekdays))::INT",
            name="tasks_repeat_weekdays_valid",
        ),
        sa.CheckConstraint("(repeat_month_by IS NOT NULL) = (repeat_unit = 'month')", name="tasks_repeat_month_by_monthly"),
        sa.CheckConstraint("NOT (repeat_from = 'done' AND repeat_month_by = 'weekday')", name="tasks_repeat_done_by_day"),
        sa.CheckConstraint("repeat_until IS NULL OR repeat_remaining IS NULL", name="tasks_repeat_one_end"),
        sa.CheckConstraint("(repeat_times IS NULL) = (repeat_remaining IS NULL)", name="tasks_repeat_times_paired"),
        sa.CheckConstraint("repeat_times BETWEEN 1 AND 999", name="tasks_repeat_times_range"),
        sa.CheckConstraint("repeat_remaining BETWEEN 1 AND repeat_times", name="tasks_repeat_remaining_range"),
    )
    # The two lists, each in its own order; id breaks a tie so pages never overlap.
    op.create_index(
        "idx_tasks_user_to_do", "tasks", ["user_id", "due_on", "created_at", "id"], postgresql_where=sa.text("done_at IS NULL")
    )
    op.create_index(
        "idx_tasks_user_done",
        "tasks",
        ["user_id", sa.text("done_at DESC"), sa.text("id DESC")],
        postgresql_where=sa.text("done_at IS NOT NULL"),
    )
    # A series has at most one task to do; any number of its done ones are kept.
    op.create_index(
        "tasks_one_to_do_per_series", "tasks", ["user_id", "repeat_series"], unique=True, postgresql_where=sa.text("done_at IS NULL")
    )

    # Keep updated_at current on UPDATE (the set_updated_at() function ships in the baseline schema).
    op.execute("CREATE TRIGGER trg_tasks_updated_at BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION set_updated_at()")

    # The default privileges should cover these; granted explicitly as every table before it.
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON tasks TO renly_app")
    op.execute("GRANT USAGE, SELECT ON SEQUENCE tasks_id_seq TO renly_app")

    # Only the owner reads or writes a task.
    op.execute("ALTER TABLE tasks ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE tasks FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY tasks_user_isolation ON tasks USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id())")


# Drops the table and every task in it, then its three types; its policy, trigger and indexes go with it.
def downgrade() -> None:
    op.drop_table("tasks")
    op.execute("DROP TYPE task_repeat_from")
    op.execute("DROP TYPE task_repeat_month_by")
    op.execute("DROP TYPE task_repeat_unit")
