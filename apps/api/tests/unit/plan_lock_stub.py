# What a unit test needs in place of the plan locks: a mocked session has no rows to lock and its queued
# results are for the queries the test is about. The locks themselves are proved against a real Postgres,
# in tests/integration/test_plan_edit_races.py.

from unittest.mock import AsyncMock

from app.repositories import installment_repository, subscription_repository
from app.services import plan_lock_service


# Makes every plan lock a no-op, and the scheduler's locked re-read answer the plans its scan just loaded.
# Call it from an autouse fixture in a file whose tests reach a service that locks a plan.
def stub_plan_locks(monkeypatch) -> None:
    monkeypatch.setattr(plan_lock_service, "lock_plans", AsyncMock())
    monkeypatch.setattr(plan_lock_service, "hold_parents", AsyncMock())
    for repository in (subscription_repository, installment_repository):
        _stub_scan(monkeypatch, repository)


def _stub_scan(monkeypatch, repository) -> None:
    scan = repository.list_active_due
    loaded: list = []

    async def list_active_due(session, cutoff):
        loaded[:] = await scan(session, cutoff)
        return list(loaded)

    async def lock_by_ids(_session, ids):
        return [plan for plan in loaded if plan.id in ids]

    monkeypatch.setattr(repository, "list_active_due", list_active_due)
    monkeypatch.setattr(repository, "lock_by_ids", lock_by_ids)
