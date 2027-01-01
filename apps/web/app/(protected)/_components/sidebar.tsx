'use client';

import { Fragment, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  ChevronRight,
  HelpCircle,
  LifeBuoy,
  LogOut,
  MessageSquare,
  Settings,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslations } from 'next-intl';

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Separator,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { CurrencySwitcher } from '@/app/(protected)/_components/currency-switcher';
import { FeedbackDialog } from '@/app/(protected)/_components/feedback-dialog';
import { ModuleSwitcher } from '@/app/(protected)/_components/module-switcher';
import { NAV_ITEM_STYLES } from '@/app/(protected)/_components/nav-item-styles';
import { NotificationBell } from '@/app/(protected)/_components/notification-bell';
import { QuickAddTrigger } from '@/app/(protected)/_components/quick-add-trigger';
import { useQuickSave } from '@/app/(protected)/_components/quick-save-context';
import { QuickSaveTrigger } from '@/app/(protected)/_components/quick-save-trigger';
import { Brand } from '@/components/brand';
import { TruncatingTooltip } from '@/components/truncating-tooltip';
import {
  ACTIVE_MODULE_COOKIE,
  COOKIE_MAX_AGE_1_YEAR,
  SIDEBAR_EXPANDED_COOKIE,
} from '@/config/constants';
import { ADMIN_GROUP, SETTINGS_GROUP, type NavItem } from '@/config/nav';
import { ALL_ROUTE_PATHS, ROUTES } from '@/config/routes';
import type { AppNotification } from '@/lib/api/notifications';
import type { SignupMode } from '@/lib/auth-api';
import { ANIMATION_DEFAULT, ANIMATION_FAST } from '@/lib/constants/animations';
import { useNavigationPending } from '@/lib/hooks/use-navigation-pending';
import { useSignOut } from '@/lib/hooks/use-sign-out';
import { hasAdvancedItems, moduleForPath, resolveModules, settingsSections } from '@/lib/modules';

// Every known route path, for the active-state check below: a sub-path that is itself a distinct
// route is a sibling, not a child, so its parent (e.g. /admin vs /admin/feedback) shouldn't light up.
const ROUTE_PATH_SET = new Set<string>(ALL_ROUTE_PATHS);

/** Extra styles for SidebarMenuSubButton: hover text color (matching the main button primitive), transition, and svg icon animation. */
const SUB_BUTTON_EXTRAS =
  'hover:text-sidebar-accent-foreground focus-visible:text-sidebar-accent-foreground transition-[background-color,color] duration-200 ease-out [&_svg]:transition-transform [&_svg]:duration-200 [&_svg]:ease-out';

interface RevealSubItemProps {
  show: boolean;
  reduce: boolean;
  children: React.ReactNode;
}

/*
 * Animates an advanced sub-item's reveal/collapse (height + opacity, both directions) when a
 * newcomer toggles "Show more". It IS the `<li>` (matching SidebarMenuSubItem's markup) so the
 * `<ul>` stays valid. `AnimatePresence initial={false}` suppresses the enter animation on first
 * paint; reduced motion collapses it to an instant show/hide.
 */
function RevealSubItem({ show, reduce, children }: RevealSubItemProps) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.li
          data-slot="sidebar-menu-sub-item"
          data-sidebar="menu-sub-item"
          className="group/menu-sub-item relative"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reduce ? 0 : ANIMATION_DEFAULT }}
          style={{ overflow: 'hidden' }}
        >
          {children}
        </motion.li>
      )}
    </AnimatePresence>
  );
}

type NavSubItemProps = {
  icon: LucideIcon;
  label: string;
  active: boolean;
  advanced?: boolean;
  advancedVisible?: boolean;
  reduce?: boolean;
  // For an onClick action that opens an overlay (e.g. a dialog), so screen readers announce it.
  ariaHasPopup?: React.AriaAttributes['aria-haspopup'];
} & ({ href: string; onClick?: never } | { href?: never; onClick: () => void });

/*
 * A leaf nav sub-item (icon + label) — either a link (href) or an in-place action (onClick, e.g.
 * opening a dialog). Advanced items animate their reveal via RevealSubItem; the rest render as a
 * plain sub-item. Shared by every uniform leaf nav list.
 */
function NavSubItem({
  href,
  onClick,
  ariaHasPopup,
  icon: Icon,
  label,
  active,
  advanced = false,
  advancedVisible = true,
  reduce = false,
}: NavSubItemProps) {
  const subButtonClass = cn(
    'h-8 text-paragraph-sm-medium',
    NAV_ITEM_STYLES,
    SUB_BUTTON_EXTRAS,
    !active && 'hover:[&_svg]:rotate-12 focus-visible:[&_svg]:rotate-12',
  );
  const inner = (
    <>
      <Icon />
      <TruncatingTooltip text={label} side="right" />
    </>
  );
  const button = (
    <SidebarMenuSubButton asChild isActive={active} className={subButtonClass}>
      {href ? (
        <Link href={href}>{inner}</Link>
      ) : (
        <button type="button" onClick={onClick} aria-haspopup={ariaHasPopup}>
          {inner}
        </button>
      )}
    </SidebarMenuSubButton>
  );

  if (advanced) {
    return (
      <RevealSubItem show={advancedVisible || active} reduce={reduce}>
        {button}
      </RevealSubItem>
    );
  }
  return <SidebarMenuSubItem>{button}</SidebarMenuSubItem>;
}

interface NavGroupSectionProps {
  icon: LucideIcon;
  label: string;
  active: boolean;
  contentClassName: string;
  children: React.ReactNode;
}

// A top-level collapsible group, open on load when the page being shown is inside it.
function NavGroupSection({
  icon: Icon,
  label,
  active,
  contentClassName,
  children,
}: NavGroupSectionProps) {
  return (
    <Collapsible asChild defaultOpen={active} className="group/collapsible">
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton
            size="lg"
            className={cn(
              '[&_svg]:size-5 text-paragraph-medium',
              NAV_ITEM_STYLES,
              !active &&
                'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
              active && 'bg-sidebar-hover',
            )}
          >
            <Icon />
            <span>{label}</span>
            <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent className={contentClassName}>
          <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">{children}</SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

interface NavSubgroupSectionProps extends NavGroupSectionProps {
  show: boolean;
  reduce: boolean;
}

// A collapsible group nested in another. Hidden from a first-run newcomer unless it is active.
function NavSubgroupSection({
  icon: Icon,
  label,
  active,
  show,
  reduce,
  contentClassName,
  children,
}: NavSubgroupSectionProps) {
  return (
    <RevealSubItem show={show || active} reduce={reduce}>
      <Collapsible defaultOpen={active} className="group/inner-collapsible">
        <CollapsibleTrigger asChild>
          <SidebarMenuSubButton
            className={cn(
              'h-8 text-paragraph-sm-medium cursor-pointer',
              NAV_ITEM_STYLES,
              SUB_BUTTON_EXTRAS,
              active && 'bg-sidebar-hover',
              !active &&
                'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
            )}
          >
            <Icon />
            <span>{label}</span>
            <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/inner-collapsible:rotate-90" />
          </SidebarMenuSubButton>
        </CollapsibleTrigger>
        <CollapsibleContent className={contentClassName}>
          <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">{children}</SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
    </RevealSubItem>
  );
}

interface AppSidebarProps {
  // The bell's data comes from the layout (a server component), so the count is right on every
  // navigation and nothing polls.
  notifications: AppNotification[];
  unreadNotifications: number;
  displayCurrencies: string[];
  activeCurrency: string;
  supportedCurrencies: string[] | undefined;
  currencyCollapsed: boolean;
  isAdmin: boolean;
  signupMode: SignupMode;
  initialExpanded: boolean;
  showDisclosureToggle: boolean;
  // The modules the user has on, and the one used last (null when never remembered).
  moduleKeys: string[];
  lastModuleKey: string | null;
}

export function AppSidebar({
  notifications,
  unreadNotifications,
  displayCurrencies,
  activeCurrency,
  supportedCurrencies,
  currencyCollapsed,
  isAdmin,
  signupMode,
  initialExpanded,
  showDisclosureToggle,
  moduleKeys,
  lastModuleKey,
}: AppSidebarProps) {
  const t = useTranslations('sidebar');
  const pathname = usePathname();
  const { pendingPathname } = useNavigationPending();
  const signOut = useSignOut();
  const quickSave = useQuickSave();
  const { setOpenMobile } = useSidebar();
  const [loggingOut, setLoggingOut] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  /*
   * A newcomer's client-side "Show more" state (seeded from the server's cookie-derived value) so
   * revealing/collapsing the advanced items animates without a server round-trip.
   */
  const [expandedByUser, setExpandedByUser] = useState(initialExpanded);
  const [rememberedModule, setRememberedModule] = useState(lastModuleKey);
  const reduce = useReducedMotion() ?? false;
  const settingsHeadingId = useId();

  /*
   * The page being shown, or the one a navigation in flight is going to: the destination's item turns
   * active on the click rather than when its page arrives, and goes back if that navigation is dropped.
   */
  const shownPathname = pendingPathname ?? pathname;

  /*
   * The page decides the module; one that belongs to none keeps the module used last. The menu follows
   * the page being opened, but only a page that did open is remembered: a navigation given up on, or
   * one that failed, must not change where the next page without a module lands. With a single module
   * all of this resolves to it, and nothing about modules is shown or stored.
   */
  const modules = resolveModules(moduleKeys);
  const hasSwitcher = modules.length > 1;
  const pageModule = moduleForPath(shownPathname, modules);
  const openedModuleKey = moduleForPath(pathname, modules)?.key;
  if (openedModuleKey && openedModuleKey !== rememberedModule) setRememberedModule(openedModuleKey);
  const currentModule =
    pageModule ?? modules.find(({ key }) => key === rememberedModule) ?? modules[0]!;
  const { menu, hasMoneyTools } = currentModule;

  // Active on the exact path, or on a deeper sub-path that isn't itself a distinct route (so /admin
  // doesn't light up on the sibling /admin/feedback).
  const isActive = (href: string) =>
    shownPathname === href ||
    (shownPathname.startsWith(href + '/') && !ROUTE_PATH_SET.has(shownPathname));
  const hasActiveItem = (items: readonly NavItem[]) => items.some(({ href }) => isActive(href));

  // A newcomer's advanced items follow their toggle; everyone else always sees them.
  const advancedVisible = showDisclosureToggle ? expandedByUser : true;

  // Admin group: only for admins, and only items whose gate matches (invitePeople → invite mode).
  // When no item qualifies (e.g. open mode), the whole group is hidden.
  const adminItems = ADMIN_GROUP.filter((item) => !item.inviteOnly || signupMode === 'invite');
  const showAdminGroup = isAdmin && adminItems.length > 0;

  // Suppress collapsible animation on first render so open groups don't animate in.
  const collapsibleContentClass = mounted
    ? 'overflow-hidden data-[state=open]:animate-collapsible-down data-[state=closed]:animate-collapsible-up'
    : 'overflow-hidden';

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!hasSwitcher || !rememberedModule) return;
    document.cookie = `${ACTIVE_MODULE_COOKIE}=${rememberedModule}; path=/; max-age=${COOKIE_MAX_AGE_1_YEAR}`;
  }, [hasSwitcher, rememberedModule]);

  /*
   * Closes the mobile sheet when a destination is CHOSEN, not when it arrives.
   *
   * On a phone the sheet is a full overlay, so while it is open the reader cannot see that anything
   * happened. Keying only on `pathname` sounds sufficient and is not: the route does not change
   * until the server responds, which on a cold dev server measured over two seconds and on cellular
   * is worse — the whole time, the reader is looking at the menu they just tapped with the old item
   * still highlighted. Closing on the click gives them the page back immediately — and it is the
   * only thing that closes the sheet when the link is the page they are already on, because then
   * the route never changes at all.
   *
   * One delegated handler rather than a prop on each link: the links are spread across the menu
   * groups, the module's home, the help link and the module switcher's popover (its clicks bubble
   * here through the portal), so per-link wiring is a chance to miss one at each, and one more the
   * next time somebody adds a destination. On a phone the base `Sidebar` puts it on the Sheet's content
   * element, which is what holds the links; on desktop it is a no-op, since there is no sheet.
   */
  const closeSheetOnDestinationClick = (event: React.MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('a[href]')) setOpenMobile(false);
  };

  /*
   * And the catch-all: anything that changes the route WITHOUT a click in the sheet — a redirect, a
   * programmatic push, the browser's back button — still has to leave the reader on the page rather
   * than under the menu. A no-op on desktop, where the sidebar is never a sheet, and free when the
   * sheet is already closed because React bails out on an unchanged state value.
   */
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);

  async function handleLogout() {
    setLoggingOut(true);
    await signOut();
  }

  // Toggle a newcomer's "Show more"/"Show fewer" choice. Client state drives the reveal animation;
  // the cookie persists it so a full reload (server layout) restores the same state.
  function handleToggleDisclosure() {
    const next = !expandedByUser;
    setExpandedByUser(next);
    document.cookie = `${SIDEBAR_EXPANDED_COOKIE}=${next}; path=/; max-age=${COOKIE_MAX_AGE_1_YEAR}`;
  }

  const renderItems = (items: readonly NavItem[]) =>
    items.map(({ key, href, icon, advanced }) => (
      <NavSubItem
        key={key}
        href={href}
        icon={icon}
        label={t(`nav.${key}`)}
        active={isActive(href)}
        advanced={advanced}
        advancedVisible={advancedVisible}
        reduce={reduce}
      />
    ));

  return (
    <Sidebar className="border-sidebar-border shadow-lg" onClick={closeSheetOnDestinationClick}>
      <SidebarHeader className="flex-row items-center justify-between pl-4 pr-3 py-5 border-b border-sidebar-border">
        <Brand name={t('brand')} size="lg" />
        <NotificationBell notifications={notifications} unread={unreadNotifications} />
      </SidebarHeader>

      <SidebarContent>
        {hasSwitcher && (
          <>
            <SidebarGroup className="p-4">
              <SidebarGroupContent>
                <ModuleSwitcher modules={modules} current={currentModule} />
              </SidebarGroupContent>
            </SidebarGroup>

            <Separator />
          </>
        )}

        {/* The global quick-add's trigger (X4) — the forms it opens are owned by the layout's
            QuickAddProvider, outside this sidebar, so they survive the mobile sheet closing. Its own
            group above the nav and separated from it, because it is an ACTION rather than a
            destination: an always brand-filled row sitting inside the nav list would read as the item that is
            currently active, which is what the same fill means one line below. Its label is centred
            like every other Add button in the app for the same reason — the nav items are left-aligned
            icon+label rows. Never behind progressive disclosure: recording an expense is the first
            thing a newcomer does. The quick save box's button sits with it, in every module; on a phone the
            top bar has its own, always in reach. */}
        {(hasMoneyTools || quickSave) && (
          <>
            <SidebarGroup className={cn('p-4', !hasMoneyTools && 'hidden md:flex')}>
              <SidebarGroupContent className="flex flex-col gap-y-2">
                {hasMoneyTools && <QuickAddTrigger />}
                <QuickSaveTrigger variant="sidebar" />
              </SidebarGroupContent>
            </SidebarGroup>
            <Separator className={cn(!hasMoneyTools && 'hidden md:block')} />
          </>
        )}

        <SidebarGroup className="p-4">
          <SidebarGroupContent>
            <SidebarMenu className="gap-y-2" data-testid="sidebar-nav">
              {/* The menu's own pages — top-level, not inside any group */}
              {[menu.home, ...(menu.links ?? [])].map(({ key, href, icon: Icon }) => (
                <SidebarMenuItem key={key}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActive(href)}
                    size="lg"
                    className={cn(
                      '[&_svg]:size-5 text-paragraph-medium',
                      NAV_ITEM_STYLES,
                      !isActive(href) &&
                        'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                    )}
                  >
                    <Link href={href}>
                      <Icon />
                      <span>{t(`nav.${key}`)}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}

              {menu.groups.map(({ key, icon, items, subgroup }) => (
                <NavGroupSection
                  key={key}
                  icon={icon}
                  label={t(`navGroups.${key}`)}
                  active={hasActiveItem(items) || hasActiveItem(subgroup?.items ?? [])}
                  contentClassName={collapsibleContentClass}
                >
                  {renderItems(items)}
                  {subgroup && (
                    <NavSubgroupSection
                      icon={subgroup.icon}
                      label={t(`navGroups.${subgroup.key}`)}
                      active={hasActiveItem(subgroup.items)}
                      show={!subgroup.advanced || advancedVisible}
                      reduce={reduce}
                      contentClassName={collapsibleContentClass}
                    >
                      {renderItems(subgroup.items)}
                    </NavSubgroupSection>
                  )}
                </NavGroupSection>
              ))}

              <NavGroupSection
                icon={Settings}
                label={t('navGroups.settings')}
                active={hasActiveItem(SETTINGS_GROUP)}
                contentClassName={collapsibleContentClass}
              >
                {settingsSections(modules).map(({ module, items }) => {
                  const key = module ?? 'general';
                  if (!hasSwitcher) return <Fragment key={key}>{renderItems(items)}</Fragment>;
                  const headingId = `${settingsHeadingId}-${key}`;
                  return (
                    <li key={key}>
                      <span
                        id={headingId}
                        className="block px-2 pt-2 pb-1 text-paragraph-xs-medium text-muted-foreground"
                      >
                        {module ? t(`modules.names.${module}`) : t('modules.general')}
                      </span>
                      <ul aria-labelledby={headingId} className="flex flex-col min-w-0 gap-1">
                        {renderItems(items)}
                      </ul>
                    </li>
                  );
                })}
              </NavGroupSection>

              {/* Admins only (and only items matching the signup mode) */}
              {showAdminGroup && (
                <NavGroupSection
                  icon={ShieldCheck}
                  label={t('navGroups.administration')}
                  active={hasActiveItem(adminItems)}
                  contentClassName={collapsibleContentClass}
                >
                  {renderItems(adminItems)}
                </NavGroupSection>
              )}

              {/* Progressive disclosure (UX-7): let a first-run newcomer reveal the advanced modules.
                  Animates in/out as the newcomer status changes; the label crossfades on toggle. */}
              <AnimatePresence initial={false}>
                {showDisclosureToggle && hasAdvancedItems(menu) && (
                  <motion.li
                    data-slot="sidebar-menu-item"
                    data-sidebar="menu-item"
                    className="group/menu-item relative"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: reduce ? 0 : ANIMATION_DEFAULT }}
                    style={{ overflow: 'hidden' }}
                  >
                    <SidebarMenuButton
                      onClick={handleToggleDisclosure}
                      aria-expanded={expandedByUser}
                      size="lg"
                      className={cn(
                        '[&_svg]:size-5 text-paragraph-medium text-muted-foreground',
                        NAV_ITEM_STYLES,
                      )}
                    >
                      <ChevronDown
                        className={cn(
                          'transition-transform duration-200',
                          expandedByUser && 'rotate-180',
                        )}
                      />
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.span
                          key={expandedByUser ? 'less' : 'more'}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: reduce ? 0 : ANIMATION_FAST }}
                        >
                          {expandedByUser ? t('showLess') : t('showMore')}
                        </motion.span>
                      </AnimatePresence>
                    </SidebarMenuButton>
                  </motion.li>
                )}
              </AnimatePresence>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {hasMoneyTools && (
          <>
            <Separator />
            <SidebarGroup className="p-4">
              <SidebarGroupContent>
                <CurrencySwitcher
                  key={displayCurrencies.join(',')}
                  displayCurrencies={displayCurrencies}
                  activeCurrency={activeCurrency}
                  supportedCurrencies={supportedCurrencies}
                  initialCollapsed={currencyCollapsed}
                />
              </SidebarGroupContent>
            </SidebarGroup>
          </>
        )}
      </SidebarContent>

      <SidebarFooter className="p-4 border-t border-sidebar-border">
        <SidebarMenu>
          {/* Support — a collapsible utility group (Help + Send feedback). Content sits BELOW the
              trigger (a normal expand-down, same as the other sidebar groups); because the footer is
              bottom-anchored and Log out stays pinned, the whole group rises to make room — so it
              reads as expanding downward while Log out never moves. Core (never hidden by
              progressive disclosure). Unlike the other groups it has no in-sidebar active state — its
              children are the public /help page (which renders its own layout, not this sidebar) and a
              dialog action — so it starts closed and skips the active-trigger styling. */}
          <Collapsible asChild defaultOpen={false} className="group/collapsible">
            <SidebarMenuItem>
              <CollapsibleTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className={cn(
                    '[&_svg]:size-5 text-paragraph-medium',
                    NAV_ITEM_STYLES,
                    'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                  )}
                >
                  <LifeBuoy />
                  <span>{t('navGroups.support')}</span>
                  <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                </SidebarMenuButton>
              </CollapsibleTrigger>
              <CollapsibleContent className={collapsibleContentClass}>
                <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">
                  <NavSubItem
                    href={ROUTES.help}
                    icon={HelpCircle}
                    label={t('nav.help')}
                    active={isActive(ROUTES.help)}
                  />
                  <NavSubItem
                    onClick={() => setFeedbackOpen(true)}
                    ariaHasPopup="dialog"
                    icon={MessageSquare}
                    label={t('nav.sendFeedback')}
                    active={false}
                  />
                </SidebarMenuSub>
              </CollapsibleContent>
            </SidebarMenuItem>
          </Collapsible>

          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={handleLogout}
              disabled={loggingOut}
              size="lg"
              data-testid="sidebar-logout"
              className={cn(
                'text-paragraph-medium hover:text-danger hover:bg-transparent focus-visible:text-danger focus-visible:bg-transparent active:bg-transparent [&_svg]:size-5',
                loggingOut && 'text-danger',
              )}
            >
              <LogOut />
              <span>{loggingOut ? t('logout.loading') : t('logout.label')}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
    </Sidebar>
  );
}
