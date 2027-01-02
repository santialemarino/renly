import { cleanup, render, screen, within } from '@testing-library/react';
import { CalendarDays } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SidebarProvider } from '@repo/ui/components';
import { QuickSaveContext } from '@/app/(protected)/_components/quick-save-context';
import { AppSidebar } from '@/app/(protected)/_components/sidebar';
import { ACTIVE_MODULE_COOKIE } from '@/config/constants';
import { ROUTES } from '@/config/routes';
import en from '../../translations/en.json';

/*
 * What the sidebar shows with one module and with two. The second one is made up here and never
 * ships. Radix primitives cannot mount in this suite, so the collapsibles and the popover are plain
 * elements that are always open.
 */

const nav = vi.hoisted(() => ({ path: '/dashboard', pending: null as string | null }));

vi.mock('@/config/modules', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/config/modules')>();
  const sample = {
    key: 'sample',
    icon: CalendarDays,
    hasMoneyTools: false,
    menu: { home: { key: 'sample', href: '/sample', icon: CalendarDays }, groups: [] },
  };
  return { ...original, MODULES: [...original.MODULES, sample] };
});
vi.mock('@repo/ui/components', async (importOriginal) => {
  const Plain = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  return {
    ...(await importOriginal<typeof import('@repo/ui/components')>()),
    Collapsible: Plain,
    CollapsibleContent: Plain,
    CollapsibleTrigger: Plain,
    Popover: Plain,
    PopoverContent: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="module-list">{children}</div>
    ),
    PopoverTrigger: Plain,
  };
});
vi.mock('@/components/truncating-tooltip', () => ({
  TruncatingTooltip: ({ text }: { text: string }) => <span>{text}</span>,
}));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));
vi.mock('@/lib/hooks/use-navigation-pending', () => ({
  useNavigationPending: () => ({ pendingPathname: nav.pending }),
}));
vi.mock('@/lib/hooks/use-pending-router', () => ({ usePendingRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/auth', () => ({ userSignOut: vi.fn() }));
vi.mock('@/app/(protected)/_components/notification-bell', () => ({
  NotificationBell: () => null,
}));
vi.mock('@/app/(protected)/_components/currency-switcher', () => ({
  CurrencySwitcher: () => <i data-testid="currency" />,
}));
vi.mock('@/app/(protected)/_components/quick-add-trigger', () => ({
  QuickAddTrigger: () => <i data-testid="quick-add" />,
}));
vi.mock('@/app/(protected)/_components/feedback-dialog', () => ({ FeedbackDialog: () => null }));

window.matchMedia = ((media: string) => ({
  matches: false,
  media,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;

const messages = {
  notes: en.notes,
  sidebar: {
    ...en.sidebar,
    nav: { ...en.sidebar.nav, sample: 'Sample home' },
    modules: { ...en.sidebar.modules, names: { ...en.sidebar.modules.names, sample: 'Sample' } },
  },
};

function sidebar(moduleKeys: string[], lastModuleKey: string | null = null, newcomer = false) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <SidebarProvider>
        <AppSidebar
          notifications={[]}
          unreadNotifications={0}
          displayCurrencies={['USD']}
          activeCurrency="USD"
          supportedCurrencies={[]}
          currencyCollapsed={false}
          isAdmin={false}
          signupMode="invite"
          initialExpanded={!newcomer}
          showDisclosureToggle={newcomer}
          moduleKeys={moduleKeys}
          lastModuleKey={lastModuleKey}
        />
      </SidebarProvider>
    </NextIntlClientProvider>
  );
}

const menuHrefs = () =>
  within(screen.getByTestId('sidebar-nav'))
    .getAllByRole('link')
    .map((link) => link.getAttribute('href'));

beforeEach(() => {
  nav.path = ROUTES.dashboard;
  nav.pending = null;
  document.cookie = `${ACTIVE_MODULE_COOKIE}=; path=/; max-age=0`;
});

describe('with one module', () => {
  it.each([[[]], [['money']], [['unknown']]])('%j shows no trace of modules', (moduleKeys) => {
    render(sidebar(moduleKeys, 'sample'));
    expect(screen.queryByTestId('module-switcher')).toBeNull();
    expect(screen.queryByText(en.sidebar.modules.general)).toBeNull();
    expect(screen.queryByText(en.sidebar.modules.names.money)).toBeNull();
    expect(screen.getByTestId('quick-add')).toBeInTheDocument();
    expect(screen.getByTestId('currency')).toBeInTheDocument();
    expect(document.cookie).not.toContain(ACTIVE_MODULE_COOKIE);
  });
});

describe('Your day', () => {
  const { day, money } = en.sidebar.modules.names;

  it('leaves no trace for someone without it, not even on its own address', () => {
    nav.path = ROUTES.today;
    render(sidebar(['money'], 'day'));
    expect(screen.queryByTestId('module-switcher')).toBeNull();
    expect(screen.queryByText(day)).toBeNull();
    expect(screen.queryByText(en.sidebar.nav.today)).toBeNull();
    expect(screen.queryByText(en.sidebar.nav.notes)).toBeNull();
    expect(menuHrefs()).not.toContain(ROUTES.today);
    expect(menuHrefs()).not.toContain(ROUTES.notes);
    expect(menuHrefs()).not.toContain(ROUTES.tasks);
    expect(menuHrefs()[0]).toBe(ROUTES.dashboard);
    expect(screen.getByTestId('quick-add')).toBeInTheDocument();
  });

  it('is in the switcher for someone with it, and opens on Today without the money tools', () => {
    nav.path = ROUTES.notes;
    render(sidebar(['money', 'day']));
    expect(screen.getByTestId('module-switcher')).toHaveTextContent(day);
    const links = within(screen.getByTestId('module-list')).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      [money, ROUTES.dashboard],
      [day, ROUTES.today],
    ]);
    expect(menuHrefs().slice(0, 3)).toEqual([ROUTES.today, ROUTES.tasks, ROUTES.notes]);
    expect(menuHrefs()).not.toContain(ROUTES.expenses);
    expect(screen.queryByTestId('quick-add')).toBeNull();
    expect(screen.queryByTestId('currency')).toBeNull();
  });
});

describe('the quick save box button', () => {
  const button = () => screen.queryByTestId('quick-save-sidebar');

  it('is in every module for someone with the box, and nowhere without it', () => {
    for (const path of [ROUTES.dashboard, ROUTES.notes, ROUTES.account]) {
      nav.path = path;
      render(
        <QuickSaveContext.Provider value={{ open: vi.fn() }}>
          {sidebar(['money', 'day'])}
        </QuickSaveContext.Provider>,
      );
      expect(button(), path).toHaveTextContent(en.notes.new.title);
      cleanup();
      render(sidebar(['money']));
      expect(button(), path).toBeNull();
      cleanup();
    }
  });
});

describe('with two modules', () => {
  const both = ['money', 'sample'];

  it('marks keyboard focus on the switcher and on each module in it', () => {
    render(sidebar(both));
    const switcher = screen.getByTestId('module-switcher');
    const links = within(screen.getByTestId('module-list')).getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const control of [switcher, ...links])
      expect(control).toHaveClass('focus-visible:focus-line-inset');
  });

  it('shows the switcher, with a link to each module and the current one marked', () => {
    render(sidebar(both));
    expect(screen.getByTestId('module-switcher')).toHaveTextContent('Money');
    const links = within(screen.getByTestId('module-list')).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([ROUTES.dashboard, '/sample']);
    expect(links.map((link) => link.getAttribute('aria-current'))).toEqual(['true', null]);
  });

  it('groups the settings pages under General and Money', () => {
    render(sidebar(both));
    expect(menuHrefs().slice(-7)).toEqual([
      ROUTES.account,
      ROUTES.notificationSettings,
      ROUTES.localization,
      ROUTES.data,
      ROUTES.integrations,
      ROUTES.preferences,
      ROUTES.alerts,
    ]);
    const linksUnder = (name: string) =>
      within(screen.getByRole('list', { name })).getAllByRole('link').length;
    expect([
      linksUnder(en.sidebar.modules.general),
      linksUnder(en.sidebar.modules.names.money),
    ]).toEqual([5, 2]);
  });

  it("shows the second module's own menu, without the money tools or Show more", () => {
    nav.path = '/sample';
    render(sidebar(both, null, true));
    expect(menuHrefs()[0]).toBe('/sample');
    expect(menuHrefs()).not.toContain(ROUTES.expenses);
    expect(screen.queryByTestId('quick-add')).toBeNull();
    expect(screen.queryByTestId('currency')).toBeNull();
    expect(screen.queryByText(en.sidebar.showMore)).toBeNull();
    expect(document.cookie).toContain(`${ACTIVE_MODULE_COOKIE}=sample`);
  });

  it('keeps the module used last on a page that belongs to none', () => {
    nav.path = '/sample';
    const { rerender } = render(sidebar(both));
    nav.path = ROUTES.account;
    rerender(sidebar(both));
    expect(menuHrefs()[0]).toBe('/sample');

    // And after a reload, from the cookie the layout read.
    cleanup();
    render(sidebar(both, 'sample'));
    expect(menuHrefs()[0]).toBe('/sample');
  });

  it('shows the module being opened, and forgets it when the page never opens', () => {
    nav.path = ROUTES.dashboard;
    nav.pending = '/sample';
    const { rerender } = render(sidebar(both));
    expect(menuHrefs()[0]).toBe('/sample');
    expect(document.cookie).toContain(`${ACTIVE_MODULE_COOKIE}=money`);

    nav.pending = null;
    nav.path = ROUTES.account;
    rerender(sidebar(both));
    expect(menuHrefs()[0]).toBe(ROUTES.dashboard);
    expect(document.cookie).toContain(`${ACTIVE_MODULE_COOKIE}=money`);
  });

  it('follows the page over the remembered module', () => {
    nav.path = ROUTES.expenses;
    render(sidebar(both, 'sample'));
    expect(menuHrefs()).toContain(ROUTES.expenses);
  });
});
