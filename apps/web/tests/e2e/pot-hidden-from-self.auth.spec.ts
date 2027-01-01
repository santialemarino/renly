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

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const SHARED = '/shared';

interface Seeded {
  groupId: number;
  potId: number;
}

/*
 * An admin who leaves a pot to its owners without having access of their own hides it from themselves.
 * The change is saved, so it must read as saved: the success message and the group's page, with neither
 * an error nor the not-found page showing on the way.
 */
test.describe('hiding a pot from yourself (signed in)', () => {
  let api: APIRequestContext;
  let seeded: Seeded;
  const marker = testMarker('pot-hidden');

  test.beforeEach(async () => {
    api = await playwrightRequest.newContext({
      baseURL: API_BASE,
      extraHTTPHeaders: { Authorization: `Bearer ${await apiToken()}` },
    });
    const group = await api.post('/groups', { data: { name: marker, kind: 'household' } });
    expect(group.ok(), `POST /groups: ${group.status()}`).toBe(true);
    const { id: groupId, members } = (await group.json()) as {
      id: number;
      members: { id: number }[];
    };
    const pot = await api.post('/pots', {
      data: { group_id: groupId, base_currency: 'USD', name: marker },
    });
    expect(pot.ok(), `POST /pots: ${pot.status()}`).toBe(true);
    const { id: potId } = (await pot.json()) as { id: number };
    // Its creator starts with access of their own; without it they see the pot only as a member does.
    const cleared = await api.delete(`/pots/${potId}/permissions/${members[0]!.id}`);
    expect(cleared.status()).toBe(200);
    seeded = { groupId, potId };
  });

  test.afterEach(async () => {
    await api.delete(`/groups/${seeded.groupId}`);
    await api.dispose();
  });

  // Opens the pot from its group's page, as a person would, so Back has somewhere to go.
  async function openPot(page: Page) {
    // Anything that shows for a moment counts, so the page is watched rather than looked at.
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(window, { flashed: seen });
      new MutationObserver(() => {
        for (const selector of [
          '[data-testid="not-found"]',
          '[data-sonner-toast][data-type="error"]',
        ])
          if (document.querySelector(selector) && !seen.includes(selector)) seen.push(selector);
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto(`${SHARED}/${seeded.groupId}`);
    await page.locator(`a[href="${SHARED}/pots/${seeded.potId}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`${SHARED}/pots/${seeded.potId}$`));
  }

  async function expectLeftSaved(page: Page) {
    await expect(page.locator('[data-sonner-toast][data-type="success"]')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${SHARED}/${seeded.groupId}$`));
    await expect(page.locator(`a[href="${SHARED}/pots/${seeded.potId}"]`)).toHaveCount(0);
    expect((await api.get(`/pots/${seeded.potId}`)).status()).toBe(404);

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${SHARED}/${seeded.groupId}$`));
    await expect(page.locator(`a[href="${SHARED}/pots/${seeded.potId}"]`)).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { flashed: string[] }).flashed)).toEqual(
      [],
    );
  }

  test('leaving it to its owners goes to the group page, saved', async ({ page }) => {
    await openPot(page);
    const edit = page.getByRole('button', { name: 'Edit', exact: true });
    await waitForHydration(edit);
    await edit.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Who can see it').click();
    await page.getByRole('option', { name: 'Only who is given access' }).click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expectLeftSaved(page);
  });

  test('taking away your own view goes to the group page, saved', async ({ page }) => {
    await openPot(page);
    const view = page.getByRole('switch', { name: 'Can see' });
    await waitForHydration(view);
    await view.click();
    await expectLeftSaved(page);
  });
});
