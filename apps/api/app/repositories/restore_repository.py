# Data access for the restore-from-export flow. Restore is additive, so it inserts, and otherwise only
# reads what a user already holds of an entity that must not be repeated. It reuses the
# model classes from the restore specs to stay generic (like export_repository), keeping the queries in
# the repository layer without one bespoke method per entity.

from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import SQLModel, select


# Every value a user's rows already hold in one column, so a restore can skip the rows it would repeat.
# With to_do_only, only the rows whose done_at is NULL count.
async def list_values_by_user(session: AsyncSession, model: type[SQLModel], field: str, user_id: int, *, to_do_only: bool = False) -> set[Any]:
    stmt = select(getattr(model, field)).where(model.user_id == user_id)
    if to_do_only:
        stmt = stmt.where(model.done_at.is_(None))
    result = await session.execute(stmt)
    return set(result.scalars().all())


# Whether a user has any row at all in one table.
async def exists_for_user(session: AsyncSession, model: type[SQLModel], user_id: int) -> bool:
    result = await session.execute(select(model.user_id).where(model.user_id == user_id).limit(1))
    return result.scalar_one_or_none() is not None


# Bulk-inserts freshly built rows and flushes so surrogate ids are assigned (needed to remap children).
async def bulk_insert(session: AsyncSession, rows: list[SQLModel]) -> None:
    if not rows:
        return
    session.add_all(rows)
    await session.flush()


# Namespace to call repository functions (e.g. restore_repository.bulk_insert).
class RestoreRepository:
    bulk_insert = staticmethod(bulk_insert)
    exists_for_user = staticmethod(exists_for_user)
    list_values_by_user = staticmethod(list_values_by_user)


# Singleton used by services to insert restored rows.
restore_repository = RestoreRepository()
