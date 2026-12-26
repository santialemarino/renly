import type { ComponentType, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

import type { Provenance, ProvenanceSummary } from '@/designs/provenance';
import type { DashboardOverview } from '@/lib/api/dashboard';
import type { AppNotification } from '@/lib/api/notifications';
import type { SignupMode } from '@/lib/auth-api';
import type { EntryType } from '@/lib/constants/entries';

/*
 * The contract between today's containers and a design's slot components.
 *
 * A slot receives what its container already worked out: figures as numbers or decimal strings (format
 * them through `useFormatters` inside a `MoneyFigure`), translated labels, and handlers. It never
 * fetches, writes or works out money. Props cross from server components, so what a server component
 * passes must be serialisable: an element, not a component; no function.
 *
 * Provenance: a mark for `checked` prints its date (`asOf`, or a summary's `oldestChecked`) beside it,
 * always, and a summary with anything `estimated` or `unknown` is never shown as all checked. For
 * `unknown` alone, show nothing.
 */

export type DesignTheme = 'light' | 'dark';

export interface DesignAsset {
  // Relative to the design's folder, e.g. `fonts/face.woff2`.
  path: string;
  contentType: string;
}

// Read by the server too, so it never leads to a component: the slots go in `slot-loaders.ts`.
export interface DesignManifest {
  // The folder's name, the cookie's value and the `data-design` attribute.
  slug: string;
  label: string;
  // The first one is what a visitor with no saved choice gets.
  themes: readonly [DesignTheme, ...DesignTheme[]];
  // Every file the browser may ask for. Only these are served.
  assets: readonly DesignAsset[];
  // Which of the assets the root layout links as stylesheets.
  stylesheets: readonly string[];
}

// What the switcher needs to know about a design.
export type DesignOption = Pick<DesignManifest, 'slug' | 'label' | 'themes'>;

// --- Shell ---

export interface ShellNavItem {
  key: string;
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  // False while a first-run newcomer has not revealed the advanced modules.
  visible: boolean;
}

export interface ShellNavGroup {
  label: string;
  icon: LucideIcon;
  // Any of its items is active (for `finances`, any of `commitments` too).
  active: boolean;
  items: ShellNavItem[];
}

export interface ShellNavigation {
  dashboard: ShellNavItem;
  finances: ShellNavGroup;
  // Nested under Finances today.
  commitments: ShellNavGroup & { visible: boolean };
  portfolio: ShellNavGroup;
  shared: ShellNavGroup;
  settings: ShellNavGroup;
  // Null for anyone who is not an admin.
  admin: ShellNavGroup | null;
  help: ShellNavItem;
}

export interface ShellCurrency {
  // The display currencies on offer, `ORIGINAL_CURRENCY` last. Choose one with `useCurrencySelection`.
  displayCurrencies: string[];
  activeCurrency: string;
  supportedCurrencies: string[] | undefined;
}

export interface AppShellSlotProps {
  navigation: ShellNavigation;
  // Null for anyone who sees every module; else the newcomer's "show more" state.
  disclosure: { expanded: boolean; onToggle: () => void } | null;
  currency: ShellCurrency;
  notifications: { items: AppNotification[]; unread: number };
  feedback: { open: boolean; onOpenChange: (open: boolean) => void };
  logout: { pending: boolean; onLogout: () => void };
  // Of every account in the cash total; null when it could not be read.
  provenance: ProvenanceSummary | null;
  // The bar that answers a slow navigation: sticky and zero height, so it goes at the top of the column.
  progress: ReactNode;
  // The page inside its own `<main>`: render it once, wherever the design puts it.
  main: ReactNode;
}

// --- Page pieces ---

export interface PageHeaderSlotProps {
  title: string;
  subtitle: ReactNode;
  trailing?: ReactNode;
}

export interface EmptyStateSlotProps {
  icon: ReactNode;
  title: string;
  description: string;
}

export interface WordmarkSlotProps {
  brandName: string;
  // Set when the wordmark is a home link.
  href?: string;
  size: 'sm' | 'md' | 'lg';
}

export interface TableRowMarkSlotProps {
  // Never a movement: what somebody typed or an adjustment posted is a recorded amount, not an estimate.
  kind: 'account' | 'card' | 'statement' | 'investment';
  // Never a bare mark: `checked` goes with its date.
  provenance: Provenance;
}

// --- Dashboards ---

export interface NetWorthHeroSlotProps {
  overview: DashboardOverview;
  // Income minus expenses over the period on screen.
  netCashFlow: number;
  // Of every account in the cash total; null when it could not be read. Cards and holdings carry none.
  provenance: ProvenanceSummary | null;
}

export interface NetWorthChartPoint {
  date: string;
  value: number;
  // The part held in the reader's own name; null when the chart draws one series.
  ownValue: number | null;
}

export interface NetWorthChartSlotProps {
  // `portfolio` is the investor dashboard's: holdings only.
  kind: 'netWorth' | 'portfolio';
  title: string;
  emptyLabel: string;
  valueLabel: string;
  // Null when the chart draws one series.
  ownLabel: string | null;
  points: NetWorthChartPoint[];
  // Of every account in the cash total; null when it could not be read or does not apply (`portfolio`).
  provenance: ProvenanceSummary | null;
}

export interface CompositionSegment {
  key: string;
  label: string;
  kind: 'investment' | 'cash' | 'receivable' | 'liabilities';
  value: number;
  // Already in percent units (40 is 40%).
  percentage: number;
}

export interface CompositionChartSlotProps {
  title: string;
  emptyLabel: string;
  segments: CompositionSegment[];
  // Of every account in the `cash` segment; null when it could not be read.
  cashProvenance: ProvenanceSummary | null;
}

export interface MonthlyChartSlotProps {
  title: string;
  emptyLabel: string;
  incomeLabel: string;
  expensesLabel: string;
  points: { date: string; income: number; expenses: number; isOpen: boolean }[];
}

export interface DistributionChartSlotProps {
  title: string;
  emptyLabel: string;
  slices: { name: string; value: number; percentage: number; extra?: ReactNode }[];
  // Names the data set on screen: it changes when the reader switches it.
  dataKey: string;
  toggle?: ReactNode;
  footer?: ReactNode;
}

// --- Moments ---

/*
 * The top of the four entry forms, inside the `<form>`; the fields after it and the footer stay where
 * they are. Render every element given exactly once: each is a bound form field.
 */
export interface QuickAddLayoutSlotProps {
  entryType: EntryType;
  isShared: boolean;
  // The kind-of-entry and scope controls; renders nothing where a form offers neither.
  controls: ReactNode;
  date: ReactNode;
  currency: ReactNode;
  amount: ReactNode;
  // Null where the form keeps its category among the later fields.
  category: ReactNode | null;
  // For a keypad: the amount as the form holds it, a plain decimal string (`1234.5`, or empty).
  getAmount: () => string;
  setAmount: (amount: string) => void;
}

/*
 * Replaces a reconcile dialog's form once the save has succeeded; with no component in this slot the
 * dialog closes at once, as today. Every amount is a decimal string in `currencyCode`.
 */
export interface ReconcileMomentSlotProps {
  kind: 'account' | 'card';
  accountName: string | null;
  currencyCode: string;
  asOf: string;
  // What Renly had worked out, what the user typed, and `after - before`, as the API saved them.
  before: string;
  after: string;
  difference: string;
  // Closes the dialog. Call it when the motion ends, and offer a control that calls it too.
  onDone: () => void;
}

// --- Public ---

export interface AuthFrameSlotProps {
  // The auth card. The slot replaces the layout's `<main>`, so it renders its own.
  content: ReactNode;
}

export interface LandingSlotProps {
  isAuthenticated: boolean;
  signupMode: SignupMode;
}

export interface DesignSlotProps {
  appShell: AppShellSlotProps;
  pageHeader: PageHeaderSlotProps;
  netWorthHero: NetWorthHeroSlotProps;
  netWorthChart: NetWorthChartSlotProps;
  compositionChart: CompositionChartSlotProps;
  monthlyChart: MonthlyChartSlotProps;
  distributionChart: DistributionChartSlotProps;
  tableRowMark: TableRowMarkSlotProps;
  quickAddLayout: QuickAddLayoutSlotProps;
  emptyState: EmptyStateSlotProps;
  reconcileMoment: ReconcileMomentSlotProps;
  authFrame: AuthFrameSlotProps;
  landing: LandingSlotProps;
  wordmark: WordmarkSlotProps;
}

export type DesignSlotName = keyof DesignSlotProps;

/*
 * What a design draws, slot by slot; a slot it leaves out keeps today's look. Each component also gets
 * today's rendering as `children`, to wrap instead of replace.
 */
export type DesignSlots = {
  [Name in DesignSlotName]?: ComponentType<DesignSlotProps[Name] & { children?: ReactNode }>;
};
