# Business logic for retroactive auto-generation of expense_entries from active
# subscriptions and installment plans. The hourly scheduler job calls
# generate_auto_expenses(); each tick processes ONLY users whose local-time-now
# hour equals AUTO_EXPENSES_HOUR_LOCAL (= 1), so each user's charges fire at
# their own local 01:00. Per-user "today" is computed in the user's IANA tz.
# Idempotent across re-runs (dedup-keyed on (source plan, date)).

import logging
from datetime import UTC, datetime, timedelta
from datetime import date as date_type
from decimal import Decimal
from typing import NamedTuple

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain import NotificationDispatch, PaymentMethod, claimed_installment_cuotas, claimed_subscription_cycles
from app.models.account import Account
from app.models.expense_entry import ExpenseEntry
from app.models.installment import Installment
from app.models.notification import NotificationEvent
from app.models.subscription import Subscription
from app.repositories import (
    account_reconciliation_repository,
    account_repository,
    expense_repository,
    installment_repository,
    subscription_repository,
    user_settings_repository,
)
from app.services import card_reconciliation_service, notification_service, plan_lock_service
from app.utils.dates import (
    add_months,
    advance_by_cycle,
    local_hour_for_user,
    today_in_timezone,
)

logger = logging.getLogger(__name__)

SOURCE_SUBSCRIPTION = "subscription"
SOURCE_INSTALLMENT = "installment"

# Hour-of-day (in each user's local timezone) at which the scheduler emits their
# pending auto-expenses. The hourly cron checks this against every user's
# local-time-now and processes only the matching users that tick.
AUTO_EXPENSES_HOUR_LOCAL = 1


# One charge this tick wrote, and everything the notification about it needs.
#
# Collected during the two emission passes and dispatched after the commit, rather than announced where
# it is created: a notification is a side-effect of something that already happened, and dispatch opens
# its own privileged session, which must not be entangled with the transaction still writing the rows.
class ChargeAnnouncement(NamedTuple):
    user_id: int
    # `subscription` or `installment` — the notification's variant, so one event value covers both and
    # the two read as different sentences. A plan type, not a new enum member: a variant is a line of
    # copy where an event value is a migration.
    variant: str
    plan_id: int
    name: str
    amount: Decimal
    currency: str
    charge_date: date_type


# Returns the list of cycle dates a subscription should have emitted up to and
# including today, given its current next_billing_date and billing cycle.
# `anchor_day` defaults to next_billing_date.day so callers without an explicit
# anchor still get sensible behaviour; the scheduler always passes the stored
# subscription.anchor_day to keep the user's intended day across short-month clamps.
# Pure function — does not advance the subscription record itself.
def subscription_dates_to_emit(
    next_billing_date: date_type,
    billing_cycle: str,
    today: date_type,
    *,
    anchor_day: int | None = None,
) -> list[date_type]:
    if anchor_day is None:
        anchor_day = next_billing_date.day
    dates: list[date_type] = []
    cursor = next_billing_date
    # Safety cap to avoid runaway loops on bad data (e.g. unknown cycle landing on the same day).
    while cursor <= today and len(dates) < 1000:
        dates.append(cursor)
        nxt = advance_by_cycle(cursor, billing_cycle, anchor_day=anchor_day)
        if nxt <= cursor:
            break
        cursor = nxt
    return dates


# Returns (index, date) pairs an installment plan should have emitted up to and
# including today. Pure function — does not mutate the installment record.
# Indices are 1-based; date is start_date + (index - 1) months.
def installment_cuotas_to_emit(
    start_date: date_type,
    current_installment: int,
    installments_count: int,
    today: date_type,
) -> list[tuple[int, date_type]]:
    cuotas: list[tuple[int, date_type]] = []
    idx = current_installment
    while idx <= installments_count:
        cuota_date = add_months(start_date, idx - 1)
        if cuota_date > today:
            break
        cuotas.append((idx, cuota_date))
        idx += 1
    return cuotas


# Inclusive SQL cutoff for the due-scan: a user's local "today" can lead the UTC date by up to
# 14 hours (UTC+14), so scanning to utc_date + 1 day covers every user's local today. The exact
# per-user local-date comparison below still decides what actually emits.
def _scan_cutoff(now_utc: datetime) -> date_type:
    return now_utc.date() + timedelta(days=1)


# The active subscriptions whose owner is currently at AUTO_EXPENSES_HOUR_LOCAL and whose next_billing_date
# has been reached in the owner's own timezone, each with the owner's local today.
def _due_subscriptions(subscriptions: list[Subscription], now_utc: datetime, user_timezones: dict[int, str]) -> list[tuple[Subscription, date_type]]:
    due: list[tuple[Subscription, date_type]] = []
    for sub in subscriptions:
        user_tz = user_timezones.get(sub.user_id)
        if not sub.is_active or local_hour_for_user(now_utc, user_tz) != AUTO_EXPENSES_HOUR_LOCAL:
            continue
        today_for_user = today_in_timezone(now_utc, user_tz)
        if sub.next_billing_date > today_for_user:
            continue
        due.append((sub, today_for_user))
    return due


# The same for installment plans that still have an installment to charge, by the date of the next one.
def _due_installments(installments: list[Installment], now_utc: datetime, user_timezones: dict[int, str]) -> list[tuple[Installment, date_type]]:
    due: list[tuple[Installment, date_type]] = []
    for inst in installments:
        user_tz = user_timezones.get(inst.user_id)
        if not inst.is_active or local_hour_for_user(now_utc, user_tz) != AUTO_EXPENSES_HOUR_LOCAL:
            continue
        if inst.current_installment > inst.installments_count:
            continue
        today_for_user = today_in_timezone(now_utc, user_tz)
        if add_months(inst.start_date, inst.current_installment - 1) > today_for_user:
            continue
        due.append((inst, today_for_user))
    return due


# Everything this tick will charge, locked and read again before any of it is decided: a charge recorded or an
# edit saved since the scan is seen, and one arriving now waits for this tick to commit. What is no longer
# due drops out.
#
# Both kinds are locked before the first charge is written. Emitting one kind takes the card statements it
# flags, and a payment or a transfer that holds what the other kind still needs may be waiting for those.
async def _lock_due_plans(
    session: AsyncSession, now_utc: datetime, user_timezones: dict[int, str]
) -> tuple[list[tuple[Subscription, date_type]], list[tuple[Installment, date_type]]]:
    cutoff = _scan_cutoff(now_utc)
    subscriptions = [s for s, _ in _due_subscriptions(await subscription_repository.list_active_due(session, cutoff), now_utc, user_timezones)]
    installments = [i for i, _ in _due_installments(await installment_repository.list_active_due(session, cutoff), now_utc, user_timezones)]
    plans = [*subscriptions, *installments]
    if not plans:
        return [], []
    await plan_lock_service.hold_parents(session, {p.user_id for p in plans}, {p.default_account_id for p in plans})
    locked_subscriptions = await subscription_repository.lock_by_ids(session, [s.id for s in subscriptions])
    locked_installments = await installment_repository.lock_by_ids(session, [i.id for i in installments])
    return _due_subscriptions(locked_subscriptions, now_utc, user_timezones), _due_installments(locked_installments, now_utc, user_timezones)


# Auto-generates expense entries for active subscriptions and installments
# belonging to users whose local-time-now hour equals AUTO_EXPENSES_HOUR_LOCAL.
# Users with no stored timezone fall back to UTC. Idempotent on re-runs.
# Returns the count of expense_entries created.
async def generate_auto_expenses(session: AsyncSession, *, now_utc: datetime | None = None) -> int:
    now_utc = now_utc or datetime.now(UTC)

    user_timezones = await user_settings_repository.get_all_timezones(session)

    due_subscriptions, due_installments = await _lock_due_plans(session, now_utc, user_timezones)

    announcements: list[ChargeAnnouncement] = []
    touched_buckets: dict[tuple[int, str], date_type] = {}
    sub_created, sub_advanced = await _generate_subscription_expenses(session, now_utc, due_subscriptions, announcements, touched_buckets)
    inst_created, inst_advanced = await _generate_installment_expenses(session, now_utc, due_installments, announcements, touched_buckets)
    # Once for both kinds, so the statements are taken in one order (mark_stale_for_buckets).
    await _mark_touched_buckets_stale(session, touched_buckets)

    # Commit also on emission-free ticks that advanced a cursor (pre-paid cycles): the
    # dedup suppresses the insert but the cursor catch-up must persist.
    if sub_created or inst_created or sub_advanced or inst_advanced:
        await session.commit()
    # After the commit, never before it: a notification announces something that has ALREADY happened,
    # and a push service being down must not roll back the charges that produced it.
    await _announce(session, announcements)
    return sub_created + inst_created


# Emits expense_entries for the due subscriptions, already locked (_lock_due_plans).
# Returns (created, advanced): entries inserted and plan cursors moved. The caller commits
# when either is non-zero — cycle-proximity dedup can advance a cursor past a pre-paid
# cycle without inserting anything, and that advance must still persist.
async def _generate_subscription_expenses(
    session: AsyncSession,
    now_utc: datetime,
    pending: list[tuple[Subscription, date_type]],
    announcements: list[ChargeAnnouncement],
    touched_buckets: dict[tuple[int, str], date_type],
) -> tuple[int, int]:
    if not pending:
        return 0, 0

    sub_ids = [s.id for s, _ in pending]
    existing = await expense_repository.linked_subscription_dates_across_users(session, sub_ids)
    default_accounts, reconciled_through = await _resolve_default_accounts(session, [s for s, _ in pending])

    created = 0
    advanced = 0
    for sub, today_for_user in pending:
        dates = subscription_dates_to_emit(
            sub.next_billing_date,
            sub.billing_cycle,
            today_for_user,
            anchor_day=sub.anchor_day,
        )
        if not dates:
            continue
        # Dedup by cycle proximity: every linked expense claims the cycle its own date binds
        # to under the same closest-cycle matching the manual-entry advance uses, so an
        # off-date pre-pay (e.g. an expense dated Jun 28 linked to the Jun 30 cycle) blocks
        # the back-fill from double-emitting that cycle. Exact-date rows claim their own
        # cycle, so this subsumes the old exact-date check; the partial UNIQUE INDEX on
        # (subscription_id, date) remains as a last-resort backstop.
        claimed = claimed_subscription_cycles(
            sub.next_billing_date,
            sub.billing_cycle,
            existing.get(sub.id, set()),
            anchor_day=sub.anchor_day,
        )
        for d in dates:
            if d in claimed:
                continue
            session.add(
                ExpenseEntry(
                    user_id=sub.user_id,
                    date=d,
                    amount=sub.amount,
                    currency=sub.currency,
                    notes=sub.name,
                    payment_method=sub.payment_method,
                    credit_card_id=sub.credit_card_id,
                    account_id=_link_for_date(default_accounts.get(sub.id), d, reconciled_through.get(sub.default_account_id)),
                    source=SOURCE_SUBSCRIPTION,
                    subscription_id=sub.id,
                )
            )
            _track_card_bucket(touched_buckets, sub.credit_card_id, sub.currency, d)
            announcements.append(ChargeAnnouncement(sub.user_id, SOURCE_SUBSCRIPTION, sub.id, sub.name, sub.amount, sub.currency, d))
            created += 1
        # Advance to the first cycle strictly after today — also when every emission was
        # deduped: that is exactly how a pre-paid cycle's frozen cursor catches up.
        next_after = advance_by_cycle(dates[-1], sub.billing_cycle, anchor_day=sub.anchor_day)
        sub.next_billing_date = next_after
        session.add(sub)
        advanced += 1

    if created:
        await session.flush()
        logger.info("Auto-expenses: created %d subscription charges at %s UTC.", created, now_utc.isoformat())
    return created, advanced


# Resolves the cash/bank account each pending plan's emitted charges should be linked to, in ONE query
# for every user in the tick. Returns {plan_id: Account} holding only links that are still safe to
# write — every condition a picker enforces before it will offer an account, re-checked here because
# the plan's stored default can go stale long after it was chosen:
#   - owned by the plan's owner (SEC-4 — the loader is unscoped by design);
#   - same currency, because the balance union sums linked rows without conversion;
#   - still active, since archiving an account means the user has stopped using it and no picker in
#     the app will link money to one;
#   - not a card-paid plan, whose cash leg lands at the card settlement — linking here as well would
#     count the same charge twice (the write paths refuse the pair, but a restored plan bypasses them).
# A default that no longer qualifies is skipped rather than blocking the charge: the expense still
# lands, merely unattributed, which is exactly the pre-default behaviour, and reconciliation remains
# the backstop. It is logged, because a link the user configured silently ceasing to apply is
# otherwise invisible everywhere.
async def _resolve_default_accounts(
    session: AsyncSession, plans: list[Subscription] | list[Installment]
) -> tuple[dict[int, Account], dict[int, date_type]]:
    account_ids = sorted({p.default_account_id for p in plans if p.default_account_id is not None})
    if not account_ids:
        return {}, {}
    accounts = {a.id: a for a in await account_repository.get_by_ids_across_users(session, account_ids)}
    reconciled_through = await account_reconciliation_repository.get_latest_dates_across_users(session, account_ids)
    resolved: dict[int, Account] = {}
    for plan in plans:
        if plan.default_account_id is None:
            continue
        account = accounts.get(plan.default_account_id)
        if (
            account is not None
            and account.user_id == plan.user_id
            and account.currency == plan.currency
            and account.is_active
            and plan.payment_method != PaymentMethod.credit_card
        ):
            resolved[plan.id] = account
        else:
            logger.warning(
                "Auto-expenses: plan %s no longer qualifies for funding account %s; emitting unattributed.",
                plan.id,
                plan.default_account_id,
            )
    return resolved, reconciled_through


# The account id a charge dated `charge_date` may carry, or None when it must stay unattributed. Two
# lower bounds, both meaning "this date is already accounted for":
#
#   - opening_date, because opening_balance IS the balance at that date, so an earlier row is already
#     inside it and the sums exclude it — the link would render "Paid from X" while never moving X;
#   - the account's latest reconciliation, because a reconciliation records the real balance on its
#     date and its adjustment already absorbed everything Renly did not know about, this charge
#     included. Linking it now would subtract the same money a second time, and the forward-only rule
#     means the user could not even re-reconcile that date to undo it.
#
# Both apply to the SCHEDULER specifically: it picks these dates itself by walking a plan's cursor and
# back-filling missed cycles, so a user cannot foresee them the way they can when back-dating an entry
# by hand. The charge itself still lands — it is real spending — merely unattributed.
def _link_for_date(account: Account | None, charge_date: date_type, reconciled_through: date_type | None) -> int | None:
    if account is None or charge_date < account.opening_date:
        return None
    if reconciled_through is not None and charge_date <= reconciled_through:
        return None
    return account.id


# Records that a scheduled charge landed in a card bucket, keeping the EARLIEST date seen per bucket.
# A statement goes stale once a charge dated on or before its period_end appears, so flagging from the
# earliest date covers every later charge in the same bucket with one call instead of one per row.
def _track_card_bucket(touched: dict[tuple[int, str], date_type], card_id: int | None, currency: str, charge_date: date_type) -> None:
    if card_id is None:
        return
    key = (card_id, currency)
    if key not in touched or charge_date < touched[key]:
        touched[key] = charge_date


# Flags every reconciliation whose recorded balance now includes a freshly emitted charge. The
# scheduler back-fills missed cycles, so it can insert a charge dated inside — or before — an already
# reconciled statement; without this the statement keeps rendering as reconciled while its figures no
# longer match. Does not commit: the caller owns the transaction.
async def _mark_touched_buckets_stale(session: AsyncSession, touched: dict[tuple[int, str], date_type]) -> None:
    await card_reconciliation_service.mark_stale_for_buckets(session, [(*bucket, earliest) for bucket, earliest in touched.items()])


# Emits expense_entries for the due installment plans, already locked (_lock_due_plans).
# Returns (created, advanced): entries inserted and plan cursors moved. The caller commits
# when either is non-zero — cycle-proximity dedup can advance a cursor past a pre-paid
# cuota without inserting anything, and that advance must still persist.
async def _generate_installment_expenses(
    session: AsyncSession,
    now_utc: datetime,
    pending: list[tuple[Installment, date_type]],
    announcements: list[ChargeAnnouncement],
    touched_buckets: dict[tuple[int, str], date_type],
) -> tuple[int, int]:
    if not pending:
        return 0, 0

    inst_ids = [i.id for i, _ in pending]
    existing = await expense_repository.linked_installment_dates_across_users(session, inst_ids)
    default_accounts, reconciled_through = await _resolve_default_accounts(session, [i for i, _ in pending])

    created = 0
    advanced = 0
    for inst, today_for_user in pending:
        cuotas = installment_cuotas_to_emit(
            inst.start_date,
            inst.current_installment,
            inst.installments_count,
            today_for_user,
        )
        if not cuotas:
            continue
        # Dedup by cycle proximity — linked expenses claim the cuota INDEX their date binds
        # to (same closest-cuota matching as the manual-entry advance), so an off-date
        # pre-pay blocks the back-fill from double-emitting that cuota.
        claimed = claimed_installment_cuotas(
            inst.start_date,
            inst.installments_count,
            existing.get(inst.id, set()),
        )
        for idx, cuota_date in cuotas:
            if idx in claimed:
                continue
            session.add(
                ExpenseEntry(
                    user_id=inst.user_id,
                    date=cuota_date,
                    amount=inst.installment_amount,
                    currency=inst.currency,
                    notes=inst.name,
                    payment_method=inst.payment_method,
                    credit_card_id=inst.credit_card_id,
                    account_id=_link_for_date(default_accounts.get(inst.id), cuota_date, reconciled_through.get(inst.default_account_id)),
                    source=SOURCE_INSTALLMENT,
                    installment_id=inst.id,
                )
            )
            _track_card_bucket(touched_buckets, inst.credit_card_id, inst.currency, cuota_date)
            announcements.append(
                ChargeAnnouncement(inst.user_id, SOURCE_INSTALLMENT, inst.id, inst.name, inst.installment_amount, inst.currency, cuota_date)
            )
            created += 1
        # Advance the installment counter past the last emitted index (also when every
        # emission was deduped); flip the plan inactive once past the final installment.
        last_idx = cuotas[-1][0]
        inst.current_installment = last_idx + 1
        if inst.current_installment > inst.installments_count:
            inst.is_active = False
        session.add(inst)
        advanced += 1

    if created:
        await session.flush()
        logger.info("Auto-expenses: created %d installment charges at %s UTC.", created, now_utc.isoformat())
    return created, advanced


# Tells each owner about the charges this tick recorded for them.
#
# ONE notification per CHARGE, not one per plan per tick, and the dedupe key is what makes that safe:
# `plan:<type>:<id>:<date>` names the cycle, so a back-fill that catches up three missed months says so
# three times while a re-run says nothing. Per-charge is also the honest granularity — three charges
# were recorded, and the feed is a log of what happened.
#
# The volume that granularity implies is answered by the DEFAULT rather than by sending less: the event
# is in-app only out of the box (app/domain/notification.py), so the noise lands in a feed nobody is
# interrupted by, and anybody who turns email on has the daily digest to batch it.
#
# Each charge is its own fan-out because each carries its own payload, and all of them go in ONE batch
# dispatch on the tick's own connection (U20): the same messages a dispatch per charge would send, for
# a fixed number of queries instead of a fresh admin connection and four or more statements per charge.
# It runs after the tick's commit, so a dispatch failure raises to the job (and the scheduler's error
# listener) with the charges already recorded: it costs the messages, never the charges.
async def _announce(session: AsyncSession, announcements: list[ChargeAnnouncement]) -> None:
    if not announcements:
        return
    await notification_service.dispatch_many(
        NotificationEvent.plan_charged,
        [
            NotificationDispatch(
                [charge.user_id],
                {
                    "variant": charge.variant,
                    "plan_id": charge.plan_id,
                    "name": charge.name,
                    "amount": str(charge.amount),
                    "currency": charge.currency,
                    # The key the copy reads its date from is literally `date` on both sides — the API
                    # spells it out in the email and the web formats it for the feed.
                    "date": charge.charge_date.isoformat(),
                },
                dedupe_key=f"plan:{charge.variant}:{charge.plan_id}:{charge.charge_date.isoformat()}",
            )
            for charge in announcements
        ],
        session=session,
    )
