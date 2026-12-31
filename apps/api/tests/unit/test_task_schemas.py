from datetime import date
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.models.task import TASK_TITLE_MAX_LENGTH
from app.schemas.task import TaskCreate, TaskDayUpdate, TaskUpdate

# What a task's title and day may be at the request boundary, the same on a save and on an edit: a refusal
# here is a 422, where the table's own CHECK would be a 409 and a NUL a 500.


# The title a save and an edit keep for the same input.
def _kept(title) -> set[str]:
    return {TaskCreate(client_id=uuid4(), title=title).title, TaskUpdate(title=title, due_on=None).title}


class TestTheTitle:
    @pytest.mark.parametrize(
        ("sent", "kept"),
        [
            ("  call  the bank \n", "call  the bank"),
            ("milk\neggs", "milk eggs"),
            ("milk \r\n\r\n\t eggs\rbread", "milk eggs bread"),
            ("milk\u2028eggs\u2029bread\u0085tea", "milk eggs bread tea"),
            (" " + "ñ" * TASK_TITLE_MAX_LENGTH + " ", "ñ" * TASK_TITLE_MAX_LENGTH),
            ("x" * (TASK_TITLE_MAX_LENGTH - 2) + "\r\n\r\ny", "x" * (TASK_TITLE_MAX_LENGTH - 2) + " y"),
        ],
        ids=["trimmed", "a line break", "blank lines and indents", "unicode line breaks", "longest", "longest, measured on one line"],
    )
    def test_it_is_trimmed_and_put_on_one_line(self, sent, kept):
        assert _kept(sent) == {kept}

    @pytest.mark.parametrize(
        "title",
        ["", "   ", " \n\t ", "\u00a0", None, 5, "x" * (TASK_TITLE_MAX_LENGTH + 1), "a\x00b"],
        ids=["empty", "spaces", "newline and tab", "no-break space", "null", "a number", "one too long", "nul"],
    )
    def test_it_refuses_what_the_table_cannot_hold(self, title):
        with pytest.raises(ValidationError):
            TaskCreate(client_id=uuid4(), title=title)
        with pytest.raises(ValidationError):
            TaskUpdate(title=title, due_on=None)


class TestTheDay:
    @pytest.mark.parametrize(("sent", "kept"), [("2020-02-29", date(2020, 2, 29)), ("2090-12-31", date(2090, 12, 31)), (None, None)])
    def test_it_is_any_real_day_or_none(self, sent, kept):
        bodies = [
            TaskCreate(client_id=uuid4(), title="x", due_on=sent),
            TaskUpdate(title="x", due_on=sent),
            TaskDayUpdate(due_on=sent),
        ]
        assert [body.due_on for body in bodies] == [kept] * 3

    @pytest.mark.parametrize(
        "sent", ["2026-02-29", "tomorrow", "2026-07-06T10:30:00", "2026-07-06T00:00:00", 0, 86400, "0", "86400", "2026-7-6", True]
    )
    def test_it_refuses_what_is_not_a_day(self, sent):
        for schema, fields in ((TaskCreate, {"client_id": uuid4(), "title": "x"}), (TaskUpdate, {"title": "x"}), (TaskDayUpdate, {})):
            with pytest.raises(ValidationError):
                schema(**fields, due_on=sent)

    # An edit that forgot the day would otherwise clear it without anybody asking.
    def test_a_save_may_leave_it_out_and_an_edit_may_not(self):
        assert TaskCreate(client_id=uuid4(), title="x").due_on is None
        with pytest.raises(ValidationError):
            TaskUpdate(title="x")
        with pytest.raises(ValidationError):
            TaskDayUpdate()


def test_a_save_needs_a_client_id_that_is_a_uuid():
    with pytest.raises(ValidationError):
        TaskCreate(title="x")
    with pytest.raises(ValidationError):
        TaskCreate(client_id="not-a-uuid", title="x")
