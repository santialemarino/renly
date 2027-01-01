# The rule that stops an edit from overwriting a change its author never saw.

from datetime import UTC, datetime

from app.domain.errors import EditConflictError


# A timestamp with no offset is UTC: that is how the models stamp a row, and how the API returns one it
# has just created.
def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


# Raises EditConflictError when the row is no longer the version the edit started from. `expected` is the
# `updated_at` the client read; None means it did not say, which is what a partial change that decides
# nothing from the other fields (archiving, one new amount) sends. Equality rather than "newer than":
# the database stamps a row with the moment its transaction STARTED, so a change that lands later can carry
# an earlier time. Call it with the row already locked, or the answer can go out of date before the write.
def ensure_not_edited_since(updated_at: datetime, expected: datetime | None) -> None:
    if expected is not None and _as_utc(updated_at) != _as_utc(expected):
        raise EditConflictError()
