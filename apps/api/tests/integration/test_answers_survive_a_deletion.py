"""A write answers with what it saved, even when the rows are deleted the moment it commits.

The commit releases the row locks, so a deletion that was waiting on one runs at once. Each write here
commits for real and then loses its person, and everything they had, before the service can go on. Its
answer must still be exactly what a read made between the two returned: `updated_at` as the trigger set it,
figures as the database stores them, balances as they add up.

The group and pot writes have the same test in test_group_dollar_rate.py.
"""

import os
from datetime import date
from decimal import Decimal

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker

from app.db import set_session_user
from app.domain.notification import EmailCadence
from app.models.investment import Currency
from app.models.notification import NotificationChannel, NotificationEvent
from app.repositories import snapshot_repository, user_repository
from app.services import (
    account_reconciliation_service,
    account_service,
    card_reconciliation_service,
    collection_service,
    credit_card_service,
    expense_service,
    income_service,
    installment_service,
    investment_service,
    notification_service,
    payment_obligation_service,
    settings_service,
    subscription_service,
    transfer_service,
    user_account_service,
    web_push,
)

APP_URL = os.getenv("RLS_TEST_DATABASE_URL")
ADMIN_URL = os.getenv("RLS_TEST_ADMIN_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not APP_URL or not ADMIN_URL,
    reason="set RLS_TEST_DATABASE_URL + RLS_TEST_ADMIN_DATABASE_URL (a real Postgres with the RLS schema) to run these",
)

# Every seeded row carries this id, the person included. The second account is OTHER.
ID = -7001
OTHER = -7002
SHARED = -7003

_DAY = date(2026, 3, 10)
_D = f"'{_DAY}'"

# What the person has. Money reaches the account and the card, so their balances are not the ones an empty
# account or card answers with; the pot is theirs alone, and its account and investment are read through it.
_SEED = [
    f"INSERT INTO users (id, name, email, password_hash) VALUES ({ID}, 'Ana', 'answers@test.local', 'h')",
    f'INSERT INTO user_settings (user_id, settings) VALUES ({ID}, \'{{"primary_currency": "USD"}}\')',
    f"INSERT INTO groups (id, name, kind, created_by) VALUES ({ID}, 'Answers', 'household', {ID})",
    f"INSERT INTO group_members (id, group_id, user_id, display_name, role) VALUES ({ID}, {ID}, {ID}, 'Ana', 'admin')",
    f"INSERT INTO group_money_settings (group_id) VALUES ({ID})",
    f"INSERT INTO pots (id, group_id, name, base_currency, visibility) VALUES ({ID}, {ID}, 'House', 'USD', 'members')",
    f"INSERT INTO pot_member_permissions (pot_id, member_id, can_view, can_write) VALUES ({ID}, {ID}, TRUE, TRUE)",
    f"INSERT INTO pot_ownership_events (pot_id, type, date, member_id, units, unit_price) VALUES ({ID}, 'opening', '2026-01-01', {ID}, 100, 1)",
    "INSERT INTO accounts (id, user_id, pot_id, created_by, name, type, currency, opening_balance, opening_date) VALUES"
    f" ({ID}, {ID}, NULL, {ID}, 'Bank', 'bank', 'USD', 1000, '2026-01-01'),"
    f" ({OTHER}, {ID}, NULL, {ID}, 'Cash', 'cash', 'USD', 0, '2026-01-01'),"
    f" ({SHARED}, NULL, {ID}, {ID}, 'Ours', 'bank', 'USD', 500, '2026-01-01')",
    f"INSERT INTO credit_cards (id, user_id, name, closing_day, due_day, currency) VALUES ({ID}, {ID}, 'Visa', 25, 5, 'USD')",
    "INSERT INTO investments (id, user_id, pot_id, created_by, name, category, base_currency) VALUES"
    f" ({ID}, {ID}, NULL, {ID}, 'Fund', 'stocks', 'USD'), ({SHARED}, NULL, {ID}, {ID}, 'Our fund', 'stocks', 'USD')",
    f"INSERT INTO investment_snapshots (investment_id, user_id, date, value, currency) VALUES ({ID}, {ID}, {_D}, 10, 'USD')",
    f"INSERT INTO transactions (id, investment_id, user_id, date, amount, currency, type) VALUES ({ID}, {ID}, {ID}, {_D}, 10, 'USD', 'deposit')",
    f"INSERT INTO investment_collections (id, user_id, name) VALUES ({ID}, {ID}, 'Long term')",
    f"INSERT INTO investment_collection_members (collection_id, investment_id) VALUES ({ID}, {ID})",
    "INSERT INTO transfers (id, user_id, from_account_id, to_account_id, date, from_amount, to_amount)"
    f" VALUES ({ID}, {ID}, {ID}, {OTHER}, {_D}, 5, 5)",
    f"INSERT INTO expense_entries (id, user_id, date, amount, currency, payment_method, credit_card_id)"
    f" VALUES ({ID}, {ID}, {_D}, 70, 'USD', 'credit_card', {ID})",
    f"INSERT INTO income_entries (id, user_id, date, amount, currency, account_id) VALUES ({ID}, {ID}, {_D}, 300, 'USD', {ID})",
    "INSERT INTO installments (id, user_id, name, total_amount, installment_amount, currency, installments_count, start_date)"
    f" VALUES ({ID}, {ID}, 'Laptop', 1200, 100, 'USD', 12, {_D})",
    "INSERT INTO payment_obligations (id, user_id, name, amount, currency, next_due_date, anchor_day, recurrence)"
    f" VALUES ({ID}, {ID}, 'Rent', 400, 'USD', {_D}, 10, 'monthly')",
    "INSERT INTO subscriptions (id, user_id, name, amount, currency, billing_cycle, next_billing_date, anchor_day)"
    f" VALUES ({ID}, {ID}, 'Music', 9, 'USD', 'monthly', {_D}, 10)",
    f"INSERT INTO notifications (id, user_id, event) VALUES ({ID}, {ID}, 'member_joined'), ({OTHER}, {ID}, 'member_joined')",
    f"INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ({ID}, 'https://a', 'k', 'a'), ({ID}, 'https://b', 'k', 'a')",
]
_CLEANUP = [
    f"DELETE FROM accounts WHERE pot_id = {ID}",
    f"DELETE FROM investments WHERE pot_id = {ID}",
    f"DELETE FROM groups WHERE id = {ID}",
    f"DELETE FROM users WHERE id = {ID}",
]


async def _account(s: AsyncSession, u):
    return (await account_service.to_responses(s, [await account_service.get_account(s, ID, u)], u))[0]


async def _card(s: AsyncSession, u):
    return (await credit_card_service.to_responses(s, [await credit_card_service.get_card(s, ID, u)], u))[0]


def _investment(investment_id: int):
    async def read(s: AsyncSession, u):
        return await investment_service.build_response(s, await investment_service.get_investment(s, investment_id, u))

    return read


def _reconciliation(account_id: int):
    async def read(s: AsyncSession, u):
        account = await account_service.get_account_in_scope(s, account_id, u)
        page = await account_reconciliation_service.list_reconciliations(s, account.id, u)
        return next(iter(page.items), None)

    return read


async def _card_reconciliation(s: AsyncSession, u):
    rec_id = (await s.execute(text(f"SELECT id FROM card_reconciliations WHERE card_id = {ID}"))).scalar_one_or_none()
    return None if rec_id is None else await card_reconciliation_service.get_reconciliation(s, ID, rec_id, u)


async def _newest_transfer(s: AsyncSession, u):
    transfer_id = (await s.execute(text(f"SELECT id FROM transfers WHERE user_id = {ID} ORDER BY created_at DESC LIMIT 1"))).scalar_one()
    return await transfer_service.get_transfer_response(s, transfer_id, u)


async def _unread(s: AsyncSession, u) -> int:
    return (await notification_service.get_feed(s, u)).unread


def _reconcile(account_id: int):
    return lambda s, u: account_reconciliation_service.create_or_replace(s, account_id, u, as_of_date=_DAY, statement_balance=Decimal("1234.5"))


# The write, the read its answer must equal, and the part of the answer to compare when it holds more.
_WRITES = {
    "edit an account": (lambda s, u: account_service.update_account(s, ID, u, name="New", opening_balance=Decimal("7.5")), _account),
    "archive an account": (lambda s, u: account_service.archive_account(s, ID, u), _account),
    "unarchive an account": (lambda s, u: account_service.unarchive_account(s, ID, u), _account),
    "edit a card": (lambda s, u: credit_card_service.update_card(s, ID, u, name="New", monthly_payment=Decimal("7.5")), _card),
    "archive a card": (lambda s, u: credit_card_service.archive_card(s, ID, u), _card),
    "unarchive a card": (lambda s, u: credit_card_service.unarchive_card(s, ID, u), _card),
    "edit an investment": (lambda s, u: investment_service.update_investment(s, ID, u, name="New"), _investment(ID)),
    "edit a pot's investment": (lambda s, u: investment_service.update_investment(s, SHARED, u, name="New"), _investment(SHARED)),
    "value an investment again": (
        lambda s, u: investment_service.upsert_snapshot(s, ID, u, snapshot_date=_DAY, value=Decimal("12.5"), currency=Currency.USD),
        lambda s, u: snapshot_repository.get_by_investment_and_date(s, ID, _DAY),
    ),
    "edit a transaction": (
        lambda s, u: investment_service.update_transaction(s, ID, ID, u, amount=Decimal("12.5")),
        lambda s, u: investment_service.get_transaction(s, ID, ID, u),
    ),
    "add a transfer": (
        lambda s, u: transfer_service.create_transfer(s, u, from_account_id=ID, to_account_id=OTHER, date=_DAY, from_amount=Decimal("12.5")),
        _newest_transfer,
    ),
    "edit a transfer": (
        lambda s, u: transfer_service.update_transfer(s, ID, u, from_amount=Decimal("12.5")),
        lambda s, u: transfer_service.get_transfer_response(s, ID, u),
    ),
    "reconcile an account": (_reconcile(ID), _reconciliation(ID)),
    "reconcile a pot's account": (_reconcile(SHARED), _reconciliation(SHARED)),
    "reconcile a card": (
        lambda s, u: card_reconciliation_service.create_or_replace(
            s, ID, u, currency="USD", period_start=date(2026, 2, 26), period_end=date(2026, 3, 25), statement_balance=Decimal("72.5")
        ),
        _card_reconciliation,
    ),
    "edit a collection": (
        lambda s, u: collection_service.update_collection(s, ID, u, name="New", target_percentage=Decimal("12.5")),
        lambda s, u: collection_service.get_collection(s, ID, u),
    ),
    "edit an expense": (
        lambda s, u: expense_service.update_expense(s, ID, u, amount=Decimal("12.5")),
        lambda s, u: expense_service.get_expense(s, ID, u),
        lambda answer: answer[0],
    ),
    "edit an income": (
        lambda s, u: income_service.update_income(s, ID, u, amount=Decimal("12.5")),
        lambda s, u: income_service.get_income(s, ID, u),
    ),
    "edit an installment plan": (
        lambda s, u: installment_service.update_installment(s, ID, u, name="New"),
        lambda s, u: installment_service.get_installment(s, ID, u),
    ),
    "edit an obligation": (
        lambda s, u: payment_obligation_service.update_obligation(s, ID, u, amount=Decimal("12.5")),
        lambda s, u: payment_obligation_service.get_obligation(s, ID, u),
    ),
    "edit a subscription": (
        lambda s, u: subscription_service.update_subscription(s, ID, u, amount=Decimal("12.5")),
        lambda s, u: subscription_service.get_subscription(s, ID, u),
    ),
    "change the settings": (
        lambda s, u: settings_service.update_settings(s, u, primary_currency="ARS", income_expense_ratio_healthy=Decimal("1.5")),
        settings_service.get_settings,
    ),
    "rename the person": (
        lambda s, u: user_account_service.update_profile(s, u, "New", rename_group_seats=True),
        lambda s, u: user_repository.get_by_id(s, ID),
        lambda answer: answer[0],
    ),
    "read a notification": (lambda s, u: notification_service.mark_read(s, ID, u), _unread, lambda answer: answer.unread),
    "switch a notification off": (
        lambda s, u: notification_service.set_preference(
            s, u, event=NotificationEvent.member_joined, channel=NotificationChannel.in_app, enabled=False
        ),
        notification_service.get_preferences,
    ),
    "ask for one email a day": (
        lambda s, u: notification_service.set_email_cadence(s, u, cadence=EmailCadence.daily),
        notification_service.get_preferences,
    ),
    "turn push on": (
        lambda s, u: notification_service.subscribe_push(s, u, endpoint="https://c", p256dh="k", auth="a"),
        notification_service.get_preferences,
    ),
    "turn push off": (lambda s, u: notification_service.unsubscribe_push(s, u, endpoint="https://a"), notification_service.get_preferences),
}


# What has to be true before a write for it to change anything.
_BEFORE = {
    "unarchive an account": [f"UPDATE accounts SET is_active = FALSE WHERE id = {ID}"],
    "unarchive a card": [f"UPDATE credit_cards SET is_active = FALSE WHERE id = {ID}"],
}


@pytest_asyncio.fixture
async def sessions():
    engines = {"app": create_async_engine(APP_URL), "admin": create_async_engine(ADMIN_URL)}
    made = {key: sessionmaker(engine, class_=AsyncSession, expire_on_commit=False) for key, engine in engines.items()}

    async def run(statements):
        async with made["admin"]() as s:
            for statement in statements:
                await s.execute(text(statement))
            await s.commit()

    await run([*_CLEANUP, *_SEED])
    yield made, run
    await run(_CLEANUP)
    for engine in engines.values():
        await engine.dispose()


# Values to compare, so two reads of the same row are equal whatever objects carry them.
def _plain(value):
    if isinstance(value, tuple):
        return tuple(_plain(part) for part in value)
    return value.model_dump() if hasattr(value, "model_dump") else value


@pytest.mark.asyncio
@pytest.mark.parametrize("name", _WRITES)
async def test_a_write_answers_with_what_it_saved(sessions, monkeypatch, name):
    made, run = sessions
    write, read, *part = _WRITES[name]
    await run(_BEFORE.get(name, []))
    monkeypatch.setattr(web_push, "is_configured", lambda: True)
    monkeypatch.setattr(notification_service, "AdminSessionLocal", made["admin"])
    saved = []

    async def read_now():
        async with made["app"]() as other:
            set_session_user(other, ID)
            return _plain(await read(other, await user_repository.get_by_id(other, ID)))

    before = await read_now()
    async with made["app"]() as session:
        set_session_user(session, ID)
        user = await user_repository.get_by_id(session, ID)
        commit = session.commit

        async def commit_then_lose_everything():
            await commit()
            saved.append(await read_now())
            await run(_CLEANUP)

        session.commit = commit_then_lose_everything
        answer = await write(session, user)

    assert len(saved) == 1, "the write did not commit exactly once"
    assert saved[0] != before, "the write saved nothing"
    assert _plain(part[0](answer) if part else answer) == saved[0]
