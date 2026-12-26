import { act, renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAppNavigation } from '@/app/(protected)/_components/use-app-navigation';
import messages from '../../translations/en.json';

const nav = vi.hoisted(() => ({ pathname: '/dashboard' }));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/auth', () => ({ userSignOut: vi.fn() }));

const OPTIONS = {
  isAdmin: false,
  signupMode: 'invite',
  initialExpanded: true,
  showDisclosureToggle: false,
} as const;

const navigate = (
  pathname: string,
  options: Partial<Parameters<typeof useAppNavigation>[0]> = {},
) => {
  nav.pathname = pathname;
  return renderHook(() => useAppNavigation({ ...OPTIONS, ...options }), {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale="en" messages={messages}>
        {children}
      </NextIntlClientProvider>
    ),
  }).result;
};
type Shell = ReturnType<typeof useAppNavigation>;
const activeKeys = ({ navigation }: Shell) =>
  [navigation.finances, navigation.commitments, navigation.portfolio, navigation.settings]
    .flatMap((group) => group.items)
    .filter((item) => item.active)
    .map((item) => item.key);

beforeEach(() => {
  document.cookie = 'sidebar-expanded=; path=/; max-age=0';
});

describe('useAppNavigation', () => {
  it('lights Finances for a commitment, and only that one item', () => {
    const { current } = navigate('/subscriptions');
    expect(current.navigation.finances.active).toBe(true);
    expect(current.navigation.commitments.active).toBe(true);
    expect(current.navigation.portfolio.active).toBe(false);
    expect(activeKeys(current)).toEqual(['subscriptions']);
  });

  it('keeps an item lit on its own sub-pages', () => {
    expect(activeKeys(navigate('/accounts/7').current)).toEqual(['accounts']);
  });

  it('hides the advanced modules from a newcomer until asked, bar the one on screen', () => {
    const hidden = (shell: Shell) =>
      [...shell.navigation.finances.items, ...shell.navigation.portfolio.items]
        .filter((item) => !item.visible)
        .map((item) => item.key);
    const newcomer = { initialExpanded: false, showDisclosureToggle: true };
    const result = navigate('/dashboard', newcomer);
    expect(hidden(result.current)).toEqual(['creditCards', 'collections']);
    expect(result.current.navigation.commitments.visible).toBe(false);
    act(() => result.current.disclosure?.onToggle());
    expect(hidden(result.current)).toEqual([]);
    expect(result.current.navigation.commitments.visible).toBe(true);
    expect(document.cookie).toContain('sidebar-expanded=true');
    expect(hidden(navigate('/credit-cards', newcomer).current)).toEqual(['collections']);
  });

  it('lists the admin pages for an admin only, inviting only while signup is by invite', () => {
    expect(navigate('/dashboard').current.navigation.admin).toBeNull();
    const keys = (signupMode: 'invite' | 'open') =>
      navigate('/dashboard', { isAdmin: true, signupMode }).current.navigation.admin?.items.map(
        (item) => item.key,
      );
    expect(keys('invite')).toEqual(['invitePeople', 'feedback']);
    expect(keys('open')).toEqual(['feedback']);
  });
});
