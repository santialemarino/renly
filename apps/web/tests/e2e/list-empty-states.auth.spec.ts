import { expect, test } from '@playwright/test';

import { API_BASE, apiToken } from './helpers/api';
import { testMarker } from './helpers/factories';
import { listPages } from './helpers/list-pages';

/*
 * What a list page says when it has no rows on screen: never "nothing yet" and never sample rows while a
 * search is the cause, and never either on a page past the end.
 *
 * The pages are derived (every page that reads a `search` param), so a new list page is covered too.
 * Sample rows only exist for an account that never added one of that record; on any other account the
 * search case still holds the page to the "nothing matches" card.
 */

const NO_MATCH = 'zzz-nothing-matches-this';

for (const { route } of listPages()) {
  test(`${route} says nothing matches when a search finds nothing`, async ({ page }) => {
    await page.goto(`${route}?search=${NO_MATCH}`);
    await expect(page.getByTestId('list-empty-clear-filters')).toBeVisible();
    await expect(page.getByTestId('sample-banner')).toHaveCount(0);
  });
}

test('a page past the end leads back to the rows', async ({ page, request }) => {
  const headers = { Authorization: `Bearer ${await apiToken()}` };
  const marker = testMarker('past-end');
  const created = await request.post(`${API_BASE}/expenses`, {
    headers,
    data: {
      amount: '10',
      currency: 'USD',
      category: 'other',
      date: '2026-01-15',
      notes: marker,
    },
  });
  expect(created.ok(), `creating the expense failed with ${created.status()}`).toBe(true);
  const { id } = await created.json();
  try {
    await page.goto(`/expenses?search=${marker}&page=99`);
    await page.getByTestId('list-empty-first-page').click();
    await expect(page).toHaveURL(`/expenses?search=${marker}`);
    await expect(page.getByRole('row').filter({ hasText: marker })).toBeVisible();
  } finally {
    const deleted = await request.delete(`${API_BASE}/expenses/${id}`, { headers });
    if (!deleted.ok()) console.warn(`e2e cleanup: expense ${id} not deleted (${deleted.status()})`);
  }
});
