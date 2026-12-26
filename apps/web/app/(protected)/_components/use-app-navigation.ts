'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  ClipboardList,
  HelpCircle,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

import { userSignOut } from '@/auth';
import { COOKIE_MAX_AGE_1_YEAR, SIDEBAR_EXPANDED_COOKIE } from '@/config/constants';
import {
  ADMIN_GROUP,
  COMMITMENTS_GROUP,
  FINANCES_GROUP,
  PORTFOLIO_GROUP,
  SETTINGS_GROUP,
  SHARED_GROUP,
} from '@/config/nav';
import { ALL_ROUTE_PATHS, LOGIN_ROUTE, ROUTES } from '@/config/routes';
import type { AppShellSlotProps, ShellNavGroup, ShellNavItem } from '@/designs/types';
import type { SignupMode } from '@/lib/auth-api';
import { useNavigationPending } from '@/lib/hooks/use-navigation-pending';
import { usePendingRouter } from '@/lib/hooks/use-pending-router';

/*
 * Progressive disclosure (UX-7): advanced nav items hidden from a first-run newcomer until they
 * have data OR reveal them via "Show more". Keyed by nav `key`; the Commitments subgroup is gated
 * as a whole. The layout decides the initial state; the sidebar animates it.
 */
export const ADVANCED_NAV_KEYS = new Set<string>(['creditCards', 'collections']);

// Every known route path, for the active-state check below: a sub-path that is itself a distinct
// route is a sibling, not a child, so its parent (e.g. /admin vs /admin/feedback) shouldn't light up.
const ROUTE_PATH_SET = new Set<string>(ALL_ROUTE_PATHS);

interface UseAppNavigationOptions {
  isAdmin: boolean;
  signupMode: SignupMode;
  initialExpanded: boolean;
  showDisclosureToggle: boolean;
}

/*
 * What the signed-in shell knows and does, apart from how it is drawn: the destinations with their
 * labels and active state, the newcomer's "show more", the feedback dialog's state and logging out.
 */
export function useAppNavigation({
  isAdmin,
  signupMode,
  initialExpanded,
  showDisclosureToggle,
}: UseAppNavigationOptions): Pick<
  AppShellSlotProps,
  'navigation' | 'disclosure' | 'feedback' | 'logout'
> {
  const t = useTranslations('sidebar');
  const pathname = usePathname();
  const { pendingPathname } = useNavigationPending();
  const router = usePendingRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  /*
   * A newcomer's client-side "Show more" state (seeded from the server's cookie-derived value) so
   * revealing/collapsing the advanced items animates without a server round-trip.
   */
  const [expandedByUser, setExpandedByUser] = useState(initialExpanded);

  /*
   * The page being shown, or the one a navigation in flight is going to: the destination's item turns
   * active on the click rather than when its page arrives, and goes back if that navigation is dropped.
   */
  const shownPathname = pendingPathname ?? pathname;

  // A newcomer's advanced items follow their toggle; everyone else always sees them.
  const advancedVisible = showDisclosureToggle ? expandedByUser : true;

  // Active on the exact path, or on a deeper sub-path that isn't itself a distinct route (so /admin
  // doesn't light up on the sibling /admin/feedback).
  const isActive = (href: string) =>
    shownPathname === href ||
    (shownPathname.startsWith(href + '/') && !ROUTE_PATH_SET.has(shownPathname));

  function toItem({ key, href, icon }: { key: string; href: string; icon: LucideIcon }) {
    const active = isActive(href);
    return {
      key,
      href,
      icon,
      label: t(`nav.${key}`),
      active,
      visible: !ADVANCED_NAV_KEYS.has(key) || advancedVisible || active,
    } satisfies ShellNavItem;
  }

  function toGroup(
    key: string,
    icon: LucideIcon,
    items: readonly { key: string; href: string; icon: LucideIcon }[],
  ): ShellNavGroup {
    const shown = items.map(toItem);
    return {
      label: t(`navGroups.${key}`),
      icon,
      active: shown.some((item) => item.active),
      items: shown,
    };
  }

  const finances = toGroup('finances', Wallet, FINANCES_GROUP);
  const commitments = toGroup('commitments', ClipboardList, COMMITMENTS_GROUP);
  // Only for admins, and only items whose gate matches (invitePeople → invite mode). When no item
  // qualifies (e.g. open mode), the whole group is hidden.
  const adminItems = ADMIN_GROUP.filter((item) => !item.inviteOnly || signupMode === 'invite');

  async function handleLogout() {
    setLoggingOut(true);
    await userSignOut();
    router.push(LOGIN_ROUTE);
  }

  // Toggle a newcomer's "Show more"/"Show fewer" choice. Client state drives the reveal animation;
  // the cookie persists it so a full reload (server layout) restores the same state.
  function handleToggleDisclosure() {
    const next = !expandedByUser;
    setExpandedByUser(next);
    document.cookie = `${SIDEBAR_EXPANDED_COOKIE}=${next}; path=/; max-age=${COOKIE_MAX_AGE_1_YEAR}`;
  }

  return {
    navigation: {
      dashboard: toItem({ key: 'dashboard', href: ROUTES.dashboard, icon: LayoutDashboard }),
      // The Finances "section" is active when any direct child or any nested Commitments child is.
      finances: { ...finances, active: finances.active || commitments.active },
      commitments: { ...commitments, visible: advancedVisible || commitments.active },
      portfolio: toGroup('portfolio', TrendingUp, PORTFOLIO_GROUP),
      shared: toGroup('shared', Users, SHARED_GROUP),
      settings: toGroup('settings', Settings, SETTINGS_GROUP),
      admin:
        isAdmin && adminItems.length > 0
          ? toGroup('administration', ShieldCheck, adminItems)
          : null,
      help: toItem({ key: 'help', href: ROUTES.help, icon: HelpCircle }),
    },
    disclosure: showDisclosureToggle
      ? { expanded: expandedByUser, onToggle: handleToggleDisclosure }
      : null,
    feedback: { open: feedbackOpen, onOpenChange: setFeedbackOpen },
    logout: { pending: loggingOut, onLogout: handleLogout },
  };
}
