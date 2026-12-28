from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.models.note import NOTE_BODY_MAX_LENGTH
from app.schemas.note import NoteCreate, NoteUpdate

# What a note's text may be at the request boundary, the same on a save and on an edit: a refusal here is a
# 422, where the table's own CHECK would be a 409 and a NUL a 500.


# The text a save and an edit keep for the same input.
def _kept(body) -> set[str]:
    return {NoteCreate(client_id=uuid4(), body=body).body, NoteUpdate(body=body).body}


class TestTheText:
    @pytest.mark.parametrize(
        ("sent", "kept"),
        [
            ("  milk \n", "milk"),
            ("milk\n\n  eggs\r\n\tbread", "milk\n\n  eggs\r\n\tbread"),
            (" " + "ñ" * NOTE_BODY_MAX_LENGTH + " ", "ñ" * NOTE_BODY_MAX_LENGTH),
        ],
        ids=["trimmed", "inner line breaks", "longest, measured once trimmed"],
    )
    def test_it_is_trimmed_around_and_kept_inside(self, sent, kept):
        assert _kept(sent) == {kept}

    @pytest.mark.parametrize(
        "body",
        ["", "   ", " \n\t ", "\u00a0", None, "x" * (NOTE_BODY_MAX_LENGTH + 1), "a\x00b"],
        ids=["empty", "spaces", "newline and tab", "no-break space", "null", "one too long", "nul"],
    )
    def test_it_refuses_what_the_table_cannot_hold(self, body):
        with pytest.raises(ValidationError):
            NoteCreate(client_id=uuid4(), body=body)
        with pytest.raises(ValidationError):
            NoteUpdate(body=body)


def test_a_save_needs_a_client_id_that_is_a_uuid():
    with pytest.raises(ValidationError):
        NoteCreate(body="x")
    with pytest.raises(ValidationError):
        NoteCreate(client_id="not-a-uuid", body="x")
