import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EnabledModulesContext } from '@/app/(protected)/_components/enabled-modules';
import { ModulesSection } from '@/app/(protected)/account/_components/modules-section';
import en from '../../translations/en.json';

/* Who sees the switch for Your day on the account page, and what they can do with it. */

// Radix cannot mount in this suite, so the switch is a plain checkbox.
vi.mock('@repo/ui/components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/ui/components')>()),
  Label: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Separator: () => <hr />,
  Switch: (props: {
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (on: boolean) => void;
    'data-testid': string;
  }) => (
    <input
      type="checkbox"
      checked={props.checked}
      disabled={props.disabled}
      onChange={(event) => props.onCheckedChange(event.target.checked)}
      data-testid={props['data-testid']}
    />
  ),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/app/(protected)/account/account-actions', () => ({ saveModulesAction: vi.fn() }));

function show(isAdmin: boolean, modules: string[] | null) {
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <EnabledModulesContext value={modules}>
        <ModulesSection isAdmin={isAdmin} />
      </EnabledModulesContext>
    </NextIntlClientProvider>,
  );
  return screen.queryByTestId('module-switch-day');
}

afterEach(cleanup);

describe('the Modules section', () => {
  it('lets an admin turn it on and off', () => {
    expect(show(true, ['money'])).toBeEnabled();
    cleanup();
    expect(show(true, ['money', 'day'])).toBeEnabled();
  });

  it('is not there for anybody else, nor when the settings could not be read', () => {
    expect(show(false, ['money'])).toBeNull();
    expect(screen.queryByTestId('account-modules')).toBeNull();
    cleanup();
    expect(show(true, null)).toBeNull();
  });

  it('lets someone who is no longer an admin turn it off, and not on again', () => {
    const toggle = show(false, ['money', 'day'])!;
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    toggle.click();
    return vi.waitFor(() => {
      expect(toggle).not.toBeChecked();
      expect(toggle).toBeDisabled();
    });
  });
});
