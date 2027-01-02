"""goal_movements: money set aside for savings goals

Revision ID: 0040_goal_movements
Revises: 0039_goals
Create Date: 2027-01-01

"""

from alembic import op

revision = "0040_goal_movements"
down_revision = "0039_goals"
branch_labels = None
depends_on = None

_GOAL_MOVEMENTS = """
    CREATE TABLE goal_movements (
      id         BIGSERIAL PRIMARY KEY,
      goal_id    BIGINT NOT NULL,
      user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id  UUID NOT NULL,
      amount     NUMERIC(18, 2) NOT NULL,
      moved_on   DATE NOT NULL,
      for_month  DATE,
      source     goal_movement_source NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT goal_movements_goal_owner_fkey FOREIGN KEY (goal_id, user_id) REFERENCES savings_goals(goal_id, user_id) ON DELETE CASCADE,
      CONSTRAINT goal_movements_client_id_once UNIQUE (goal_id, client_id),
      CONSTRAINT goal_movements_once_a_month UNIQUE (goal_id, for_month),
      CONSTRAINT goal_movements_amount_not_zero CHECK (amount <> 0),
      CONSTRAINT goal_movements_closing_takes_out CHECK (source <> 'closing' OR amount < 0),
      CONSTRAINT goal_movements_month_of_monthly CHECK ((for_month IS NOT NULL) = (source = 'monthly')),
      CONSTRAINT goal_movements_month_first_day CHECK (EXTRACT(DAY FROM for_month) = 1)
    )
"""


# Creates the movements of savings goals: money set aside (above 0) or taken out (below 0). What a goal has
# saved is their sum, stored nowhere else.
#
# The foreign key names the goal and its owner together, so a row can never be one person's on another's goal;
# it needs the two to be unique on savings_goals. The request role reads and adds rows and no more: they go
# with their goal. Same statements, same order, as 01_create_tables.sql.
def upgrade() -> None:
    op.execute("CREATE TYPE goal_movement_source AS ENUM ('by_hand', 'monthly', 'shortfall', 'closing')")
    op.execute("ALTER TABLE savings_goals ADD CONSTRAINT savings_goals_goal_owner UNIQUE (goal_id, user_id)")
    op.execute(_GOAL_MOVEMENTS)
    op.execute("CREATE INDEX idx_goal_movements_user_goal ON goal_movements(user_id, goal_id) INCLUDE (amount)")

    # The default privileges give the request role every verb, so the two it must not have are taken back.
    op.execute("GRANT SELECT, INSERT ON goal_movements TO renly_app")
    op.execute("GRANT USAGE, SELECT ON SEQUENCE goal_movements_id_seq TO renly_app")
    op.execute("REVOKE UPDATE, DELETE ON goal_movements FROM renly_app")

    op.execute("ALTER TABLE goal_movements ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE goal_movements FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY goal_movements_user_read ON goal_movements FOR SELECT USING (user_id = app_current_user_id())")
    op.execute("CREATE POLICY goal_movements_user_insert ON goal_movements FOR INSERT WITH CHECK (user_id = app_current_user_id())")


# Drops the movements, and with them what every goal had saved.
def downgrade() -> None:
    op.drop_table("goal_movements")
    op.execute("ALTER TABLE savings_goals DROP CONSTRAINT savings_goals_goal_owner")
    op.execute("DROP TYPE goal_movement_source")
