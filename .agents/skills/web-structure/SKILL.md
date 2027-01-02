---
name: web-structure
description: Frontend app structure and where to create files (pages, components, lib, config). Use when adding routes, pages, or organizing code in apps/web.
---

# Web structure (Renly frontend)

## App Router layout

- **`app/(auth)/`** — Route group for the sign-in surface: login, signup, forgot-password, reset-password, verify-email, join (a group invite). Layout does not require a session. Each path is in `AUTH_ROUTES`.
- **`app/(public)/`** — Route group for the marketing, help and legal pages: the landing (`(public)/page.tsx` — there is no root `app/page.tsx`), help, privacy, terms, disclaimer. Reachable logged in or out, so the layout has no session gate; the site header adapts its CTAs to the session instead. Its own components live in `(public)/_components/`. Each path is in `PUBLIC_ROUTES`.
- **`app/(protected)/`** — Route group for authenticated routes: dashboard, settings, etc. Layout calls `getSession()` and redirects to `LOGIN_ROUTE` when there is no valid session. `PROTECTED_ROUTES` is not a list you edit: `config/routes.ts` computes it as every route minus the auth and public ones.
- **`app/api/`** — Route handlers, three today: NextAuth's (`app/api/auth/[...nextauth]/route.ts`) and the quick save box's two saves, `app/api/notes/route.ts` and `app/api/tasks/route.ts` (both built by `lib/quick-save-endpoint.ts`), which have to be given up on after a while and to outlive a navigation, and a Server Action can do neither. The app's data comes from the FastAPI backend through `lib/api/` and server actions, not from Next route handlers; add one only for something that must be an HTTP endpoint of the web app itself.
- **`app/layout.tsx`** — Root layout. Route groups each have their own `layout.tsx` for shared wrapper (e.g. auth layout, public site shell, protected layout with session check). `app/_components/` holds the few root-level pieces (the not-found content).
- **Error boundaries — one per surface, plus two fallbacks, and a failed read is meant to reach one.** Each route group has its own `error.tsx`, rendered INSIDE that group's layout so the visitor keeps the chrome they were using: `(protected)/error.tsx` keeps the sidebar and mobile bar, `(public)/error.tsx` the site header and footer, `(auth)/error.tsx` the auth column (with a home link, since it has no nav). `app/error.tsx` catches the group LAYOUTS themselves (a segment's `error.tsx` sits inside its layout, so a protected-layout failure lands there). `app/global-error.tsx` replaces the root layout when that throws: it resolves the locale itself (`resolveLocale` in `lib/i18n/locales.ts`, the same rule `i18n/request.ts` uses — minus the signed-in user's manual pin, which `request.ts` reads from their settings on document loads and a client component cannot, so it follows the cookie that carries the pin) and renders copy it imports STATICALLY, so it can never render empty — which is why `common.errorBoundary` lives in its own small `translations/error-boundary/<code>.json` (exported as `ERROR_BOUNDARY_MESSAGES` from `lib/i18n/error-boundary-messages.ts`, and merged into `common` by `i18n/request.ts` for every other render) rather than in the main files, which are too large to ship to every page. All of them render `ErrorState` (`components/error-state.tsx`), whose retry is `router.refresh()` + `reset()` in one transition (`reset()` alone re-renders the failed payload), and report through `useReportBoundaryError` (a caught error never reaches the browser SDK's global handler; one with a `digest` was already reported on the server). `tests/unit/error-boundary-coverage.test.ts` derives the route groups and fails on one without its boundary.
- **No route loading states — a page arrives whole, so its reads must start early.** No `loading.tsx` (and no `template.tsx`) anywhere a protected page renders: a navigation keeps the old page until the new one is complete, and the shell's `NavigationPendingProvider` answers the click (see `ux-motion`). `tests/unit/no-route-loading-state.test.ts` walks `app/` and the protected tree and fails on any `loading.*`. A page's reads start as early as their inputs allow — independent ones in one `Promise.all`, a read that needs another's answer chained on it (`settingsRead.then(…)`) rather than awaited after it, and a page that must 404 on its record first starts the rest beside it with `startRead` (`lib/utils/start-read.ts`) and awaits them after the check. `tests/unit/page-read-rounds.test.ts` runs every protected page with its reads held and released round by round, and states each page's rounds with the dependency behind any past the first.

## Where to create files

- **New page (route):** Add a folder under `app/(auth)/`, `app/(public)/` or `app/(protected)/` with `page.tsx`. Add the path to `config/routes.ts` (e.g. `ROUTES.settings`) — and to `AUTH_ROUTES` or `PUBLIC_ROUTES` when it is not protected — and use that constant for links and redirects — do not hardcode URLs.
- **Page-specific components:** In `_components/` next to the page, e.g. `app/(auth)/login/_components/login-card.tsx`. Only that page (and its children) should import these.
- **Shared across all protected pages:** In `app/(protected)/_components/`, e.g. `page-header.tsx`. For components used by more than one protected route but not outside it.
- **Shared logic (auth, API, utils):** `lib/` — anything used by more than one route or shared between server and client. Which part of `lib/`:
  - **`lib/<topic>.ts`** owns one product concept's logic — its rules, derivations and the helpers around it (`lib/pots.ts`, `lib/reconciliation.ts`, `lib/money.ts`, `lib/list-scope.ts`, `lib/notifications.ts`, `lib/auth.ts`). If the file is ABOUT a feature or an entity, it goes here.
  - **`lib/utils/<name>.ts`** holds small generic helpers that know no product concept — date and period math, pagination ranges, category sorting, a safe redirect path, page metadata (`lib/utils/dates.ts`, `lib/utils/pagination.ts`, `lib/utils/safe-next-path.ts`, `lib/utils/page-metadata.tsx`).
  - The other `lib/` subfolders are named homes, below: `api/`, `hooks/`, `constants/`, `i18n/`, `fonts/`, `stores/`, `sample-data/`.
- **Client state stores:** `lib/stores/<name>-store.ts` — a zustand store for client state several components share across a page (today only `currency-store.ts`: the display currency, mirrored to a cookie so a server render reads the same value). Prefer URL params or server props; reach for a store only when neither fits.
- **Client hooks:** `lib/hooks/<name>.ts` — reusable `'use client'` hooks used by 2+ components (e.g. `use-search-params-navigation.ts`, `use-table-sort.ts`, `use-entity-form-dialog.ts`, `use-deferred-dialog-swap.ts`). One hook per file, kebab-case file named after the hook.
- **Server-side data fetching (reads):** `lib/api/<feature>.ts` with `import 'server-only'`. Used directly in server components (`page.tsx`). Can be imported by multiple pages.
- **Cross-entity API contract types:** `lib/api/types.ts` (e.g. `SortOrder`) — shared by multiple `lib/api/<feature>.ts` modules; entity-specific types stay in their feature module.
- **Server mutations:** `<feature>-actions.ts` colocated with the page (`'use server'`), e.g. `investments/investments-actions.ts`, `login/login-actions.ts`; a component's own action sits beside it in `_components/` (`feedback-actions.ts`). Called from client components. Feature-specific; do not put in `lib/`. (`notifications/actions.ts` is the one file still on the old bare name.)
- **Form schemas:** the zod schema is `<feature>-form-schema.ts` beside the form's page (`form-schema.ts` in the single-form auth routes and `admin/`; `account/form-schemas.ts` holds that page's several schemas). There is no `schema.ts`.
- **Used on multiple pages (this app only):** Put in the app's `components/` folder.
- **Reusable across apps (design system):** Put in `packages/ui/src/components`, add to the package's `index.ts`, and import from `@repo/ui/components` in the web app.
- **Routes:** `config/routes.ts` for `ROUTES`, `AUTH_ROUTES`, `LOGIN_ROUTE`, `PUBLIC_ROUTES`/`PROTECTED_ROUTES`, and the help-page anchors any in-app deep link must come from (`HELP_ANCHORS` + `helpAnchorPath`).
- **Sidebar navigation:** `config/nav.ts` — what the sidebar lists, as data: the groups (`FINANCES_GROUP`, `COMMITMENTS_GROUP`, …) of `{ key, href, icon }` items, `href` from `ROUTES` and `key` naming a `sidebar.nav.*` label. A new sidebar item is an entry here plus that label in both locales; `SIDEBAR_NAV_KEYS` lets `tests/unit/translations-parity.test.ts` fail on an item without one. It lives in `config/` rather than in the sidebar because the sidebar is a client module a node test cannot import. The groups are assembled into a module's menu (`MONEY_MENU`), and a settings page that belongs to a module says so with `module`; one without it is about the whole app. The rest of `config/` is `constants.ts` (app-wide cookie names, ids) and `site.ts` (site name, social-card defaults).
- **Modules:** `config/modules.ts` — the app's modules as data (`MODULES`: key, icon, menu, whether it shows the money tools). Money, always on, and Your day (`day`), which only an admin can turn on for now, from the switch on the Account page; `/today` (its home), `/tasks` and `/notes` are a 404 without it. The box that opens from every page to write a note or a task is `QuickSaveProvider` (`(protected)/_components/quick-save.tsx`, around the shell in the layout), its text and day kept on the device by `lib/quick-save-draft.ts`. `lib/modules.ts` resolves which a person has (`settings.modules`, stored by the API), which one a page belongs to, and how the settings pages are grouped. **With one module the shell shows no trace of modules**: the switcher, the settings headings and the remembered-module cookie all start at the second. A new module is an entry there, its key in `APP_MODULES` and the API's `AppModule`, and its `sidebar.modules.names.*` label in both locales.
- **Type declarations:** `types/` for module augmentation (`types/next-auth.d.ts` adds the user's id, admin flag and API tokens to NextAuth's `Session`, `User` and `JWT`), and `types.d.ts` at the app root for ambient module declarations (`*.svg`). App types that describe data live with the code that owns them (`lib/api/<feature>.ts`, `lib/api/types.ts`), not here.
- **Fonts:** `lib/fonts/` — the typeface is self-hosted. `plus-jakarta-sans.ts` is its ONE `next/font/local` definition, imported by every document root (`app/layout.tsx` and `app/global-error.tsx`, which replaces it); the WOFF2 it loads and its SIL OFL licence (`OFL.txt`) sit beside it. Never `next/font/google`: it downloads the font while `next build` runs, so a slow fetch fails the build. `tests/unit/self-hosted-font.test.ts` enforces all three (no Google import, one loader, every `<html>` root on it).
- **Constants:** `lib/constants/<topic>.ts` — one file per topic (e.g. `animations.ts`, `currency.ts`, `charts.ts`). Only for constants imported by 2+ files. Single-file constants stay in the file that uses them.
- **i18n / locale:** `lib/i18n/` is the home for all locale + formatting code. `lib/i18n/locales.ts` holds the single `LOCALES` registry — the source of truth every locale-derived value flows from (`Locale`/`TextDirection` types, `DEFAULT_LOCALE`, `SUPPORTED_LOCALES`, `getLocaleTag`, `getDateFnsLocale`, `getLocaleDirection`, `LANGUAGE_OPTIONS`, `LANGUAGE_MODE_*`, `LOCALE_COOKIE`, `pinnedLocale`, browser-language detection). The pure formatters live alongside it (`format.ts`, `currency.ts`, `numeric-input.ts` — the last also carries the amount-input separator helpers), and the locale-bound hook is `create-formatters.ts` (pure factory) + `formatters.ts` (`useFormatters()`, client) + `formatters-server.ts` (`getFormatters()`, `server-only`). Components format via the hook — see web-components-pages "Formatting & locale". Adding a language is one registry entry plus a matching `translations/<code>.json`. The next-intl framework config stays at its required root path `i18n/request.ts` (not under `lib/`).

## Directory layout (apps/web/)

```
app/
├── layout.tsx
├── error.tsx                # boundary for the group layouts themselves
├── global-error.tsx         # replaces the root layout when it throws
├── not-found.tsx
├── _components/             # root-level pieces (not-found content)
├── api/auth/[...nextauth]/  # NextAuth
├── api/notes/               # saves a note from the box that opens from any page
├── (auth)/                  # No session required
│   ├── layout.tsx
│   ├── error.tsx
│   ├── login/
│   │   ├── page.tsx
│   │   ├── login-actions.ts
│   │   ├── form-schema.ts
│   │   └── _components/
│   └── signup/ forgot-password/ reset-password/ verify-email/ join/
├── (public)/                # Landing, help, legal — no session gate
│   ├── layout.tsx
│   ├── error.tsx
│   ├── page.tsx             # the landing
│   ├── _components/
│   └── help/ privacy/ terms/ disclaimer/
├── (protected)/             # getSession + redirect if missing
│   ├── layout.tsx
│   ├── error.tsx            # boundary inside the shell
│   ├── _components/         # shared across all protected pages (e.g. page-header.tsx, navigation-pending.tsx)
│   └── <route>/
│       └── page.tsx (+ _components/, <feature>-actions.ts, <feature>-form-schema.ts)
components/                  # used by more than one route (this app only)
lib/
├── <topic>.ts               # one product concept's logic
├── utils/                   # generic helpers with no product concept
├── api/  hooks/  constants/  i18n/  fonts/  stores/  sample-data/
config/
├── routes.ts                # ROUTES, AUTH_ROUTES, PUBLIC_ROUTES, LOGIN_ROUTE, HELP_ANCHORS
├── nav.ts                   # the sidebar's items
├── modules.ts               # the app's modules
├── constants.ts
└── site.ts
i18n/request.ts              # next-intl config (required path)
types/                       # module augmentation (next-auth)
translations/                # en.json, es.json, error-boundary/
packages/ui                  # Workspace — shared React components
```
