import type { ComponentProps, ReactNode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Check } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LinkedPlanAmountMismatchDialog } from '@/app/(protected)/_components/linked-plan-amount-mismatch-dialog';
import { ReconciliationFormDialog } from '@/app/(protected)/credit-cards/_components/reconciliation-form-dialog';
import { IntegrationsApiKeys } from '@/app/(protected)/integrations/_components/integrations-api-keys';
import { PushSection } from '@/app/(protected)/notifications/_components/push-section';
import { WizardShell } from '@/app/(protected)/shared/_components/wizard-shell';
import { GroupInviteDialog } from '@/app/(protected)/shared/[groupId]/_components/group-invite-dialog';
import { SettlementFormDialog } from '@/app/(protected)/shared/[groupId]/_components/settlement-form-dialog';
import { WriteOffDialog } from '@/app/(protected)/shared/[groupId]/_components/write-off-dialog';
import { TaskDeleteDialog } from '@/app/(protected)/tasks/_components/task-delete-dialog';
import { RowActionButton } from '@/components/row-action-button';
import type { StatementPeriod } from '@/lib/api/card-reconciliations';
import type { GroupSettlementPlan } from '@/lib/api/group-settlements';
import type { Group, GroupMember } from '@/lib/api/groups';
import type { NotificationPreferences } from '@/lib/api/notifications';
import messages from '../../translations/en.json';

/*
 * A question a press raises is never answered by that press: a second Enter, sent before anything could be
 * read, lands on the question itself and not on one of its buttons.
 */

const actions = vi.hoisted(() => ({
  previewSettlement: vi.fn(),
  recordSettlement: vi.fn(),
  recordSettlementWaterfall: vi.fn(),
  recordWriteOff: vi.fn(),
  createGroupInvite: vi.fn(),
  createOrReplaceReconciliation: vi.fn(),
  createApiKey: vi.fn(),
  updateSubscriptionAmount: vi.fn(),
  subscribeToPush: vi.fn(),
  unsubscribeFromPush: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
}));
vi.mock('@/app/(protected)/shared/group-actions', () => ({
  createGroupInvite: actions.createGroupInvite,
}));
vi.mock('@/app/(protected)/credit-cards/credit-card-actions', () => ({
  createOrReplaceReconciliation: actions.createOrReplaceReconciliation,
}));
vi.mock('@/app/(protected)/shared/settlement-actions', () => actions);
vi.mock('@/app/(protected)/integrations/integrations-actions', () => ({
  createApiKey: actions.createApiKey,
  revokeApiKey: vi.fn(),
}));
vi.mock('@/app/(protected)/notifications/actions', () => ({
  subscribeToPush: actions.subscribeToPush,
  unsubscribeFromPush: actions.unsubscribeFromPush,
}));
vi.mock('@/lib/push', () => ({
  currentPushEndpoint: () => Promise.resolve(null),
  disablePush: () => Promise.resolve(),
  enablePush: () => Promise.resolve({ endpoint: 'here', p256dh: 'p', auth: 'a' }),
  isPushSupported: () => true,
  PushPermissionDeniedError: class extends Error {},
}));
vi.mock('@/app/(protected)/subscriptions/subscription-actions', () => ({
  updateSubscriptionAmount: actions.updateSubscriptionAmount,
}));
vi.mock('@/app/(protected)/payment-obligations/payment-obligation-actions', () => ({
  updatePaymentObligationAmount: vi.fn(),
}));

/*
 * Radix cannot mount in this suite (a second React copy), so the dialog's parts are plain elements. The
 * content gives the focus to its first button as it opens, unless told otherwise, as the real one does.
 */
vi.mock('../../../../packages/ui/node_modules/@radix-ui/react-dialog', async () => {
  const { createContext, useContext, useEffect, useRef } = await import('react');
  const Root = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({
    open: false,
    setOpen: () => {},
  });
  function Content({
    children,
    onOpenAutoFocus,
  }: ComponentProps<'div'> & { onOpenAutoFocus?: (event: Event) => void }) {
    const content = useRef<HTMLDivElement>(null);
    useEffect(() => {
      const element = content.current;
      if (!element) return;
      const event = new CustomEvent('autofocus', { cancelable: true });
      const handle = (e: Event) => onOpenAutoFocus?.(e);
      element.addEventListener('autofocus', handle);
      element.dispatchEvent(event);
      element.removeEventListener('autofocus', handle);
      if (!event.defaultPrevented) element.querySelector<HTMLElement>('input, button')?.focus();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <div ref={content}>{children}</div>;
  }
  return {
    Root: ({
      open = false,
      onOpenChange = () => {},
      children,
    }: {
      open?: boolean;
      onOpenChange?: (open: boolean) => void;
      children: ReactNode;
    }) => <Root.Provider value={{ open, setOpen: onOpenChange }}>{children}</Root.Provider>,
    Portal: ({ children }: { children: ReactNode }) => (useContext(Root).open ? children : null),
    Overlay: () => null,
    Title: (props: ComponentProps<'h2'>) => <h2 {...props} />,
    Description: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    Trigger: ({ children }: { children?: ReactNode }) => {
      const { setOpen } = useContext(Root);
      return <div onClick={() => setOpen(true)}>{children}</div>;
    },
    Close: () => null,
    Content,
  };
});

vi.mock('../../../../packages/ui/node_modules/@radix-ui/react-tooltip', () => {
  const part = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Provider: part,
    Root: part,
    Trigger: part,
    Portal: () => null,
    Content: () => null,
    Arrow: () => null,
  };
});

const inIntl = (children: ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    {children}
  </NextIntlClientProvider>
);
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('Notification', { permission: 'default' });
});

describe('a debt between two people', () => {
  const COPY = messages.shared.settlements;
  const member = (id: number, displayName: string, isSelf: boolean): GroupMember => ({
    id,
    displayName,
    role: 'member',
    isActive: true,
    isLinked: isSelf,
    isSelf,
    hasPendingInvite: false,
    joinedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  });
  const GROUP: Group = {
    id: 1,
    name: 'Home',
    kind: 'household',
    myRole: 'admin',
    activeMemberCount: 2,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    members: [member(1, 'Me', true), member(2, 'Ana', false)],
  };
  const PLAN: GroupSettlementPlan = {
    currency: 'ARS',
    amount: '5000.00',
    primaryOutstanding: '500.00',
    excess: '4500.00',
    primaryAmount: '500.00',
    buckets: [
      {
        currency: 'USD',
        outstanding: '5.00',
        cost: '7500.00',
        amount: '3.00',
        appliedCost: '4500.00',
        selected: true,
      },
    ],
    leftover: '0.00',
    skippedCurrencies: [],
  };

  const DEBT = {
    fromMemberId: 1,
    fromDisplayName: 'Me',
    toMemberId: 2,
    toDisplayName: 'Ana',
    amount: '5000.00',
  };

  function openSettlement() {
    actions.previewSettlement.mockResolvedValue({ ok: true, data: PLAN });
    actions.recordSettlementWaterfall.mockResolvedValue({ ok: true });
    render(
      inIntl(
        <SettlementFormDialog
          open
          onOpenChange={() => {}}
          group={GROUP}
          suggestion={DEBT}
          currency="ARS"
          accounts={[]}
          dollarRate={null}
          onSuccess={() => {}}
        />,
      ),
    );
  }

  it('opens on its title, where Enter neither records nor asks', async () => {
    openSettlement();
    expect(screen.getByDisplayValue('5,000.00')).toBeInTheDocument();
    expect(screen.getByRole('heading')).toHaveFocus();
    await userEvent.keyboard('{Enter>3/}{Enter}');
    expect(actions.previewSettlement).not.toHaveBeenCalled();
    expect(actions.recordSettlement).not.toHaveBeenCalled();
  });

  it('is written off only from its own form, never by the press that opened it', async () => {
    actions.recordWriteOff.mockResolvedValue({ ok: true });
    render(
      inIntl(
        <WriteOffDialog
          open
          onOpenChange={() => {}}
          groupId={1}
          suggestion={DEBT}
          currency="ARS"
          onSuccess={() => {}}
        />,
      ),
    );
    expect(screen.getByRole('heading')).toHaveFocus();
    await userEvent.keyboard('{Enter>3/}{Enter}');
    expect(actions.recordWriteOff).not.toHaveBeenCalled();

    await userEvent.click(button(COPY.writeOff.cta));
    await waitFor(() => expect(actions.recordWriteOff).toHaveBeenCalledOnce());
  });

  async function askForThePlan() {
    openSettlement();
    const recordButton = button(COPY.form.cta);
    act(() => recordButton.focus());
    await userEvent.keyboard('{Enter}');
    const plan = await screen.findByRole('group', { name: COPY.plan.title });
    // Gone, not turned into the button that confirms.
    expect(recordButton).not.toBeInTheDocument();
    return plan;
  }

  it('puts the focus on the plan, where a second Enter records nothing', async () => {
    const plan = await askForThePlan();
    expect(plan).toHaveFocus();
    expect(plan).toHaveAccessibleDescription(/4,500/);
    await userEvent.keyboard('{Enter}');
    expect(actions.recordSettlementWaterfall).not.toHaveBeenCalled();
    expect(actions.recordSettlement).not.toHaveBeenCalled();
    expect(plan).toBeInTheDocument();

    // Read and then confirmed, it is recorded.
    act(() => button(COPY.plan.cta).focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(actions.recordSettlementWaterfall).toHaveBeenCalledOnce());
  });

  it('goes back to the amount, not to the button that closes the form', async () => {
    await askForThePlan();
    act(() => button(COPY.plan.back).focus());
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByRole('group', { name: COPY.plan.title })).toBeNull();
    expect(screen.getByDisplayValue('5,000.00')).toHaveFocus();
  });
});

describe('a guided flow', () => {
  const record = vi.fn();
  const flow = (stage: 'pick' | 'confirm', next: () => void = () => {}) =>
    inIntl(
      <WizardShell
        title="Take money out"
        subtitle="From the pot"
        exitHref="/"
        exitLabel="Leave"
        steps={['Who', 'Confirm']}
        current={stage === 'pick' ? 0 : 1}
        stageKey={stage}
        backLabel="Back"
        primary={{
          label: stage === 'pick' ? 'Continue' : 'Record it',
          loadingLabel: 'Saving',
          onClick: stage === 'pick' ? next : record,
        }}
      >
        <p>{stage}</p>
      </WizardShell>,
    );

  it('moves the focus to the step it arrives at, never to the button that records', async () => {
    const { rerender } = render(flow('pick', () => rerender(flow('confirm'))));
    expect(document.body).toHaveFocus();
    act(() => button('Continue').focus());
    await userEvent.keyboard('{Enter}');
    expect(button('Record it')).not.toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(record).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('group', { name: 'Confirm' })).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    expect(record).not.toHaveBeenCalled();
  });
});

describe('a question that opens over the page', () => {
  it('about a plan’s new amount takes the focus on its title', async () => {
    const onClose = vi.fn();
    render(
      inIntl(
        <LinkedPlanAmountMismatchDialog
          mismatch={{
            type: 'subscription',
            planId: 1,
            planName: 'Music',
            enteredAmount: '20',
            currentAmount: '10.00',
            currency: 'USD',
          }}
          onClose={onClose}
          onConfirmed={() => {}}
        />,
      ),
    );
    expect(screen.getByRole('heading')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onClose).not.toHaveBeenCalled();
    expect(actions.updateSubscriptionAmount).not.toHaveBeenCalled();
  });

  it('about a repeating task deletes nothing', async () => {
    const onDelete = vi.fn();
    render(
      inIntl(
        <TaskDeleteDialog
          task={{
            id: 1,
            title: 'Water the plants',
            dueOn: '2027-01-02',
            doneAt: null,
            createdAt: '2026-12-01T00:00:00Z',
            repeat: null,
          }}
          nextOn="2027-01-09"
          onCloseAutoFocus={() => {}}
          onClose={() => {}}
          onDelete={onDelete}
          deleting={null}
        />,
      ),
    );
    expect(screen.getByRole('heading')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onDelete).not.toHaveBeenCalled();
  });
});

describe('a form that can be sent as it opens', () => {
  it('makes no invite link by itself', async () => {
    render(
      inIntl(
        <GroupInviteDialog
          open
          onOpenChange={() => {}}
          groupId={1}
          member={{ id: 2, displayName: 'Ana', hasPendingInvite: false } as GroupMember}
          onSuccess={() => {}}
        />,
      ),
    );
    expect(screen.getByRole('heading')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(actions.createGroupInvite).not.toHaveBeenCalled();
  });

  const statement = (isStale: boolean) =>
    ({
      currency: 'USD',
      periodStart: '2026-11-11',
      periodEnd: '2026-12-10',
      computedBalance: '120.00',
      reconciliation: { statementBalance: '100.00', isStale },
    }) as unknown as StatementPeriod;

  it('posts no new difference for a statement that changed', async () => {
    render(
      inIntl(
        <ReconciliationFormDialog
          open
          onOpenChange={() => {}}
          cardId={1}
          statement={statement(true)}
          onSuccess={() => {}}
        />,
      ),
    );
    expect(screen.getByRole('heading')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(actions.createOrReplaceReconciliation).not.toHaveBeenCalled();
  });
});

describe('a row action that turns into another', () => {
  it('is a new button, so a second Enter does not undo the first', () => {
    const row = (action: string) => (
      <RowActionButton icon={Check} tooltip={action} onClick={() => {}} />
    );
    const { rerender } = render(row('Confirm'));
    const confirm = button('Confirm');
    act(() => confirm.focus());
    rerender(row('Undo'));
    expect(confirm).not.toBeInTheDocument();
    expect(button('Undo')).not.toHaveFocus();
  });
});

describe('a new API key', () => {
  it('is not closed by the Enter that made it', async () => {
    const COPY = messages.integrations.apiKeys;
    actions.createApiKey.mockResolvedValue({ id: 1, name: null, rawKey: 'rnl_secret' });
    render(inIntl(<IntegrationsApiKeys initialKeys={[]} />));
    await userEvent.click(button(COPY.create));
    act(() => button(COPY.dialog.create).focus());
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByDisplayValue('rnl_secret')).toBeInTheDocument();
    expect(button(COPY.dialog.done)).not.toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByDisplayValue('rnl_secret')).toBeInTheDocument();
  });
});

describe('notifications on this browser', () => {
  it('are not turned off by a second Enter on the button that turned them on', async () => {
    const COPY = messages.notifications.push;
    const preferences = { pushAvailable: true, pushPublicKey: 'key', pushSubscriptions: 0 };
    actions.subscribeToPush.mockResolvedValue({
      ok: true,
      data: { ...preferences, pushSubscriptions: 1 },
    });
    render(
      inIntl(
        <PushSection initialPreferences={preferences as unknown as NotificationPreferences} />,
      ),
    );
    act(() => button(COPY.enable).focus());
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText(COPY.on)).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(actions.unsubscribeFromPush).not.toHaveBeenCalled();
    expect(button(COPY.disable)).toBeInTheDocument();
  });

  it('leave the focus where someone has moved on to', async () => {
    const COPY = messages.notifications.push;
    const preferences = { pushAvailable: true, pushPublicKey: 'key', pushSubscriptions: 0 };
    let answer: (result: unknown) => void = () => {};
    actions.subscribeToPush.mockReturnValue(new Promise((done) => (answer = done)));
    render(
      inIntl(
        <>
          <PushSection initialPreferences={preferences as unknown as NotificationPreferences} />
          <button type="button">Elsewhere</button>
        </>,
      ),
    );
    act(() => button(COPY.enable).focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(actions.subscribeToPush).toHaveBeenCalledOnce());
    act(() => button('Elsewhere').focus());
    await act(async () => answer({ ok: true, data: { ...preferences, pushSubscriptions: 1 } }));
    expect(screen.getByText(COPY.on)).toBeInTheDocument();
    expect(button('Elsewhere')).toHaveFocus();
  });
});
