# Renly Web

Next.js 16 (App Router) frontend for Renly.

## Install

From repo root: `pnpm install` (web is part of the monorepo). Then `pnpm build` once to build UI styles if needed.

## Run

From repo root: `pnpm dev:web`  
From here: `pnpm dev`

http://localhost:3000

## Check (no server)

From repo root: `pnpm check:web` — Next typegen + `tsc --noEmit`. Same as pre-commit/CI.

## Unit tests (Vitest)

Tests live in `tests/unit/`, split into two Vitest projects by file extension (`vitest.config.ts`): a `node` project for `*.test.ts` (pure functions — the locale/formatting layer + EN/ES keyset parity) and a `jsdom` project for `*.test.tsx` (React components driven with React Testing Library, e.g. `LocaleAmountInput`). The `@/*` alias is wired via `vite-tsconfig-paths`; the jsdom project loads `tests/setup-jsdom.ts`. Scripts:

- `pnpm test` — watch mode
- `pnpm test:run` — single run (what root `pnpm test:web` calls)

From repo root: `pnpm test:web`. Runs in CI Web; a commit that stages web code runs the tests related to it (`vitest related`, in the pre-commit hook); files named `*.cross-app.test.ts` read the API's source and run on every code commit (`pnpm --filter web run test:cross-app`). See the `testing` skill for what belongs here vs E2E.

## E2E tests (Playwright)

Tests live in `tests/e2e/`. Config in `playwright.config.ts`. Scripts:

- `pnpm test:e2e` — headless, single browser
- `pnpm test:e2e:ui` — Playwright UI mode
- `pnpm test:e2e:headed` — visible browser
- `pnpm test:e2e:debug` — Playwright Inspector
- `pnpm test:e2e:report` — open last HTML report

First-time setup (one-off per machine): `pnpm exec playwright install chromium`.

Prerequisite for every run: `pnpm dev` running on http://localhost:3000 (override with `PLAYWRIGHT_BASE_URL=...`).

In CI, `.github/workflows/ci.web-e2e.yml` runs the whole suite against a production build and a seeded throwaway account — on a PR that touches the e2e floor (schema, migrations, dependency manifests, the harness) or carries the `run-e2e` label (split across four shards, whose results are merged into one report), every night on `main`, and on demand. The HTML report and server logs are uploaded on every run; traces, screenshots and videos only for failed tests.

For full conventions (selectors, auth, fixtures, `playwright-cli` workflow), see the `e2e-testing` skill in `.claude/skills/e2e-testing/SKILL.md`.

## Design preview

The same screens drawn in another look, on a developer's machine only. Off by default. Off, the browser requests no design's code, stylesheet or font, and not the switcher. What it still gets is the plumbing: the small modules that mark where a design may draw and return the app's look, and the switcher's translated labels.

**Turn it on:** set `DESIGN_PREVIEW=true` in `apps/web/.env` with a local `NEXTAUTH_URL`, and restart the server. A round button at the right edge opens the switcher: the design, light or dark, and a replay of the page's motion. The choice is kept in two cookies.

**Add a design:** create `designs/<slug>/`, then add one line to `designs/registry.ts` (the manifest, which the server reads) and one to `designs/slot-loaders.ts` (`'<slug>': () => import('@/designs/<slug>/slots')`, which only the browser's preview code reads). `tests/unit/design-registry.test.ts` fails when folder and lists disagree.

- `index.ts` exports the manifest (`DesignManifest` in `designs/types.ts`): slug, label, themes, every file the browser may ask for (`assets`), and which of them are stylesheets. It never imports the slots: the server reads the manifest on every page, and would put them among every visitor's scripts.
- `design.css`, or several sheets in the order the manifest lists them, is plain CSS outside any `@layer`, so it wins over Tailwind's utilities. Every selector carries `[data-design='<slug>']`, and the token block is `:root[data-design='<slug>']` so it outranks the app's `:root`. Dark is `[data-theme='dark']`, never a `dark:` utility. Restyle through the tokens and the components' `data-slot` attributes. A font's `@font-face` points at `/design-assets/<slug>/<file>`.
- `slots/index.tsx` starts with `'use client';` on its first line, as does every file under `slots/` that uses a hook or a handler, and exports `slots`: the components this design draws in place of the app's, typed by `DesignSlots`. A slot left out keeps the app's look. Each gets data and handlers its container already worked out, plus the app's own rendering as `children`; it never fetches, writes or calculates money.
- What two designs need sits beside their folders in `designs/`: a chart's scale, series, drawing and keyboard walk (`chart-scale.ts`, `use-series.ts`, `use-drawing.ts`, `use-point-walk.ts`), a menu's panel (`shell-menu.tsx`) and the replay of the last reconciliation (`moment-replay.ts`). A design never imports from another's folder.
- `tests/design/` holds the browser specs of each design, apart from the e2e suite because they need the preview on. With the server from above running: `E2E_EMAIL=… E2E_PASSWORD=… pnpm test:design`. They fail, never skip, when the design does not resolve.
- `designs/provenance.ts` says when a figure was last compared with reality. `checked` means that and no more (later movements do not undo it), so print its date beside the mark, always. When it answers `unknown`, show nothing; a total with an `unknown` part is never shown as all checked.

## Structure

- **`app/`** — App Router: `(auth)/` (login, signup), `(protected)/` (dashboard, etc.). One `page.tsx` per route; route-specific components in `_components/` next to the page. No protected route has a `loading.tsx`: a navigation keeps the old page until the new one is ready, while the shell marks the destination in the sidebar at once and, past 150 ms, shows a progress bar and dims the page (`NavigationPendingProvider`), and every page starts its reads as early as their inputs allow. Unit tests refuse a route loading state and pin how many rounds of reads each page takes. A failed read lands in an error boundary drawn inside its own surface — each route group has an `error.tsx`, `app/error.tsx` catches the group layouts and `app/global-error.tsx` the root layout — all translated, with a retry that re-fetches the server data. Each protected page's `lib/api` reads are classified (a unit test fails on an unclassified bare read); the error boundaries' copy lives in `translations/error-boundary/`.
- **`app/` brand assets** — Next file-convention metadata: `icon.svg` + `favicon.ico` + `apple-icon.png` (the R-monogram favicons), `manifest.ts` (PWA manifest), and `opengraph-image.tsx` (the social share card, drawn with `next/og` and the bundled Plus Jakarta Sans subset in `app/_og-fonts/`). Next auto-wires these into `<head>`; the root `layout.tsx` sets `metadataBase` (from `NEXTAUTH_URL`), Open Graph/Twitter tags, and the `theme-color`.
- **`lib/`** — Auth, API client helpers, shared utils (e.g. `lib/auth.ts`, `lib/auth-api.ts`, `lib/utils/page.tsx` for metadata).
- **`config/`** — `routes.ts` for `ROUTES`, `AUTH_ROUTES`, `LOGIN_ROUTE`; use these instead of hardcoding paths.
- **`public/sw.js`** — The service worker, which exists only so the browser can receive web push. It deliberately caches nothing: an offline strategy for a finance app is a way to show somebody a stale balance, and a caching worker that ships once is then permanently in the way of every deploy. `lib/push.ts` is the browser half (register, permission, subscribe) and `/notifications/settings` is where it is turned on and off, per browser.
- **`packages/ui`** — Shared React components (workspace dependency). Use for design system / reusable UI. It has no i18n layer of its own, so the handful of accessible names it renders itself (a dialog's close ✕, a search field's clear button, the pagination arrows, the mobile sidebar) come from `UiLabelsProvider`, which the root `layout.tsx` mounts once with values from `common.ui`. Adding a string the package renders itself means adding it to `DEFAULT_UI_LABELS`, both translation files and that provider call — a unit test fails if the four disagree.
