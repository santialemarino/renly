"""goals: what a person wants to reach, and what saving for it adds

Revision ID: 0039_goals
Revises: 0038_task_repeat_on
Create Date: 2027-01-01

"""

from alembic import op

revision = "0039_goals"
down_revision = "0038_task_repeat_on"
branch_labels = None
depends_on = None

_GOALS = r"""
    CREATE TABLE goals (
      id         BIGSERIAL PRIMARY KEY,
      user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id  UUID NOT NULL,
      name       TEXT NOT NULL,
      due_on     DATE,
      target     NUMERIC(18, 2),
      currency   VARCHAR(3),
      unit       TEXT,
      closed_at  TIMESTAMPTZ,
      closed_as  goal_closed_as,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT goals_client_id_once UNIQUE (user_id, client_id),
      CONSTRAINT goals_name_length CHECK (char_length(name) <= 255),
      CONSTRAINT goals_name_not_blank CHECK (name ~ '\S'),
      CONSTRAINT goals_target_positive CHECK (target > 0),
      CONSTRAINT goals_unit_length CHECK (char_length(unit) <= 50),
      CONSTRAINT goals_unit_not_blank CHECK (unit ~ '\S'),
      CONSTRAINT goals_money_or_unit CHECK (currency IS NULL OR unit IS NULL),
      CONSTRAINT goals_closed_whole CHECK ((closed_at IS NULL) = (closed_as IS NULL))
    )
"""

_SAVINGS_GOALS = """
    CREATE TABLE savings_goals (
      goal_id           BIGINT PRIMARY KEY REFERENCES goals(id) ON DELETE CASCADE,
      user_id           BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      group_key         goal_group NOT NULL,
      position          INTEGER NOT NULL,
      kind              savings_goal_kind NOT NULL,
      rule              savings_goal_rule NOT NULL,
      rule_amount       NUMERIC(18, 2),
      rule_percent      NUMERIC(5, 2),
      every_months      SMALLINT,
      months            SMALLINT[],
      starts_on         DATE,
      paused_at         TIMESTAMPTZ,
      shortfall_percent NUMERIC(5, 2),
      CONSTRAINT savings_goals_one_per_place UNIQUE (user_id, group_key, position) DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT savings_goals_position_range CHECK (position >= 0),
      CONSTRAINT savings_goals_amount_fixed CHECK ((rule_amount IS NOT NULL) = (rule = 'fixed')),
      CONSTRAINT savings_goals_percent_share CHECK ((rule_percent IS NOT NULL) = (rule IN ('income_percent', 'left_percent'))),
      CONSTRAINT savings_goals_schedule_whole CHECK (
        CASE WHEN rule = 'none'
          THEN num_nonnulls(every_months, months, starts_on) = 0
          ELSE num_nonnulls(every_months, months) = 1
        END
      ),
      CONSTRAINT savings_goals_every_counted_from CHECK (every_months = 1 OR starts_on IS NOT NULL),
      CONSTRAINT savings_goals_amount_positive CHECK (rule_amount > 0),
      CONSTRAINT savings_goals_percent_range CHECK (rule_percent > 0 AND rule_percent <= 100),
      CONSTRAINT savings_goals_shortfall_percent_range CHECK (shortfall_percent > 0 AND shortfall_percent <= 100),
      CONSTRAINT savings_goals_every_months_range CHECK (every_months BETWEEN 1 AND 12),
      CONSTRAINT savings_goals_months_valid CHECK (
        cardinality(months) >= 1 AND array_ndims(months) = 1
        AND months <@ ARRAY[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]::SMALLINT[]
        AND cardinality(months) = (1 = ANY(months))::INT + (2 = ANY(months))::INT + (3 = ANY(months))::INT
          + (4 = ANY(months))::INT + (5 = ANY(months))::INT + (6 = ANY(months))::INT + (7 = ANY(months))::INT
          + (8 = ANY(months))::INT + (9 = ANY(months))::INT + (10 = ANY(months))::INT + (11 = ANY(months))::INT
          + (12 = ANY(months))::INT
      )
    )
"""

_GOAL_GROUP_SETTINGS = r"""
    CREATE TABLE goal_group_settings (
      user_id   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      group_key goal_group NOT NULL,
      name      TEXT,
      position  SMALLINT NOT NULL,
      fill      goal_group_fill NOT NULL DEFAULT 'order',
      PRIMARY KEY (user_id, group_key),
      CONSTRAINT goal_group_settings_one_per_place UNIQUE (user_id, position) DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT goal_group_settings_position_range CHECK (position BETWEEN 0 AND 2),
      CONSTRAINT goal_group_settings_name_length CHECK (char_length(name) <= 60),
      CONSTRAINT goal_group_settings_name_not_blank CHECK (name ~ '\S')
    )
"""

_FUNCTION = """
CREATE OR REPLACE FUNCTION app_savings_goal_fits_goal() RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
  AS $$
    DECLARE
      v_goal_id BIGINT;
    BEGIN
      IF TG_TABLE_NAME = 'goals' THEN
        v_goal_id := NEW.id;
      ELSE
        v_goal_id := NEW.goal_id;
      END IF;
      IF EXISTS (
        SELECT 1 FROM savings_goals s LEFT JOIN goals g ON g.id = s.goal_id
        WHERE s.goal_id = v_goal_id
          AND (
            g.user_id IS DISTINCT FROM s.user_id
            OR g.currency IS NULL
            OR (s.rule = 'by_date' AND (g.target IS NULL OR g.due_on IS NULL))
            OR (s.kind = 'lasting' AND g.due_on IS NOT NULL)
          )
      ) THEN
        RAISE EXCEPTION 'savings goal % does not fit its goal', v_goal_id
          USING ERRCODE = 'check_violation', CONSTRAINT = 'savings_goals_fit_goal';
      END IF;
      RETURN NULL;
    END
  $$
"""

_TABLES = ("goals", "savings_goals", "goal_group_settings")


# Creates the three tables of savings goals.
#
#   * goals: a name, and optionally a day, a target and what the target is in. Money has a currency; any
#     other number may have a unit, never both. Closed when closed_at is set, and closed_as says how.
#   * savings_goals: what saving for a goal adds, one row per goal. Its CHECKs give each rule the values it
#     needs and no other. No two goals of a group share a place, which is checked at the commit so that
#     they can swap. It has no updated_at: goals.updated_at is the version of the two rows together.
#   * goal_group_settings: the name, place and fill of a group, only for the ones a person changed.
#
# What a savings goal needs of its goal is in another table, so app_savings_goal_fits_goal checks it, also at
# the commit, whichever of the two rows changes. Same statements, same order, as 01_create_tables.sql.
def upgrade() -> None:
    op.execute("CREATE TYPE goal_closed_as AS ENUM ('done', 'cancelled')")
    op.execute("CREATE TYPE goal_group AS ENUM ('protected', 'important', 'room')")
    op.execute("CREATE TYPE goal_group_fill AS ENUM ('order', 'even')")
    op.execute("CREATE TYPE savings_goal_kind AS ENUM ('ending', 'lasting')")
    op.execute("CREATE TYPE savings_goal_rule AS ENUM ('fixed', 'income_percent', 'left_percent', 'by_date', 'none')")
    op.execute(_GOALS)
    op.execute(_SAVINGS_GOALS)
    op.execute(_GOAL_GROUP_SETTINGS)

    # Keep updated_at current on UPDATE (the set_updated_at() function ships in the baseline schema).
    op.execute("CREATE TRIGGER trg_goals_updated_at BEFORE UPDATE ON goals FOR EACH ROW EXECUTE FUNCTION set_updated_at()")

    # The default privileges should cover these; granted explicitly as every table before them.
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON goals, savings_goals, goal_group_settings TO renly_app")
    op.execute("GRANT USAGE, SELECT ON SEQUENCE goals_id_seq TO renly_app")

    # Only the owner reads or writes them.
    for table in _TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY {table}_user_isolation ON {table} USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id())"
        )

    op.execute(_FUNCTION)
    op.execute(
        "CREATE CONSTRAINT TRIGGER trg_savings_goals_fit_goal AFTER INSERT OR UPDATE OF goal_id, user_id, kind, rule ON savings_goals"
        " DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app_savings_goal_fits_goal()"
    )
    op.execute(
        "CREATE CONSTRAINT TRIGGER trg_goals_fit_savings_goal AFTER UPDATE OF user_id, due_on, target, currency ON goals"
        " DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app_savings_goal_fits_goal()"
    )


# Drops the three tables and every goal in them, then the function and the types.
def downgrade() -> None:
    op.drop_table("goal_group_settings")
    op.drop_table("savings_goals")
    op.drop_table("goals")
    op.execute("DROP FUNCTION app_savings_goal_fits_goal()")
    for name in ("savings_goal_rule", "savings_goal_kind", "goal_group_fill", "goal_group", "goal_closed_as"):
        op.execute(f"DROP TYPE {name}")
