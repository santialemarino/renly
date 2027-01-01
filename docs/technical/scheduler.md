# Scheduler

APScheduler-based background job system for periodic data fetching and auto-snapshot generation.

**File:** `apps/api/app/scheduler.py`

## Setup

The scheduler uses `APScheduler.AsyncIOScheduler` and integrates with FastAPI's lifespan. `start_scheduler()` is called on app startup; `stop_scheduler()` on shutdown. It is pinned to UTC (`AsyncIOScheduler(timezone="UTC")`), so every cron hour below (the `*_HOUR_UTC` constants) fires at that UTC hour regardless of the host's local timezone — matching the startup catch-up's UTC reasoning.

Each job wrapper creates its own `AdminSessionLocal()` session (not tied to a request, on the admin pool — login and the other pre-auth paths have a pool of their own, so a job can never queue them) and lets an exception propagate to APScheduler, which isolates the failing run (the application and every other job keep running) and reports it once — see Error handling below. Background jobs run with no user context, so they use the **privileged** session (`DATABASE_ADMIN_URL`, the `renly_admin` role) which bypasses Row-Level Security through its `BYPASSRLS` attribute (SEC-15) — a single job legitimately spans every user's rows.

## Configuration constants

In `apps/api/app/scheduler.py`:

```python
EXCHANGE_RATES_INTERVAL_HOURS = 6
ASSET_PRICES_HOUR_UTC = 22
AUTO_SNAPSHOTS_HOUR_UTC = 23
CEDEAR_RATIOS_DAY_OF_MONTH = 1
CEDEAR_RATIOS_HOUR_UTC = 0
AUTO_EXPENSES_MINUTE = 10
POT_REMINDERS_MINUTE = 20
OBLIGATION_REMINDERS_MINUTE = 30
NOTIFICATION_DIGESTS_MINUTE = 40
MISFIRE_GRACE_SECONDS = 6 * 3600
AUTO_SNAPSHOTS_CATCHUP_DAYS = 3
```

### Staggered start times

No two cron jobs start in the same minute. The daily and monthly jobs (asset prices, auto-snapshots, CEDEAR ratios) fire at minute 0 of distinct hours; the four hourly jobs take minutes 10, 20, 30 and 40 (the `*_MINUTE` constants). Every job borrows from the small admin pool, and four jobs starting together at minute 0 measured a peak of 4 of its 5 connections. The minute does not affect the per-user local-hour filter: each UTC hour still maps to exactly one local hour per user, half-hour timezones included. `tests/unit/test_scheduler_config.py` walks every registered cron trigger across 40 days and fails on any shared start time. The interval job (exchange rates, every 6 hours from process start) and the startup jobs are not on a cron minute and are left out on purpose: they can coincide with an hourly job, which is harmless now that every job holds a single admin connection for its whole run.

### Misfire policy

Every job is registered with `misfire_grace_time=MISFIRE_GRACE_SECONDS` (6h) and `coalesce=True`. The job store is in-memory, so APScheduler's default 1s grace would silently skip any tick the event loop couldn't serve on time; 6h of grace lets a late tick still fire, and `coalesce=True` collapses multiple missed runs into a single one (never a burst). Every job here is idempotent / back-filling, so a late run is safe. Grace cannot help across a **restart**, though — the in-memory store loses all schedule state, so a tick missed while the process was down is unrecoverable by grace alone. The month-end auto-snapshot therefore has a dedicated startup catch-up (job 9).

Four jobs fire at each user's own LOCAL hour rather than at a UTC one, so their hour constant lives with the service that owns the per-user filter — the scheduler tick itself is hourly and has no UTC-hour constant for them. In `auto_expense_service.py`, `pot_reminder_service.py`, `obligation_reminder_service.py` and `notification_digest_service.py`:

```python
AUTO_EXPENSES_HOUR_LOCAL = 1
SNAPSHOT_REMINDER_HOUR_LOCAL = 9
OBLIGATION_REMINDER_HOUR_LOCAL = 9
DIGEST_HOUR_LOCAL = 20
```

The two reminders share a waking morning hour and the auto-expense job's is not, deliberately: a reminder is a message asking somebody to do something, where the auto-expense job is a silent background write nobody reads.

**The digest's hour is later than both reminders', and that ordering is load-bearing.** All four jobs filter on the SAME person's local clock, so a reminder raised at that person's 09:00 is always already queued when their 20:00 summary is built — a relationship that holds in every timezone and depends on no job registration order. `tests/unit/test_scheduler_config.py` asserts it as an inequality between the three constants.

`obligation_reminder_service.py` carries one more schedule parameter, beside its hour:

```python
OBLIGATION_REMINDER_LEAD_DAYS = 3
```

## Jobs

### 1. Exchange rates

| Property          | Value                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| **Trigger**       | `interval` (every 6 hours)                                                                                      |
| **Also runs**     | Immediately on startup (`next_run_time=datetime.now()`)                                                         |
| **Service calls** | `exchange_rate_service.fetch_and_store_latest(session)`, then `exchange_rate_service.fill_recent_gaps(session)` |
| **What it does**  | Stores the latest quotes (DolarApi + Frankfurter) under their quote dates, then fills missing weekdays          |

**Quote dates.** Each rate is stored under the date its source quotes it for — DolarApi's `fechaActualizacion`
(read as an Argentine calendar day, UTC-3) and Frankfurter's `date` (the ECB business day) — never the server's
date, so a Friday quote read on Sunday stays Friday's. A later quote for the same date replaces the earlier one.
DolarApi re-stamps an unchanged quote on weekends; a weekend quote equal to the rate already in force before it
is not stored, so no weekend row is invented.

**Gap filling.** The rates only arrive while the API runs, so an outage leaves days without a rate. Each run looks
at the last `GAP_FILL_WINDOW_DAYS` (90) up to yesterday, lists the weekdays each pair has no row for, and asks the
history provider of each such pair (ArgentinaDatos for ARS, Frankfurter for BRL/EUR/GBP) for exactly those pairs
from the first missing day. It only inserts days with no stored row; a stored row is replaced only when it is
provably a stale quote under a later date (see `exchange_rate_service.is_misdated`). Weekends are never expected:
lookups carry the last earlier rate over them. A weekday the source itself has no quote for (an ECB holiday)
stays missing and is asked for again next run: one small request, no row invented. The gaps are read and that
transaction committed before any source is asked, so no admin connection waits on the network. A provider that
does not answer (or one ArgentinaDatos series that fails) is logged and retried next run. Anything older than the window is loaded with the one-off backfill
command (`deployment.md` → Exchange-rate history).

### 2. Asset prices

| Property         | Value                                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**      | `cron` (daily at 22:00 UTC)                                                                                                                               |
| **Service call** | `asset_price_service.refresh_all_prices(session)`                                                                                                         |
| **What it does** | Iterates all ticker-linked investments, calls the appropriate price provider for each, stores results in `asset_prices`. Logs the count of prices stored. |

Runs after US and Argentine market close. Individual ticker failures are skipped (not the entire job). `refresh_all_prices` is the **system-wide** refresh and is reserved for this scheduled job; the on-demand `POST /asset-prices/refresh` endpoint instead calls `refresh_user_prices(session, user_id)`, which fetches only the calling user's tickers.

### 3. Auto-snapshots

| Property         | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**      | `cron` (last day of month at 23:00 UTC)                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Service call** | `auto_snapshot_service.generate_auto_snapshots(session)`                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **What it does** | For each ticker-linked investment: latest price x last known quantity = new snapshot with `source: 'auto'`. Skips if a snapshot already exists for today or no price data is available. Also skips an investment whose latest snapshot has no usable quantity (None or ≤ 0 — otherwise it would record the price of one share as the whole position; logged at debug) or whose latest price is quoted in a different currency than the investment's base (logged at warning; no conversion is attempted). |

Runs 1 hour after the asset prices job to ensure fresh prices are available.

### 4. Auto-expenses

| Property         | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**      | `cron` (hourly, every UTC hour at HH:10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Service call** | `auto_expense_service.generate_auto_expenses(session)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **What it does** | Each UTC tick the service first prunes candidate plans in SQL — `subscription_repository.list_active_due` / `installment_repository.list_active_due` return only active plans due at or before `utc_today + 1 day` (the +1 covers every user's local today up to UTC+14), so the tick never loads the whole active set into Python. It then loads every user's timezone in one batch, filters to users whose **local-time-now hour equals `AUTO_EXPENSES_HOUR_LOCAL`** (= 1), and retroactively emits `expense_entries`: every active subscription whose `next_billing_date <= today_for_user` and every active installment whose next cuota is at or before `today_for_user`. The per-user local-date comparison is the correctness layer; the SQL bound only prunes. The plans that are due are then locked and read again before anything is emitted (`plan_lock_service`), so a payment or an edit saved since the scan is seen, and one arriving during the tick waits for it to commit. Subscriptions and installments are all locked before the first charge is written, so the tick and a payment or a transfer never wait on each other. Each generated entry carries the source plan's FK (`subscription_id` or `installment_id`) and `source` accordingly, plus the plan's **default funding account** when it still qualifies, so an auto-generated charge decrements the balance it really came out of. |

The hourly tick + per-user-local-hour filter means each user's auto-expenses fire at their own local 01:00. A user in `America/Argentina/Buenos_Aires` (UTC-3) processes at 04:10 UTC; a user in `America/New_York` EST processes at 06:10 UTC; a user in UTC processes at 01:10 UTC. `today_for_user = datetime.now(ZoneInfo(user.tz)).date()` so the `next_billing_date <= today` comparison lands on the user's local calendar — a subscription with `next_billing_date = 2026-05-25` only fires once the user's local-now has actually crossed into 2026-05-25.

User timezone comes from `user_settings.settings.timezone` (IANA name; auto-detected from the browser, manual override available on the `/localization` page). Users with no timezone set fall back to UTC (day-zero behaviour for un-filled users matches the pre-Step-G design exactly). Invalid IANA names are caught by the settings router on write; if a stale invalid value ever reaches the scheduler at runtime it logs a warning and falls back to UTC.

Idempotent on re-runs via **cycle-proximity dedup**: every expense already linked to a plan claims the cycle (or installment cuota) its own date binds to under the same closest-cycle matching the manual-entry advance uses, and the back-fill loop skips any cycle already claimed. Because an off-date payment (e.g. an expense dated Jun 28 that paid the Jun 30 cycle) claims the cycle it actually belongs to — not just an exact-date match — a pre-paid cycle is never double-emitted. Exact-date rows claim their own cycle, so this subsumes the old exact-date pre-check; the partial unique indexes on `(subscription_id, date)` / `(installment_id, date)` remain as a last-resort backstop. Cursor advances persist even on emission-free ticks: when dedup suppresses every insert for a plan, `next_billing_date` / `current_installment` still moves past the paid cycle and the run commits so the cursor catches up. Once an installment plan reaches `current_installment > installments_count`, `is_active` flips to `false` automatically.

**Default funding account.** A plan may name the cash/bank account it is paid from, and each emitted charge is linked to it
(`expense_entries.account_id`), which is what keeps the account's derived balance honest without the user touching anything.
All of a tick's referenced accounts load in **one** query (`account_repository.get_by_ids_across_users` — deliberately
unscoped, since a tick spans many users), and each row is then re-checked before the link is written: the account must belong
to the plan's owner (SEC-4) and share its currency, because the balance union sums linked rows without conversion. A default
that no longer qualifies — its account's currency was changed while nothing but this default referenced it, so nothing locked
it — is **skipped, not fatal**: the charge still lands, merely unattributed, exactly as it did before defaults existed, and
reconciliation remains the backstop. A card-paid plan never carries one (its cash leg lands at the card settlement).

### 5. CEDEAR ratios

| Property         | Value                                                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**      | `cron` (1st of month at 00:00 UTC)                                                                                                                               |
| **Also runs**    | Immediately on startup (`next_run_time=datetime.now()`)                                                                                                          |
| **Service call** | `cedear_ratio_service.fetch_and_store_ratios(session)`                                                                                                           |
| **What it does** | Fetches Banco Comafi Excel and BYMA PDF in parallel, picks the most complete source (newer date → more entries → Comafi preferred), upserts into `cedear_ratios` |

### 6. Pot valuation reminders

| Property         | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**      | `cron` (hourly, minute 20)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Service call** | `pot_reminder_service.send_due_reminders(session)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **What it does** | Notifies a shared pot's WRITERS when its valuation has fallen behind the cadence the group agreed on (§9's third job for `snapshot_cadence`). Hourly because the filter is per user: only members whose local time is now `SNAPSHOT_REMINDER_HOUR_LOCAL` (9) are considered, so each person is reached in their own morning. Writers rather than every viewer, because only a member with `can_write` can snapshot a shared holding.                                                                                                                                                                                                                |
| **Idempotence**  | Through the notification's `dedupe_key` (`pot:<id>:<cadence period>`) and the partial unique index behind it — not through state of its own. The job may run any number of times and reach different people on different ticks, and each person is still told at most once per period. A pot still overdue when the next period opens produces a new key, so it nudges again.                                                                                                                                                                                                                                                                       |
| **Cost**         | Prunes before it measures: the roster, permissions and timezones load once (three queries), and only pots with somebody actually due are valued at all. Freshness is read with `pot_service.get_freshnesses`, which needs no NAV and no rate lookup — so the job never pays for the expensive balance union. What is due is batched, because an Argentina-facing app puts nearly every pot on one tick: one freshness read per local date and ONE `notification_service.dispatch_many` call on the job's own session, so a tick costs a fixed number of statements and a single connection however many pots are due (14 at 1, 10 or 100 due pots). |

### 7. Obligation reminders

| Property         | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**      | `cron` (hourly, minute 30)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Service call** | `obligation_reminder_service.send_due_reminders(session)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **What it does** | Tells each owner about payment obligations falling due within `OBLIGATION_REMINDER_LEAD_DAYS` (3). Hourly because the filter is per user: only owners whose local time is now `OBLIGATION_REMINDER_HOUR_LOCAL` (9) are considered. A payment obligation is the one scheduled payment in Renly nothing charges automatically — a subscription and an installment both emit their own expense (job 4) — so it is the only one where a heads-up is both true and actionable. Recurring and one-off obligations are both announced; the window has no lower bound, so a bill already overdue is announced once too. |
| **Idempotence**  | Through the notification's `dedupe_key` (`obligation:<id>:<due date>`) and the partial unique index behind it — not through state of its own. A bill sits inside the window for the whole lead period, so the offer is made every day and all but the first are refused. Marking it paid advances `next_due_date`, which is what makes the NEXT cycle a different key rather than a repeat.                                                                                                                                                                                                                     |
| **Cost**         | Prunes in SQL first: `list_active_due` bounds the scan to obligations plausibly due (the lead plus one day, covering every user's local today up to UTC+14), and the per-user local-date comparison in Python is the correctness layer. Owners are grouped before the hour test, so it is asked once per person rather than once per bill.                                                                                                                                                                                                                                                                      |

### 8. Notification digests

| Property         | Value                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**      | `cron` (hourly, minute 40)                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Service call** | `notification_digest_service.send_due_digests(session)`                                                                                                                                                                                                                                                                                                                                                                            |
| **What it does** | Sends one email summarising everything a person was told since their last summary, to everybody who set their email cadence to `daily`. Hourly, filtered to users whose local time is now `DIGEST_HOUR_LOCAL` (20). Each LINE of the email is that event's own email subject, so the digest needs no per-event copy and a new event is digestible the day it is added. Capped at `DIGEST_MAX_ITEMS` (40) with the remainder named. |
| **Idempotence**  | Through `notifications.digest_pending`, a per-row queue written at dispatch by the same predicate that decides the email is not sent immediately. A per-row flag rather than a per-user cursor, because a cursor has to be initialised when somebody switches cadence and getting that wrong emails them their whole history.                                                                                                      |
| **Cost**         | Prunes before it measures: the FIRST read is the queue itself, which a partial index (`ix_notifications_digest_pending`) answers in one probe — so an hour with nothing owed loads no timezone, no user and no notification.                                                                                                                                                                                                       |

The queue is cleared whether or not the send succeeded, the same posture every other send in this layer takes: the notifications are already in the recipient's feed, so a provider outage must not leave a queue that re-sends the same summary every day until it recovers.

### 9. Auto-snapshot startup catch-up

| Field            | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trigger**      | `date` (one-shot, `run_date=datetime.now(UTC)` at startup)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Service call** | `auto_snapshot_service.run_startup_catchup(session, catchup_days=AUTO_SNAPSHOTS_CATCHUP_DAYS, snapshots_hour_utc=AUTO_SNAPSHOTS_HOUR_UTC)`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **What it does** | Runs the month-end auto-snapshot once if a restart spanned the month-end tick. Fires `generate_auto_snapshots` only when now is within `AUTO_SNAPSHOTS_CATCHUP_DAYS` (3) after the most recent month-end fire time (month-end date at `AUTO_SNAPSHOTS_HOUR_UTC`) **and** no `source='auto'` snapshot exists dated on or after that month-end. Snapshots created here are dated today — a few days late beats a missing month. Necessary because the in-memory job store loses schedule state on restart, so `misfire_grace_time` cannot recover a tick missed while the process was down. |

## Error handling

Every job wrapper is the same shape, with no `try/except`:

```python
async def _job_name() -> None:
    async with AdminSessionLocal() as session:
        await service.method(session)
```

A raising job is isolated by APScheduler itself: the run is abandoned, the scheduler and the other jobs keep running, and the next tick runs normally. APScheduler emits `EVENT_JOB_ERROR` for it, and the one listener `_report_job_failure` logs it at **CRITICAL** with the fixed prefix `SCHEDULED JOB FAILED:`, the job id, the due time and the traceback — a level and a prefix nothing a job logs on its own path uses, so a log alert can key on them; with `SENTRY_DSN` set it is also a Sentry error event carrying the exception. Swallowing the exception inside the wrapper is what let a job that failed identically every run read as one routine log line among many.

The same holds one layer down for notifications. `notification_service.dispatch` / `dispatch_many` swallow a failure on the request path (a notification must never fail the money write that produced it), but a job passes its OWN session to them, and on that path a failure raises into the job and reaches the listener; only a single email or push that cannot be sent is still swallowed, costing that one message. `tests/unit/test_scheduler_config.py` walks the scheduler's call graph and fails on a dispatch a job reaches without `session=`.

## Adding a new job

1. Create an async wrapper function that opens a session and calls the service method.
2. Do not catch exceptions in it: a raising job is isolated and reported by the `EVENT_JOB_ERROR` listener (see Error handling).
3. Add `scheduler.add_job(...)` in `start_scheduler()` with the appropriate trigger (`interval`, `cron`, or `date`).
4. Use `replace_existing=True` and assign a unique `id`.
5. Always set `misfire_grace_time=MISFIRE_GRACE_SECONDS, coalesce=True` (the in-memory store makes a stricter grace unsafe; jobs must be idempotent so a coalesced late run is fine).
6. For jobs that should run on startup, pass `next_run_time=datetime.now()`.
7. Add a configuration constant at the top of the file for any schedule parameters.
