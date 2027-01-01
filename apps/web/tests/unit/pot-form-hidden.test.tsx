import { createElement, type ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Controller } from 'react-hook-form';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GroupPotsSection } from '@/app/(protected)/shared/[groupId]/_components/group-pots-section';
import { toPotAccessResult } from '@/app/(protected)/shared/mutation-result';
import { PotHeader } from '@/app/(protected)/shared/pots/[id]/_components/pot-header';
import type { Group } from '@/lib/api/groups';
import type { Pot, PotHoldings } from '@/lib/api/pots';
import messages from '../../translations/en.json';

/*
 * Saving the pot form, from the pot's own page and from its group's. An edit can hide the pot from the
 * admin who makes it: that is a success, and the pot's page is left for the group's.
 *
 * The form's own controls are Radix ones, which cannot render here (see the testing skill), so they are
 * stood in for by plain elements and the form is submitted as the browser would.
 */

const plain = vi.hoisted(
  () =>
    ({ children }: { children?: unknown }) =>
      children ?? null,
);

vi.mock('@repo/ui/components', () => ({
  ...Object.fromEntries(
    [
      ...['Badge', 'DialogContent', 'DialogDescription', 'DialogFooter', 'DialogHeader'],
      ...['DialogTitle', 'Table', 'TableBody', 'TableCell', 'TableHead', 'TableHeader', 'TableRow'],
    ].map((name) => [name, plain]),
  ),
  Input: () => null,
  Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? createElement('div', { role: 'dialog' }, children) : null,
  Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) =>
    createElement('button', { type: 'button', onClick }, children),
}));
vi.mock('@/components/form', () => ({
  Form: plain,
  FormField: Controller,
  FormItem: plain,
  FormLabel: plain,
  FormControl: plain,
  FormMessage: () => null,
}));
vi.mock('@/components/form-combobox', () => ({ FormCombobox: () => null }));
vi.mock('@/app/(protected)/_components/currency-combobox', () => ({
  CurrencyCombobox: ({ onChange }: { onChange: (code: string) => void }) =>
    createElement('button', { type: 'button', onClick: () => onChange('USD') }, 'pick USD'),
}));
vi.mock('@/app/(protected)/_components/page-header', () => ({ PageHeader: () => null }));
vi.mock('@/app/(protected)/shared/pots/[id]/_components/pot-dollar-rate-section', () => ({
  PotDollarRateSection: () => null,
}));
vi.mock('@/components/confirm-dialog', () => ({ ConfirmDialog: () => null }));
vi.mock('@/components/concept-hint', () => ({ ConceptHint: () => null }));
vi.mock('@/components/stat-list', () => ({ StatList: () => null }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/i18n/api-errors-server', () => ({
  isRefusal: (res: Response) => res.status === 404,
  localizedApiError: async () => 'Not found.',
}));

const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/lib/hooks/use-navigation-pending', () => ({
  useNavigationPending: () => ({ begin: () => 1, settle: () => {} }),
}));

const actions = vi.hoisted(() => ({ createPot: vi.fn(), updatePot: vi.fn(), deletePot: vi.fn() }));
vi.mock('@/app/(protected)/shared/pot-actions', () => actions);

const POT = {
  id: 3,
  groupId: 7,
  name: 'House',
  baseCurrency: 'USD',
  snapshotCadence: 'monthly',
  visibility: 'members',
  dollarRate: 'mep',
  nav: null,
  myPercentage: '0',
  shares: [],
  permissions: [],
  canWrite: true,
  createdAt: '2026-01-01T00:00:00Z',
} as unknown as Pot;
const GROUP = { id: 7, name: 'Home', myRole: 'admin', members: [] } as unknown as Group;
const HOLDINGS = { investments: [], accounts: [] } as unknown as PotHoldings;
const en = messages.shared.pots;

function open(page: ReactNode, button: string) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {page}
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByText(button));
}

async function save() {
  await act(async () => fireEvent.submit(document.querySelector('#pot-form')!));
}

beforeEach(() => vi.clearAllMocks());

describe("editing a pot from the pot's page", () => {
  it('leaves for the group page when the edit hid the pot', async () => {
    actions.updatePot.mockResolvedValue({ ok: true, hidden: true });
    open(<PotHeader pot={POT} group={GROUP} holdings={HOLDINGS} />, en.edit);
    await save();

    expect(toast.success).toHaveBeenCalledExactlyOnceWith(en.form.updateSuccess);
    expect(toast.error).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/shared/7', {});
    // A refresh would draw the not-found page where the pot was.
    expect(router.refresh).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('refreshes the page when the pot is still there', async () => {
    actions.updatePot.mockResolvedValue({ ok: true, hidden: false });
    open(<PotHeader pot={POT} group={GROUP} holdings={HOLDINGS} />, en.edit);
    await save();

    expect(toast.success).toHaveBeenCalledExactlyOnceWith(en.form.updateSuccess);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("saving a pot from its group's page", () => {
  it('only refreshes the page it is on', async () => {
    actions.createPot.mockResolvedValue({ ok: true, data: POT });
    open(<GroupPotsSection group={GROUP} pots={[POT]} />, en.add);
    fireEvent.click(screen.getByText('pick USD'));
    await save();

    expect(toast.success).toHaveBeenCalledExactlyOnceWith(en.form.createSuccess);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('what the API answered', () => {
  it.each([
    [204, { ok: true, hidden: true }],
    [200, { ok: true, hidden: false }],
    [404, { ok: false, conflictDetail: 'Not found.' }],
  ])('reads %i', async (status, expected) => {
    expect(await toPotAccessResult(new Response(null, { status }), 'failed')).toEqual(expected);
  });

  it('throws on a failure with nothing to tell the user', async () => {
    await expect(toPotAccessResult(new Response(null, { status: 500 }), 'failed')).rejects.toThrow(
      'failed',
    );
  });
});
