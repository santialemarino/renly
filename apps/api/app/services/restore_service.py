# Restore-from-export: re-import a Renly JSON export (the inverse of GET /me/export). Additive and
# non-destructive — it only inserts, never deletes or overwrites. Rows are inserted in spec order
# (parents first); each child FK is remapped from the exported id to the freshly inserted id, and a row
# whose required parent can't be resolved is skipped. It does NOT dedup (see restore_specs, and its
# exceptions: notes, tasks and goals), so it is not idempotent — re-restoring adds everything again; it targets a
# fresh account. The confirm path re-runs the whole plan server-side — it never trusts client-supplied counts.

import asyncio
import json
import logging
from datetime import UTC, datetime
from datetime import date as date_type
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

from sqlalchemy import ARRAY, Date, DateTime, Enum, Numeric, Uuid
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import SQLModel

from app.domain import InvalidImportFileError
from app.domain.restore_specs import RESTORE_SPECS, SKIPPED_ENTITIES, RestoreSpec
from app.models.user import User
from app.repositories import card_settlement_repository, restore_repository, savings_goal_repository, user_repository
from app.schemas.restore import RestoreEntityStat, RestorePreviewResponse, RestoreResultResponse

logger = logging.getLogger(__name__)

# Rows planned between two yields to the event loop, so a large file does not hold up other requests.
_ROWS_PER_YIELD = 500

ZERO = Decimal(0)

# What a file the database would refuse is answered with.
_UNRESTORABLE_MESSAGE = "The export could not be restored; it may be incomplete or from an incompatible version."


# Parses the upload into the export object: a Renly export is a JSON object with known top-level keys.
# parse_float=Decimal keeps monetary precision (JSON has no fixed scale, so amounts round-trip exact).
def _parse_export(filename: str, content: bytes) -> dict[str, Any]:
    if not filename.lower().endswith(".json"):
        raise InvalidImportFileError("Restore requires a Renly export .json file.")
    try:
        data = json.loads(content.decode("utf-8"), parse_float=Decimal)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise InvalidImportFileError("The file is not valid JSON.") from exc
    if not isinstance(data, dict):
        raise InvalidImportFileError("The file is not a Renly export.")
    known = {"user", *(spec.key for spec in RESTORE_SPECS)}
    if not known.intersection(data):
        raise InvalidImportFileError("The file is not a Renly export.")
    return data


# Rebuilds a model instance from an exported row, coercing JSON scalars to the column types (SQLModel
# table models don't validate on construction) and requiring every non-nullable, defaultless column.
def _build_model(model_cls: type[SQLModel], values: dict[str, Any]) -> SQLModel:
    kwargs: dict[str, Any] = {}
    for column in model_cls.__table__.columns:  # type: ignore[attr-defined]
        name = column.name
        required = not column.nullable and column.default is None and column.server_default is None and not column.primary_key
        if name not in values or values[name] is None:
            if required:
                raise ValueError(f"Missing required field '{name}'.")
            continue
        value = values[name]
        column_type = column.type
        try:
            if isinstance(column_type, Enum) and getattr(column_type, "enum_class", None) is not None:
                enum_cls = column_type.enum_class
                value = value if isinstance(value, enum_cls) else enum_cls(value)
            elif isinstance(column_type, DateTime):
                value = datetime.fromisoformat(value) if isinstance(value, str) else value
                # The export serializes timestamps from timestamptz columns, so they carry a UTC
                # offset, while the models declare a naive datetime (they default to utcnow(), which
                # returns naive UTC). asyncpg binds strictly to the declared type and rejects a
                # tz-aware value for a naive column, which failed every real export on the first
                # entity. Convert to UTC, then drop the tzinfo so the instant is preserved.
                if value.tzinfo is not None and not column_type.timezone:
                    value = value.astimezone(UTC).replace(tzinfo=None)
            elif isinstance(column_type, Date):
                value = date_type.fromisoformat(value) if isinstance(value, str) else value
            elif isinstance(column_type, Numeric):
                value = value if isinstance(value, Decimal) else Decimal(str(value))
            elif isinstance(column_type, ARRAY):
                # Refused here rather than counted as unresolved: a value that is not a flat list
                # cannot even be bound, which would be a 500, and the preview must give the confirm's answer.
                if not isinstance(value, list) or any(isinstance(item, list) for item in value):
                    raise InvalidImportFileError(_UNRESTORABLE_MESSAGE)
            elif isinstance(column_type, Uuid):
                value = value if isinstance(value, UUID) else UUID(value)
        # AttributeError joins the coercion failures because the tz check above dereferences .tzinfo on
        # whatever the file supplied — a JSON number or object for a timestamp column reaches it as an
        # int/Decimal/dict. Without it the row escapes as a 500 from both /restore and its read-only
        # preview, instead of being counted unresolved like every other value the file gets wrong.
        except (AttributeError, ValueError, InvalidOperation) as exc:
            raise ValueError(f"Invalid value for '{name}'.") from exc
        kwargs[name] = value
    return model_cls(**kwargs)


# The old ids of the rows whose other half, one of `rows`, can be rebuilt (see RestoreSpec.other_half).
async def _list_ids_with_half(spec: RestoreSpec, rows: list[Any], user: User) -> set[int]:
    [link] = spec.fks
    whole: set[int] = set()
    for index, raw in enumerate(rows):
        if index % _ROWS_PER_YIELD == 0:
            await asyncio.sleep(0)
        if not isinstance(raw, dict) or not isinstance(raw.get(link.field), int):
            continue
        try:
            _build_model(spec.model, {**raw, "user_id": user.id})
        except ValueError:
            continue
        whole.add(raw[link.field])
    return whole


# The old ids among `parents` whose movements, all of `rows`, can't add up to what they have (see
# RestoreSpec.movements).
async def _list_ids_with_bad_movements(spec: RestoreSpec, rows: list[Any], parents: list[Any], user: User) -> set[int]:
    [link] = spec.fks
    bad: set[int] = set()
    sums: dict[int, Decimal] = {}
    for index, raw in enumerate(rows):
        if index % _ROWS_PER_YIELD == 0:
            await asyncio.sleep(0)
        if not isinstance(raw, dict) or not isinstance(raw.get(link.field), int):
            continue
        parent_id = raw[link.field]
        try:
            amount = _build_model(spec.model, {**raw, "user_id": user.id}).amount
        except ValueError:
            bad.add(parent_id)
            continue
        if not amount.is_finite():
            bad.add(parent_id)
            continue
        sums[parent_id] = sums.get(parent_id, ZERO) + amount
    closed = {raw["id"] for raw in parents if isinstance(raw, dict) and isinstance(raw.get("id"), int) and raw.get("closed_at") is not None}
    return bad | {parent_id for parent_id, total in sums.items() if total < ZERO or (total != ZERO and parent_id in closed)}


# Runs the restore plan for one entity: remap FKs, build models, and (when apply) insert every valid
# row. Mutates id_maps[spec.key] with old-id → new-id so later specs can remap their children. No dedup
# beyond a spec's unique_field, open_series_field and only_when_none — a row whose required parent can't be resolved (or
# whose data is invalid, or that those three say the user already has, or whose old id is not in with_half) is
# counted as unresolved.
async def _restore_entity(
    session: AsyncSession,
    user: User,
    spec: RestoreSpec,
    rows: list[Any],
    id_maps: dict[str, dict[int, int]],
    placeholder: list[int],
    apply: bool,
    with_half: set[int] | None = None,
) -> RestoreEntityStat:
    id_map: dict[int, int] = {}
    to_insert: list[SQLModel] = []
    insert_old_ids: list[int | None] = []
    restore_count = skipped_unresolved = 0
    held: set[Any] = set()
    open_series: set[Any] = set()
    if spec.unique_field is not None and rows:
        held = await restore_repository.list_values_by_user(session, spec.model, spec.unique_field, user.id)
    if spec.open_series_field is not None and rows:
        open_series = await restore_repository.list_values_by_user(session, spec.model, spec.open_series_field, user.id, to_do_only=True)

    if spec.only_when_none and rows and await restore_repository.exists_for_user(session, spec.model, user.id):
        id_maps[spec.key] = id_map
        return RestoreEntityStat(entity=spec.key, restore=0, skipped_unresolved=len(rows))

    for index, raw in enumerate(rows):
        if index % _ROWS_PER_YIELD == 0:
            await asyncio.sleep(0)
        if not isinstance(raw, dict):
            skipped_unresolved += 1
            continue
        old_id = raw.get("id") if spec.has_id else None
        if with_half is not None and not (isinstance(old_id, int) and old_id in with_half):
            skipped_unresolved += 1
            continue
        prepared = dict(raw)
        prepared.pop("id", None)
        # A co-owned row is dropped rather than restored. Nulling its pot would be worse than skipping
        # it: it would hand the restoring user sole ownership of something several people own, and the
        # pot it belonged to is not restorable either. Counted as unresolved, so the preview reports it
        # instead of quietly returning a smaller number than the file contains.
        if spec.private_only and raw.get("pot_id") is not None:
            skipped_unresolved += 1
            continue
        prepared.pop("pot_id", None)
        if spec.has_user_id:
            prepared["user_id"] = user.id
        # Authorship follows the restore: the rows are being entered by this user now, and the id in
        # the file names an account that does not exist in this database.
        if "created_by" in spec.model.model_fields:
            prepared["created_by"] = user.id
        for null_field in spec.null_fields:
            prepared[null_field] = None
        for later in spec.later_columns:
            if later.field not in raw and raw.get(later.when) is not None:
                prepared[later.field] = raw.get(later.source)

        unresolved = False
        for fk in spec.fks:
            old_fk = raw.get(fk.field)
            resolved = None if old_fk is None else id_maps.get(fk.parent, {}).get(old_fk)
            if resolved is None:
                # A required FK that is null in the file, or points at a parent that wasn't restored,
                # can't be rebuilt at all; an optional one is dropped along with anything that only
                # made sense while it pointed somewhere.
                if fk.required:
                    unresolved = True
                    break
                prepared[fk.field] = None
                for dependent in fk.dependents:
                    prepared[dependent] = None
            else:
                prepared[fk.field] = resolved
        if unresolved:
            skipped_unresolved += 1
            continue

        try:
            model = _build_model(spec.model, prepared)
        except ValueError:
            skipped_unresolved += 1
            continue

        unique_value = getattr(model, spec.unique_field) if spec.unique_field is not None else None
        # Only a row still to do takes its series' one open place; a one-off belongs to no series.
        series = getattr(model, spec.open_series_field) if spec.open_series_field is not None and model.done_at is None else None
        if (unique_value is not None and unique_value in held) or (series is not None and series in open_series):
            skipped_unresolved += 1
            continue
        if unique_value is not None:
            held.add(unique_value)
        if series is not None:
            open_series.add(series)

        if with_half is not None:
            # One half completes one row, even when the file repeats an id.
            with_half.discard(old_id)

        restore_count += 1
        to_insert.append(model)
        insert_old_ids.append(old_id)

    if apply and to_insert:
        await restore_repository.bulk_insert(session, to_insert)

    for old_id, model in zip(insert_old_ids, to_insert, strict=True):
        new_id = getattr(model, "id", None) if apply else placeholder[0]
        if not apply:
            placeholder[0] -= 1
        if spec.has_id and old_id is not None and new_id is not None:
            id_map[old_id] = new_id

    id_maps[spec.key] = id_map
    return RestoreEntityStat(entity=spec.key, restore=restore_count, skipped_unresolved=skipped_unresolved)


# Runs the plan across every entity in order. apply=False is a dry run (placeholder ids, no writes).
async def _run(session: AsyncSession, user: User, data: dict[str, Any], apply: bool) -> list[RestoreEntityStat]:
    id_maps: dict[str, dict[int, int]] = {}
    placeholder = [-1]
    stats: list[RestoreEntityStat] = []
    specs = {spec.key: spec for spec in RESTORE_SPECS}
    rows = {key: data[key] if isinstance(data.get(key), list) else [] for key in specs}
    for spec in RESTORE_SPECS:
        half = spec.other_half
        with_half = None if half is None else await _list_ids_with_half(specs[half], rows[half], user)
        if with_half is not None and spec.movements is not None:
            with_half -= await _list_ids_with_bad_movements(specs[spec.movements], rows[spec.movements], rows[spec.key], user)
        stats.append(await _restore_entity(session, user, spec, rows[spec.key], id_maps, placeholder, apply, with_half))
    if apply:
        await card_settlement_repository.clear_same_currency_account_amounts(session, user.id)
        if id_maps["goals"]:
            # In the file they have the places they had, which the account's own goals may be in now.
            await savings_goal_repository.renumber(session, user.id, added_from_id=min(id_maps["goals"].values()))
    return stats


# Builds a dry-run plan for a restore file: per-entity counts of what would be inserted vs skipped.
async def preview_restore(session: AsyncSession, user: User, filename: str, content: bytes) -> RestorePreviewResponse:
    data = _parse_export(filename, content)
    exported_at = data.get("exported_at")
    stats = await _run(session, user, data, apply=False)
    return RestorePreviewResponse(
        recognized=True,
        exported_at=exported_at if isinstance(exported_at, str) else None,
        entities=stats,
        # Reported only where the file actually HELD rows for that section. Presence of the key proves
        # nothing: an export writes every key, so a solo user's file carries `"groups": []` and a
        # key-presence test would tell them thirteen group tables "were not restored" from a backup
        # that never contained a group. The line exists to name what the restore could not carry, and a
        # section with no rows had nothing to carry.
        skipped_entities=[name for name in SKIPPED_ENTITIES if data.get(name)],
    )


# Re-runs the plan server-side and inserts the restorable rows in one transaction. Any database-level
# rejection from a malformed/tampered export rolls the whole transaction back (nothing is written) and
# surfaces as a 400 rather than a 500 — the documented contract for a bad file. DBAPIError is the
# widest wrapper on purpose: _build_model already rejects a value it can coerce (that row is counted
# unresolved instead), so what still reaches the driver is a value only Postgres can refuse — an
# over-length string, a non-numeric int — and asyncpg reports several of those as a plain DataError
# that SQLAlchemy does not map to a more specific class. The trace is logged server-side so a genuine
# infrastructure failure caught by the same net stays diagnosable.
async def confirm_restore(session: AsyncSession, user: User, filename: str, content: bytes) -> RestoreResultResponse:
    data = _parse_export(filename, content)
    # The goals take places among the ones the account has, as every other write of them does.
    await user_repository.lock(session, user.id)
    try:
        stats = await _run(session, user, data, apply=True)
        await session.commit()
    except DBAPIError as exc:
        logger.exception("Restore failed at the database layer", exc_info=exc)
        raise InvalidImportFileError(_UNRESTORABLE_MESSAGE) from exc
    return RestoreResultResponse(
        restored=sum(stat.restore for stat in stats),
        skipped_unresolved=sum(stat.skipped_unresolved for stat in stats),
        entities=stats,
    )
