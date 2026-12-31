---
name: agent-workflow
description: Orchestrator workflow for agents working in this repo. Read this first; it tells you which skills to load and how to operate (checks, docs, conventions).
---

# Agent workflow (Renly repo)

## 1. Load skills first

Before doing substantive work, read and apply the relevant skills so your changes follow repo conventions:

- **api-layering** — Where to create files in `apps/api` (routers, services, repositories, schemas, etc.) and request flow.
- **api-methods-entities** — Method order, comments, and entity conventions (schemas, models, domain) in API code.
- **web-structure** — Where to create pages, components, and config in `apps/web`; directory layout.
- **web-components-pages** — How to add a page or component; colocation; order and style; comments.
- **ux-motion** — Interaction states (focus-visible/hover/active/disabled), motion (motion/react + animation constants), layout-shift avoidance, rounding/tokens, reduced motion, and the App-vs-Public surface split. Load with the web skills whenever creating or restyling UI.

Use **api-\*** skills when touching the backend; **web-\*** when touching the frontend. Use both when a change spans API and web.

- **commit** — Commit message format, types, and staging rules. Load when creating a commit.
- **pr-format** — PR title, body, branch name, and label conventions. Load when creating a pull request.
- **testing** — Where tests live, how to run them, what to cover. Load when writing or running tests.
- **e2e-testing** — End-to-end browser testing with Playwright in `apps/web`. Load when writing or running E2E tests, or when using `playwright-cli` to verify a feature during implementation.

**Architecture rules that hold everywhere** (the skills above carry the detail):

- Services own the API transaction boundary; repositories never commit.
- No N+1 queries: add a batch repository method when data is needed in a loop.
- API comments above function/class definitions end with periods.
- Web code uses the project type scale; no raw typography classes where a project token exists.

## 2. Lints and checks before commit

Before committing (or suggesting a commit), ensure lints and checks pass. The repo runs a FAST subset on every commit via Husky (`scripts/pre-commit.sh`) and the full suites in CI, whose `ci-api`, `ci-web` and `e2e-required` checks are required before a merge to `main`. The hook, **scoped by the staged paths**:

1. **lint-staged** always (ruff + format on staged Python, ESLint fix + Prettier on staged web/`packages/ui` code, Prettier on staged JSON/Markdown/CSS/YAML).
2. **The type checks of the side staged:** `check:api` when anything under `apps/api/` (or `docs/public/api-reference.md`, which the API suite reads) is staged; `check:web` when anything under `apps/web/` or `packages/`, or `pnpm-lock.yaml` / `pnpm-workspace.yaml` / `turbo.json` / `tsconfig*`, is.
3. **The tests related to the staged files:** on the web `vitest related --run` (the test files that import a staged file, directly or not); on the API the same question answered from the import graph by `scripts/api-related-tests.py`. A side's FULL suite runs instead when a staged path is one no import reaches: on the API anything but a Python module of `app/` or `tests/` (schema, migrations, `pyproject.toml`, `uv.lock`, the API reference, a deleted file); on the web the lockfile and workspace files, `tsconfig*`, a `package.json`, the Vitest config and the test setup.
4. **Both apps' cross-app tests** (`pnpm --filter <app> run test:cross-app`) whenever any code is staged: they read the other app's source by path, which no import graph sees.
5. **Nothing more** for docs, `.claude/`, `.agents/`, `.github/`, `*.md` and `LICENSE`; **both full suites** for any other path (the root `package.json`, root config, `scripts/`, `.husky/`, docker).

What the hook does NOT run is every other test — in particular the structural guards that read source by path rather than importing it (route coverage, translation parity, the tag and enum guards): CI runs them on every PR. `PRE_COMMIT_DRY_RUN=1 bash scripts/pre-commit.sh` prints the plan for the current staged set (and then fails, so it can never let a commit through). The `testing` skill has the cross-app tagging. So the tree should stay green — but don’t leave broken state or rely on “fix later.” Before pushing a change whose blast radius goes past its imports (a new page, a renamed message key, a new enum, a guard's population), or whenever you want the whole picture, run from repo root:

- `pnpm lint` (and fix if needed)
- `pnpm format:check` (or `pnpm format` to fix)
- `pnpm check:api`
- `pnpm check:web`
- `pnpm test:api`
- `pnpm test:web`

So: no strict obligation to run these manually every time; the obligation is not to push code that would fail any of them, and CI is the gate that proves it.

## 3. Exhaustive compliance check before finishing

After implementation and before committing, audit every changed or created file against the relevant skills. This is not optional — it catches issues that lints and type checks miss (N+1 queries, wrong method order, missing comments, convention drift).

**What to check (API — api-layering + api-methods-entities):**

- **N+1 queries:** No queries inside loops. Use batch variants (`get_by_ids`, `sum_by_*_ids`) and load before iterating.
- **Method order:** Repositories and services follow get (list, get_by_id) → create → save → update → delete → other. Routers follow CRUD order. `__init__.py` and `__all__` lists are alphabetical.
- **Transaction rules:** Repositories never call `session.commit()`. Services commit once per use case.
- **Comments:** `#` above every function/class definition, end with period. No docstrings inside.
- **Schemas:** Request schemas inherit `RequestBase`. Response schemas inherit `BaseModel` with `model_config = {"from_attributes": True}`. Every field has `Field(description="...")`.
- **Models:** `__tablename__` set, `Field(...)` with descriptions, `utcnow` for timestamps, enums use `StrEnum` + `sa_column`.
- **Performance:** Batch variants exist for any method used in a loop. Independent external calls use `asyncio.gather()`.

**What to check (Web — web-structure + web-components-pages):**

- **Tailwind class order:** display/flex → sizing → alignment → padding → gap → bg/border → rounded → state → typography.
- **Typography tokens:** No raw `text-sm`, `text-xs`, `font-medium`. Use the type scale (`text-paragraph-*`, `text-heading-*`).
- **Component order:** consts → metadata → props → session → translations → router → state → derived → effects → handlers → return.
- **Comments:** End with period (except inline and section-header labels).
- **Translations:** Page-specific under page namespace, shared under `common`.
- **Icons:** Lucide preferred (`lucide-react`).
- **Empty states:** every new list, table, chart or dropdown has one, with an icon, for each reason it can be empty (`web-components-pages`).

**New or changed screen — the consistency check:** before showing or merging it, compare it with its sibling pages and the shared components, and use it yourself:

- **Components:** the shared ones its siblings use, not a new look-alike.
- **Dialogs:** how they open, which field takes the focus, the footer's order and labels, where focus returns.
- **States:** hover, focus, selected, disabled, error, loading and every empty state look like the siblings'.
- **Motion:** each animation in both directions, and the page's entrance.
- **Sizes and languages:** phone and computer, English and Spanish.
- **Hand-over:** say what was compared, what differs and why, with the pictures.

**What to check (both):**

- **`__init__.py` / `__all__` / import blocks** are alphabetically ordered.
- **No dead imports** from deleted files.
- **Env vars:** every new `process.env.NEXT_PUBLIC_*` read on the web or `os.getenv(...)` read on the API must have a matching entry in `.env.example` (in the right topical position) AND in `.env` (the gitignored local-dev copy). The PR body names each new var, inline in a Summary sentence (`pr-format`).
- **Docs and memory** updated per section 4 below.

**A proposed new guard or sweep states its CI and local run time next to its value**, so the cost is decided, not discovered.

**Guard self-check (before opening the PR — every new or edited test, guard or CI step):** apply the general
guard checklist first (prove it fails: mutate the covered code, watch it go red for the reason it names, restore
from your own byte copy with `cmp` — never `git checkout`; a fixture that can express the failure; a derived
population printed once and not empty; a browser guard proven to be on the page it names; stated invariants and
numbers verified, not recalled). Then the Renly-specific traps that have each shipped a vacuous guard or a real
incident:

- **Databases:** every `alembic`, `pytest`, `uvicorn` or DB script sets BOTH `DATABASE_URL` and
  `DATABASE_ADMIN_URL` to the throwaway clone — `migrations/env.py` and parts of the API connect with the admin
  URL, and a worktree's copied `apps/api/.env` points it at the dev DB. Integration suites need all four
  `*_TEST_DATABASE_URL` vars with the roles the `testing` skill names, or they skip silently.
- **e2e pages:** derive routes from the route tree with any `(group)` segments dropped; a page arrives whole
  (there are no route loading states); a navigation guard makes its slowness itself (hold the request in the
  browser) rather than hoping for a slow machine; refuse the not-found and error-boundary screens; seed through
  `apiToken()` in `tests/e2e/helpers/api.ts` (the saved session — never a per-worker `/auth/login`, which hits the
  login rate limit and turns real failures into 429s); a flow that 404s without data (pot buy-out/contribute/
  take-out need a priced, divided pot) needs that data seeded or the scan checks the 404.
- **Shared e2e helpers:** `tests/e2e/helpers/overflow.ts` backs BOTH sweeps — the money sweep and the text sweep
  (`locale-text-clipping.auth.spec.ts`, through `helpers/text-clipping.ts`) — and `overflow-harness.spec.ts` pins the
  harness through both. Its `settle` also runs before every axe scan (`helpers/axe.ts`), so it reaches every `@a11y`
  spec too (`a11y-routes.spec.ts`, `a11y-routes.auth.spec.ts`, `a11y-overlays.auth.spec.ts`). An edit to it re-runs
  both sweeps and the `@a11y` specs and adds a harness case pinning the behaviour it changed; an edit to any other
  helper under `tests/e2e/helpers/` re-runs every spec that imports it, and adds a case too.
- **RLS and roles:** a new `SECURITY DEFINER` function is owned by `renly_policy_definer` with `SELECT` on exactly
  what it reads, pins `search_path`, and revokes `EXECUTE` from PUBLIC; an invariant trigger that refuses rows runs
  AFTER the row policies — a BEFORE trigger's error code can reveal rows the caller cannot see; a new UPDATE on a
  table granted per column needs its column grant (`test_update_column_privileges` derives the writes).
- **e2e in CI:** verify full suites on GitHub (`run-e2e` label per the `e2e-testing` rubric); locally run only the
  affected specs.

## 4. Keep docs and memory current

Docs describe **how things work now**, not “what we changed” (no changelog-style “this works like this now” in READMEs).

### READMEs and DB schema

- **On every change:** If your change affects setup, structure, a specific flow or how to run/check something, update the relevant README (root, `apps/api`, `apps/web`) so it still says how things work. One source of truth; no drift.
- **DB schema changes:** If you add, remove, or modify a table, column, index, enum, or trigger, do BOTH: (1) update `apps/api/database/01_create_tables.sql` to reflect the current state — it must always rebuild the DB from zero correctly, so never add migration-style comments (“added column X”), just keep the CREATE statements current; and (2) add an Alembic migration under `apps/api/migrations/versions/` for the same change so existing databases upgrade without a rebuild. The SQL script is the canonical full schema for fresh builds (`pnpm db:init` applies it and stamps Alembic to head); migrations carry incremental changes for live DBs (`pnpm db:migrate` = `alembic upgrade head`). Generate one with `pnpm --filter api run migrate:make "message"`, review it, rename it to the `NNNN_<slug>.py` convention (api-layering → "Schema ↔ migration parity"), then run it. Keep the two in sync in the same change — `ci-api` replays the chain from its baseline and fails when the result's schema differs from the script's. A migration that has to read the database does it inside one SQL statement (a `DO` block), never through `op.get_bind()` in Python, so `alembic upgrade --sql` can still write the offline script.
- **DB roles** live in `apps/api/database/00_roles.sql`, not in the schema: creating a role or granting a membership needs a superuser, and the production owner is not one. A migration that needs a new role checks for it and stops with a hint naming that file; it never tries to create it. A **new `SECURITY DEFINER` function** must be handed to `renly_policy_definer` (with `SELECT` on exactly what it reads) in both the schema and its migration — otherwise it runs as the table owner, which the FORCEd policies apply to. `apps/api/README.md` → Migrations has the recipe, and `tests/integration/test_rls_force_role_model.py` fails until it is done.

### Documentation tiers (`docs/`)

The project has three documentation tiers:

| Tier          | Path              | Committed       | Audience                        | Content                                                              |
| ------------- | ----------------- | --------------- | ------------------------------- | -------------------------------------------------------------------- |
| **Internal**  | `docs/internal/`  | No (gitignored) | Developer/agent                 | Architecture, phase specs, costs, decisions, implementation plan     |
| **Public**    | `docs/public/`    | Yes             | Anyone (non-technical friendly) | Solution overview, API reference, categories, metrics, data model    |
| **Technical** | `docs/technical/` | Yes             | Developers/agents               | Currency handling, auth flow, scheduler, env vars, providers, Docker |

**When to update each tier:**

- **`docs/internal/` (gitignored):** The agent's local memory holds the canonical list of which files in this tier to update for which event (design decisions, phase progress, architecture changes, frozen audits, etc.). Manage per those local rules.
- **`docs/public/`:** When a change affects a public doc’s accuracy — new endpoint → `api-reference.md`, new metric → `metrics.md`, new category capability → `investment-categories.md`. Keep language accessible for non-technical readers.
- **`docs/technical/`:** When implementation details change — new provider → `external-providers.md`, auth change → `auth-flow.md`, new env var → `env-vars.md`, new scheduled job → `scheduler.md`.

### Skills and memory

- **When to update skills:** Less often. Update a skill when you change a **convention** or **structure** (e.g. new layer, new place for components, new comment style). If you only added a feature following existing conventions, you usually don’t need to edit a skill.
- **Memory:** After finishing significant work, update the agent's local memory per the agent's own memory rules. Each agent (Claude, Codex, others) has its own memory system at its own path. Do not write to another agent's memory directory. Skip memory updates for trivial fixes.

## 5. What NOT to commit

The same list appears in `CLAUDE.md`, `AGENTS.md` and the `commit` skill; keep the four identical.

- **Never `git add .` or `git add -A`** — stage files individually by name, so stray files are not accidentally included.
- **Never stage `.claude/plans/`** — agent plans are ephemeral working docs, gitignored.
- **Never stage `docs/internal/`** — internal docs (architecture, phase specs, costs, decisions) are gitignored.
- **Never stage temporary or scratch `.md` files** (scratch notes, plan drafts, ad-hoc `.md` files) unless the user explicitly asks to commit a specific file by name.

## 6. Skill mirrors (`.claude/skills/` ↔ `.agents/skills/`)

Skills under `.claude/skills/` and `.agents/skills/` are mirrored — Claude reads from the first tree, Codex from the second. The mirrors are kept **byte-equal**. There is no intentional drift; if you spot a difference between the two trees that isn't a transient mid-edit state, treat it as a bug.

**Rules when editing a mirrored skill:**

- Make the change in BOTH mirrors in the same edit pass.
- **Never `cp .claude/skills/<name>/SKILL.md .agents/skills/<name>/SKILL.md`** (or the reverse) — even though byte-equality is the goal, the safer path is targeted edits + a `diff .claude/skills/<name>/SKILL.md .agents/skills/<name>/SKILL.md` check afterward (catches per-agent specifics that snuck in mid-edit).
- **Don't introduce agent-specific cross-references that wouldn't resolve on the other side.** Examples to avoid: Claude `[[memory-link]]` syntax pointing to Claude-only memory files; by-name references to gitignored files only one agent has. When you want to cite a per-agent convention, write the rule's content inline in both mirrors instead.
- **Use agent-agnostic language for things that vary per agent.** "Manage per the agent's local memory rules" works for both Claude and Codex (each interprets it in its own environment). "Update Claude memory files" or "Codex doesn't have memory" would force drift.
- When in doubt about whether content should mirror, default to **mirror it**. Drift creates a maintenance tax that has rarely been worth it in this repo.

## 7. Reviewing a pull request

The same standard for every agent that reviews here:

- Flag P0/P1 issues only unless the PR asks for a broader review.
- Treat financial miscalculation, balance/currency errors, auth/session regressions (including a route on a privileged session it does not need — api-layering → "Which session a route takes"), data-loss bugs, broken DB schema updates, and transaction mistakes as high priority.
- Check backend layer boundaries, repository/service method order, schema/model conventions, and no commits from repositories.
- Check frontend routing, translations, typography tokens, component ordering, and shared UI reuse.
- If schema changes were made, verify `apps/api/database/01_create_tables.sql` still represents a clean rebuild from zero and the migration follows the parity rules.
- If behavior, setup, or public API changed, verify the relevant README or docs were updated.
- Treat missing tests as high priority when calculations, persistence, auth, API contracts, or shared UI behavior changed.

## 8. Other habits

- **Scope:** Know which app you’re in (`apps/api` vs `apps/web`). Use the right tooling (e.g. `uv` in API, `pnpm --filter web` for web).
- **After big refactors:** Run `pnpm check:api` and `pnpm check:web` once to catch import/model/type errors before the user hits pre-commit.
- **Hooks:** Don’t remove or weaken pre-commit checks without a clear reason; they’re there so CI and local stay aligned.
- **Paths and config:** API uses `app.*` and `apps/api` as cwd; web uses `@/` aliases and `config/routes.ts`. Follow the structure and skills so new code lands in the right place.
- **Empty folders:** When adding the first real file to a folder that only had a `.gitkeep`, remove the `.gitkeep` so the folder is no longer “empty” and the new file is the only content.
