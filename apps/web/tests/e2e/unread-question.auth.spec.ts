import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { API_BASE, apiToken } from './helpers/api';
import { testMarker } from './helpers/factories';
import { tabTo } from './helpers/focus';
import { waitForHydration } from './helpers/hydration';

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const EXPENSES = '/expenses';

/*
 * A question or a next step that a press brings up is never answered by that press: not by the key still
 * held down, and not by a second Enter sent before anything could be read.
 */
test.describe('a question nobody has read yet (signed in)', () => {
  let api: APIRequestContext;
  const marker = testMarker('unread');
  const today = () => new Date().toISOString().slice(0, 10);

  test.beforeEach(async () => {
    api = await playwrightRequest.newContext({
      baseURL: API_BASE,
      extraHTTPHeaders: { Authorization: `Bearer ${await apiToken()}` },
    });
  });

  test.afterEach(async () => {
    await api.dispose();
  });

  async function post<T = { id: number }>(path: string, data: object): Promise<T> {
    const response = await api.post(path, { data });
    expect(response.ok(), `POST ${path}: ${response.status()} ${await response.text()}`).toBe(true);
    return (await response.json()) as T;
  }

  async function seedGroup() {
    const { id } = await post('/groups', { name: marker, kind: 'household' });
    const { members } = await post<{ members: { id: number; is_self: boolean }[] }>(
      `/groups/${id}/members`,
      { display_name: 'Ana' },
    );
    return { id, members };
  }

  // Enter on `button`, kept down until `arrived` shows and a little longer, then pressed once more.
  async function pressHard(page: Page, button: Locator, arrived: Locator) {
    await tabTo(page, button);
    await page.keyboard.down('Enter');
    await expect(async () => {
      await page.keyboard.down('Enter');
      await expect(arrived).toBeVisible({ timeout: 50 });
    }).toPass();
    for (let repeat = 0; repeat < 5; repeat += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.keyboard.press('Enter');
  }

  for (const [name, payer] of [
    ['Settle up', 'Ana'],
    ['Write off', 'me'],
  ] as const)
    test(`${name} opens filled in, and records nothing until it is read`, async ({ page }) => {
      const group = await seedGroup();
      const recorded = async () =>
        ((await (await api.get(`/groups/${group.id}/settlements`)).json()) as { total: number })
          .total;
      try {
        await post(`/groups/${group.id}/expenses`, {
          date: today(),
          amount: '1000.00',
          currency: 'ARS',
          split_method: 'equal',
          splits: group.members.map((member) => ({ member_id: member.id })),
          payer_member_id: group.members.find((member) => member.is_self === (payer === 'me'))!.id,
        });
        await page.goto(`/shared/${group.id}`);
        const opener = page.getByRole('button', { name }).first();
        await waitForHydration(opener);
        const dialog = page.getByRole('dialog');
        await pressHard(page, opener, dialog);
        await expect(dialog.getByRole('heading')).toBeFocused();
        await page.waitForLoadState('networkidle');
        await expect(dialog).toHaveAttribute('data-state', 'open');
        expect(await recorded()).toBe(0);

        await tabTo(page, dialog.locator('input[name="amount"]'));
        await page.keyboard.press('Enter');
        await expect(dialog).toHaveCount(0);
        expect(await recorded()).toBe(1);
      } finally {
        await api.delete(`/groups/${group.id}`);
      }
    });

  test('a payment that spills over shows its plan and records nothing', async ({ page }) => {
    const group = await seedGroup();
    const settled = async () =>
      ((await (await api.get(`/groups/${group.id}/settlements`)).json()) as { total: number })
        .total;
    try {
      const ana = group.members.find((member) => !member.is_self)!;
      for (const [currency, amount] of [
        ['ARS', '1000.00'],
        ['USD', '10.00'],
      ])
        await post(`/groups/${group.id}/expenses`, {
          date: today(),
          amount,
          currency,
          split_method: 'equal',
          splits: group.members.map((member) => ({ member_id: member.id })),
          payer_member_id: ana.id,
        });
      await page.goto(`/shared/${group.id}`);
      const settle = page.getByRole('button', { name: 'Settle up' }).first();
      await waitForHydration(settle);
      await settle.click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('input[name="amount"]').fill('5000');

      const plan = dialog.getByRole('group');
      await pressHard(page, dialog.locator('button[type="submit"]'), plan);
      await expect(plan).toBeFocused();
      await page.waitForLoadState('networkidle');
      expect(await settled()).toBe(0);

      // Read and then confirmed, it records.
      await tabTo(page, dialog.locator('[data-slot="dialog-footer"] button').last());
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      expect(await settled()).toBe(2);
    } finally {
      await api.delete(`/groups/${group.id}`);
    }
  });

  test('a first charge in a currency stays asked', async ({ page }) => {
    const card = await post('/credit-cards', {
      name: marker,
      currency: 'USD',
      closing_day: 10,
      due_day: 20,
    });
    try {
      await page.goto(EXPENSES);
      const add = page.getByTestId('entity-list-add');
      await waitForHydration(add);
      await add.click();
      const form = page.getByRole('dialog').filter({ has: page.getByTestId('expense-form-notes') });
      await form.getByTestId('expense-form-notes').fill(marker);
      await form.getByTestId('expense-form-amount').fill('1234');
      await form.getByRole('combobox', { name: 'Payment method' }).click();
      await page.getByRole('option', { name: 'Credit Card' }).click();
      await form.getByRole('combobox', { name: 'Credit card' }).click();
      await page.getByRole('option', { name: marker }).click();

      const question = page.getByRole('dialog').filter({ hasText: 'Confirm new bucket' });
      await pressHard(page, form.getByTestId('expense-form-submit'), question);
      await expect(question.getByRole('heading')).toBeFocused();
      await expect(question).toHaveAttribute('data-state', 'open');
      const saved = await api.get(EXPENSES, { params: { search: marker } });
      expect(((await saved.json()) as { items: unknown[] }).items).toHaveLength(0);
    } finally {
      await api.delete(`/credit-cards/${card.id}`);
    }
  });

  test('a guided flow stops at each step', async ({ page }) => {
    const group = await seedGroup();
    const account = await post('/accounts', {
      name: marker,
      type: 'bank',
      currency: 'ARS',
      opening_balance: '1000.00',
      opening_date: today(),
    });
    try {
      await page.goto(`/shared/${group.id}/share`);
      const next = page.getByRole('button', { name: 'Continue' });
      const pick = page.getByRole('button', { name: 'Select accounts' });
      await waitForHydration(pick);
      await pick.click();
      await page.getByRole('option', { name: marker }).click();
      await page.keyboard.press('Escape');
      const step = (name: string) => page.getByRole('group', { name, exact: true });
      // Each step, with what it has to be told before the next.
      for (const [name, field, value] of [
        ["What it's worth", 'Worth on that date', '1000'],
        ['Who owns what', /\(%\)$/, '100'],
        ['Check it over'],
      ] as const) {
        await pressHard(page, next, step(name));
        await expect(step(name)).toBeFocused();
        if (field) await page.getByRole('textbox', { name: field }).first().fill(value);
      }
      await page.waitForLoadState('networkidle');
      // The first step makes the pot; the shares are only recorded by the last one.
      const pots = (await (await api.get('/pots')).json()) as {
        group_id: number;
        my_percentage: string;
      }[];
      const shared = pots.filter((pot) => pot.group_id === group.id);
      expect(shared.map((pot) => Number(pot.my_percentage))).toEqual([0]);
    } finally {
      await api.delete(`/groups/${group.id}`);
      await api.delete(`/accounts/${account.id}`);
    }
  });
});
