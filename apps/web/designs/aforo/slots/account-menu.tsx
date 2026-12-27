'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useIsMobile } from '@repo/ui/hooks';
import { ShellMenu } from '@/designs/shell-menu';
import type { AppShellSlotProps, ShellNavItem } from '@/designs/types';

type AccountMenuProps = Pick<
  AppShellSlotProps,
  'navigation' | 'disclosure' | 'feedback' | 'logout'
>;

// What is about the account rather than the money: settings, administration, help, leaving.
export function AccountMenu({ navigation, disclosure, feedback, logout }: AccountMenuProps) {
  const t = useTranslations('sidebar');
  const tAforo = useTranslations('designPreview.aforo');
  const isMobile = useIsMobile();
  const { settings, admin, help } = navigation;

  return (
    <ShellMenu
      title={tAforo('account')}
      trigger={<UserRound aria-hidden />}
      triggerClassName="af-icon-button"
      side="bottom"
      panelClassName="af-menu"
      testId="account-menu"
      active={settings.active || (admin?.active ?? false)}
      isPhone={isMobile}
    >
      {(close) => (
        <div className="af-menu-columns">
          <MenuGroup label={settings.label} items={settings.items} />
          <div>
            {admin && <MenuGroup label={admin.label} items={admin.items} />}
            <MenuGroup label={t('navGroups.support')} items={[help]}>
              <li>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  className="af-menu-row"
                  onClick={() => {
                    close();
                    feedback.onOpenChange(true);
                  }}
                >
                  {t('nav.sendFeedback')}
                </button>
              </li>
              {disclosure && (
                <li>
                  <button
                    type="button"
                    aria-expanded={disclosure.expanded}
                    className="af-menu-row"
                    onClick={disclosure.onToggle}
                  >
                    {t(disclosure.expanded ? 'showLess' : 'showMore')}
                  </button>
                </li>
              )}
              <li>
                <button
                  type="button"
                  className="af-menu-row af-menu-leave"
                  disabled={logout.pending}
                  onClick={logout.onLogout}
                >
                  {t(logout.pending ? 'logout.loading' : 'logout.label')}
                </button>
              </li>
            </MenuGroup>
          </div>
        </div>
      )}
    </ShellMenu>
  );
}

interface MenuGroupProps {
  label: string;
  items: ShellNavItem[];
  // Rows after the destinations, each its own `<li>`.
  children?: ReactNode;
}

function MenuGroup({ label, items, children }: MenuGroupProps) {
  return (
    <section className="af-menu-group">
      <h2>{label}</h2>
      <ul>
        {items.map(({ key, href, label: name, active }) => (
          <li key={key}>
            <Link href={href} aria-current={active ? 'page' : undefined} className="af-menu-row">
              {name}
            </Link>
          </li>
        ))}
        {children}
      </ul>
    </section>
  );
}
