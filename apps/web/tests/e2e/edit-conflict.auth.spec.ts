import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';

import { API_BASE, apiToken } from './helpers/api';
import { testMarker } from './helpers/factories';
import { waitForHydration } from './helpers/hydration';

// Route literal mirrors apps/web/config/routes.ts, like every spec's.
const SUBSCRIPTIONS = '/subscriptions';

interface StoredSubscription {
  name: string;
  amount: string;
}

/*
 * One subscription opened for editing in two tabs. The second save used to put every field back to what
 * its tab had loaded, silently undoing the first. It is refused now, in the dialog, which offers the
 * stored version and then saves on top of it.
 */
test.describe('editing one subscription in two tabs (signed in)', () => {
  let api: APIRequestContext;
  let id: number;
  const marker = testMarker('edit-conflict');

  test.beforeEach(async () => {
    api = await playwrightRequest.newContext({
      baseURL: API_BASE,
      extraHTTPHeaders: { Authorization: `Bearer ${await apiToken()}` },
    });
    const response = await api.post('/subscriptions', {
      data: {
        name: marker,
        amount: '10.00',
        currency: 'USD',
        billing_cycle: 'monthly',
        // Far ahead, so the scheduler never moves it mid-test.
        next_billing_date: '2099-01-15',
      },
    });
    expect(response.ok(), `POST /subscriptions: ${response.status()}`).toBe(true);
    id = ((await response.json()) as { id: number }).id;
  });

  test.afterEach(async () => {
    await api.delete(`/subscriptions/${id}`);
    await api.dispose();
  });

  async function openEdit(page: Page) {
    await page.goto(SUBSCRIPTIONS);
    const edit = page
      .getByRole('row')
      .filter({ hasText: marker })
      .getByRole('button', { name: 'Edit' });
    await waitForHydration(edit);
    await edit.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Name')).toHaveValue(marker);
    return dialog;
  }

  async function stored(): Promise<StoredSubscription> {
    return (await (await api.get(`/subscriptions/${id}`)).json()) as StoredSubscription;
  }

  test('the second save is refused, then goes on top of the first', async ({ page, context }) => {
    const other = await context.newPage();
    const mine = await openEdit(page);
    const theirs = await openEdit(other);

    await theirs.getByLabel('Amount').fill('25');
    await theirs.getByRole('button', { name: 'Save' }).click();
    await expect(theirs).toBeHidden();

    await mine.getByLabel('Name').fill(`${marker} renamed`);
    await mine.getByRole('button', { name: 'Save' }).click();

    const notice = mine.getByTestId('edit-conflict');
    await expect(notice.getByRole('alert')).toContainText('changed after you opened it');
    await expect(mine.getByLabel('Name')).toHaveValue(`${marker} renamed`);
    expect(await stored()).toMatchObject({ name: marker, amount: '25.00' });

    await notice.getByRole('button', { name: 'Load latest version' }).click();
    await expect(notice).toBeHidden();
    await expect(mine.getByLabel('Name')).toHaveValue(marker);
    await expect(mine.getByLabel('Amount')).toHaveValue('25');
    // The keyboard stays in the dialog when the button goes.
    expect(await mine.evaluate((node) => node.contains(document.activeElement))).toBe(true);

    await mine.getByLabel('Name').fill(`${marker} renamed`);
    await mine.getByRole('button', { name: 'Save' }).click();
    await expect(mine).toBeHidden();
    expect(await stored()).toMatchObject({ name: `${marker} renamed`, amount: '25.00' });
  });
});
