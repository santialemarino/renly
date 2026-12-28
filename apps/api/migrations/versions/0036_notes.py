"""notes: anything a person writes down

Revision ID: 0036_notes
Revises: 0035_group_dollar_rate
Create Date: 2026-12-28

"""

import sqlalchemy as sa
from alembic import op

revision = "0036_notes"
down_revision = "0035_group_dollar_rate"
branch_labels = None
depends_on = None


# Creates the notes table: free text one person saved, on their list while done_at is NULL.
#
# client_id is minted by the client before it saves, and unique per user, so a save retried after a
# timeout cannot store the note twice. It is unique per USER, never globally: a global key would let one
# account learn that another holds an id.
def upgrade() -> None:
    op.create_table(
        "notes",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("user_id", sa.BigInteger(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("client_id", sa.Uuid(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("done_at", sa.TIMESTAMP(timezone=True), nullable=True),
        sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.text("NOW()")),
        sa.Column("updated_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.text("NOW()")),
        sa.UniqueConstraint("user_id", "client_id", name="notes_client_id_once"),
        sa.CheckConstraint("char_length(body) <= 10000", name="notes_body_length"),
        # At least one character that is not whitespace, which also refuses the empty string.
        sa.CheckConstraint(r"body ~ '\S'", name="notes_body_not_blank"),
    )
    # The list is one user's notes newest first; id breaks a tie so pages never overlap.
    op.create_index("idx_notes_user_created", "notes", ["user_id", sa.text("created_at DESC"), sa.text("id DESC")])

    # Keep updated_at current on UPDATE (the set_updated_at() function ships in the baseline schema).
    op.execute("CREATE TRIGGER trg_notes_updated_at BEFORE UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION set_updated_at()")

    # The default privileges should cover these; granted explicitly as every table before it.
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON notes TO renly_app")
    op.execute("GRANT USAGE, SELECT ON SEQUENCE notes_id_seq TO renly_app")

    # Only the owner reads or writes a note.
    op.execute("ALTER TABLE notes ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE notes FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY notes_user_isolation ON notes USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id())")


# Drops the table and every note in it; its policy, trigger and indexes go with it.
def downgrade() -> None:
    op.drop_table("notes")
