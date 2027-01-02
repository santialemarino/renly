---
name: e2e-testing
description: End-to-end browser testing in Renly using Playwright. Use when working on apps/web features, writing E2E tests, or verifying UI behavior with playwright-cli during implementation.
---

# E2E testing (Renly)

End-to-end browser testing with Playwright for `apps/web`. This skill describes how E2E lives in the repo, when to use it, and how to use `playwright-cli` for in-the-loop verification during implementation. For the broader testing context (API unit tests, pytest), see the `testing` skill.

## Architecture

Three layers, independent:

1. **Test library (`@playwright/test`).** Tests live in `apps/web/tests/e2e/`, run with `pnpm test:e2e` from `apps/web/` or via `pnpm --filter web test:e2e` from the repo root. Configured in `apps/web/playwright.config.ts`. This is the deterministic verification contract.
2. **CLI (`@playwright/cli`).** Installed globally on the dev machine. Use during feature implementation to drive a real browser, verify behavior, capture screenshots and videos. Does not produce committed tests by itself; the agent uses it to verify what was built and then writes a corresponding `.spec.ts` if a persistent test is warranted.
3. **CI workflow.** `.github/workflows/ci.web-e2e.yml` runs the whole suite against a production build — on a PR when it touches the floor or carries the `run-e2e` label, every night on `main`, and on demand. See "CI" at the end of this file.

## When to write a Playwright test

Write a `.spec.ts` when:

- A critical user flow needs regression protection (login, transactions, dashboard load).
- A bug was found in a user-facing flow and a test would prevent regression.
- A feature involves multi-step interaction that unit tests cannot cover.

Do not write a `.spec.ts` when:

- The change is backend-only, API-only, or docs-only.
- The change is a tiny visual tweak with no behavioral impact.
- The flow is covered by an existing test (extend instead of duplicating).

## Where tests live

```
apps/web/
├── playwright.config.ts
├── tests/
│   └── e2e/
│       ├── <feature>.spec.ts
│       └── helpers/
│           └── <name>.ts
└── package.json   # scripts: test:e2e, test:e2e:ui, etc.
```

- One file per feature or flow. Kebab-case names: `login.spec.ts`, `create-investment.spec.ts`.
- Helpers (factories, fixtures, auth setup) under `tests/e2e/helpers/`.
- No grouping by type (no `smoke/`, no `regression/`) — use Playwright `@tag` annotations on tests instead when categorization is needed.

## Running tests

**First-time setup (one-off per machine):** browser binaries are not part of `pnpm install`. Run once:

```bash
pnpm --filter web exec playwright install chromium
```

From `apps/web/`:

```bash
pnpm test:e2e             # headless, single browser
pnpm test:e2e:ui          # Playwright UI mode (recommended for development)
pnpm test:e2e:headed      # headless: no, visible browser
pnpm test:e2e:debug       # Playwright Inspector
pnpm test:e2e:report      # open last HTML report
```

Prerequisite: dev server must be running. In another terminal, from the repo root:

```bash
pnpm dev
```

If `pnpm dev` settles on a port other than 3000 (e.g. Next auto-bumps to 3001 when 3000 is busy), pass `PLAYWRIGHT_BASE_URL=http://localhost:<port>` when running tests. An empty `PLAYWRIGHT_BASE_URL=""` falls back to the default.

**While iterating, run only what the change touches**, and read the failure as it happens:

```bash
pnpm test:e2e tests/e2e/a11y-routes.spec.ts --reporter=line -x   # one spec, stop at the first failure
pnpm test:e2e --grep "@a11y" --reporter=line                     # every spec with a tag
pnpm test:e2e --grep "/expenses" --reporter=line                 # tests whose title matches
pnpm test:e2e --last-failed --reporter=line                      # re-run only what failed last time
```

`--reporter=line` prints one line per test and the full error at the failure, instead of the list
reporter's wall; `-x` (`--max-failures=1`) stops the run there. The full suite is not run locally —
CI runs it (see "CI").

**Which web server to run against.** For a run that edits nothing — verifying a change, reviewing a PR,
proving a guard — use a production server: `pnpm build:ui`, `pnpm --filter web exec next build`, then
`pnpm --filter web exec next start --port <port>` from the repo root (same env overrides as `next dev`).
Measured 2026-10-08 on the same 86 tests (`a11y-routes.auth`, `locale-text-clipping.auth`,
`money-overflow.auth`): `next dev` held a 6.4 GB footprint and took 670–690 s; the production server held
0.5 GB and took 306 s after a 22 s build, with no cold-compile timeouts. Use `next dev` while implementing,
where hot reload pays for itself; a fix found during a production run costs a ~25 s rebuild. Measure a
dev server with macOS `footprint`, not RSS — RSS drops as it swaps.

**To run the AUTHENTICATED specs, name an account:**

```bash
E2E_EMAIL=you@example.com E2E_PASSWORD=... pnpm test:e2e
```

Without both, the `chromium-authenticated` project does not exist and only the signed-out specs run —
the suite still exits 0. See "Auth and storage state" below.

**To also scan the admin pages, name an admin account** with `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD`
(shell vars, like the two above). An account becomes an admin only in SQL, against the database the
API under test uses (a throwaway clone, never a shared dev database):
`update users set is_admin = true where email = '<admin email>';`. Without them the admin scans skip.

**They are shell vars, and deliberately NOT in `.env`.** Playwright reads no dotenv file, so a value
placed in `apps/web/.env` looks configured and reaches nothing. They also stay out of `.env.example`
for the same reason the API's four `*_TEST_DATABASE_URL` vars do: they are per-developer test
credentials rather than deploy-time configuration, and one of them is a real password.

**`E2E_API_URL`** joins them. `globalSetup` reads it on every run to check the API is up before any
test starts, and specs use it when they assert something the DOM cannot show — a figure the page
abbreviates, or two endpoints that must agree — or seed data they are not testing. It defaults to `http://localhost:8000`, so it
is optional, and it stays out of both env files for the same reason the two above do. A spec reaching
the API gets its bearer token from `apiToken()` in `tests/e2e/helpers/api.ts` (which also exports
`API_BASE`). That reads the token from the session globalSetup saved, via NextAuth's
`/api/auth/session`, and never calls `POST /auth/login`. The API allows five logins a minute, and
Playwright restarts the worker after every failed test, re-running each `beforeAll`. A spec that logged
in there turned a handful of real failures into a wall of `429`s that hid the regression.

**`CI` env var:** the config respects `CI=true`/`1`/`yes` (case-insensitive truthy) to enable `forbidOnly` + `retries: 2`. Explicit `CI=false` or `CI=0` opts out, even though they are non-empty strings. In CI the config also adds the `github` and `json` reporters (see "CI").

## Conventions

### Selectors

Order of preference:

1. `getByTestId('...')` using `data-testid` attributes added explicitly to elements.
2. `getByRole('button', { name: 'Save' })` for semantic elements with clear accessible names.
3. `getByText('...')` only when the text is stable, untranslated, and unambiguous.
4. CSS selectors as last resort.

**`data-testid` is a forward-going convention.** Most components still carry none. When writing a new
spec, add the testids you need to the components it touches as part of the same PR. Naming convention:
kebab-case, scoped to context: `login-email-input`, `investment-create-submit`. Treat the testid addition
as a normal frontend change (commit it alongside the spec).

Two things about where the attribute goes:

- **A shared primitive takes ONE testid, not one per call site.** `ConfirmDialog`'s confirm button
  carries `confirm-dialog-confirm`, so every destructive confirm in the app is already reachable.
- **A component whose props are an explicit list will not forward it.** `LocaleAmountInput`,
  `RowActionButton` and `StyledHint` all declare their props rather than extending React's, so
  `data-testid` is a type error until the prop is declared — each takes it as `testId` because each
  chooses which element to put it on. Prefer that over keying on an accessible name: those are
  translated, so `getByRole('button', { name: 'Delete' })` passes only in whichever locale the run
  happened to load, and silently matches nothing in the other.
- **A testid can be DERIVED from a prop the primitive already has.** Every `DismissableHint` renders
  `hint-<storageKey>`, so all of the app's contextual nudges are reachable from one definition instead
  of a testid per call site — the currency hint is `hint-currency-hint-dismissed`. Reach for this
  whenever a family of instances is already distinguished by a prop.

### Acting on a server-rendered element

A page loaded with `goto` is visible and actionable before React has hydrated it, and React does not
replay a pointer MOVE aimed at content it has not hydrated yet. Radix opens a tooltip on `pointermove`,
so a `hover()` sent in that window is lost for good — the trigger never changes state and no wait on
the tooltip can recover it. Before hovering anything whose handler is React's (a tooltip trigger, a
hover card), call `waitForHydration(locator)` from `tests/e2e/helpers/hydration.ts`: it waits until
React has attached that element's props, which is the moment its handlers exist. Do not retry the
hover in a `toPass` loop instead: that hides the race rather than waiting for the condition. A CSS
`:hover` needs neither.

The same window loses a keystroke and can lose a click: a server-rendered trigger takes focus before it
has handlers, so `focus()` + `Enter` (or typing into a field) right after `goto` can open or change
nothing, and the spec then fails on a state that never came (seen 2026-10-25 in
`focus-system.auth.spec.ts`, failing every retry on one CI run and passing on the next). So the first
key or click a spec sends to a freshly loaded page waits for that target's hydration too.

### The browser's clock and language

`playwright.config.ts` pins every context to `timezoneId: 'UTC'` and `locale: 'en-US'`, and
`globalSetup` signs in with the same two. Every date the suite writes is a UTC date — specs build theirs
with `toISOString()`, the CI seed with `date -u` — and an account with no stored zone has its "today"
read in UTC by the API. The protected layout auto-syncs the account's zone to the BROWSER's, so a browser
left in the machine's own zone (UTC-3 in Buenos Aires) moved the app's "today" a day away from the
spec's for three hours every evening. A spec that needs Spanish sets the `NEXT_LOCALE` cookie itself; a
spec that needs another zone sets `timezoneId` with `test.use`. Locally the run therefore syncs the e2e
account's zone to UTC, if it is in auto mode.

### Auth and storage state — how the harness actually works

Two projects over one `testDir`, split by FILE NAME:

- **`chromium`** runs everything that is not `*.auth.spec.ts` — the signed-OUT specs. It carries a
  `testIgnore` on that pattern rather than merely omitting a `testMatch`, because a project without one
  matches every file in `testDir`, so the authenticated specs would otherwise run a second time with no
  session and fail on pages they never reach.
- **`chromium-authenticated`** runs `*.auth.spec.ts` with the storage state below, and **exists only
  when `E2E_EMAIL` and `E2E_PASSWORD` are set**. Unset, the project is absent and the suite still exits
  0 on the logged-out specs — the same env-gating the API's `tests/integration/` suites use, and for the
  same reason: a fresh clone has no seeded account, and a suite that fails there teaches people to
  ignore it. `tests/e2e/helpers/auth.ts` reads both vars, so the config and the setup can never
  disagree about whether to run.

`globalSetup` (`tests/e2e/global-setup.ts`) logs in ONCE and saves the browser state to
`tests/e2e/.auth/storage-state.json` (gitignored — it holds a live session cookie). It **drives the real
login form** rather than posting to NextAuth's credentials callback, which is a deliberate deviation
from the obvious "authenticate programmatically": the callback needs a CSRF token paired with its own
cookie and the session cookie's name depends on whether the origin is secure, so a protocol-level login
is three assumptions about a library's internals, each of which fails by returning 200 and no session.
One scripted form submission per run costs a second and assumes nothing. The login fields therefore
carry testids (`login-email-input`, `login-password-input`, `login-submit`) like any other spec target.

**Verify the session in `globalSetup`, and say what failed.** Rejected credentials never leave `/login`,
so the wait for a URL change times out — catch it and re-throw naming the cause, because a bare
`waitForURL exceeded` names a symptom. Then load a protected route and check it did not bounce back,
which catches the other failure (accepted, then unusable — an unverified account, a stale epoch). Saving
an unauthenticated state instead makes every authenticated spec fail as a redirect to `/login`, N
confusing failures away from the one real cause. Delete any stale state file before starting, so a
failed setup cannot leave the previous run's session for the next one to load.

**A second saved session, for the admin pages.** With `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` set,
globalSetup signs that account in the same way and saves `tests/e2e/.auth/admin-storage-state.json`
(`ADMIN_AUTH_STATE_PATH`), after checking it really is an admin (an admin page that renders the
not-found page fails setup by name). A spec that needs it loads it with
`test.use({ storageState: ADMIN_AUTH_STATE_PATH })` inside a `describe` that skips when
`e2eAdminCredentials()` is null. It is a separate account rather than the harness one made admin, so
every other spec keeps seeing a regular user.

**A third saved session, for the spec that renames its account.** With `E2E_RENAME_EMAIL` /
`E2E_RENAME_PASSWORD` set, globalSetup signs that account in too and saves
`tests/e2e/.auth/rename-storage-state.json` (`RENAME_AUTH_STATE_PATH`); `account-name.auth.spec.ts`
loads it and skips when `e2eRenameCredentials()` is null. `PATCH /me` allows five renames an hour per
account, counted in the API's memory, so the spec makes ONE rename an attempt, never restores it, and
runs on an account nothing else reads: a retry can then neither hit the limit nor leave the harness
account renamed. To run it locally, make the account in a CLONE of the dev database, as CI does: register an
`@example.com` address through `POST /auth/register` with `SIGNUP_MODE=open`, then
`update users set email_verified_at = now() where email = '<address>'`, and export both variables.

**A spec never really logs out a saved session.** `POST /auth/logout` ends every session of the account, so the
specs running beside it, and every one after, lose theirs. The logout test in `notes.auth.spec.ts` answers the
action in the browser instead and drops only its own cookies.

Login flow tests are the exception to reusing the state — they exercise the UI auth path.

### Seed data

Tests do not assume preexisting state, and an authenticated spec runs against a REAL account with real
history — so it must also never depend on, or leave behind, a row of its own. Factories live in
`apps/web/tests/e2e/helpers/factories.ts` and the pattern is a **marker**: a per-run unique string
written into a free-text field (an expense's notes), with every assertion and every cleanup scoped to
the row carrying it. That is what removes the need for an id, since the marker comes back on the list
page as something a locator can find. The flow a spec is TESTING goes through the UI, create and
cleanup alike. Data it is NOT testing, such as the group and collection a layout sweep needs on screen,
may be seeded and removed through the API (`helpers/api.ts`), which is faster and deterministic, and it
is still marked. Either way, clean up in a `finally` or an `afterAll`, and make the cleanup a no-op when
the row is already gone so it is safe to call unconditionally. "Gone" is read off the LIST, never off a
page that is not on screen yet: a row count taken before the list renders is 0 for a row that exists — the
UI cleanups in `factories.ts` wait for the page's own toolbar first, and a cleanup that skipped that wait
leaked its row on every run.
A spec that temporarily changes ACCOUNT STATE rather than adding a row (a setting such as
`onboarding_completed`) reads the value first and restores it in `afterAll` — and a run killed before
`afterAll` can leave it changed, so check that setting on the account before trusting the next run.

**A round trip is ONE test, not two.** Splitting create and delete across tests makes the second depend
on the first having run — and with `fullyParallel: true` the two can land on different CI shards, each
with its own database, so the second would find nothing. Every test in a file must pass on its own; a
file that genuinely cannot opts out with `test.describe.configure({ mode: 'default' })`, which keeps it
whole on one shard and in order.

**A long sweep is one test per page, not one test per language.** `--shard` divides the suite by test
COUNT, not by time, so a single test that sweeps every page for a minute weighs as much as a one-second
test and leaves its shard minutes behind the rest (the text sweep's two such tests once made one shard
take twice as long as the others). The money and text sweeps run one test per page and language.

### Text that must not be cut off

`tests/e2e/helpers/overflow.ts` answers one question for any selector: is any matching element's text cut off? It checks the element's own box (`scrollWidth > clientWidth`, which is also what a `truncate` ellipsis looks like), the box an inline element's text sits in, and every `overflow: hidden` / `clip` ancestor — stopping at a scroll container, since content past a scroller's edge is one scroll away. It measures the laid-out TEXT through a Range, because a clipped element's own box is exactly as wide as the clip. Use `findSettledClipping(page, selector)` (it waits for fonts and animations, and re-measures briefly while a layout converges), and always check `matched` as well as `clipped`: an empty page has nothing clipped. The money sweep is the reference use — `[data-money]` on every money page, at eight widths, in both locales, with the page list derived by a unit test.

The TEXT sweep (`locale-text-clipping.auth.spec.ts`) asks the same question of every text on every app page — derived from the `app/(protected)` route tree by `helpers/text-pages.ts`, with dynamic routes resolved from the seeds (`helpers/money-seed.ts`, and `helpers/group-seed.ts` for a group, a name-only seat, a shared expense and an empty pot) or skipped with a reason (`tests/unit/text-sweep-coverage.test.ts`) — at 360/390/768/1024/1280, in Spanish and in English, because Spanish copy runs 20-30% longer than the English it was sized for. `helpers/text-clipping.ts` tags every element holding its own visible text and defines the one exception, an **allowed truncation**: the element's own box is the only failure, it draws a real ellipsis (`truncate` on a block — on a flex container it draws none), it offers the whole text through a `title` or a tooltip the sweep opens and reads (by hover AND from the keyboard: the text, or the control around it, is in the tab order, focus opens the tooltip, Escape closes it), and it still shows at least 6em. Every `TruncatingTooltip` on a page is also held to its tab-stop contract (text that fits is not a stop unless it holds focus; cut text is one, unless it sits inside a control), counted per kind over a language's WHOLE sweep so the sweep fails when it met none of one: the sweep is one test per page, so the count is made in `afterAll` when one worker ran every page of the language (a local or nightly run), and in CI's merged report from the `tab-stops` annotation each page's test leaves (step 7 below). "Control" is `CONTROL_SELECTOR` (`lib/constants/controls.ts`), the one definition the component uses too — links, buttons (disabled too), fields, editable regions, widget roles, never a bare `[tabindex]`, because `Table`'s scroll container becomes a focusable region while it overflows and may hold stops. `truncating-tooltip.auth.spec.ts` walks the contract with real Tab presses, paints the ring, and pins the rest on `/expenses`: no `aria-describedby` on the open trigger, a focused note that stops being cut keeps focus, a hover over fitting text leaves no open behind once it is cut, a focusable region around the table does not take the note's stop, and a tap mounts no tooltip even for a frame (a MutationObserver records every mount — a flash closes before a final count could see it). Wait for the cut note to carry `tabindex=0` before any hover or tap: before hydration nothing handles them, and such a test passes on any code. `truncation-rule.spec.ts` pins each clause on a page built to break it, and `overflow-harness.spec.ts` pins the harness itself through BOTH sweeps (a flex item squeezed to no width, a zero-height wrapper, a figure clipping itself vertically — all reported; Recharts' 0×0 wrapper — not). A page proves it was checked by having text of its own inside `<main>` (the shell's text is on every page, so a whole-page count cannot fail) and by not rendering the not-found page or the error boundary — read off the settled screen rather than assumed from a status. A finding is fixed in the layout (let a row wrap, stop a control shrinking), or, for text that may legitimately be long, with `TruncatingTooltip`; a finding that needs shorter Spanish copy is a product question, not a layout fix.

### Navigation

A protected page has no route loading state: a navigation keeps the old page until the new one is
complete and swaps it in at once, and a full load sends the page whole. Two guards pin the behaviour,
both on a production build:

- **`navigation-no-blank.auth.spec.ts`** clicks every page the sidebar links to (derived from
  `config/nav.ts`) from another page and samples `<main>` on every animation frame: never empty, never
  both pages, no layout shift. It fails the moment a `loading.tsx` or a fade comes back.
- **`navigation-pending.auth.spec.ts`** holds the navigation's request in the browser
  (`delayNavigationTo` for a fixed time, `holdNavigationTo` until the test releases it) so the wait is
  real on any machine: the clicked item is active from the click, the progress bar and the busy, dimmed
  `<main>` appear only past `NAVIGATION_PENDING_DELAY_MS` (read from the samples, never expected by a
  fixed moment: the delay's timer only promises not to fire early) and go on the swap, a newer click takes over, back/forward and a programmatic query navigation, the error
  boundary clearing them, and the reduced-motion twins.

The frame sampler in `tests/e2e/helpers/navigation.ts` (`startSampling` / `markClick` / `stopSampling`)
records, per frame from the click, whether the old page's text, the new page's text, the bar and
`aria-busy` are on screen and which sidebar items are active, plus the layout shifts.

### Accessibility (axe)

Every page and every kind of overlay is scanned by axe (`@axe-core/playwright`), zero tolerance, in
both locales. The pieces:

- **The fixture — `tests/e2e/helpers/axe.ts`.** Import `test`/`expect` from it instead of
  `@playwright/test` and the test gets `makeAxeBuilder()`: an `AxeBuilder` preset to the tags
  `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice`. `best-practice` is deliberate — it
  holds `page-has-heading-one`, `region` and `landmark-unique`, the class the first audit found. Hand
  the results to `expectNoA11yViolations(page, results, testInfo, name, { wholePage })`: it attaches
  the full result as JSON to the report, then fails on any violation, printing one line per rule with
  every element it fired on. A whole-page scan also checks that every tag the project decided on
  reached axe: asked for in the run, and carried by at least one rule in the result — so a tag
  dropped from the builder or renamed by an axe upgrade goes red by name. A decided tag that NO
  runnable rule carries yet stays in the preset but sits in `NOT_YET_RUNNABLE` with its measured
  reason, spared only the "carried" half: `wcag21a`, whose one rule in axe-core 4.13
  (`label-content-name-mismatch`) is `experimental`, and a tag-selected run skips experimental rules.
  The scan fails once an exempt tag DOES appear in a result, so the exemption is removed the day an
  axe upgrade makes it runnable. Check a tag against the installed axe (`axe.getRules([tag])` and each
  rule's `experimental` tag) before deciding it is unreachable.
  `openForScan(page, path, locale)` loads a page in a locale, refuses a redirect (it would scan
  another page under this name), waits for the cookie banner (every test context is a first visit,
  so it is on every page), and then for the page to be still for a moment — no animation running and
  no element mid-fade, including motion/react's own-loop fades that Web Animations cannot see. A
  dialog or a banner mid-fade has half-contrast text, and a scan that catches it fails on some runs
  only. It then fails if the not-found page or an error boundary rendered instead of the page; only
  the two not-found targets pass `{ notFound: true }`, which REQUIRES the not-found page.
- **The route sweep — `a11y-routes.spec.ts` (signed out) and `a11y-routes.auth.spec.ts` (signed
  in).** The route list is DERIVED from `config/routes.ts` in `helpers/a11y-routes.ts`.
  `tests/unit/a11y-sweep-coverage.test.ts` walks every `page.tsx` and fails unless its route is
  swept or skipped there with a reason — so a new route in `ROUTES` is swept with no edit, and a new
  dynamic page fails until it gets an entry. **A dynamic route must be seeded into a state in which
  it renders**, not merely given an id: the pot flows `notFound()` unless the pot is priced and
  divided (and buy-out needs a second active seat), so the signed-in spec seeds a pot holding an
  account, an opening division between two seats, and a live group invite (the `/join` preview, also
  scanned signed out). The token-gated auth forms are scanned too: `/reset-password?token=…` renders
  its form for any token, and `/signup?invite=…` needs a live invite — CI seeds one in SQL and passes
  it as `E2E_SIGNUP_INVITE_TOKEN` (a shell var like `E2E_EMAIL`, so it stays out of the env files);
  without it that one case skips locally.
- **The admin pages — scanned with an admin session.** `/admin` and `/admin/feedback` show anyone
  without `users.is_admin` the not-found page, so the harness account cannot reach them.
  `ADMIN_ROUTES` (every protected route under `/admin`, derived) is scanned in
  `a11y-routes.auth.spec.ts` with a second saved session (see "Auth and storage state"), and each scan
  checks a premise of the page's own content (the invite form, the feedback table) on top of
  `openForScan` refusing the not-found page. The coverage test fails if an admin page is missing from
  `ADMIN_ROUTES` or lands in the harness sweep.
- **The "Your day" pages: each scanned in its own spec** (`today.auth.spec.ts`, `tasks.auth.spec.ts`,
  `notes.auth.spec.ts`). They are a 404 until the account turns the module on, and the Notes one also turns it off, so nothing that runs
  beside them may need the module on. `DAY_ROUTE_SPECS` lists them, and the coverage test holds the list to
  the module's menu.
- **Open states — `a11y-overlays.auth.spec.ts`.** A page scan cannot see an overlay (unmounted until
  opened, and once open Radix hides the rest of the page), so one of each KIND is opened and scanned
  with `include()`: a dialog, a `FormCombobox` popover, a type-to-confirm delete, the nav sheet. The
  phone width is scanned only where the layout differs (the top bar and its sheet). A new overlay kind
  gets a case there; a new instance of an existing kind is covered by its base component.
- **The allow-list — `tests/e2e/helpers/a11y-allowlist.ts`, kept as short as possible (one entry today).** The ONLY way a
  finding is tolerated: one entry per `rule` + `selector`, with a `reason` and a `revisitBy` date.
  It suppresses that rule on the elements that selector matches — never `disableRules` (a rule
  everywhere) and never `exclude()` (every rule on an element). The selector must be built from
  `[data-testid="…"]` / `[data-slot="…"]`, and `tests/unit/a11y-allowlist.test.ts` fails once the
  date passes or once nothing in the source renders the attribute any more. Fix the defect first; an
  entry is for a finding that genuinely cannot be fixed yet.

All of them carry the `@a11y` tag (`--grep @a11y`), and they run in the normal suite, so
`e2e-required` fails on them wherever the suite runs. **A defect axe reports on every page lives in
a base component — fix it there** (`packages/ui` or `components/`), not at one call site.

### Headless vs headed

Headless by default. Pass `--headed` (or use `pnpm test:e2e:headed`) when visual inspection is needed during development.

### Parallelization

`workers: 1`, always: the authenticated specs share ONE harness account and change it as they go (display currencies, digest cadence, notification state), so two tests at once would race on it. Parallelism comes from CI SHARDS instead (see "What the job does"), each a whole environment of its own. `fullyParallel: true` makes each test its own unit for `--shard=i/n`, so the suite splits evenly by test rather than by file — with one worker it changes nothing about order: a run or a shard still executes its tests one at a time, in file order, and a file's `beforeAll` / `afterAll` run once around the tests of that file the worker gets (again after a failure restarts the worker). What it asks is that no test leans on an earlier one in its file; a file that does opts out with `test.describe.configure({ mode: 'default' })`. Locally a plain `pnpm --filter web test:e2e` still runs everything, in order.

### Retries

`retries: 2` in CI, `0` locally. Local failures should be visible immediately, not absorbed. CI detection respects `CI=false`/`0` as opt-outs (the config reads `process.env.CI` as a string and rejects those values explicitly).

### Timeouts

Defaults in `playwright.config.ts` are usually sufficient. If a specific test needs a different timeout, set it explicitly on that test with `test.setTimeout(...)`, do not change the global.

## Using playwright-cli during implementation

`playwright-cli` is installed globally on the dev machine. Use it to drive a real browser while implementing features, verify behavior, and capture screenshots for PR documentation.

**Verification is mandatory; PR asset upload is a separate, repo-configurable concern.** For any UI change, the agent must drive the new flow with `playwright-cli` regardless of whether the captured screenshots/videos will end up in the PR body. The "paste assets into the PR body" step is governed by the repo's PR asset upload policy (`CLAUDE.md` / `AGENTS.md`) and the `pr-format` skill's Screenshots & Recordings section. Default when no policy is declared: assets are NOT uploaded unless the user explicitly asks per PR.

### Typical agent flow

1. Implement the code change for the feature.
2. Ensure `pnpm dev` is running (ask the user to start it if it is not).
3. Drive the new flow with `playwright-cli`:

   ```bash
   playwright-cli -s=renly open http://localhost:3000/<route>  # first command per session
   playwright-cli -s=renly snapshot                             # see element refs
   playwright-cli -s=renly click e15                            # interact using refs
   playwright-cli -s=renly fill e22 "value"
   playwright-cli -s=renly screenshot --filename=/abs/path/feature-name-state.png
   ```

   **All commands need the `-s=<session>` flag once you've opened a named session** — without it they target the default unnamed session.

   For full-flow video recording (commands verified against the bundled CLI):

   ```bash
   playwright-cli -s=renly video-start /abs/path/feature-name.webm
   # ... drive the flow ...
   playwright-cli -s=renly video-stop
   ```

   Absolute paths are required for both screenshots and video; relative paths can no-op silently depending on the agent's cwd. See the `pr-format` skill for the rules about hosting the assets in the PR body.

4. If the flow has issues, iterate on the code, refresh, re-verify.
5. When satisfied, capture the final screenshots needed for the PR (see `pr-format` skill).
6. Decide if a `.spec.ts` is warranted (see "When to write a Playwright test" above). If yes, write it now, then run that spec (`pnpm test:e2e <file> --reporter=line`) to confirm it passes — three runs in a row before trusting it.

### Session management

`playwright-cli` keeps browser profile in memory by default within a session. Use named sessions (`-s=<name>`) when working in parallel; the session flag scopes per-session commands like `open` / `close`:

```bash
playwright-cli -s=renly open http://localhost:3000
playwright-cli -s=renly close
```

`playwright-cli list` is a global command that prints sessions across the machine; the `-s=` flag is ignored on `list`. Pass `--all` for cross-workspace scope when needed.

### Visual dashboard

To watch agent-driven sessions in real time, the user can run:

```bash
playwright-cli show
```

This is for the user, not the agent. Do not invoke `show` from the agent's command stream.

### Reference

The official `playwright-cli` skill is installed under `~/.claude/skills/playwright-cli/` via `playwright-cli install --skills`. Read it for the full command reference, snapshot mechanics, tracing, video recording, network mocking, storage state operations, and session details.

## Reading playwright-cli command output

After each command, the CLI outputs a snapshot of the current page state with element refs (`e15`, `e23`, etc.). Use those refs in subsequent commands. The full snapshot is also saved to `.playwright-cli/page-<timestamp>.yml` in the working directory. That directory is gitignored.

**Refs are stable across actions within a session.** Once you've snapshotted a page, you can chain `click e15` → `fill e22 "value"` → `click e30` without re-running `snapshot` between them — the refs keep pointing to the same elements. Only re-snapshot when the page itself changes (navigation, dialog open/close, dynamic content load).

## CI

`.github/workflows/ci.web-e2e.yml` runs the whole suite in one job, `e2e-web`. The workflow triggers
on every PR, every night on `main`, and on demand — and decides at JOB level whether `e2e-web` runs.

### When the suite runs

- **The floor, always.** A `changes` job lists the PR's files and sets `floor` when it touches the
  schema or migrations (`apps/api/database/**`, `apps/api/migrations/**`, `apps/api/alembic.ini`), a
  dependency manifest or lockfile (`pnpm-lock.yaml`, any `package.json`, `pnpm-workspace.yaml`,
  `apps/api/pyproject.toml`, `apps/api/uv.lock`, `.nvmrc`), or the harness itself (the workflow,
  `playwright.config.ts`, `tests/e2e/**`, `scripts/db-init.mjs`, `docker-compose.yml`). Those are
  changes whose breakage no per-page browser check would see.
- **Judgment, by label.** Any other PR runs the suite when it carries the `run-e2e` label (adding the
  label starts a run). The label is read live from the PR, not from the run's event, so re-running an
  older run sees the labels the PR has now. The agent that opens the PR decides:
  - **Add `run-e2e`** when the change touches a full user flow (auth, entry forms and the quick-add,
    reconciliation, shared money, the wizards), a shared primitive many pages use, money or
    currency conversion on the API — or anything the agent did NOT verify in the browser itself.
  - **Leave it off** for a contained UI change it verified in the browser, copy or style changes, a
    component used by one page, or API work covered by its own tests.
- **The net.** Every night at 03:17 UTC on `main`. A red night — a failure, or a run that did not
  finish (a timeout reports as cancelled) — opens one issue labelled `e2e-red` (or comments on the
  one already open); the first green night closes it. A manual run dispatched ON `main` with `report`
  ticked updates the issue the same way; on any other branch it never touches it. On top of that, a
  full run at the end of every structured block of work, and for unstructured work the agent asks
  Santi.

**While iterating, run targeted specs locally; the full suite runs in CI through the floor or the
label.**

`e2e-required` is the check to mark REQUIRED (a repository setting, not something the workflow
decides). It reports on every run and fails when a job it needs failed or was cancelled, so a PR
whose gate skipped `e2e-web` passes. One exception keeps it honest: a run cancelled because ANOTHER run on
the same commit superseded it (labels added at PR creation fire `opened` and one `labeled` per label in
the same second) waits for the run that actually ran the gate — its `changes` job succeeded and none of
its suite shards was cancelled, whatever its run id — and reports that run's `e2e-required` conclusion as its own,
instead of a false red; cancelled with no run that ran the gate, it fails. Superseding is done WHOLE: the
newest run's `changes` job (only when it is the run for the PR's current head) cancels every older
unfinished run of the workflow for the PR, so no run is ever left with some shards cancelled and others
not — which per-shard concurrency groups allowed, when two runs' shards queued interleaved and each
cancelled one of the other's. The shards and `e2e-report` run on `!cancelled()`, so a cancelled run stops
them; `e2e-required` and each of its steps run on `always()`, so a cancelled run still reports. The gate lives in the job rather than in `on.paths` because a
workflow skipped by a path filter leaves a required check pending forever.

### What the job does

Chromium only, built from the same pieces a developer uses. On a PR the suite runs as FOUR shards
(`e2e-web (1)` … `(4)`, a matrix job), each doing steps 1–6 below on its own runner — its own database,
seeds, harness account and servers — and running a quarter of the tests (`--shard=i/4`) on one worker;
no fail-fast, so a red shard leaves the others to finish. The nightly run and a dispatch are ONE shard
running everything in order, so a test that passes or fails only after another file's tests still has a
net. A separate `e2e-report` job then merges the shards' results and runs steps 7–8 once, on the merged
whole. Each shard restores Next's build cache (`apps/web/.next/cache`, keyed on the lockfile and the
web sources), as `ci-web` does.

1. **Database:** `pnpm db:init`, unchanged — compose's Postgres image, `00_roles.sql`,
   `01_create_tables.sql`, an Alembic stamp. No CI-only schema path.
2. **Web:** a PRODUCTION build (`pnpm build:ui`, `pnpm build:web`, then `pnpm --filter web start`), so
   no test's budget is spent compiling a route on first request — the cause of every cold-start
   timeout the specs' comments describe. The API runs under `uvicorn` on the `renly_app` /
   `renly_admin` role split, with `EMAIL_PROVIDER=console` and a JWT / NextAuth secret generated per
   run.
3. **Exchange rates** are seeded before any API starts (it caches what it reads): today's, as the
   fallback a provider outage would otherwise leave missing, and a set three months back that no live
   fetch writes. The startup fetch still runs and simply replaces today's rows.
4. **The harness account** is a throwaway `@example.com` user with a per-run password, registered
   against a short-lived `SIGNUP_MODE=open` API that is stopped before the real one starts — the
   invite-gate spec needs the launch default, `invite`. It is then verified in SQL and given what the
   authenticated specs assume of a lived-in account: two display currencies (ARS + USD); a card owing
   a USD and an ARS charge from three months ago plus a USD one from today; and 30 past-dated expenses
   (so `/expenses` renders its pager, and an expense a spec adds today still lands on page one); and six notifications, three unread, inserted in SQL (so `/notifications` renders rows, not its empty state). The
   card holds BOTH currencies because the conversion-basis spec checks each display currency, and a
   bucket already in the display currency never converts — each pass needs one in the other
   currency, dated where the rate differs from today's. **A new spec that assumes account data adds
   it to this step.** The same step registers the ADMIN account (`E2E_ADMIN_EMAIL`, per-run
   `E2E_ADMIN_PASSWORD`), verifies it and sets `is_admin` in SQL, and inserts one feedback row per
   category so `/admin/feedback` renders its table; the signup invite it seeds is what `/admin` lists.
   It also registers and verifies the RENAME account (`E2E_RENAME_EMAIL`, per-run `E2E_RENAME_PASSWORD`).
5. **Readiness** is `/health` on the API and `/api/auth/providers` on the web, both 200. Locally,
   `globalSetup` makes the same check first and fails at once with "start the web and API servers"
   when either is not running (a port that refuses the connection); a server that is up but slow — a
   cold `next dev` compile — gets a warning and the run carries on.
6. **Run:** `pnpm --filter web test:e2e --shard=<i>/<n>` with `CI=true` (so `forbidOnly` +
   `retries: 2`). In CI the config swaps the HTML reporter for `github`, which annotates the PR diff at
   each failure, and `blob`, the shard's raw results, uploaded as `blob-report-<i>`.
7. **Require a full run** (`e2e-report`): `playwright merge-reports` turns every shard's blob into one
   HTML report and one `test-results/results.json`, and a step reads that JSON against the spec files
   ON DISK and fails the job unless every `*.auth.spec.ts` executed a test in
   `chromium-authenticated`, every other `*.spec.ts` executed one in `chromium`, and nothing skipped —
   and that the text sweep, summed over every shard from its `tab-stops` annotations, met each kind of
   tab stop in each language.
   Each is a way the suite exits 0 on less than itself: unset credentials drop the authenticated
   project, a `testMatch` that stops matching leaves it running nothing, a missing seed makes the
   conversion-basis spec skip, and a shard whose results never arrived leaves its specs out. So **no
   spec may skip in CI** — a spec that genuinely cannot run there has to be made to run, not skipped.
   `e2e-required` needs this job too, and the nightly verdict is the shards' and this job's together.
8. **Artifacts** (14 days, uploaded on every run): the merged HTML report (`playwright-report`, from
   `e2e-report`), and per shard the API and web server logs (`e2e-server-logs-<i>`) and
   `playwright-test-results-<i>` — which holds traces, screenshots and videos only for tests that
   FAILED (they are `retain-on-failure`). To read a failure: download `playwright-report`, then
   `pnpm --filter web exec playwright show-report <dir>`.
   The per-run secrets are masked in the job LOG only; a failed test's trace records its requests and
   can hold the harness session's bearer token (no spec sends the password — they read the token from
   the saved session). That is harmless — the account and its database are discarded with the runner —
   but it is why the harness account must stay per-run and throwaway.

Browser binaries are cached on the lockfile hash; on a hit only the system dependencies install.

## Glossary

- **Locator.** Playwright object pointing to an element. Lazy: not resolved until used. Auto-waits.
- **Storage state.** Cookies + localStorage + sessionStorage exported to JSON. Enables session reuse without UI login.
- **Trace.** Full recording of a run with DOM snapshots, network, console. Opened with `playwright show-trace trace.zip`.
- **Snapshot (CLI).** Output the CLI returns after every action, with element refs (`e15`, `e23`, ...). Lets the agent target elements without inspecting the DOM directly.
- **Codegen.** `playwright codegen <url>` opens a browser, records actions, emits test code. Useful for bootstrapping a new test.

## Resources

- Playwright docs: https://playwright.dev
- Playwright CLI repo: https://github.com/microsoft/playwright-cli
- Playwright best practices: https://playwright.dev/docs/best-practices
