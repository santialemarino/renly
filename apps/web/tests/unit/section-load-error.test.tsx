import type { ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IntegrationsApiKeys } from '@/app/(protected)/integrations/_components/integrations-api-keys';
import { GroupActivitySection } from '@/app/(protected)/shared/[groupId]/_components/group-activity-section';
import type { ApiKey } from '@/lib/api/api-keys';
import en from '../../translations/en.json';

/*
 * A section whose own read failed says so and offers a retry. Its empty state would claim there is
 * nothing, which nobody knows.
 */

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const actions = vi.hoisted(() => ({ createApiKey: vi.fn(), revokeApiKey: vi.fn() }));
vi.mock('@/app/(protected)/integrations/integrations-actions', () => actions);
vi.mock('@/components/type-to-confirm-dialog', () => ({ TypeToConfirmDialog: () => null }));

// Radix cannot mount in this suite (a second React copy): the dialog is always open here.
vi.mock('@repo/ui/components', async (original) => {
  const passthrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ...(await original<typeof import('@repo/ui/components')>()),
    Dialog: passthrough,
    DialogContent: passthrough,
    DialogDescription: passthrough,
    DialogFooter: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
    DialogTrigger: ({ children }: { children: ReactNode }) => children,
    Label: passthrough,
  };
});

const KEYS = en.integrations.apiKeys;
const ERROR = en.common.pagedList;

function apiKey(id: number, name: string): ApiKey {
  return { id, name, createdAt: '2026-11-01T00:00:00Z', lastUsedAt: null, isActive: true };
}

function wrap(children: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the API keys', () => {
  it('say there are none only when the read came back empty', () => {
    render(wrap(<IntegrationsApiKeys initialKeys={[]} />));
    expect(screen.getByText(KEYS.empty)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offer a retry after a failed read, and show the keys once one lands', () => {
    const view = render(wrap(<IntegrationsApiKeys initialKeys={null} />));
    expect(screen.queryByText(KEYS.empty)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(ERROR.loadError);
    fireEvent.click(screen.getByRole('button', { name: ERROR.retry }));
    expect(refresh).toHaveBeenCalledTimes(1);

    view.rerender(wrap(<IntegrationsApiKeys initialKeys={[apiKey(1, 'Phone')]} />));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Phone')).toBeInTheDocument();
  });

  it('do not pass a new key off as the only one while the rest are unread', async () => {
    actions.createApiKey.mockResolvedValue({ id: 2, name: 'Laptop', rawKey: 'raw' });
    render(wrap(<IntegrationsApiKeys initialKeys={null} />));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: KEYS.dialog.create }));
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Laptop')).toBeNull();
  });
});

describe('the group’s activity', () => {
  it('says nothing has happened only when the read came back empty', () => {
    render(wrap(<GroupActivitySection groupId={1} entries={[]} />));
    expect(screen.getByText(en.shared.activity.emptyTitle)).toBeInTheDocument();
  });

  it('offers a retry after a failed read', () => {
    render(wrap(<GroupActivitySection groupId={1} entries={null} />));
    expect(screen.queryByText(en.shared.activity.emptyTitle)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ERROR.retry }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
