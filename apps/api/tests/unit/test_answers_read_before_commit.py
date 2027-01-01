"""A write reads everything it answers with BEFORE its commit.

The commit releases the row locks, so a deletion waiting on one of them can remove the row at once: a read
made afterwards fails, or answers with different figures, although the change was saved. This walks the
services and the routers and refuses any read on a session the same path has already committed.
"""

import ast
from pathlib import Path

APP = Path(__file__).resolve().parents[2] / "app"

# The functions that use a session again after committing it, and why none of them loses a saved answer.
_ALLOWED = {
    # The commit only hands the connection back before a slow password check; the work is done after it.
    "api_key_service.verify_api_key",
    "auth_service.register_account",
    # Prices and exchange rates: stored for everyone, and nobody deletes them.
    "asset_price_service.get_or_fetch_price",
    "asset_price_service.lookup_price",
    "exchange_rate_service.fill_recent_gaps",
    # Telling other people, or sending an email, about what was saved. The answer is already built.
    "auto_expense_service.generate_auto_expenses",
    "group_invite_service.create_invite",
    "invite_service.create_invite",
    "invite_service.resend_invite",
    "pot_ownership_service.confirm_event",
    "pot_ownership_service.unconfirm_event",
    # Deletes in several steps, each committed, and answers with nothing.
    "user_account_service.delete_account",
}

Key = tuple[str, str]


def _functions() -> dict[Key, ast.AsyncFunctionDef]:
    return {
        (path.stem, node.name): node
        for folder in ("services", "routers")
        for path in sorted((APP / folder).glob("*.py"))
        for node in ast.parse(path.read_text()).body
        if isinstance(node, ast.AsyncFunctionDef)
    }


# The session an awaited call runs on: `session.get(...)` itself, or the first argument of a function.
def _session_of(call: ast.Call) -> str | None:
    if isinstance(call.func, ast.Attribute) and isinstance(call.func.value, ast.Name) and call.func.value.id.endswith("session"):
        return call.func.value.id
    first = call.args[0] if call.args else None
    return first.id if isinstance(first, ast.Name) and first.id.endswith("session") else None


def _callee(call: ast.Call, module: str) -> Key | None:
    if isinstance(call.func, ast.Name):
        return (module, call.func.id)
    if isinstance(call.func, ast.Attribute) and isinstance(call.func.value, ast.Name):
        return (call.func.value.id, call.func.attr)
    return None


# Walks one function in the order it runs, a branch at a time.
class _Walk:
    def __init__(self, module: str, committing: set[Key]):
        self.module = module
        self.committing = committing
        self.commits = False
        self.late: list[str] = []

    def expression(self, node: ast.AST, committed: set[str]) -> set[str]:
        awaited = [n.value for n in ast.walk(node) if isinstance(n, ast.Await) and isinstance(n.value, ast.Call)]
        for call in sorted(awaited, key=lambda c: (c.end_lineno, c.end_col_offset)):
            session = _session_of(call)
            if session is None:
                continue
            method = call.func.attr if isinstance(call.func, ast.Attribute) else ""
            if method == "commit" or _callee(call, self.module) in self.committing:
                self.commits = True
                committed = committed | {session}
            elif method != "rollback" and session in committed:
                self.late.append(f"line {call.lineno}: {ast.unparse(call)[:80]}")
        return committed

    # Returns the sessions committed when the block ends, or None when it never reaches its end.
    def block(self, statements: list[ast.stmt], committed: set[str] | None) -> set[str] | None:
        for statement in statements:
            if committed is None:
                return None
            if isinstance(statement, ast.If):
                committed = self.expression(statement.test, committed)
                ends = [self.block(statement.body, committed), self.block(statement.orelse, committed)]
                ends = [end for end in ends if end is not None]
                committed = set().union(*ends) if ends else None
            elif isinstance(statement, ast.Try):
                end = self.block([*statement.body, *statement.orelse], committed)
                # A handler may run with the body's commit done or not; the body's own state is the stricter.
                ends = [end, *(self.block(handler.body, committed if end is None else end) for handler in statement.handlers)]
                ends = [end for end in ends if end is not None]
                committed = set().union(*ends) if ends else None
                committed = self.block(statement.finalbody, committed)
            elif isinstance(statement, ast.For | ast.AsyncFor | ast.While | ast.With | ast.AsyncWith):
                head = [statement.iter] if isinstance(statement, ast.For | ast.AsyncFor) else []
                head += [statement.test] if isinstance(statement, ast.While) else []
                head += [item.context_expr for item in getattr(statement, "items", [])]
                for node in head:
                    committed = self.expression(node, committed)
                end = self.block(statement.body, committed)
                committed = committed if end is None else committed | end
            elif not isinstance(statement, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
                committed = self.expression(statement, committed)
                if isinstance(statement, ast.Return | ast.Raise | ast.Continue | ast.Break):
                    return None
        return committed


def _late_reads(functions: dict[Key, ast.AsyncFunctionDef]) -> dict[str, list[str]]:
    committing: set[Key] = set()
    while True:
        walks = {}
        for key, node in functions.items():
            walks[key] = _Walk(key[0], committing)
            walks[key].block(node.body, set())
        found = {key for key, walk in walks.items() if walk.commits}
        if found == committing:
            return {".".join(key): walk.late for key, walk in walks.items() if walk.late}
        committing = found


def test_no_write_reads_its_answer_after_its_commit():
    late = _late_reads(_functions())
    unexpected = {name: reads for name, reads in late.items() if name not in _ALLOWED}
    assert not unexpected, f"Read what the answer needs before the commit: {unexpected}"
    assert _ALLOWED <= set(late), "an exception that no longer applies: remove it"
