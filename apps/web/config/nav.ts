import {
  ArrowDownUp,
  BarChart3,
  Bell,
  CalendarCheck,
  CalendarClock,
  CircleDollarSign,
  ClipboardList,
  CreditCard,
  FileText,
  FolderOpen,
  Gauge,
  Globe,
  Inbox,
  Landmark,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  Puzzle,
  Receipt,
  RefreshCw,
  Rows3,
  SlidersHorizontal,
  StickyNote,
  Table2,
  TrendingUp,
  UserCog,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

import { ROUTES } from '@/config/routes';

/*
 * What the sidebar lists, as data.
 *
 * It sits in `config/` beside `routes.ts` because that is what it is — the app's navigation
 * configuration, not presentation — and because of one concrete consequence: the sidebar component is
 * a `'use client'` module whose import graph reaches a server action and therefore `server-only`, so
 * nothing that lives inside it can be imported by a plain node test. The parity guard below (see
 * SIDEBAR_NAV_KEYS) needs exactly that, and the guard exists because a nav item shipped once with no
 * translation and rendered its own key path in the sidebar — invisible to tsc, ESLint, the build and
 * every other test.
 *
 * Each item is `{ key, href, icon }`: `key` names its `sidebar.nav.*` label, `href` comes from ROUTES
 * so no path is written twice, and `icon` is the Lucide glyph beside it. `advanced` hides an item from
 * a first-run newcomer until they have data or choose "Show more" (progressive disclosure, UX-7).
 */

export interface NavItem {
  key: string;
  href: string;
  icon: LucideIcon;
  advanced?: boolean;
}

/** A settings page. `module` names the module it belongs to; without one it is about the whole app. */
export interface SettingsNavItem extends NavItem {
  module?: string;
}

/** A collapsible group of items; `key` names its `sidebar.navGroups.*` label. */
export interface NavGroup {
  key: string;
  icon: LucideIcon;
  items: readonly NavItem[];
  // One nested group, listed after the items.
  subgroup?: { key: string; icon: LucideIcon; items: readonly NavItem[]; advanced?: boolean };
}

/** A menu: the page it opens on and any others beside it, all top-level links, then its groups. */
export interface NavMenu {
  home: NavItem;
  links?: readonly NavItem[];
  groups: readonly NavGroup[];
}

export const FINANCES_GROUP = [
  { key: 'financeDashboard', href: ROUTES.financeDashboard, icon: BarChart3 },
  { key: 'income', href: ROUTES.income, icon: CircleDollarSign },
  { key: 'expenses', href: ROUTES.expenses, icon: Receipt },
  { key: 'creditCards', href: ROUTES.creditCards, icon: CreditCard, advanced: true },
  { key: 'accounts', href: ROUTES.accounts, icon: Landmark },
] as const;

export const COMMITMENTS_GROUP = [
  { key: 'subscriptions', href: ROUTES.subscriptions, icon: RefreshCw },
  { key: 'installments', href: ROUTES.installments, icon: ListChecks },
  { key: 'paymentObligations', href: ROUTES.paymentObligations, icon: FileText },
  { key: 'paymentsCalendar', href: ROUTES.paymentsCalendar, icon: CalendarClock },
] as const;

export const PORTFOLIO_GROUP = [
  { key: 'investorDashboard', href: ROUTES.investorDashboard, icon: BarChart3 },
  { key: 'investments', href: ROUTES.investments, icon: Rows3 },
  { key: 'collections', href: ROUTES.collections, icon: FolderOpen, advanced: true },
  { key: 'snapshots', href: ROUTES.snapshots, icon: Table2 },
] as const;

/** The Shared module. One item today; the group hub is reached from it. */
export const SHARED_GROUP = [{ key: 'groups', href: ROUTES.shared, icon: Users }] as const;

/*
 * The money menu. Commitments is hidden from a newcomer as a whole. Shared is NOT behind progressive
 * disclosure: a top-level group is always listed, and one nobody can find is one nobody uses.
 */
export const MONEY_MENU: NavMenu = {
  home: { key: 'dashboard', href: ROUTES.dashboard, icon: LayoutDashboard },
  groups: [
    {
      key: 'finances',
      icon: Wallet,
      items: FINANCES_GROUP,
      subgroup: {
        key: 'commitments',
        icon: ClipboardList,
        items: COMMITMENTS_GROUP,
        advanced: true,
      },
    },
    { key: 'portfolio', icon: TrendingUp, items: PORTFOLIO_GROUP },
    { key: 'shared', icon: Users, items: SHARED_GROUP },
  ],
};

/** The menu of "Your day", which opens on Today. */
export const DAY_MENU: NavMenu = {
  home: { key: 'today', href: ROUTES.today, icon: CalendarCheck },
  links: [
    { key: 'tasks', href: ROUTES.tasks, icon: ListTodo },
    { key: 'notes', href: ROUTES.notes, icon: StickyNote },
  ],
  groups: [],
};

/*
 * Bell belongs to Notifications, and Alerts & Limits takes Gauge — it configures dashboard health
 * INDICATORS and account caps, so a bell there was promising something it never did. The item opens
 * the notification SETTINGS: the inbox itself is reached from the bell, so it has no item here.
 */
export const SETTINGS_GROUP: readonly SettingsNavItem[] = [
  { key: 'account', href: ROUTES.account, icon: UserCog },
  { key: 'preferences', href: ROUTES.preferences, icon: SlidersHorizontal, module: 'money' },
  { key: 'alerts', href: ROUTES.alerts, icon: Gauge, module: 'money' },
  { key: 'notifications', href: ROUTES.notificationSettings, icon: Bell },
  { key: 'localization', href: ROUTES.localization, icon: Globe },
  { key: 'data', href: ROUTES.data, icon: ArrowDownUp },
  { key: 'integrations', href: ROUTES.integrations, icon: Puzzle },
];

/*
 * Admin-only group (rendered only when the user is an admin). Items can be gated further:
 * invitePeople is only relevant in invite mode (in open mode anyone signs up, so there's no one to
 * invite).
 */
export const ADMIN_GROUP = [
  { key: 'invitePeople', href: ROUTES.admin, icon: UserPlus, inviteOnly: true },
  { key: 'feedback', href: ROUTES.adminFeedback, icon: Inbox, inviteOnly: false },
] as const;

/*
 * Every nav key the sidebar renders, in one list, for the parity test that asserts each one resolves
 * to a `sidebar.nav.*` label in both locales.
 *
 * The literals are the items that are not part of a group: the global quick-add above the nav, each
 * module's home and the links beside it, and the two in the footer's Support group (one link and one dialog
 * action). They are listed by hand because they are rendered by hand — and listing them here is what keeps
 * them inside the guard.
 */
export const SIDEBAR_NAV_KEYS: string[] = [
  'quickAdd',
  'dashboard',
  'today',
  'tasks',
  'notes',
  'help',
  'sendFeedback',
  ...FINANCES_GROUP.map((item) => item.key),
  ...COMMITMENTS_GROUP.map((item) => item.key),
  ...PORTFOLIO_GROUP.map((item) => item.key),
  ...SHARED_GROUP.map((item) => item.key),
  ...SETTINGS_GROUP.map((item) => item.key),
  ...ADMIN_GROUP.map((item) => item.key),
];
