# The notification layer: one dispatch function every producer calls, the feed reads behind it, and the
# per-user channel preferences.
#
# Five properties govern this file.
#
#   * DISPATCH IS ENTITY-AGNOSTIC. It takes user ids, an event and a payload, and knows nothing about
#     groups, pots or expenses. Who should hear about something is answered by whichever entity owns
#     the visibility rule (group_service and pot_service each expose one function for it), on the
#     request session that can already see those rows. That split is what lets a second module reuse
#     this layer unchanged.
#
#   * IT RUNS ON THE PRIVILEGED SESSION, and it has to. Fanning an event out writes a row per
#     RECIPIENT, and `notifications` deliberately has no INSERT policy — so no request path can write
#     into anybody's feed, including its own. Same posture as group creation and invite acceptance.
#
#   * IT NEVER RAISES INTO A REQUEST, and it is always called AFTER the producer's commit. A notification
#     is a side-effect of something that already happened: a push service being down, or a stale email
#     credential, must not fail — or worse, roll back — the money write that produced it. On the request
#     path every failure is logged and swallowed, exactly as the transactional email sends already are.
#     A SCHEDULED JOB is the one caller it raises into (it passes its own session): there is no user
#     request to protect, and a job's failure has to reach the scheduler's error listener rather than
#     read as one routine log line every tick. A single email or push failing is still swallowed on
#     both paths — it costs that message, never the rest of the fan-out.
#
#   * A PREFERENCE IS AN OVERRIDE. Absence means the shipped default (app/domain/notification.py), so
#     nothing is ever seeded and a new event has an answer for every existing account the day it is
#     added.
#
#   * THE ROW IS THE RECORD OF DISPATCH, which is subtly more than "the feed entry". It is what makes a
#     repeating notification idempotent (the dedupe index), so a row is written whenever ANY channel is
#     on for the recipient and the "In app" switch hides it from the feed rather than preventing it.
#     Turning that switch back on reveals the history, and the alternative — not writing the row —
#     would leave the hourly reminder with nothing to deduplicate against and email somebody every hour.

import asyncio
import logging
from collections import Counter
from datetime import datetime

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db import AdminSessionLocal
from app.domain import EmailCadence, NotFoundError, NotificationDispatch, PushNotConfiguredError
from app.domain.notification import is_enabled_by_default
from app.models.notification import Notification, NotificationChannel, NotificationEvent
from app.models.push_subscription import PushSubscription
from app.models.user import User
from app.repositories import notification_repository, push_subscription_repository, user_repository
from app.schemas.notification import (
    NotificationFeedResponse,
    NotificationPreferenceResponse,
    NotificationPreferencesResponse,
    NotificationReadResponse,
    NotificationResponse,
)
from app.services import notification_templates, settings_service, web_push
from app.services.email_service import get_email_service
from app.utils.pagination import DEFAULT_PAGE_SIZE

logger = logging.getLogger(__name__)

# Web paths the outgoing links point at. The API needs absolute URLs for email and push, so it owns a
# copy of these — the same reason group_invite_service owns "/join" for the invite link. The in-app
# feed does NOT use them: the client builds each row's href from its own route constants, from the ids
# in the payload, so the app's routing stays in one place on the side that routes.
_GROUP_PATH = "/shared/{group_id}"
_POT_PATH = "/shared/pots/{pot_id}"
_SETTINGS_PATH = "/notifications/settings"

# Events whose link is the POT rather than the group. Everything else is group activity, and an event
# of these three whose payload names no pot falls back to the group — which cannot currently happen,
# and is a fallback rather than a guard because a link is not worth a 500.
_POT_LINKED_EVENTS = frozenset({NotificationEvent.ownership_changed, NotificationEvent.pot_movement, NotificationEvent.snapshot_due})

# The two PRIVATE events, and the page each points at. They need naming here because the group fallback
# below is not merely a worse link for them — it is a BROKEN one: their payload carries no `group_id`,
# so without this branch the email and the push would both offer "/shared/None".
#
# Each points at where the reader would act, not at what produced it: a recorded charge is an expense
# they might want to check, and a bill that is due is marked paid on the obligations page.
_PRIVATE_EVENT_PATHS = {
    NotificationEvent.obligation_due: "/payment-obligations",
    NotificationEvent.plan_charged: "/expenses",
}


# The absolute URL a notification points at, built from the ids its payload carries.
def _link(event: NotificationEvent, payload: dict) -> str:
    private_path = _PRIVATE_EVENT_PATHS.get(event)
    if private_path is not None:
        return f"{settings.web_base_url}{private_path}"
    pot_id = payload.get("pot_id")
    if event in _POT_LINKED_EVENTS and pot_id is not None:
        return f"{settings.web_base_url}{_POT_PATH.format(pot_id=pot_id)}"
    return f"{settings.web_base_url}{_GROUP_PATH.format(group_id=payload.get('group_id'))}"


# Whether one channel is on for one user, given the overrides already loaded for them.
def _is_enabled(event: NotificationEvent, channel: NotificationChannel, overrides: dict[tuple, bool]) -> bool:
    explicit = overrides.get((event, channel))
    return is_enabled_by_default(event, channel) if explicit is None else explicit


# Whether this recipient's email for this event WAITS for their daily digest instead of going out now.
#
# One predicate rather than two, because the row's `digest_pending` flag and the exclusion from the
# immediate send are the same decision read from opposite ends: an email that is deferred must be
# queued, and an email that is queued must not also be sent. Stated once, they cannot disagree — and a
# disagreement is either a person emailed twice about one event or a person never emailed at all.
def _defers_email(event: NotificationEvent, overrides: dict[tuple, bool], cadence: EmailCadence) -> bool:
    return cadence == EmailCadence.daily and _is_enabled(event, NotificationChannel.email, overrides)


# The events the caller has switched OFF for the feed, which every feed read excludes. Derived from the
# same override rows the preferences page reads, so the two can never describe different states.
def _hidden_events(overrides: dict[tuple, bool]) -> list[NotificationEvent]:
    return [event for event in NotificationEvent if not _is_enabled(event, NotificationChannel.in_app, overrides)]


# The caller's overrides as the flat {(event, channel): enabled} map the helpers above expect.
async def _overrides(session: AsyncSession, user_id: int) -> dict[tuple, bool]:
    rows = await notification_repository.list_preferences(session, user_id)
    return {(row.event, row.channel): row.enabled for row in rows}


# Sends one email, swallowing every failure: the notification is already in the recipient's feed, so a
# send outage must not surface anywhere. Mirrors group_invite_service._safe_send.
#
# The RENDER is inside the try as well as the send, and that is not belt-and-braces. A payload missing a
# field the copy interpolates raises a KeyError here, and these run inside an asyncio.gather whose
# failure would abandon the loop that deletes dead push subscriptions and stamps live ones. One bad
# payload must cost its own message and nothing else.
async def _send_email(user: User, event: NotificationEvent, payload: dict, locale: str, link: str) -> None:
    try:
        message = notification_templates.notification_email(
            user.email,
            event,
            payload,
            link=link,
            settings_link=f"{settings.web_base_url}{_SETTINGS_PATH}",
            locale=locale,
        )
        await get_email_service().send(message)
    except Exception:
        logger.warning("Failed to send a '%s' notification email.", event.value, exc_info=True)


# Sends one push to one browser and reports back whether that browser is gone.
#
# The push title is the group (or the pot, for a pot event with no group named) and the body carries no
# figures at all — a push renders on a lock screen where anyone holding the phone reads it, so the
# amount waits for the app. `url` is what the service worker opens on a click.
# It never raises, for the same reason _send_email does not: the caller loops over these results to
# delete dead subscriptions and stamp live ones, and one unrenderable payload must not cost that loop.
# A failure here reports "not sent, not gone", which leaves the subscription exactly as it was.
async def _send_push(
    client: httpx.AsyncClient, subscription: PushSubscription, event: NotificationEvent, payload: dict, locale: str, link: str
) -> tuple[PushSubscription, bool, bool]:
    try:
        body = notification_templates.push_body(event, payload, locale)
    except Exception:
        logger.warning("Failed to render a '%s' push notification.", event.value, exc_info=True)
        return (subscription, False, False)
    sent, gone = await web_push.send(
        client,
        web_push.PushTarget(endpoint=subscription.endpoint, p256dh=subscription.p256dh, auth=subscription.auth),
        {"title": payload.get("group") or payload.get("pot") or "Renly", "body": body, "url": link},
    )
    return (subscription, sent, gone)


# Tells a set of people that something happened.
#
# The ONE entry point every producer calls, after its own commit. `dedupe_key` makes the dispatch
# idempotent for a repeating notification: the same (user, event, key) is accepted once, so a job may
# attempt it on every tick and only the first attempt reaches anybody.
#
# Returns how many people were actually TOLD, which is not how many were asked: a deduped repeat and a
# recipient with every channel off both return 0, and so does a failure. Every producer ignores it; the
# hourly reminder is what needs it, because a job that logs its recipient count would report the same
# figure every day of a period while the dedupe index quietly wrote nothing.
#
# `session` is for a caller that already holds a PRIVILEGED session of its own (a scheduler job): the
# fan-out then runs on that connection instead of checking a second one out of the small admin pool.
# It is committed, like the one dispatch would have opened, and a failure RAISES to that caller instead
# of being swallowed, so the job fails visibly (see the module header). A request session must never be
# passed — `notifications` has no INSERT policy, so the write would be refused.
async def dispatch(
    event: NotificationEvent,
    user_ids: list[int],
    payload: dict,
    *,
    dedupe_key: str | None = None,
    now: datetime | None = None,
    session: AsyncSession | None = None,
) -> int:
    return await dispatch_many(event, [NotificationDispatch(user_ids, payload, dedupe_key)], now=now, session=session)


# dispatch for several fan-outs of one event at once — each its own recipients, payload and key — for a
# FIXED number of queries however many there are. A job that raises one notification per item (an
# overdue pot, a recorded charge) would otherwise pay the preference read, the cadence read, the insert
# and the delivery reads once per item, on a fresh connection each time (U20).
#
# What each person receives is exactly what one dispatch per item, in order, would have sent: the same
# rows, the same emails and pushes, the same digest flags. Every per-recipient answer depends only on
# the recipient and the event, never on which item named them, and the dedupe collision resolves inside
# one INSERT as it does across two (the first item wins). Returns the total number of rows written.
async def dispatch_many(
    event: NotificationEvent,
    items: list[NotificationDispatch],
    *,
    now: datetime | None = None,
    session: AsyncSession | None = None,
) -> int:
    fan_outs = [(sorted(set(item.user_ids)), item) for item in items]
    recipients = sorted({user_id for user_ids, _ in fan_outs for user_id in user_ids})
    if not recipients:
        return 0
    # A scheduled job's own session: a failure propagates, and the job's session teardown rolls back.
    if session is not None:
        return await _dispatch_on(session, event, fan_outs, recipients, now)
    try:
        async with AdminSessionLocal() as admin_session:
            return await _dispatch_on(admin_session, event, fan_outs, recipients, now)
    except Exception:
        logger.exception("Notification dispatch failed for event '%s'.", event.value)
        return 0


# The body of dispatch_many on whichever privileged session it was given. The order is not arbitrary.
# Preferences are read first, so a recipient with every channel off costs nothing further; the rows go
# in next, and only the recipients who actually GAINED one are sent to — which is what stops a
# re-attempted reminder emailing somebody a second time.
async def _dispatch_on(
    admin_session: AsyncSession,
    event: NotificationEvent,
    fan_outs: list[tuple[list[int], NotificationDispatch]],
    recipients: list[int],
    now: datetime | None,
) -> int:
    overrides = await notification_repository.preferences_by_user_ids(admin_session, recipients)
    wanted = [user_id for user_id in recipients if any(_is_enabled(event, channel, overrides.get(user_id, {})) for channel in NotificationChannel)]
    if not wanted:
        return 0
    cadences = await settings_service.get_email_cadences_by_user_ids(admin_session, wanted)
    wanted_ids = set(wanted)
    rows = [
        Notification(
            user_id=user_id,
            event=event,
            payload=item.payload,
            dedupe_key=item.dedupe_key,
            digest_pending=_defers_email(event, overrides.get(user_id, {}), cadences[user_id]),
        )
        for user_ids, item in fan_outs
        for user_id in user_ids
        if user_id in wanted_ids
    ]
    if now is not None:
        for row in rows:
            row.created_at = now
    written = await notification_repository.create_many(admin_session, rows)
    await admin_session.commit()
    if not written:
        return 0

    # Which fan-out each written row belongs to, claimed in item order: a (user, key) pair is written at
    # most once when it carries a key — so the first item naming it owns it, as the first of two calls
    # would — and every pair without one is always written, once per item that named it.
    unclaimed = Counter(written)
    deliveries: list[tuple[dict, list[int]]] = []
    for user_ids, item in fan_outs:
        told = []
        for user_id in user_ids:
            if unclaimed[(user_id, item.dedupe_key)] > 0:
                unclaimed[(user_id, item.dedupe_key)] -= 1
                told.append(user_id)
        if told:
            deliveries.append((item.payload, told))
    await _deliver(admin_session, event, deliveries, overrides, cadences)
    return len(written)


# Sends the out-of-app channels to the recipients who gained a row, for every fan-out of the batch at
# once. Split from dispatch because the in-app half is a transaction and this half is a fan of network
# calls, and only the first must be atomic.
#
# Email and push go out in PARALLEL (independent external calls, per the performance rules) — a group
# of six with email on would otherwise be six sequential provider round trips inside the request that
# produced the event.
async def _deliver(
    admin_session: AsyncSession,
    event: NotificationEvent,
    deliveries: list[tuple[dict, list[int]]],
    overrides: dict[int, dict[tuple, bool]],
    cadences: dict[int, EmailCadence],
) -> None:
    # A recipient on the daily cadence is skipped here and nowhere else: their row was written with
    # `digest_pending`, so the digest job owes them this message. PUSH is deliberately not filtered —
    # a batched lock-screen interrupt is a contradiction, and somebody who asked for fewer emails did
    # not ask for delayed alerts.
    #
    # `cadences[user_id]` rather than a `.get` with a default: `cadences` is built for `wanted` and
    # `written` is a subset of it, so a missing key is impossible — and a default there would be a
    # fallback no test can reach, which is dead code rather than an untested rule. A KeyError is the
    # honest failure if that invariant ever breaks.
    sends: list[tuple[dict, list[int], list[int]]] = []
    for payload, written in deliveries:
        email_ids = [
            user_id
            for user_id in written
            if _is_enabled(event, NotificationChannel.email, overrides.get(user_id, {}))
            and not _defers_email(event, overrides.get(user_id, {}), cadences[user_id])
        ]
        push_ids = (
            [user_id for user_id in written if _is_enabled(event, NotificationChannel.push, overrides.get(user_id, {}))]
            if web_push.is_configured()
            else []
        )
        if email_ids or push_ids:
            sends.append((payload, email_ids, push_ids))
    if not sends:
        return

    # Every read the sends need, batch-loaded before any of them: the addresses, the languages, and the
    # subscribed browsers. One query each, whatever the size of the group or the batch.
    needed = sorted({user_id for _, email_ids, push_ids in sends for user_id in (*email_ids, *push_ids)})
    push_needed = sorted({user_id for _, _, push_ids in sends for user_id in push_ids})
    users = await user_repository.get_by_ids(admin_session, needed)
    languages = await settings_service.get_languages_by_user_ids(admin_session, needed)
    subscriptions = await push_subscription_repository.list_by_user_ids(admin_session, push_needed) if push_needed else {}

    emails = [
        (users[user_id], payload, languages[user_id], _link(event, payload))
        for payload, email_ids, _ in sends
        for user_id in email_ids
        if user_id in users
    ]
    pushes = [
        (sub, payload, languages[user_id], _link(event, payload))
        for payload, _, push_ids in sends
        for user_id in push_ids
        if user_id in users
        for sub in subscriptions.get(user_id, [])
    ]

    async with httpx.AsyncClient() as client:
        _, push_results = await asyncio.gather(
            asyncio.gather(*(_send_email(user, event, payload, language, link) for user, payload, language, link in emails)),
            asyncio.gather(*(_send_push(client, sub, event, payload, language, link) for sub, payload, language, link in pushes)),
        )

    # A subscription the push service reported gone is dead: the browser revoked it or was reinstalled.
    # Deleted here rather than left to fail forever, and touched on success so a person can tell which
    # of their devices is still live. Settled once per BROWSER, because a batch can push one browser
    # several times: gone on any send wins, as it would have across separate calls (the first call
    # deletes it and no later one reaches it).
    outcome: dict[int, tuple[PushSubscription, bool, bool]] = {}
    for subscription, sent, gone in push_results:
        _, was_sent, was_gone = outcome.get(subscription.id, (subscription, False, False))
        outcome[subscription.id] = (subscription, was_sent or sent, was_gone or gone)
    for subscription, sent, gone in outcome.values():
        if gone:
            await push_subscription_repository.delete_by_endpoint(admin_session, subscription.endpoint)
        elif sent:
            await push_subscription_repository.touch(admin_session, subscription.id)
    await admin_session.commit()


# One page of the caller's feed, plus the totals the badge and the paging need — all three describing
# the same set of rows, because they share one filter.
async def get_feed(session: AsyncSession, user: User, *, page: int = 1, page_size: int = DEFAULT_PAGE_SIZE) -> NotificationFeedResponse:
    hidden = _hidden_events(await _overrides(session, user.id))
    items = await notification_repository.list_by_user(session, user.id, limit=page_size, offset=(page - 1) * page_size, exclude_events=hidden)
    total = await notification_repository.count_by_user(session, user.id, exclude_events=hidden)
    unread = await notification_repository.count_unread(session, user.id, exclude_events=hidden)
    return NotificationFeedResponse(
        items=[NotificationResponse.model_validate(item) for item in items],
        total=total,
        page=page,
        page_size=page_size,
        unread=unread,
    )


# Marks one notification read. Raises NotFoundError for a row that is not the caller's, so an id from
# somebody else's feed is indistinguishable from one that does not exist.
async def mark_read(session: AsyncSession, notification_id: int, user: User) -> NotificationReadResponse:
    hidden = _hidden_events(await _overrides(session, user.id))
    notification = await notification_repository.get_by_id(session, user.id, notification_id)
    if notification is None:
        raise NotFoundError("Notification not found")
    updated = 0 if notification.read_at is not None else 1
    await notification_repository.mark_read(session, notification)
    unread = await notification_repository.count_unread(session, user.id, exclude_events=hidden)
    await session.commit()
    return NotificationReadResponse(updated=updated, unread=unread)


# Marks every notification the caller can see read. Deliberately scoped by the same exclusion the reads
# use: the button clears exactly what the list was showing.
async def mark_all_read(session: AsyncSession, user: User) -> NotificationReadResponse:
    hidden = _hidden_events(await _overrides(session, user.id))
    updated = await notification_repository.mark_all_read(session, user.id, exclude_events=hidden)
    unread = await notification_repository.count_unread(session, user.id, exclude_events=hidden)
    await session.commit()
    return NotificationReadResponse(updated=updated, unread=unread)


# The full preferences grid — every event on every channel — plus what this deployment can do.
#
# The grid is BUILT rather than read: the table holds only overrides, so the response walks both enums
# and reports the default wherever there is no row. `is_default` says which is which, so the surface can
# show a switch nobody has touched without pretending somebody chose it.
async def get_preferences(session: AsyncSession, user: User) -> NotificationPreferencesResponse:
    overrides = await _overrides(session, user.id)
    subscriptions = await push_subscription_repository.list_by_user(session, user.id)
    cadence = await settings_service.get_email_cadence(session, user.id)
    return NotificationPreferencesResponse(
        preferences=[
            NotificationPreferenceResponse(
                event=event,
                channel=channel,
                enabled=_is_enabled(event, channel, overrides),
                is_default=(event, channel) not in overrides,
            )
            for event in NotificationEvent
            for channel in NotificationChannel
        ],
        email_cadence=cadence,
        push_available=web_push.is_configured(),
        push_public_key=web_push.public_key(),
        push_subscriptions=len(subscriptions),
    )


# Records the caller's answer for one switch and returns the whole grid, so the client re-renders from
# one source rather than patching its own copy.
async def set_preference(
    session: AsyncSession, user: User, *, event: NotificationEvent, channel: NotificationChannel, enabled: bool
) -> NotificationPreferencesResponse:
    await notification_repository.save_preference(session, user.id, event, channel, enabled=enabled)
    preferences = await get_preferences(session, user)
    await session.commit()
    return preferences


# Records how often the caller wants their emails, and returns the whole grid for the same reason
# set_preference does — one answer, one source for the client to re-render from.
#
# Switching TO daily defers only messages raised after this point: the queue is a per-row flag written
# at dispatch, so nothing already sent is re-sent and nothing already emailed is summarised again.
# Switching back to immediate leaves rows already queued queued, and the next digest delivers them —
# the email was owed before the switch, and dropping it would silently lose the only notice of it.
async def set_email_cadence(session: AsyncSession, user: User, *, cadence: EmailCadence) -> NotificationPreferencesResponse:
    await settings_service.set_email_cadence(session, user.id, cadence)
    preferences = await get_preferences(session, user)
    await session.commit()
    return preferences


# Registers the calling browser for web push, or refreshes the keys of one already registered.
#
# Idempotent by construction: the endpoint identifies the browser, so re-subscribing after a page
# reload replaces the row rather than adding one. A deployment with no VAPID key refuses instead of
# storing a subscription nothing will ever send to — a switch that reads as on and delivers nothing is
# worse than one that is honestly unavailable.
#
# The release step first, on the privileged session, is what makes a SHARED BROWSER correct — and a
# shared-money app is exactly where two accounts sign in on one computer. A browser holds one push
# subscription, so the endpoint the second account presents is the one the first is registered under.
# Without this the caller's own connection cannot take it over (the owner-match policy refuses an
# update it cannot see, so subscribing would 500) and, worse, the first account's row would survive and
# keep pushing their group activity onto a browser somebody else is now signed in on.
async def subscribe_push(
    session: AsyncSession, user: User, *, endpoint: str, p256dh: str, auth: str, user_agent: str | None = None
) -> NotificationPreferencesResponse:
    if not web_push.is_configured():
        raise PushNotConfiguredError()
    async with AdminSessionLocal() as admin_session:
        await push_subscription_repository.release_endpoint(admin_session, endpoint, keep_user_id=user.id)
        await admin_session.commit()
    await push_subscription_repository.upsert(
        session,
        PushSubscription(user_id=user.id, endpoint=endpoint, p256dh=p256dh, auth=auth, user_agent=user_agent),
    )
    preferences = await get_preferences(session, user)
    await session.commit()
    return preferences


# Stops sending push to one browser. Idempotent: unsubscribing something already gone is not an error,
# since the caller's intent ("this browser must not be pushed to") is satisfied either way — the same
# reasoning as revoking a group invite.
async def unsubscribe_push(session: AsyncSession, user: User, *, endpoint: str) -> NotificationPreferencesResponse:
    await push_subscription_repository.delete_by_endpoint(session, endpoint)
    preferences = await get_preferences(session, user)
    await session.commit()
    return preferences
