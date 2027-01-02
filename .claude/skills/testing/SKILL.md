---
name: testing
description: Where tests live, how to run them, and what to test in the Renly repo. Use when writing or running tests.
---

# Testing (Renly)

## Current state

- **API tests:** `apps/api/tests/unit/` — pytest, ~3,750 tests across ~135 files covering metrics/date/liquidity helpers, service flows (mocked sessions/repos), schema validation, in-process endpoint behavior, and the structural guards that derive a population from the source and fail on an unclassified member. `apps/api/tests/integration/` adds ~590 more across 41 suites that need a real Postgres (listed below); CI runs them all.
- **Web unit tests:** `apps/web/tests/unit/` — Vitest, split into two projects by file extension (`apps/web/vitest.config.ts`): a **`node`** project for `*.test.ts` (pure functions — the locale/formatting layer under `lib/i18n/`, the `numeric-input` rule kit, EN/ES keyset parity) and a **`jsdom`** project for `*.test.tsx` (React components/hooks driven with React Testing Library + `@testing-library/user-event`, e.g. `LocaleAmountInput`). `vite-tsconfig-paths` wires the `@/*` alias; the jsdom project loads `tests/setup-jsdom.ts` (jest-dom matchers + RTL cleanup). Run both with `pnpm test:web`.
- **Web E2E tests:** `apps/web/tests/e2e/` — Playwright. Run in CI by `ci.web-e2e.yml` (floor paths or the `run-e2e` label on a PR, nightly on `main`). See the `e2e-testing` skill for full conventions, configuration, the CI job, and the playwright-cli workflow.
- **Pre-commit:** `scripts/pre-commit.sh` (called from `.husky/pre-commit`) is the FAST check; the full suites are CI's, whose `ci-api`, `ci-web` and `e2e-required` checks a merge to `main` requires. It runs lint-staged, the staged side's type check (`check:api` when `apps/api/**` or `docs/public/api-reference.md` is staged; `check:web` when `apps/web/**`, `packages/**` or the root `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `turbo.json` / `tsconfig*` is), then only the tests RELATED to the staged files — `vitest related --run` on the web, `scripts/api-related-tests.py` on the API (the test files that import a staged module, directly or through other modules and the conftests; a package `__init__` is not followed, since `check:api` proves the package still imports) — and, whenever code is staged, BOTH apps' cross-app tests (`pnpm --filter <app> run test:cross-app`, a few seconds each), which read the other app's source by path where no import graph reaches. A side's full suite runs instead for a path no import reaches (API: anything but a Python module of `app/` or `tests/`, or a deleted file; web: the lockfile and workspace files, `tsconfig*`, a `package.json`, the Vitest config, the test setup), and both for any other root path (the root `package.json`, root config, scripts, `.husky/`); docs, skills, `.github/` and `*.md` run lint-staged only. A structural guard that derives its population by reading the tree (route coverage, translation parity, the tag and enum guards) is NOT related to the file you add — run the full suite yourself when a change reaches past its imports. `PRE_COMMIT_DRY_RUN=1 bash scripts/pre-commit.sh` prints the plan for the current staged set and then fails, so it can never let a commit through. In CI, `ci.api.yml` and `ci.web.yml` run on EVERY PR (no `on.paths`, so `ci-api` / `ci-web` always report) and a `changes` job picks what each runs from the PR's files, by the hook's own rules: its own side changed (or a root file both read; for the API also any workflow or `docker/api.Dockerfile`, for the web its own workflow) → the full suite; only the OTHER app changed → just its cross-app tests (`pytest -m cross_app` with no database / `vitest run .cross-app.test`) plus Ruff or the Prettier check; docs, skills and markdown only → the Prettier check in `ci-web`, and the API suite skipped. The work runs in `api-tests` (CI API) and in `web-checks` + `web-build` side by side (CI Web); `ci-api` and `ci-web` are separate jobs that always run and pass only when the work they read succeeded or was skipped on purpose — never on a job that failed, was cancelled or was skipped for another reason, since a skipped required check reads as passed. Every push to `main` and every dispatch runs both in full. The full API run uses pytest-xdist (`-n <cores> --dist loadfile`: each file stays on one worker, in order) with one database copy per worker — see Integration test below.
- **Cross-app (parity) tests** read the OTHER app's source to hold two transcriptions of one fact together (error codes, notification events, caps, response fields). They are tagged so the pre-commit hook can run them on every commit: on the API a module-level `pytestmark = pytest.mark.cross_app` (marker registered in `apps/api/pyproject.toml`), on the web the file name `*.cross-app.test.ts(x)`. The tag is not optional and not listed anywhere: `apps/api/tests/unit/test_cross_app_tag.py` and `apps/web/tests/unit/parity-test-tagging.test.ts` DERIVE which test files build a path into the other app and fail on an untagged one — and on a tagged file that reads nothing, so the always-run set stays small. One of them is the enum harness, `apps/api/tests/unit/test_enum_parity.py`: every Python `StrEnum` under `app/` is either paired with its TypeScript list(s) or declared server-only, a web list offering fewer (or more) values than its enum declares exactly which, and any web literal list equal to an enum must be registered — so a new enum, or a new web copy of one, fails there until it is classified.

## Running tests

```bash
# From apps/api
uv run pytest tests/ -v

# From repo root
pnpm test:api        # API tests (pytest on 4 workers, `-n 4 --dist loadfile`: ~30s vs ~60s serially)
pnpm test:web        # Web unit tests (Vitest, single run)

# From apps/web
pnpm test            # Vitest watch mode
pnpm test:run        # Vitest single run (what test:web calls)
pnpm test:e2e        # Playwright E2E
```

## Boundary between layers

- **API logic** (formulas, transformations, repository/service behavior) → pytest in `apps/api/tests/`.
- **Web pure functions** (formatting, locale/i18n helpers, parsers) → Vitest `node` project (`*.test.ts`) in `apps/web/tests/unit/`.
- **Web component/hook behavior** (stateful inputs, effects, caret/DOM logic) → Vitest `jsdom` project (`*.test.tsx`) with React Testing Library, in `apps/web/tests/unit/`.
- **User-facing flows** (login, transactions, dashboard render, navigation) → Playwright E2E in `apps/web/tests/e2e/`. See `e2e-testing` for specifics.

## What to test (API)

**Unit test** (`tests/unit/` — no real database):

- Pure calculation/transformation functions in `services/` or `utils/` (formulas, parsers, date math).
- Service flows with mocked sessions/repositories (`unittest.mock.AsyncMock`, `monkeypatch`).
- Endpoint behavior driven **in-process** (FastAPI TestClient / ASGI transport with overridden
  dependencies — auth, session). These still count as unit tests: no network, no Postgres.

**Integration test** (`tests/integration/` — a live database):

- Tests that need a real Postgres (schema, roles, RLS), each gated on its own env var and skipped
  when unset, so the default `pnpm test:api` run stays green without a DB. CI (`ci-api`) sets all four
  on a Postgres built like `pnpm db:init` and FAILS if any test is skipped, so a new integration suite
  must read one of the four variables (an `xfail` counts as a skip there too — fix the test instead).
  CI runs them in parallel (pytest-xdist): `tests/conftest.py` points each worker (`gw0`, `gw1`, …) at
  `<database>_<worker>`, a copy made beforehand with `CREATE DATABASE <db>_gw0 TEMPLATE <db>`, and refuses
  a `-n` run whose copies are missing rather than let the suites skip. `pnpm test:api` runs on 4 workers too, so with the
  integration variables exported, make `<clone>_gw0` … `<clone>_gw3` first, or run `uv run pytest` without `-n`. Today:
  - `test_rls_isolation.py` — `RLS_TEST_DATABASE_URL` + `RLS_TEST_ADMIN_DATABASE_URL`.
  - `test_account_ledger_drift.py` — `LEDGER_TEST_DATABASE_URL`.
  - `test_group_lifecycle.py` — `GROUPS_TEST_DATABASE_URL` (the BYPASSRLS admin role, `renly_admin`).
    Also account deletion absorbing an orphaned group's pots: every scope-denormalized child
    (reconciliations, both legs of a transfer, snapshots, transactions) ends in its parent's new scope,
    the absorbed pot is then deletable (the RESTRICT foreign keys are the proof nothing still names it),
    and a surviving group's pot is untouched — run with 0032's scope trigger live, which refuses a child
    moved before its parent. Its structural half, `tests/unit/test_scope_children_follow.py`, DERIVES the
    children from the models and fails when a `move_to_scope` misses one, moves one before its parent,
    or a second function writes a parent's or child's `pot_id`.
  - `test_rls_pot_scope.py` — the same two `RLS_TEST_*` vars as `test_rls_isolation.py`, so the two
    run together. Covers the dual-scope policies, whose service layer holds a second copy of the
    same rules — the failure that matters is the two disagreeing, which only a real policy shows.
  - `test_snapshot_scope_queries.py` — `LEDGER_TEST_DATABASE_URL` (the BYPASSRLS admin role, `renly_admin`). Query
    semantics, not visibility: an aggregate bounded before rather than after its filter, and a
    bulk insert whose omitted column only a CHECK constraint rejects.
  - `test_pot_holdings_query.py` — `LEDGER_TEST_DATABASE_URL` (the BYPASSRLS admin role, `renly_admin`). The pot-holdings
    read, whose two properties are decisions rather than accidents: it is NOT filtered on
    `is_active` where the two NAV queries beside it are (an archived holding still blocks deleting
    the pot and still has to be movable out), and it IS filtered by `pot_id` (one pot must never
    read another's, nor a private holding). Both live entirely in the SQL.
  - `test_pot_ownership_delete.py` — `LEDGER_TEST_DATABASE_URL` (the BYPASSRLS admin role, `renly_admin`). The
    baseline-deletion statement, a `DELETE … WHERE` whose two predicates each fail differently:
    without `type = 'opening'` it takes the pot's contributions and withdrawals too, and without
    `pot_id` it takes every OTHER pot's baseline in the database. Seeded with two pots so a
    too-wide predicate shows up as a deletion somewhere it was not asked for.
  - `test_rls_shared_flows.py` — the same two `RLS_TEST_*` vars. The membership policies on the
    shared-flow tables, and specifically the boundary of the second READ branch two of them carry:
    a FORMER member must still see the rows naming an account or card they own (without it their own
    balance silently gains back money it no longer holds) and must see nothing else, and must not be
    able to DELETE the row they can still read — which one `FOR ALL` policy would let them do,
    because Postgres has no `WITH CHECK` for DELETE.
  - `test_notification_queries.py` — `LEDGER_TEST_DATABASE_URL` (the BYPASSRLS admin role, `renly_admin`). The two
    notification statements whose whole correctness lives in the SQL: the fan-out's
    `ON CONFLICT DO NOTHING` against a PARTIAL unique index (Postgres matches a partial index only
    when the statement repeats its predicate, and getting it wrong raises on every send — invisibly
    on the request path, where the dispatcher swallows its own exceptions), and the three feed reads that share one
    WHERE, whose failure is the badge and the list describing different row sets.
  - `test_note_queries.py` — `LEDGER_TEST_DATABASE_URL`. Notes: the on-list / done split, a page order that
    stays total when notes share an instant, what the body CHECKs and the per-user `client_id` refuse, and
    the backup round trip, which adds only the notes an account is missing.
  - `test_notes_api.py` — the two `RLS_TEST_*` vars. The notes endpoints over HTTP with real tokens: a retried
    save stores one note, and never changes it, even when it meets the first one in flight (seen waiting on
    its lock), done and put-back repeat as no-ops, somebody else's note is a 404, and a personal API key is
    refused.
  - `test_task_queries.py` — `LEDGER_TEST_DATABASE_URL`. Tasks: the to-do / done split, both page orders, the
    repeat rules each CHECK refuses and that a request accepts exactly the others, the one task to do a series may have, and
    the backup round trip, which keeps that so when the series moved on since the backup.
  - `test_tasks_api.py` — the two `RLS_TEST_*` vars. The tasks endpoints over HTTP with real tokens: a retried
    save stores one task and never changes it, even when it meets the first one in flight, the list keeps its
    order from one page to the next, moving a task to another day leaves its title alone, done and put-back
    repeat as no-ops, somebody else's task is a 404, and a personal API key is refused.
  - `test_tasks_repeat_api.py` — the two `RLS_TEST_*` vars. Repeating tasks over HTTP, at a fixed time: doing
    one leaves exactly one next, even ticked by several requests at once; the day is the person's own around
    midnight; put back takes the next one's place only when it is untouched; delete takes one time or all; an
    edit moves one time, changes only the end, or starts the pattern again; and a restored series goes on. Which
    day comes next is `tests/unit/test_task_repeat.py`, against a day-by-day walk and hand-read dates: one list,
    `fixtures/task_repeat_days.json`, that the web's `task-repeat.cross-app.test.ts` reads too.
  - `test_savings_goal_queries.py` — `LEDGER_TEST_DATABASE_URL`. Goals: what each CHECK of the four tables refuses,
    what a savings goal needs of its goal when the transaction commits (a trigger, since no CHECK reads two tables), and
    the backup round trip, which puts restored goals after the ones the account has and skips one whose money is damaged.
  - `test_goal_money_queries.py` — the two `RLS_TEST_*` vars. The free money of each currency and what a percentage rule
    gives, held to the dashboard's figures for the same rows, with the cases the two are meant to see differently; and
    that both cost a fixed number of statements. How a goal is going is `tests/unit/test_goal_progress.py`.
  - `test_savings_goals_api.py` — the two `RLS_TEST_*` vars. The savings goals endpoints over HTTP with real tokens:
    every way a goal changes place leaves each group numbered from 0, also with many writes at once; a stale edit is
    refused when it would undo something; a closed goal changes only once reopened; money goes in and out once per id and
    never below 0, also when two requests meet; somebody else's goal is a 404.
  - `test_shared_flow_queries.py` — `LEDGER_TEST_DATABASE_URL` (the BYPASSRLS admin role, `renly_admin`). The three queries
    whose whole correctness lives in the SQL: the `/expenses` UNION (does it return the caller's
    SHARE or the whole expense, and is its page order total across two tables whose ids collide), the
    balance aggregation, and the settlement leg sums' `coalesce(<leg>_amount, amount)`. Seeded with
    one cross-currency settlement whose three figures all differ, so a query reading the wrong column
    shows up as two accounts moving by each other's amount.
  - `test_plan_edit_races.py` — `LEDGER_TEST_DATABASE_URL`, plus `RLS_TEST_DATABASE_URL` for its last class. The
    three writers of a recurring plan's row (an edit, a linked expense, the scheduler) against each other: an edit
    from an old version is refused, a payment in flight is seen by the deletion of an older one, the scheduler
    does not repeat it, and none of them deadlocks with an account or user being deleted. Each race is made with a
    gate that stops one side with its locks held. Mocked suites that reach these services call `stub_plan_locks`
    (`tests/unit/plan_lock_stub.py`) from an autouse fixture.
  - `test_account_reconciliation_replace.py` — `LEDGER_TEST_DATABASE_URL` (the BYPASSRLS admin role, `renly_admin`). Two
    facts about re-reconciling a date, both of which a mocked session can only watch the ORDER of.
    The `(account_id, as_of_date)` UNIQUE constraint, asserted as a refused INSERT rather than as
    behaviour a code path chooses, because the point is that the two-row state is unreachable for
    every caller. And the preview agreeing with the write: the dialog SUBTRACTS the superseded row's
    difference while the save DELETES it and re-derives, so each case reads the preview, saves, and
    asserts the recorded `computed_balance` is the figure the user was shown.
  - `test_ownership_predicates.py` — `LEDGER_TEST_DATABASE_URL` (the BYPASSRLS admin role, `renly_admin`). Every repository
    keyed read or delete (`get_by_*`, `find_by_*`, `delete_*`) that takes a `user_id` alongside another
    parameter, driven against two users' rows: a read must return the row to its owner AND nothing to
    anybody else, and a delete must remove the named user's rows and nobody else's. The predicate IS the
    behaviour, so a mocked session cannot test it at all — deleting `X.user_id == user_id` from four
    repositories left the whole unit suite green, and the two token deletes run on the admin session,
    where RLS cannot backstop them. Also the two funding rules that ask "does this belong to THAT
    MEMBER", which RLS cannot answer. Its population is DERIVED by
    `tests/unit/test_ownership_predicate_coverage.py`, which fails when a new owner-scoped read or
    delete appears with no case here.
  - `test_list_bounds_queries.py` — `LEDGER_TEST_DATABASE_URL`. The list caps and the pager's
    `OFFSET`, seeded PAST the boundary (`MAX_LIST_ROWS + 1` rows, three pages), because a bound
    asserted against fewer rows than it bounds passes with the bound deleted.
  - `test_pot_balance_series_queries.py` — `LEDGER_TEST_DATABASE_URL`. The dated sums the pot value
    series is built on: the `date <= until` and `date >= opening_date` bounds, the scope predicate on
    pot-scoped transfers (which have no `user_id`), and the per-leg column choice on cross-currency
    movements — all in the SQL, where the unit suite's agreement check cannot reach.
  - `test_pot_contribution_value.py` — `LEDGER_TEST_DATABASE_URL`. Contributing a holding moves
    NOBODY's value — a claim spanning the ledger replay, the NAV sum, the balance union and the share
    split, four of which read SQL.
  - `test_pot_fanout_query_count.py` — `LEDGER_TEST_DATABASE_URL`. The dashboard and the pots list
    cost a FIXED number of statements however many pots the caller sees — counted on the wire by a
    cursor listener for users holding 1, 5 and 20 pots — and every batch-over-pots read answers exactly
    what the per-pot read it replaced answers, over a fixture reaching every valuation branch. Its
    DB-free half, `tests/unit/test_pot_fanout_batching.py`, pins one read per source at twenty pots.
  - `test_dashboard_query_shape.py` — `LEDGER_TEST_DATABASE_URL`. Three reads held to the answer they gave
    before being made cheaper: the overview's month-over-month delta derives only the two months it compares,
    and they must equal the full net-worth series' last two in every display mode (each term reaching them by
    a different route — a forward-filled investment, cash, a card balance, a pot share); one `RateLookup` per
    dashboard request in every mode; and the payments calendar's paid badges, read in a batch per distinct
    date, cost the same statements for 5 cards as for 10 and match a literal for each way a settlement can
    fall relative to the statement it pays.
  - `test_bind_parameter_cliff.py` — `LEDGER_TEST_DATABASE_URL`. asyncpg refuses a statement carrying more
    than 32,767 bind parameters and `in_(ids)` binds one per id, so every repository read chunked through
    `repositories/utils.chunked` is driven PAST the cap and must answer what it answers under it — ids
    repeated and shuffled, and again one id per chunk (rows and order unchanged) — plus the auto-snapshot
    job over more holdings than the cap. Its DB-free half, `tests/unit/test_in_chunking.py`, DERIVES every
    repository `IN` over a caller list and fails on one that is neither chunked nor named bounded with a
    reason, and on any unchunked one the scheduler can reach.
  - `test_reminder_dispatch_batching.py` — `LEDGER_TEST_DATABASE_URL`. The overdue-pot reminder costs a
    FIXED number of statements and holds ONE connection however many pots are due — counted on the wire
    and at the pool for 1, 10 and 100 due pots — and the batched dispatch tells everybody exactly what one
    dispatch per pot did (rows, emails, pushes, stamped browsers), over a fixture reaching every
    recipient branch: channels off, feed off, email off, the daily digest, a deduped repeat.
  - `test_obligation_reminder_isolation.py` — `LEDGER_TEST_DATABASE_URL`. One bill whose dispatch fails
    with a real database error on the job's own session does not stop the bills after it: each failure
    is rolled back and logged, the rest are sent, and the job still raises the first failure.
  - `test_rls_force_role_model.py` — the two `RLS_TEST_*` vars. The role model itself: every policied
    table and every table with a `user_id` / `group_id` / `pot_id` column is ENABLEd and FORCEd
    (derived from the catalogue) and the tables WITHOUT RLS are exactly the pinned global reference
    tables (`GLOBAL_REFERENCE_TABLES` in `tests/unit/test_schema_parity.py`, whose static twin reads
    `01_create_tables.sql` on every commit, without a database), the roles carry the attributes the model depends on, the
    `SECURITY DEFINER` functions are owned by `renly_policy_definer` and it reads only what they read
    (table and column grants alike) and each pins its `search_path`, tables a migration creates reach `renly_app` with their grants, and `row_security = off` is the loud
    guard. It also reads a group and a pot as `renly_app` under a NOSUPERUSER owner — directly when the
    database's owner is one, and otherwise by re-owning the owner's objects to a throwaway role inside a
    rolled-back transaction, because a superuser owner hides the defect it pins.
  - `test_role_model_guard_catalogue.py` — the two `RLS_TEST_*` vars. The catalogue read behind the
    production startup refusal (`app/role_model_guard.py`), whose verdict the unit tests drive with the read
    stubbed: as `renly_app` it sees itself and exactly the tables `pg_policies` names, all FORCEd, with
    their real owner; on an admin connection it names a table stripped of FORCE or of RLS (inside a
    rolled-back transaction), the BYPASSRLS role it runs as, that role acting as the owner (it is a
    member of it), and the owner's membership of `renly_policy_definer` (read under `SET LOCAL ROLE`).
  - `test_rls_reagreement_confirm.py` — the two `RLS_TEST_*` vars. Who may confirm a re-agreement and
    what the confirmation locks: the affected-seat expression and the lock live only in the policy, with
    a second copy in the service that must not disagree with it.
  - `test_rls_shared_audit.py` — the two `RLS_TEST_*` vars. The audit trail's policy (its second,
    pot-visibility branch), the grants that make it append-only while its cascades keep working, and the
    counterparty-delete policy on `pot_ownership_events`.
  - `test_shared_account_reconciliation.py` — the two `RLS_TEST_*` vars. A pot's account becoming
    reconcilable: which row a reconciliation locks (a locking read is governed by the UPDATE policy), who
    may write one, and the column grant that caps what an update may touch.
  - `test_rls_account_scope_move.py` — the two `RLS_TEST_*` vars. Moving an account into a pot and back
    through the service as `renly_app`, with and without reconciliations (whose denormalized scope must
    follow it), and the trigger holding every reconciliation to its account's scope: each refused row is
    one the policies admit, and between them they differ from the account in the user alone, the pot
    alone and both, so a trigger comparing one column is caught; an update naming each column alone
    pins which columns it fires on; and a refusal is proven identical whatever an unseen account holds,
    because the trigger runs after the policies. A view-only member still reconciles.
  - `test_rls_transfer_scope.py` — the two `RLS_TEST_*` vars. The trigger holding every transfer to BOTH
    legs' scope: misplaced rows differing from their legs in the user, the pot, both, or one leg only
    (each direction), an update naming each of its four columns alone, one row the request role's policy
    admits on accounts it cannot see; an edit re-pointing a transfer at another scope's accounts refused
    with 400 and the row unchanged; and two two-connection races — a pot transfer created during an absorption (which
    waits on the absorption's FOR UPDATE through its foreign keys) and a private one created during a
    move into a pot (which waits on the service's own lock) — each refused, with no transfer drifted.
  - `test_update_column_privileges.py` — the two `RLS_TEST_*` vars. Every UPDATE the application can
    issue, DERIVED from `app/` (Core `update()`, upserts, ORM attribute writes on typed rows, raw SQL),
    held to what `renly_app` may update in the catalogue — a table granted per column refuses a statement
    naming any other column, as the request role only. The derivation itself is pinned without a
    database by `tests/unit/test_update_write_derivation.py`; its header says what it cannot see.
  - `test_card_liability_queries.py` — `LEDGER_TEST_DATABASE_URL`. Two figures a card debt reaches the
    user through, each one operator from a wrong answer: the net-worth evolution SUBTRACTS a real card's
    balance (every earlier assertion ran with a zero card, where `- card` and `+ card` agree), and the
    payments calendar bills the statement a due date pays when the closing and due days coincide (last
    month's, turning Paid on a settlement inside the month between them).
  - `test_card_list_query_count.py` — `LEDGER_TEST_DATABASE_URL`. The card list, and the delete-blocker
    read behind its `has_expenses` flag, cost the same number of statements at 1, 5 and 20 cards (the
    blocker read exactly one per kind of row that can name a card), with every flag right.
  - `test_auth_lifecycle.py` — the two `RLS_TEST_*` vars. The real app with only its sessions swapped and
    `get_current_user` NOT overridden (every unit endpoint test overrides it): logout ends every session
    through the session-epoch check, the RLS user is set before the user row is read, an unverified address
    cannot log in, and an account's opening date locks once money links to it.
  - `test_auto_snapshot_catchup_probe.py` — `LEDGER_TEST_DATABASE_URL`. The startup catch-up's one SQL
    probe ("an AUTO snapshot dated on or after the month-end"), whose two predicates the unit tests fake.
    Seeded in 2091, because the probe is global by design.
  - `test_exchange_rate_writes.py` — `LEDGER_TEST_DATABASE_URL`. The two statements the rate history is
    written with: the history fill's `ON CONFLICT DO NOTHING` leaves an existing rate exactly as it was and
    counts only what it inserted (so a second run reads zero), and the upsert writes each row under its own
    date. Seeded in 1990, before any real rate, because the table is global.
- **Which role each URL names.** `RLS_TEST_DATABASE_URL` is `renly_app`; every other var, including
  `RLS_TEST_ADMIN_DATABASE_URL`, is `renly_admin` — never the owner, which under FORCE reads nothing when
  it is a NOSUPERUSER and everything when it is a superuser, so neither exercises what the suites assert.
  All four must carry the `postgresql+asyncpg://` prefix. To run the RLS suites production-shaped, build
  the database `OWNER` a throwaway NOSUPERUSER NOBYPASSRLS role: run `apps/api/database/00_roles.sql`
  against it as the superuser, then apply `01_create_tables.sql` as that role.
- **Reach for one when the PREDICATE IS THE BEHAVIOUR.** A repository method whose whole job is a
  `WHERE` clause cannot be tested through a mocked session: the mock returns what the test told it to,
  so the assertion reads the same whether the clause is there or not. Ownership scoping is the
  canonical case — and when several methods share the shape, DERIVE the population from the source
  rather than listing it, or the next one added is unpinned by default.
- **Reach for one when the same fact is stated in two queries.** A unit test mocks repositories, so
  it cannot notice that two SQL statements which must describe the same row set have stopped
  agreeing — it will happily pass on both the right answer and the wrong one. Assert the two against
  a real database instead, and prove the guard fails when you break one of them on purpose.
- **Reach for one when a query DECIDES something destructive.** A correlated `EXISTS` / `NOT EXISTS`
  pair, a `DELETE … WHERE`, or any predicate whose wrong answer removes a row rather than merely
  hiding one cannot be validated by a mocked session at all — the mock returns whatever it was told
  to. Drive the real repository function against a real database, cover the near-miss cases (not only
  the ones that obviously qualify), and break the predicate one clause at a time: a case list that
  only contains obvious qualifiers will pass even after a whole clause is deleted.

**Don't test:**

- Framework behaviour (FastAPI routing, SQLModel field types)
- Simple CRUD with no logic (list, get by id, delete)

## What to test (Web unit)

**`node` project — pure functions** (`apps/web/tests/unit/*.test.ts`):

- The locale/formatting layer (`getLocaleTag`, `formatValue` / `formatAmount`, date formatters, the
  `numeric-input` rule kit + separators + grouping/caret helpers), and structural invariants like
  EN/ES translation keyset parity.
- Import from `@/…` exactly as app code does (the `@/*` alias is wired via `vite-tsconfig-paths`);
  import JSON fixtures (e.g. `translations/*.json`) by relative path — the alias plugin does not
  rewrite `.json` imports.
- Assert against manually-computed expected values per locale (e.g. `formatValue(1000, { locale: 'es' })`
  === `'1.000'`) — never by calling the formatter twice.

**`jsdom` project — component/hook behavior** (`apps/web/tests/unit/*.test.tsx`):

- Render with `@testing-library/react` and drive with `@testing-library/user-event`; assert the DOM
  the user sees (input `value`, caret via `selectionStart`, `aria-*`) and the values a controlled
  component emits via `onChange`. Reserve this for genuinely stateful/DOM-coupled logic that pure
  helpers can't cover (e.g. `LocaleAmountInput`'s live grouping + caret, resync/precision effects) —
  extract and node-test the pure parts first.
- Components that read locale/timezone render under a `NextIntlClientProvider` (pass `locale` +
  `messages={{}}` + `timeZone`, or the real `translations/<locale>.json` when the copy itself is the
  thing under test); a controlled input needs a small stateful harness that feeds `onChange` back as
  `value`. Prefer `keyboard` + a manual `setSelectionRange` over `type` when a test needs the caret at
  a specific position.
- **A component that renders a RADIX primitive cannot currently be tested here.** `apps/web` and
  `packages/ui` declare different React ranges, so pnpm installs two copies; `vitest.config.ts`'s
  `dedupe` collapses the direct imports but a transitive dependency reached through `@repo/ui` (Radix)
  still resolves its own, and the render dies with `Cannot read properties of null (reading
'useState')` from inside the Radix component while everything around it renders fine. The message
  points at React, not at the duplication, so it is worth recognising rather than debugging. A
  `resolve.alias` in the vitest config does NOT fix it (tried). Until the two ranges are aligned, test
  such a component's logic through what it renders WITHOUT the primitive, or cover it in the browser.

**Don't unit-test on the web:** framework behavior, or full multi-page user flows (those are Playwright
E2E). Keep a jsdom test to a single component's behavior.

## Two assertions that pass on the failure they exist to catch

- **A translation-parity check must assert the KEY PATH IS ABSENT from the output, never that the result
  is truthy.** next-intl (`createTranslator`, and the app at runtime in production) answers a missing
  message by returning its own key path — a non-empty string — so `expect(t(key)).toBeTruthy()` passes
  on exactly the missing key it was written to find. Assert `expect(t(key)).not.toContain(key)` instead,
  and prove it by deleting a real key.
- **`SELECT … FOR UPDATE` on an RLS table applies the UPDATE policy's USING clause, not the SELECT
  one.** That decides who may take a lock, and it is a live-database fact no unit test can substitute
  for: a path that locks a parent row to serialise itself will work for one role and silently return
  nothing for another. Where a lock is load-bearing, pin the roles that may take it in
  `tests/integration/`, in both directions.

## File structure

```
apps/api/tests/
├── unit/           # no real DB: pure functions, mocked-session services, in-process TestClient
└── integration/    # live-DB only (env-gated; skipped by default)

apps/web/tests/
├── unit/           # Vitest — *.test.ts on node (pure functions), *.test.tsx on jsdom (components, RTL)
├── setup-jsdom.ts  # jsdom project setup: jest-dom matchers + RTL cleanup
└── e2e/            # Playwright (see the e2e-testing skill)
```

`apps/api/tests/unit/conftest.py` holds ONE autouse guard and nothing else: it fails any unit test
that opened a real privileged session. Every service takes its session from the caller, which is what
makes the unit suite DB-free by construction — `notification_service` is the one exception, and two of
its functions open their own, because both do something no request connection may: `dispatch` writes
rows for OTHER users into a table with no INSERT policy, and `subscribe_push` detaches a browser from
whichever account held it before. A unit test reaching either would connect to whatever
`DATABASE_ADMIN_URL` names, which on a developer's machine is their real data, and `dispatch` would do
so silently (on the request path it swallows every exception). The guard therefore records rather
than raises, and asserts at TEARDOWN, because a raise inside dispatch is exactly what dispatch ignores.
Reaching it usually means a producer was driven without stubbing `notification_service.dispatch` —
which is also what lets a test assert WHAT was announced.

`apps/api/tests/conftest.py` holds ONE autouse guard for the whole suite, unit AND integration: no test
can reach a real email or push provider. A developer's `.env` (and a worktree's copy of it) sets
`EMAIL_PROVIDER=resend` with a live key, and a test once sent real email through it. The guard forces the
console email adapter for every test and replaces httpx's REAL network transports — and the request
methods of curl_cffi, the client yfinance fetches through — with a recorder that refuses every request
and fails the test at teardown (again because the refusal lands inside code that swallows it). Fake clients, `MockTransport` and the ASGI test transport are untouched, so a test that
stubs its HTTP keeps working; a test that means to show a refusal takes the `no_real_provider` fixture
and empties its record (`tests/unit/test_no_real_providers.py`). Still set `EMAIL_PROVIDER=console` in
the shell for any script or server run outside the suite.

Apart from those guards, API tests build their own fixtures/mocks per file.

## Fixtures

- Use `pytest-asyncio` for async services/routes.

## Assertions

- Test the formula result with known inputs and manually computed expected values — don't test by calling the formula twice
- For currency conversion: use hardcoded exchange rates in fixtures, not live API calls
