'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  ChevronRight,
  ClipboardList,
  HelpCircle,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  MessageSquare,
  Settings,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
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
import { NotificationBell } from '@/app/(protected)/_components/notification-bell';
import { QuickAddTrigger } from '@/app/(protected)/_components/quick-add-trigger';
import { ADVANCED_NAV_KEYS } from '@/app/(protected)/_components/use-app-navigation';
import { Brand } from '@/components/brand';
import { TruncatingTooltip } from '@/components/truncating-tooltip';
import type { AppShellSlotProps } from '@/designs/types';
import { ANIMATION_DEFAULT, ANIMATION_FAST } from '@/lib/constants/animations';

/** Shared interactive states for all nav items (main buttons and sub-buttons). */
const NAV_ITEM_STYLES =
  'hover:bg-sidebar-hover active:bg-sidebar-pressed focus-visible:bg-sidebar-hover focus-visible:outline-none focus-visible:ring-0 data-[active=true]:bg-brand data-[active=true]:text-brand-foreground data-[active=true]:hover:bg-brand-hover data-[active=true]:active:bg-brand-active data-[active=true]:focus-visible:bg-brand-hover';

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
  visible?: boolean;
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
  visible = true,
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
      <RevealSubItem show={visible} reduce={reduce}>
        {button}
      </RevealSubItem>
    );
  }
  return <SidebarMenuSubItem>{button}</SidebarMenuSubItem>;
}

interface AppSidebarProps extends Pick<
  AppShellSlotProps,
  'navigation' | 'disclosure' | 'feedback' | 'logout' | 'currency' | 'notifications'
> {
  currencyCollapsed: boolean;
}

export function AppSidebar({
  navigation,
  disclosure,
  feedback,
  logout,
  currency,
  notifications,
  currencyCollapsed,
}: AppSidebarProps) {
  const t = useTranslations('sidebar');
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const [mounted, setMounted] = useState(false);
  const reduce = useReducedMotion() ?? false;

  const { dashboard, finances, commitments, portfolio, shared, settings, admin, help } = navigation;

  // Suppress collapsible animation on first render so open groups don't animate in.
  const collapsibleContentClass = mounted
    ? 'overflow-hidden data-[state=open]:animate-collapsible-down data-[state=closed]:animate-collapsible-up'
    : 'overflow-hidden';

  useEffect(() => setMounted(true), []);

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
   * One delegated handler rather than a prop on each link: the links are spread across five sites
   * (NavSubItem for the Finances / Commitments / Settings / Admin groups, the Dashboard link, and
   * the help link), so per-link wiring is five chances to miss one and a sixth the next time
   * somebody adds a destination. On a phone the base `Sidebar` puts it on the Sheet's content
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

  return (
    <Sidebar className="border-sidebar-border shadow-lg" onClick={closeSheetOnDestinationClick}>
      <SidebarHeader className="flex-row items-center justify-between pl-4 pr-3 py-5 border-b border-sidebar-border">
        <Brand name={t('brand')} size="lg" />
        <NotificationBell notifications={notifications.items} unread={notifications.unread} />
      </SidebarHeader>

      <SidebarContent>
        {/* The global quick-add's trigger (X4) — the forms it opens are owned by the layout's
            QuickAddProvider, outside this sidebar, so they survive the mobile sheet closing. Its own
            group above the nav and separated from it, because it is an ACTION rather than a
            destination: an always brand-filled row sitting inside the nav list would read as the item that is
            currently active, which is what the same fill means one line below. Its label is centred
            like every other Add button in the app for the same reason — the nav items are left-aligned
            icon+label rows. Never behind progressive disclosure: recording an expense is the first
            thing a newcomer does. */}
        <SidebarGroup className="p-4">
          <SidebarGroupContent>
            <QuickAddTrigger />
          </SidebarGroupContent>
        </SidebarGroup>

        <Separator />

        <SidebarGroup className="p-4">
          <SidebarGroupContent>
            <SidebarMenu className="gap-y-2" data-testid="sidebar-nav">
              {/* General Dashboard — top-level, not inside any group */}
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={dashboard.active}
                  size="lg"
                  className={cn(
                    '[&_svg]:size-5 text-paragraph-medium',
                    NAV_ITEM_STYLES,
                    !dashboard.active &&
                      'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                  )}
                >
                  <Link href={dashboard.href}>
                    <LayoutDashboard />
                    <span>{dashboard.label}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>

              {/* Finances collapsible group */}
              <Collapsible asChild defaultOpen={finances.active} className="group/collapsible">
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton
                      size="lg"
                      className={cn(
                        '[&_svg]:size-5 text-paragraph-medium',
                        NAV_ITEM_STYLES,
                        !finances.active &&
                          'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                        finances.active && 'bg-sidebar-hover',
                      )}
                    >
                      <Wallet />
                      <span>{finances.label}</span>
                      <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent className={collapsibleContentClass}>
                    <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">
                      {finances.items.map(({ key, href, icon, label, active, visible }) => (
                        <NavSubItem
                          key={key}
                          href={href}
                          icon={icon}
                          label={label}
                          active={active}
                          advanced={ADVANCED_NAV_KEYS.has(key)}
                          visible={visible}
                          reduce={reduce}
                        />
                      ))}

                      {/* Nested Commitments subgroup — hidden from a first-run newcomer (progressive disclosure) unless active. */}
                      <RevealSubItem show={commitments.visible} reduce={reduce}>
                        <Collapsible
                          defaultOpen={commitments.active}
                          className="group/inner-collapsible"
                        >
                          <CollapsibleTrigger asChild>
                            <SidebarMenuSubButton
                              className={cn(
                                'h-8 text-paragraph-sm-medium cursor-pointer',
                                NAV_ITEM_STYLES,
                                SUB_BUTTON_EXTRAS,
                                commitments.active && 'bg-sidebar-hover',
                                !commitments.active &&
                                  'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                              )}
                            >
                              <ClipboardList />
                              <span>{commitments.label}</span>
                              <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/inner-collapsible:rotate-90" />
                            </SidebarMenuSubButton>
                          </CollapsibleTrigger>
                          <CollapsibleContent className={collapsibleContentClass}>
                            <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">
                              {commitments.items.map(({ key, href, icon, label, active }) => (
                                <NavSubItem
                                  key={key}
                                  href={href}
                                  icon={icon}
                                  label={label}
                                  active={active}
                                />
                              ))}
                            </SidebarMenuSub>
                          </CollapsibleContent>
                        </Collapsible>
                      </RevealSubItem>
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>

              {/* Portfolio collapsible group */}
              <Collapsible asChild defaultOpen={portfolio.active} className="group/collapsible">
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton
                      size="lg"
                      className={cn(
                        '[&_svg]:size-5 text-paragraph-medium',
                        NAV_ITEM_STYLES,
                        !portfolio.active &&
                          'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                        portfolio.active && 'bg-sidebar-hover',
                      )}
                    >
                      <TrendingUp />
                      <span>{portfolio.label}</span>
                      <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent className={collapsibleContentClass}>
                    <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">
                      {portfolio.items.map(({ key, href, icon, label, active, visible }) => (
                        <NavSubItem
                          key={key}
                          href={href}
                          icon={icon}
                          label={label}
                          active={active}
                          advanced={ADVANCED_NAV_KEYS.has(key)}
                          visible={visible}
                          reduce={reduce}
                        />
                      ))}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>

              {/* Shared collapsible group — the people side of the app (groups and, later, settle-up).
                  NOT behind progressive disclosure: like Finances, Portfolio and Settings, a top-level
                  group is always listed, and a module nobody can find is a module nobody uses. */}
              <Collapsible asChild defaultOpen={shared.active} className="group/collapsible">
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton
                      size="lg"
                      className={cn(
                        '[&_svg]:size-5 text-paragraph-medium',
                        NAV_ITEM_STYLES,
                        !shared.active &&
                          'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                        shared.active && 'bg-sidebar-hover',
                      )}
                    >
                      <Users />
                      <span>{shared.label}</span>
                      <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent className={collapsibleContentClass}>
                    <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">
                      {shared.items.map(({ key, href, icon, label, active }) => (
                        <NavSubItem
                          key={key}
                          href={href}
                          icon={icon}
                          label={label}
                          active={active}
                        />
                      ))}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>

              {/* Settings collapsible group */}
              <Collapsible asChild defaultOpen={settings.active} className="group/collapsible">
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton
                      size="lg"
                      className={cn(
                        '[&_svg]:size-5 text-paragraph-medium',
                        NAV_ITEM_STYLES,
                        !settings.active &&
                          'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                        settings.active && 'bg-sidebar-hover',
                      )}
                    >
                      <Settings />
                      <span>{settings.label}</span>
                      <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent className={collapsibleContentClass}>
                    <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">
                      {settings.items.map(({ key, href, icon, label, active }) => (
                        <NavSubItem
                          key={key}
                          href={href}
                          icon={icon}
                          label={label}
                          active={active}
                        />
                      ))}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>

              {/* Administration collapsible group — admins only (and only items matching the signup mode) */}
              {admin && (
                <Collapsible asChild defaultOpen={admin.active} className="group/collapsible">
                  <SidebarMenuItem>
                    <CollapsibleTrigger asChild>
                      <SidebarMenuButton
                        size="lg"
                        className={cn(
                          '[&_svg]:size-5 text-paragraph-medium',
                          NAV_ITEM_STYLES,
                          !admin.active &&
                            'hover:[&>svg:first-child]:rotate-12 focus-visible:[&>svg:first-child]:rotate-12',
                          admin.active && 'bg-sidebar-hover',
                        )}
                      >
                        <ShieldCheck />
                        <span>{admin.label}</span>
                        <ChevronRight className="ml-auto size-4! transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                      </SidebarMenuButton>
                    </CollapsibleTrigger>
                    <CollapsibleContent className={collapsibleContentClass}>
                      <SidebarMenuSub className="mx-4 mt-1 px-0 gap-1 border-l-0">
                        {admin.items.map(({ key, href, icon, label, active }) => (
                          <NavSubItem
                            key={key}
                            href={href}
                            icon={icon}
                            label={label}
                            active={active}
                          />
                        ))}
                      </SidebarMenuSub>
                    </CollapsibleContent>
                  </SidebarMenuItem>
                </Collapsible>
              )}

              {/* Progressive disclosure (UX-7): let a first-run newcomer reveal the advanced modules.
                  Animates in/out as the newcomer status changes; the label crossfades on toggle. */}
              <AnimatePresence initial={false}>
                {disclosure && (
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
                      onClick={disclosure.onToggle}
                      aria-expanded={disclosure.expanded}
                      size="lg"
                      className={cn(
                        '[&_svg]:size-5 text-paragraph-medium text-muted-foreground',
                        NAV_ITEM_STYLES,
                      )}
                    >
                      <ChevronDown
                        className={cn(
                          'transition-transform duration-200',
                          disclosure.expanded && 'rotate-180',
                        )}
                      />
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.span
                          key={disclosure.expanded ? 'less' : 'more'}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: reduce ? 0 : ANIMATION_FAST }}
                        >
                          {disclosure.expanded ? t('showLess') : t('showMore')}
                        </motion.span>
                      </AnimatePresence>
                    </SidebarMenuButton>
                  </motion.li>
                )}
              </AnimatePresence>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <Separator />

        <SidebarGroup className="p-4">
          <SidebarGroupContent>
            <CurrencySwitcher
              key={currency.displayCurrencies.join(',')}
              displayCurrencies={currency.displayCurrencies}
              activeCurrency={currency.activeCurrency}
              supportedCurrencies={currency.supportedCurrencies}
              initialCollapsed={currencyCollapsed}
            />
          </SidebarGroupContent>
        </SidebarGroup>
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
                    href={help.href}
                    icon={HelpCircle}
                    label={help.label}
                    active={help.active}
                  />
                  <NavSubItem
                    onClick={() => feedback.onOpenChange(true)}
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
              onClick={logout.onLogout}
              disabled={logout.pending}
              size="lg"
              className={cn(
                'text-paragraph-medium hover:text-danger hover:bg-transparent focus-visible:text-danger focus-visible:bg-transparent focus-visible:outline-none focus-visible:ring-0 active:bg-transparent [&_svg]:size-5',
                logout.pending && 'text-danger',
              )}
            >
              <LogOut />
              <span>{logout.pending ? t('logout.loading') : t('logout.label')}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <FeedbackDialog open={feedback.open} onOpenChange={feedback.onOpenChange} />
    </Sidebar>
  );
}
