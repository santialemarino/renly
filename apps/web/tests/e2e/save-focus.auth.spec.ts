import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';

import { API_BASE, apiToken } from './helpers/api';
import { testMarker } from './helpers/factories';
import { tabTo } from './helpers/focus';
import { waitForHydration } from './helpers/hydration';

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const SUBSCRIPTIONS = '/subscriptions';
const EXPENSES = '/expenses';

/*
 * Saving with the keyboard: the focus stays on Save while it runs and after a refusal, and no press in
 * between, or while the dialog fades out, saves twice.
 */
test.describe('saving with the keyboard (signed in)', () => {
  let api: APIRequestContext;
  const marker = testMarker('save-focus');

  test.beforeEach(async () => {
    api = await playwrightRequest.newContext({
      baseURL: API_BASE,
      extraHTTPHeaders: { Authorization: `Bearer ${await apiToken()}` },
    });
  });

  test.afterEach(async () => {
    await api.dispose();
  });

  async function post(path: string, data: object): Promise<number> {
    const response = await api.post(path, { data });
    expect(response.ok(), `POST ${path}: ${response.status()} ${await response.text()}`).toBe(true);
    return ((await response.json()) as { id: number }).id;
  }

  // Holds the page's server actions from here until `release`, and counts them.
  async function holdActions(page: Page, path: string) {
    const held = { count: 0, release: () => {} };
    const released = new Promise<void>((resolve) => (held.release = resolve));
    await page.route(
      (url) => url.pathname === path,
      async (route) => {
        if (route.request().headers()['next-action']) {
          held.count += 1;
          await released;
        }
        await route.continue();
      },
    );
    return held;
  }

  for (const [device, viewport] of [
    ['computer', { width: 1280, height: 720 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    test(`a refused save leaves the focus on Save, on a ${device}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const id = await post('/subscriptions', {
        name: marker,
        amount: '10.00',
        currency: 'USD',
        billing_cycle: 'monthly',
        // Far ahead, so the scheduler never moves it mid-test.
        next_billing_date: '2099-01-15',
      });
      try {
        await page.goto(SUBSCRIPTIONS);
        const edit = page
          .getByRole('row')
          .filter({ hasText: marker })
          .getByRole('button', { name: 'Edit' });
        await waitForHydration(edit);
        await edit.click();
        const dialog = page.getByRole('dialog');
        const name = dialog.getByLabel('Name');
        await expect(name).toHaveValue(marker);

        // Changed elsewhere meanwhile, so the save is refused.
        const changed = await api.put(`/subscriptions/${id}`, { data: { amount: '25.00' } });
        expect(changed.ok(), `PUT /subscriptions: ${changed.status()}`).toBe(true);

        const held = await holdActions(page, SUBSCRIPTIONS);
        const save = dialog.locator('button[type="submit"]');
        await tabTo(page, save);
        await page.keyboard.press('Enter');
        await expect.poll(() => held.count).toBe(1);
        await expect(save).toBeDisabled();
        await expect(save).toBeFocused();

        // None of these is a second save.
        await page.keyboard.press('Enter');
        await page.keyboard.press('Space');
        await name.press('Enter');
        await save.focus();

        held.release();
        const notice = dialog.getByTestId('edit-conflict');
        await expect(notice).toBeVisible();
        await expect(save).toBeEnabled();
        await expect(save).toBeFocused();
        expect(held.count).toBe(1);

        await page.keyboard.press('Enter');
        await expect.poll(() => held.count).toBe(2);
        await expect(save).toBeEnabled();
        await expect(save).toBeFocused();
      } finally {
        await api.delete(`/subscriptions/${id}`);
      }
    });
  }

  async function storedExpenses() {
    const response = await api.get('/expenses', { params: { search: marker } });
    return ((await response.json()) as { items: { id: number }[] }).items;
  }

  async function openNewExpense(page: Page) {
    await page.goto(EXPENSES);
    const add = page.getByTestId('entity-list-add');
    await waitForHydration(add);
    await add.click();
    const form = page.getByRole('dialog').filter({ has: page.getByTestId('expense-form-notes') });
    await form.getByTestId('expense-form-notes').fill(marker);
    await form.getByTestId('expense-form-amount').fill('1234');
    return form;
  }

  test('Enter again while the form fades out saves nothing more', async ({ page }) => {
    try {
      const form = await openNewExpense(page);
      // Slow enough to press a key in.
      await page.addStyleTag({
        content: '[data-slot="dialog-content"] { animation-duration: 2s !important; }',
      });
      await tabTo(page, form.getByTestId('expense-form-submit'));
      await page.keyboard.press('Enter');
      await expect(form).toHaveAttribute('data-state', 'closed');
      await expect(form.getByTestId('expense-form-submit')).toBeFocused();
      await page.keyboard.press('Enter');
      await form.getByTestId('expense-form-amount').press('Enter');
      await expect(form).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      expect(await storedExpenses()).toHaveLength(1);
    } finally {
      for (const expense of await storedExpenses()) await api.delete(`/expenses/${expense.id}`);
    }
  });

  test('an expense confirmed twice is saved once', async ({ page }) => {
    // A card with nothing on it: the first charge in a currency asks to be confirmed.
    const card = await post('/credit-cards', {
      name: marker,
      currency: 'USD',
      closing_day: 10,
      due_day: 20,
    });
    try {
      const form = await openNewExpense(page);
      await form.getByRole('combobox', { name: 'Payment method' }).click();
      await page.getByRole('option', { name: 'Credit Card' }).click();
      await form.getByRole('combobox', { name: 'Credit card' }).click();
      await page.getByRole('option', { name: marker }).click();

      await tabTo(page, form.getByTestId('expense-form-submit'));
      await page.keyboard.press('Enter');
      const question = page.getByRole('dialog').filter({ hasText: 'Confirm new bucket' });
      const confirm = question.getByRole('button', { name: 'Continue' });
      await expect(confirm).toBeVisible();

      const held = await holdActions(page, EXPENSES);
      await tabTo(page, confirm);
      await page.keyboard.press('Enter');
      await expect.poll(() => held.count).toBe(1);
      await page.keyboard.press('Enter');
      held.release();

      await expect(question).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      expect(await storedExpenses()).toHaveLength(1);
    } finally {
      for (const expense of await storedExpenses()) await api.delete(`/expenses/${expense.id}`);
      await api.delete(`/credit-cards/${card}`);
    }
  });
});
