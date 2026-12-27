'use client';

import { UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ShellMenu } from '@/designs/shell-menu';
import { MenuList } from '@/designs/trazo/slots/menu-list';
import { useIsPhone } from '@/designs/trazo/slots/use-is-phone';
import type { AppShellSlotProps } from '@/designs/types';

type AccountMenuProps = Pick<
  AppShellSlotProps,
  'navigation' | 'disclosure' | 'feedback' | 'logout'
>;

// Everything that is about the account rather than the money: settings, administration, help, leaving.
export function AccountMenu({ navigation, disclosure, feedback, logout }: AccountMenuProps) {
  const t = useTranslations('sidebar');
  const tTrazo = useTranslations('designPreview.trazo');
  const isPhone = useIsPhone();
  const { settings, admin, help } = navigation;

  return (
    <ShellMenu
      title={tTrazo('account')}
      trigger={<UserRound aria-hidden />}
      triggerClassName="tz-icon-button"
      side="bottom"
      panelClassName="tz-menu"
      testId="account-menu"
      active={settings.active || (admin?.active ?? false)}
      isPhone={isPhone}
    >
      {(close) => (
        <div className="tz-menu-columns">
          <MenuList label={settings.label} items={settings.items} />
          <div>
            {admin && <MenuList label={admin.label} items={admin.items} />}
            <MenuList label={t('navGroups.support')} items={[help]}>
              <li>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  className="tz-menu-row"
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
                    className="tz-menu-row"
                    onClick={disclosure.onToggle}
                  >
                    {t(disclosure.expanded ? 'showLess' : 'showMore')}
                  </button>
                </li>
              )}
              <li>
                <button
                  type="button"
                  className="tz-menu-row tz-menu-leave"
                  disabled={logout.pending}
                  onClick={logout.onLogout}
                >
                  {t(logout.pending ? 'logout.loading' : 'logout.label')}
                </button>
              </li>
            </MenuList>
          </div>
        </div>
      )}
    </ShellMenu>
  );
}
