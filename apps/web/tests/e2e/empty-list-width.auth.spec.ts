import { expect, test } from '@playwright/test';

import { API_BASE, apiToken } from './helpers/api';
import { testMarker } from './helpers/factories';

/*
 * The empty state of a table wider than the phone is centred on the screen, not on the table, and stays
 * there while the table scrolls sideways. Centred in the cell, the text ran past the right edge.
 *
 * A search nothing can match gives the empty state whatever the account holds.
 */

const NO_MATCH = 'zzz-nothing-matches-this';
const WIDTHS = [390, 320] as const;
const LOCALES = ['en', 'es'] as const;
const PAGES = ['/subscriptions', '/installments', '/payment-obligations'] as const;

for (const locale of LOCALES) {
  for (const width of WIDTHS) {
    for (const path of PAGES) {
      test(`${path} keeps its empty state on screen at ${width}px (${locale})`, async ({
        page,
        context,
        baseURL,
      }) => {
        await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL! }]);
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${path}?search=${NO_MATCH}`);

        const scroller = page.locator('[data-slot="table-container"]');
        const content = page.locator('[data-table-empty]');
        await expect(content).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${locale}`));

        for (const end of ['start', 'end'] as const) {
          const box = await scroller.evaluate((element, at) => {
            element.scrollLeft = at === 'end' ? element.scrollWidth : 0;
            const visible = element.getBoundingClientRect();
            const empty = element.querySelector('[data-table-empty]')!;
            const text = document.createRange();
            text.selectNodeContents(empty);
            const inner = text.getBoundingClientRect();
            return {
              // Without an overflow there is nothing to centre against, and the test proves nothing.
              overflow: element.scrollWidth - element.clientWidth,
              left: inner.left - visible.left,
              right: visible.right - inner.right,
              clipped: empty.scrollWidth - empty.clientWidth,
            };
          }, end);
          expect(box.overflow, 'the table is wider than the screen').toBeGreaterThan(0);
          expect(box.left, `left edge, scrolled to the ${end}`).toBeGreaterThanOrEqual(-1);
          expect(box.right, `right edge, scrolled to the ${end}`).toBeGreaterThanOrEqual(-1);
          expect(box.clipped, 'nothing sticks out of the empty state').toBeLessThanOrEqual(0);
        }
      });
    }
  }
}

test('clearing the filters from the empty state empties the search field too', async ({
  page,
  request,
}) => {
  // A list that holds nothing drops its search field once no filter is on, so this one gets a row.
  const headers = { Authorization: `Bearer ${await apiToken()}` };
  const created = await request.post(`${API_BASE}/expenses`, {
    headers,
    data: {
      amount: '10',
      currency: 'USD',
      category: 'other',
      date: '2026-01-15',
      notes: testMarker('clear-filters'),
    },
  });
  expect(created.ok(), `creating the expense failed with ${created.status()}`).toBe(true);
  const { id } = await created.json();
  try {
    await page.goto(`/expenses?search=${NO_MATCH}&sort_by=amount&sort_order=asc`);
    const search = page.getByTestId('entity-list-toolbar').getByRole('textbox').first();
    await expect(search).toHaveValue(NO_MATCH);
    await page.getByTestId('list-empty-clear-filters').click();
    await expect(page).toHaveURL(/\/expenses\?sort_by=amount&sort_order=asc$/);
    await expect(search).toHaveValue('');
    await expect(page.getByTestId('list-empty-clear-filters')).toHaveCount(0);
  } finally {
    const deleted = await request.delete(`${API_BASE}/expenses/${id}`, { headers });
    if (!deleted.ok()) console.warn(`e2e cleanup: expense ${id} not deleted (${deleted.status()})`);
  }
});
