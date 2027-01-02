import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EnabledModulesContext } from '@/app/(protected)/_components/enabled-modules';
import { ModulesSection } from '@/app/(protected)/account/_components/modules-section';
import { saveModulesAction } from '@/app/(protected)/account/account-actions';
import en from '../../translations/en.json';

/* The switch for Your day on the account page. */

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
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/app/(protected)/account/account-actions', () => ({ saveModulesAction: vi.fn() }));

function show(modules: string[] | null) {
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <EnabledModulesContext value={modules}>
        <ModulesSection />
      </EnabledModulesContext>
    </NextIntlClientProvider>,
  );
  return screen.queryByTestId('module-switch-day');
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('the Modules section', () => {
  it('has the switch whether the module is on or off', () => {
    expect(show(['money'])).not.toBeChecked();
    cleanup();
    expect(show(['money', 'day'])).toBeChecked();
  });

  it('is not there when the settings could not be read', () => {
    expect(show(null)).toBeNull();
    expect(screen.queryByTestId('account-modules')).toBeNull();
  });

  it.each([
    ['on', ['money'], ['money', 'day']],
    ['off', ['money', 'day'], ['money']],
  ])('turns it %s and stays there', async (_, before, after) => {
    vi.mocked(saveModulesAction).mockResolvedValue(after);
    const toggle = show(before)!;
    toggle.click();
    await vi.waitFor(() => expect(saveModulesAction).toHaveBeenCalledWith(after));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect((toggle as HTMLInputElement).checked).toBe(after.includes('day'));
  });
});
