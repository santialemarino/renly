# Base request model with automatic string normalization.
# All request schemas inherit from this to ensure consistent input handling.

import re
from datetime import date as date_type
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, model_validator

from app.domain.currency import SUPPORTED_CURRENCIES, is_supported
from app.domain.reconciliation import SYSTEM_EXPENSE_CATEGORIES, SYSTEM_INCOME_CATEGORIES
from app.models.expense_entry import ExpenseCategory
from app.models.income_entry import IncomeCategory


# Base class for all request bodies. Strips whitespace from all strings.
# Optional string fields are converted to None when empty after stripping.
class RequestBase(BaseModel):
    # Strips every string value; empty optional strings become None.
    @model_validator(mode="before")
    @classmethod
    def clean_strings(cls, values: Any) -> Any:
        if not isinstance(values, dict):
            return values
        for key, value in values.items():
            if not isinstance(value, str):
                continue
            stripped = value.strip()
            field_info = cls.model_fields.get(key)
            if field_info and not field_info.is_required() and not stripped:
                values[key] = None
            else:
                values[key] = stripped
        return values


# Reusable field validator for finance-entry currencies: normalizes the code and rejects
# anything outside the supported registry (app/domain/currency.py — the single source of
# truth). Attach with `field_validator("currency")(validate_supported_currency)`.
def validate_supported_currency(value: str | None) -> str | None:
    if value is None:
        return None
    code = value.upper()
    if not is_supported(code):
        valid = ", ".join(sorted(SUPPORTED_CURRENCIES))
        raise ValueError(f"Unsupported currency '{value}'. Use one of: {valid}.")
    return code


# Reusable before-validator for a plan's Create body (subscription, installment, payment obligation):
# refuses `is_active`, which only the Update body accepts. A new plan always starts active, so dropping
# the field silently would let a client believe it had created an archived plan. Attach with
# `model_validator(mode="before")(reject_is_active_on_create)`.
def reject_is_active_on_create(values: Any) -> Any:
    if isinstance(values, dict) and "is_active" in values:
        raise ValueError("is_active cannot be set on create: a new plan always starts active. Archive it with a PUT afterwards.")
    return values


# Reusable field validator rejecting a reserved, system-generated expense category on a request
# (app/domain/reconciliation.py owns the set). Only a reconciliation writes those values, and it does
# so through the repositories, never through a request schema — so accepting one here would let a user
# author a row that is indistinguishable from a computed true-up. Attach with
# `field_validator("category")(validate_user_pickable_expense_category)`.
def validate_user_pickable_expense_category(value: ExpenseCategory | None) -> ExpenseCategory | None:
    if value is not None and value in SYSTEM_EXPENSE_CATEGORIES:
        valid = ", ".join(sorted(c.value for c in ExpenseCategory if c not in SYSTEM_EXPENSE_CATEGORIES))
        raise ValueError(f"Category '{value.value}' is system-generated and cannot be set directly. Use one of: {valid}.")
    return value


# The income counterpart of validate_user_pickable_expense_category.
def validate_user_pickable_income_category(value: IncomeCategory | None) -> IncomeCategory | None:
    if value is not None and value in SYSTEM_INCOME_CATEGORIES:
        valid = ", ".join(sorted(c.value for c in IncomeCategory if c not in SYSTEM_INCOME_CATEGORIES))
        raise ValueError(f"Category '{value.value}' is system-generated and cannot be set directly. Use one of: {valid}.")
    return value


# Reusable field validator refusing the NUL character, which a Postgres text column cannot hold: the save
# would be a 500 on every retry. Attach with `field_validator("body")(refuse_nul)`.
def refuse_nul(value: str) -> str:
    if "\x00" in value:
        raise ValueError("The text cannot contain a NUL character.")
    return value


_DATE_TEXT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


# Refuses what pydantic would also read as a day but the API does not document: a Unix timestamp, as a number
# or as text (0 is 1970-01-01), and a date with a time.
def _only_date_text(value: Any) -> Any:
    if type(value) is date_type or (isinstance(value, str) and _DATE_TEXT.fullmatch(value)):
        return value
    raise ValueError("Use a date as YYYY-MM-DD.")


# A day in a request body, written YYYY-MM-DD and no other way.
DateText = Annotated[date_type, BeforeValidator(_only_date_text)]
